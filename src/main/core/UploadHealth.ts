export interface Connection {
  id: string;
  chains: string[];
  metadata: { network: string; destinationPort: string | number };
  upload: number;
  download: number;
  start: string;
}

interface Sample {
  path: string;
  since: number;
  time: number;
  sent: number;
  received: number;
  reverseBytes: number;
  bytes: number;
  activeMs: number;
}

const KIB = 1024;
const MAX_GAP_MS = 5500;
const WINDOW_MS = 30_000;
const MIN_BYTES = 384 * KIB;
const SLOW_BPS = 64 * KIB;

export function isHttpsCandidate(c: Connection): boolean {
  return !!c?.id && c.metadata?.network === 'tcp' && String(c.metadata.destinationPort) === '443' &&
    Array.isArray(c.chains) && Number.isSafeInteger(c.upload) && Number.isSafeInteger(c.download) &&
    c.upload >= 0 && c.download >= 0;
}

// A slow server response or a long, mostly idle WebSocket is not a slow upload.
// Use counter deltas on the same live socket, never age or lifetime averages.
export class UploadHealth {
  private samples = new Map<string, Sample>();

  observe(connections: Connection[], paths: ReadonlySet<string>, now = performance.now()): Map<string, number> {
    const next = new Map<string, Sample>();
    const rates = new Map<string, number>();
    for (const c of connections) {
      if (!isHttpsCandidate(c) || next.has(c.id)) continue;
      const path = c.chains.find(tag => paths.has(tag));
      if (!path) continue;
      const last = this.samples.get(c.id);
      const sample = { path, since: now, time: now, sent: c.upload, received: c.download, reverseBytes: 0, bytes: 0, activeMs: 0 };
      next.set(c.id, sample);
      if (!last || last.path !== path) continue;
      const dt = now - last.time;
      const up = c.upload - last.sent;
      const down = c.download - last.received;
      // Reset after sleep, a counter reset, substantial reverse traffic or a fast burst.
      if (dt <= 0 || dt > MAX_GAP_MS || up < 0 || down < 0 || last.reverseBytes + down > 8192 ||
          up > 4 * SLOW_BPS * dt / 1000) continue;
      const elapsed = now - last.since;
      const bytes = last.bytes + up;
      const activeMs = last.activeMs + (up >= KIB ? dt : 0);
      if (elapsed < WINDOW_MS) {
        Object.assign(sample, { since: last.since, bytes, activeMs, reverseBytes: last.reverseBytes + down });
        continue;
      }
      const rate = bytes * 1000 / elapsed;
      if (bytes >= MIN_BYTES && activeMs >= elapsed * 0.75 && rate < SLOW_BPS) {
        rates.set(path, Math.min(rates.get(path) ?? Infinity, rate));
      }
    }
    this.samples = next;
    return rates;
  }
}

export function fasterUpload(primary: number, backup: number): boolean {
  return Number.isFinite(primary) && primary > 0 && primary < SLOW_BPS &&
    Number.isFinite(backup) && backup >= Math.max(SLOW_BPS, primary * 2);
}
