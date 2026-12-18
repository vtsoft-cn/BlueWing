import type { ProtocolPair } from './ProtocolPair';
import { isHttpsCandidate, UploadHealth, type Connection } from './UploadHealth';

const KIB = 1024;
const FAST = 96 * KIB;
const SLOW = 64 * KIB;
const VERIFY_INTERVAL = 180_000;
const RECOVERY_INTERVAL = 60_000;
const RETRY = 8000;

export interface TransportIO {
  alive(tag: string): Promise<boolean>;
  upload(tag: string): Promise<number>;
  select(selector: string, target: string): Promise<void>;
  changed(selector: string, udp: boolean, backup: string): void;
}

// Keep decisions per physical node. An explicit per-rule override stays outside
// this group. Speed checks always address the transport, never the live selector.
export class ProtocolMonitor {
  private udp = false;
  private ready = false;
  private checking = false;
  private failures = 0;
  private healthy = 0;
  private nextPing = 0;
  private nextUpload = 0;
  private nextRecovery = 0;
  private passiveCooldown = 0;
  private suspect?: string;
  private readonly uploads = new UploadHealth();

  constructor(readonly pair: ProtocolPair, private io: TransportIO, private signal: AbortSignal) {}

  private async switchTo(udp: boolean, now: number) {
    // Reconcile every selector after a partial controller failure. Existing
    // streams continue using the old transport while the next poll repairs it.
    this.ready = false;
    for (const [selector, primary] of this.pair.selectors) {
      this.signal.throwIfAborted();
      await this.io.select(selector, udp ? this.pair.backup : primary);
    }
    this.signal.throwIfAborted();
    const changed = udp !== this.udp;
    this.udp = udp;
    this.ready = true;
    this.failures = this.healthy = 0;
    this.suspect = undefined;
    if (changed) {
      this.nextPing = now + 20_000;
      this.nextRecovery = now + RECOVERY_INTERVAL;
      this.nextUpload = now + VERIFY_INTERVAL;
      for (const name of this.pair.selectors.keys()) this.io.changed(name, udp, this.pair.backup);
    }
  }

  async tick(connections: Connection[], active: boolean, now = performance.now()) {
    if (this.signal.aborted || this.checking) return;
    this.checking = true;
    try {
      if (!this.ready) await this.switchTo(this.udp, now);
      const { primary, backup, selectors } = this.pair;
      const paths = new Set(selectors.values());
      const traffic = connections.filter(c => isHttpsCandidate(c) &&
        !c.chains.includes('speedtest-selector') && c.chains.some(t => selectors.has(t)) &&
        c.chains.some(t => this.udp ? t === backup : paths.has(t)));
      const rates = this.uploads.observe(traffic, this.udp ? new Set([backup]) : paths, now);
      if (!active && !traffic.length && !this.udp) return;
      const busy = traffic.find(c => c.upload >= 32768);
      const measured = rates.keys().next().value;
      const passive = measured !== undefined && now >= this.passiveCooldown;
      const target = this.suspect ?? measured ?? busy?.chains.find(t => paths.has(t)) ?? primary;
      const current = this.udp ? backup : target;

      // Failure of the API is not evidence of a network outage. Exceptions
      // propagate to the poller, with no decision based on the missing sample.
      if (now >= this.nextPing) {
        const alive = await this.io.alive(current);
        this.nextPing = now + (alive ? 45_000 : RETRY);
        if (!alive) {
          this.healthy = 0;
          if (++this.failures >= 2) await this.verifyAlternative(now, 0);
          return;
        }
        this.failures = 0;
      }

      if (this.failures > 0) return;

      if (this.udp && now >= this.nextRecovery) {
        this.nextRecovery = now + RECOVERY_INTERVAL;
        const speed = await this.io.upload(primary);
        this.healthy = speed >= FAST ? this.healthy + 1 : 0;
        if (this.healthy >= 2) await this.switchTo(false, now);
        else if (this.healthy === 1) this.nextRecovery = now + 15_000;
        return;
      }

      // Verify sustained poor throughput twice, not a single large or idle
      // request. The first active check also warms up a new outbound.
      if (!passive && (now < this.nextUpload || (!busy && !this.suspect && this.nextUpload !== 0))) return;
      if (passive) this.passiveCooldown = now + 60_000;
      const speed = await this.io.upload(current);
      if (speed >= SLOW) {
        this.suspect = undefined;
        this.nextUpload = now + VERIFY_INTERVAL;
      } else if (!this.suspect && !passive) {
        this.suspect = target;
        this.nextUpload = now + RETRY;
      } else {
        this.suspect = undefined;
        this.nextUpload = now + 60_000;
        await this.verifyAlternative(now, speed);
      }
    } finally {
      this.checking = false;
    }
  }

  private async verifyAlternative(now: number, current: number) {
    const alternate = this.udp ? this.pair.primary : this.pair.backup;
    const measured = await this.io.upload(alternate);
    if (measured >= Math.max(SLOW, current * 2)) await this.switchTo(!this.udp, now);
    else this.nextPing = now + 30_000;
  }
}
