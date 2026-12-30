import { spawn, execFile, type ChildProcess, type ExecFileException } from 'node:child_process';
import { createConnection, createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { RequestError } from './storage';
import { redactVpnFailure } from '../../main/security/DiagnosticRedaction';
import type { Event, TrafficBatch, TrafficSample } from '../contract';

const env = () => ({
  HOME: process.env.HOME, PATH: '/usr/bin:/bin', LANG: 'C.UTF-8',
  ENABLE_DEPRECATED_LEGACY_DNS_ADDRESS_FILTER: 'true',
  ENABLE_DEPRECATED_MISSING_DOMAIN_RESOLVER: 'true',
});

export async function freePort(port: number) {
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new RequestError('本机端口 ' + port + ' 无法绑定，请检查端口占用。', 409)));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve()));
  });
}

function ready(port: number) {
  return new Promise<boolean>(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port, timeout: 240 });
    const done = (ok = false) => { socket.destroy(); resolve(ok); };
    socket.once('connect', () => socket.write(Buffer.from([5, 1, 0])));
    socket.once('data', bytes => done(bytes[0] === 5 && bytes[1] === 0));
    socket.once('timeout', () => done());
    socket.once('error', () => done());
    socket.once('close', () => done());
  });
}

type Logger = (message: string, level?: Event['level']) => void;

// The exit code alone cannot distinguish a missing core feature from a bad
// rule. Preserve the core's diagnostic, never the configuration on stdin.
export function coreCheckFailure(error: ExecFileException, stdout: string, stderr: string): string {
  if (error.code === 'ENOENT' || error.code === 'EACCES') {
    return error.code + ' · 无法运行代理核心，请检查安装包和执行权限。';
  }
  const output = stripVTControlCharacters(stderr).trim() || stripVTControlCharacters(stdout).trim();
  const detail = output && redactVpnFailure(output).slice(-8192);
  if (error.killed && error.signal === 'SIGKILL') {
    return ['sing-box check 超时（10 秒）', detail].filter(Boolean).join('\n');
  }
  return detail || 'sing-box check 退出（' + (error.signal || error.code || '未知状态') + '）';
}

export class ProxyCore {
  private process?: ChildProcess;
  private readonly ruleCounts = new Map<string,number>();
  private closed?: Promise<void>;
  private samples: TrafficSample[] = [];
  startedAt: number | null = null;

  constructor(private binary: string, private cwd: string, private log: Logger, private unexpectedStop: () => void) {}

  get pid() { return this.process?.pid; }

  traffic(since: number): TrafficBatch {
    return { startedAt: this.startedAt, samples: this.startedAt ? this.samples.filter(([time]) => time > since) : [] };
  }

  // The core consumes the configuration from a pipe, never a public file or argv.
  async check(config: string) {
    await new Promise<void>((resolve, reject) => {
      const check = execFile(this.binary, ['check', '-c', 'stdin'], {
        timeout: 10_000, killSignal: 'SIGKILL', cwd: this.cwd, env: env(),
      }, (error, stdout, stderr) => {
        if (!error) return resolve();
        const reason = coreCheckFailure(error, stdout, stderr);
        this.log(reason, 'error');
        reject(new RequestError(reason, 422));
      });
      check.stdin!.on('error', () => {}).end(config);
    });
  }

  async start(config: string, port: number) {
    await freePort(port);
    const child = spawn('/usr/bin/setpriv', ['--pdeathsig', 'TERM', '--', this.binary, 'run', '-c', 'stdin'],
      { cwd: this.cwd, env: { ...env(), BLUEWING_TRAFFIC_FD: '3', BLUEWING_POLICY_FD: '4' },
        stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] });
    this.process = child;
    this.ruleCounts.clear();
    const policies = child.stdio[4];
    if (policies instanceof Readable) {
      const updates = createInterface({ input:policies, crlfDelay:Infinity });
      updates.on('error', () => { updates.close(); this.log('企业分流状态通道已关闭', 'warn'); });
      updates.on('line', line => {
        if (this.process !== child) return;
        const match = /^(corp-(?:route|guard|dns)-[a-f0-9-]{36}) (\d+)$/.exec(line);
        if (match) this.ruleCounts.set(match[1],Number(match[2]));
      });
    }
    this.samples = [];
    const origin = Date.now();
    // A separate pipe keeps core log lines out of the chart. The child reports
    // monotonic time and byte totals, including transfers between browser polls.
    const counters = child.stdio[3];
    if (counters instanceof Readable) {
      const lines = createInterface({ input: counters, crlfDelay: Infinity });
      lines.on('error', () => { lines.close(); this.log('流量统计管道已关闭', 'warn'); });
      lines.on('line', line => {
        if (this.process !== child) return;
        const match = /^\[(\d{1,15}),(\d{1,16}),(\d{1,16})\]$/.exec(line);
        if (!match) return;
        const [elapsed, up, down] = match.slice(1).map(Number);
        if (![elapsed, up, down].every(Number.isSafeInteger)) return;
        this.samples.push([origin + elapsed, up, down]);
        if (this.samples.length > 302) this.samples.shift();
      });
    }
    child.stdin.on('error', () => {}).end(config);
    this.closed = new Promise<void>(resolve => {
      child.once('error', () => this.log('无法启动核心，请检查 util-linux 和文件权限。', 'error'));
      child.once('close', (code, signal) => {
        if (this.process === child) {
          this.process = undefined;
          this.startedAt = null;
          this.samples = [];
          this.log('代理进程已退出（' + (signal || code) + '）', 'error');
          this.unexpectedStop();
        }
        resolve();
      });
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      let pending = '';
      stream.on('data', chunk => {
        const lines = (pending + chunk).split('\n');
        pending = lines.pop()!.slice(-1024);
        for (const line of lines) {
          const message = stripVTControlCharacters(line).trim().slice(0, 768);
          if (message) this.log(message, /FATAL|ERROR/.test(message) ? 'error' : /WARN/.test(message) ? 'warn' : 'info');
        }
      });
    }
    for (let i = 0; i < 60 && this.process === child; i++) {
      await delay(80);
      if (await ready(port) && this.process === child) {
        this.startedAt = Date.now();
        this.log('代理已启动，监听 127.0.0.1:' + port);
        return;
      }
    }
    await this.stop();
    throw new RequestError('代理核心未正常启动，请查看运行日志。', 409);
  }

  async released(id: string) {
    const tags = ['route','guard','dns'].map(kind=>'corp-'+kind+'-'+id);
    const deadline = performance.now() + 2500;
    while (this.process && tags.some(tag=>this.ruleCounts.get(tag) !== 0)) {
      if (performance.now() >= deadline) return false;
      await delay(25);
    }
    return true;
  }

  async stop() {
    const child = this.process;
    if (!child) return;
    this.process = undefined;
    this.startedAt = null;
    this.samples = [];
    const force = setTimeout(() => child.kill('SIGKILL'), 3500);
    child.kill('SIGTERM');
    await this.closed;
    clearTimeout(force);
    this.log('代理已停止');
  }
}
