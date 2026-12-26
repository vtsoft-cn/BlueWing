import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { finished } from 'node:stream/promises';
import type { LogEntry, RecordingState } from '../../types';

/** One explicitly requested local recording, scoped to this app session.
 * Do not block network work on a stalled drive or silently drop messages. */
export class OriginalRecording {
  private output?: fs.WriteStream;
  private complete?: Promise<void>;
  private size = 0;
  private state: RecordingState = { status: 'idle' };

  constructor(private publish: (state: RecordingState) => void, private limit = 64 * 1024 * 1024) {}

  snapshot() { return this.state; }

  private update(state: RecordingState) {
    this.state = state;
    try { this.publish(state); } catch { /* Closing a window cannot break logging. */ }
  }

  async start(directory: string) {
    if (this.output) return this.state;
    const file = path.join(directory, 'BlueWing-' + new Date().toISOString().replace(/[:.]/g, '-') +
      '-' + randomUUID().slice(0, 8) + '.log');
    const out = fs.createWriteStream(file, { flags:'wx', mode:0o600 });
    this.output = out;
    this.size = 0;
    this.complete = finished(out, { cleanup:true }).catch(() => {
      if (this.output === out) this.update({ status:'failed', file:this.state.status === 'recording' ? file : undefined });
    }).finally(() => { if (this.output === out) this.output = undefined; });
    try {
      await once(out, 'open');
      if (this.output === out && !out.writableEnded) this.update({status:'recording', file});
    } catch { await this.complete; }
    return this.state;
  }

  write(entry: LogEntry) {
    const out = this.output;
    if (!out || out.writableEnded || out.destroyed || this.state.status !== 'recording') return;
    const line = '[' + entry.timestamp + '] [' + entry.source.toUpperCase() + '] [' +
      entry.level.toUpperCase() + '] ' + entry.message + '\n';
    this.size += Buffer.byteLength(line);
    if (this.size > this.limit || out.writableLength > 2 * 1024 * 1024) {
      void this.stop(this.size > this.limit ? 'limit' : 'slow');
    } else out.write(line);
  }

  async stop(reason: 'stopped' | 'limit' | 'slow' = 'stopped') {
    const out = this.output;
    if (out && !out.writableEnded) {
      const file = this.state.file;
      out.end();
      await this.complete;
      if (!this.output && this.state.status === 'recording') this.update({status:reason, file});
    } else await this.complete;
    return this.state;
  }
}
