import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { gnomeHelper, systemProxyAvailable } from './Desktop';
import type { ProxyCheck } from '../../types/networkCare';

type Reply = boolean | ProxyCheck;

// SystemProxy.exclusive serializes the requests. A single pipe remains open for
// the lifetime of the Electron main process, including core restarts.
export class GnomeProxy {
  private child?: ChildProcessWithoutNullStreams;
  private reply?: (result: Reply) => void;

  constructor(private directory: string) {}

  private launch() {
    const child = spawn('/usr/bin/python3', ['-I', gnomeHelper(), this.directory], {stdio:'pipe'});
    this.child = child;
    const closed = () => {
      if (this.child !== child) return;
      this.child = undefined;
      this.reply?.(false);
    };
    child.once('error', closed);
    child.once('close', closed);
    child.stdin.on('error', closed);
    child.stderr.on('data', bytes => console.warn('[GNOME]', String(bytes).trim()));
    createInterface({ input: child.stdout }).on('line', line => {
      if (this.child !== child) return;
      try { this.reply?.(JSON.parse(line)); } catch { this.reply?.(false); }
    });
    return child;
  }

  request(action: string, args: Record<string, unknown> = {}): Promise<Reply> {
    if (!systemProxyAvailable()) return Promise.resolve(action === 'restore' || action === 'recover');
    if (this.reply) return Promise.resolve(false);
    const child = this.child || this.launch();
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.reply?.(false);
        child.stdin.end();
        child.kill();
      }, 5000);
      this.reply = value => {
        clearTimeout(timer);
        this.reply = undefined;
        resolve(value);
      };
      child.stdin.write(JSON.stringify({action, ...args}) + '\n');
    });
  }

  close() { this.child?.stdin.end(); }
}
