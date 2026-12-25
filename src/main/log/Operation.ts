import { randomBytes } from 'node:crypto';
import type { LogEntry } from '../../types';

export type OperationSink = (level: LogEntry['level'], message: string) => void;
export type OperationArea = '代理' | '企业VPN' | '出口切换' | '订阅' | '分流' | '导入' | '系统恢复';

/** An attempt is random, unrelated to usernames, server addresses and session tokens.
 * Deltas are measured with a monotonic clock, also when the machine clock is changed. */
export class Operation {
  readonly attempt = randomBytes(6).toString('hex');
  private index = 0;
  private readonly started = performance.now();
  private last = this.started;

  constructor(private area: OperationArea, private sink?: OperationSink) {}

  step(message: string, level: LogEntry['level'] = 'info') {
    const now = performance.now();
    const stamp = { attempt: this.attempt, step: ++this.index, elapsedMs: Math.round(now-this.started),
      deltaMs: Math.round(now-this.last) };
    this.last = now;
    const prefix = `[${this.area} #${stamp.attempt} · ${stamp.step} · +${stamp.deltaMs}ms / ${stamp.elapsedMs}ms]`;
    if (this.sink) {
      try { this.sink(level, prefix + ' ' + message); } catch { /* A logging failure must not interrupt a tunnel. */ }
    }
    return stamp;
  }
}

export function failureCode(error: unknown) {
  const value = error as { code?: unknown; message?: unknown } | null;
  const code = value?.code || value?.message || error;
  return typeof code === 'string' && /^[A-Z][A-Z_0-9]{2,64}$/.test(code) ? code : 'UNKNOWN_ERROR';
}
