import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { finished, runningWebsite, websiteFailures, websiteModes, websiteStages,
  type WebsiteInput, type WebsiteMode, type WebsiteRun, type WebsiteSample } from '../../types/website';
import { WebsiteError, websitePlan, type WebsiteContext } from './WebsitePlan';

type Job = {
  run: WebsiteRun;
  stop: AbortController;
  idle: Partial<Record<WebsiteMode, number>>;
  expiry?: NodeJS.Timeout;
};
const lifetime = 10 * 60_000;

// Whitelist the worker protocol. A malformed line or native error must never
// return a partial core log or a copy of the configuration to the caller.
function sample(line: string, names: Map<string, string>): WebsiteSample {
  const s = JSON.parse(line);
  if (!websiteStages.includes(s.stage) || (s.failure && !websiteFailures.includes(s.failure))) throw Error();
  const next: WebsiteSample = { stage: s.stage, failure: s.failure };
  for (const key of ['dns','connect','tls','wait','idleMs','reuseMs','status','reuseStatus'] as const) {
    if (s[key] === undefined) continue;
    if (!Number.isSafeInteger(s[key]) || s[key] < 0 ||
        (key.toLowerCase().endsWith('status') && (s[key] < 200 || s[key] > 599))) throw Error();
    next[key] = s[key];
  }
  if (s.outbound) {
    next.direct = s.outbound === 'direct' || s.outbound === 'site-direct';
    next.outlet = next.direct ? '本机直连' : names.get(s.outbound) ?? '独立连接';
    if (!next.direct && typeof s.protocol === 'string' && /^[a-z0-9-]{1,24}$/.test(s.protocol))
      next.protocol = s.protocol.toUpperCase();
  }
  if (next.stage === 'done' && !next.status) throw Error();
  return next;
}

function probe(binary: string, payload: string, mode: WebsiteMode, job: Job, names: Map<string, string>) {
  const { run, stop } = job;
  const child = spawn(binary, ['tools', 'website'], {
    windowsHide: true, stdio: ['pipe','pipe','ignore'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot,
      USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP, TMP: process.env.TMP,
      ENABLE_DEPRECATED_LEGACY_DNS_ADDRESS_FILTER: 'true', ENABLE_DEPRECATED_MISSING_DOMAIN_RESOLVER: 'true' },
  });
  const kill = () => child.kill('SIGKILL');
  const end = (failure: WebsiteSample['failure']) => {
    if (!finished(run[mode])) run[mode] = { ...run[mode], failure };
  };
  // The outer deadline also covers a stuck core startup or a broken transport
  // that ignores SetDeadline. The child has no GUI, inherited socket or shell.
  const timeout = () => { end('timeout'); kill(); };
  let timer = setTimeout(timeout, 22_000);
  stop.signal.addEventListener('abort', kill, { once: true });
  const lines = createInterface({input: child.stdout, crlfDelay: Infinity});
  const failed = () => { end('core'); kill(); };
  lines.on('line', line => {
    if (finished(run[mode])) return;
    try {
      const data = sample(line, names);
      if (data.stage === 'idle' && !data.failure) {
        job.idle[mode] = performance.now();
        clearTimeout(timer);
        timer = setTimeout(timeout, (run.seconds + 12) * 1000);
      }
      run[mode] = data;
    } catch { failed(); }
  });
  lines.on('error', failed);
  child.on('error', () => end('core'));
  child.once('close', () => {
    clearTimeout(timer);
    stop.signal.removeEventListener('abort', kill);
    lines.close();
    end('core');
  });
  child.stdin.on('error', failed).end(payload);
}

// A test belongs to one desktop window or one authenticated web session.
// Only one pair of workers can run at a time, independent of UI polling.
export class WebsiteTests {
  private jobs = new Map<symbol, Job>();
  private active?: Job;

  start(owner: symbol, input: WebsiteInput, ctx: WebsiteContext): WebsiteRun {
    if (runningWebsite(this.active?.run)) throw new WebsiteError('正在进行另一项网站实测，请稍后再试。');
    const plan = websitePlan(input, ctx);
    this.clear(owner);
    const run: WebsiteRun = { ...plan.input, id: randomUUID(), node: plan.node, startedAt: Date.now(),
      rule: {stage:'prepare'}, global: {stage:'prepare'} };
    const job: Job = { run, idle: {}, stop: new AbortController() };
    this.active = job;
    this.jobs.set(owner, job);
    try {
      for (const mode of websiteModes) probe(ctx.binary, plan[mode], mode, job, plan.names[mode]);
    } catch {
      this.clear(owner);
      throw new WebsiteError('无法启动网站实测，请检查路由核心。');
    }
    job.expiry = setTimeout(() => this.clear(owner), lifetime).unref();
    return structuredClone(run);
  }

  read(owner: symbol, id: string, cancel = false): WebsiteRun {
    const job = this.jobs.get(owner);
    if (!job || job.run.id !== id) throw new WebsiteError('本次实测已结束，请重新测试。');
    if (cancel) {
      for (const mode of websiteModes) if (!finished(job.run[mode])) job.run[mode].failure = 'cancelled';
      job.stop.abort();
    }
    const run = structuredClone(job.run);
    for (const mode of websiteModes) {
      const start = job.idle[mode];
      if (run[mode].stage === 'idle' && start !== undefined && !finished(run[mode]))
        run[mode].remaining = Math.max(0, Math.ceil(run.seconds - (performance.now() - start) / 1000));
    }
    return run;
  }

  clear(owner: symbol) {
    const job = this.jobs.get(owner);
    if (!job) return;
    this.jobs.delete(owner);
    clearTimeout(job.expiry);
    if (this.active === job) this.active = undefined;
    job.stop.abort();
  }

  dispose() { for (const owner of this.jobs.keys()) this.clear(owner); }
}
