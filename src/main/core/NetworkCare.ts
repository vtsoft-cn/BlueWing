import type { CoreState, RuleHealth } from '../../types';
import { proxyConflict, timelineLabels, type ApplyChoice, type DeferredStatus, type NetworkEvent, type NetworkSnapshot,
  type ProxyCheck, type RoutingArea, type TaskImpact } from '../../types/networkCare';
import { atRisk, impact, type Task } from './TaskInspection';

interface CareIO {
  publish(snapshot: NetworkSnapshot): void;
  proxy(port: number): Promise<ProxyCheck>;
  tasks(port: number, transports: Map<string, Task['outlet']>): Promise<Task[]>;
  now(): number;
  detail(message: string, level?: 'debug' | 'info' | 'warn'): string | void;
}

// The timeline only carries a compact overview. The original connection
// descriptions are separate, available by time from the local log viewer.
export class NetworkCare {
  private events: NetworkEvent[] = [];
  private revision = 0;
  private seq = 0;
  private proxy: ProxyCheck = { condition: 'inactive' };
  private pending?: DeferredStatus;
  private ticket?: { token: string; ids: Set<string> };
  private waiting = new Set<string>();
  private seen = new Map<string, Task>();
  private sampled = new Set<string>();
  private health = new Map<string, RuleHealth['reason']>();
  private controller?: number;
  private transports = new Map<string, Task['outlet']>();
  private checking?: Promise<void>;
  private sampling?: Promise<Task[] | undefined>;
  private failures = 0;
  private nextCheck = 0;
  private nextSample = 0;
  private lastSample = 0;
  private nextProgress = 0;
  private generation = 0;
  private proxyRevision = 0;
  private previous?: CoreState;
  private recovery?: NetworkSnapshot['recovery'];
  recovered(status: NetworkSnapshot['recovery']){
    this.recovery=status;
    if(!status||status.retry||status.stage==='protected')return this.changed();
    if(status.stage==='checking'){
      if(status.reason==='manual')return this.changed();
      return this.record('handover');
    }
    this.record(['ready','restored','partial'].includes(status.stage)?'link-ready':'link-failed');
  }

  constructor(private io: CareIO) {}

  private prune() {
    const since = this.io.now() - 2 * 60 * 60_000;
    while (this.events.length > 240 || (this.events.length && this.events[0].at < since)) this.events.shift();
  }
  snapshot(): NetworkSnapshot {
    this.prune();
    return { recovery:this.recovery, proxy: this.proxy, pending: this.pending, events: this.events.slice(), revision: this.revision };
  }
  private changed() {
    this.revision++;
    this.io.publish(this.snapshot());
  }
  record(kind: NetworkEvent['kind'], details: Omit<NetworkEvent, 'kind' | 'seq' | 'at'> = {}) {
    const seq = ++this.seq;
    const logId = this.io.detail('网络事件 #' + seq + ' · ' + timelineLabels[kind] +
      (details.area ? ' · 配置=' + details.area : '') + (details.proxy ? ' · 状态=' + details.proxy : '') +
      (details.localPort ? ' · 端口=' + details.localPort : '') +
      (details.sampledAt !== undefined ? ' · 末次采样=' + new Date(details.sampledAt).toISOString() +
        ' · 长连接=' + details.count : ''), 'info');
    this.events.push({ kind, seq, at: this.io.now(), logId: logId || undefined, ...details });
    this.changed();
  }
  // Mark the instant the user noticed a problem, even when the controller is
  // unresponsive. Never poll, change a pending edit or label this as an outage.
  mark() {
    const now = this.io.now();
    if (this.events.some(e => e.kind === 'bookmark' && e.at <= now && now - e.at < 3000)) return;
    const { checkedAt, condition, localPort } = this.proxy;
    const fresh = (at: number | undefined, age: number) => at !== undefined && at <= now && now - at <= age;
    this.record('bookmark', {
      ...(this.controller && !this.failures && this.lastSample && fresh(this.lastSample, 15_000)
        ? { sampledAt: this.lastSample, count: this.seen.size } : {}),
      ...(fresh(checkedAt, 30_000) ? { proxy: condition, localPort } : {}),
    });
  }
  clear() {
    this.events = [];
    this.changed();
  }

  state(next: CoreState) {
    if (this.previous === next) return;
    this.previous = next;
    if (next !== 'running') {
      if (this.seen.size && this.io.now() - this.lastSample <= 15_000) {
        this.summarize('task-at-stop', [...this.seen.values()]);
      }
      this.generation++;
      this.controller = undefined;
      this.sampling = undefined;
      this.ticket = undefined;
      this.failures = 0;
      this.lastSample = 0;
      this.seen.clear();
      this.sampled.clear();
      this.nextProgress = 0;
      this.health.clear();
      this.expectProxy();
    }
    if (next === 'running' && this.waiting.size) this.ready();
    this.record(next);
  }

  configured(config: Record<string, any>) {
    const api = config.experimental?.clash_api;
    const port = /^127\.0\.0\.1:(\d+)$/.exec(api?.external_controller || '')?.[1];
    this.controller = port && api.secret ? Number(port) : undefined;
    this.transports = new Map();
    for (const route of config.outbounds ?? []) {
      if (route.type === 'hysteria2') this.transports.set(route.tag, 'udp');
      if (route.type === 'vless' && !route.transport) this.transports.set(route.tag, 'tcp');
    }
    this.nextSample = 0;
  }

  routes(list: RuleHealth[]) {
    const next = new Map<string, RuleHealth['reason']>();
    const changes = new Set<RuleHealth['reason']>();
    for (const r of list) {
      next.set(r.ruleId, r.reason);
      if (this.health.get(r.ruleId) !== r.reason) changes.add(r.reason);
    }
    this.health = next;
    for (const kind of changes) {
      const last = this.events.at(-1);
      if (last?.kind !== kind || last.at + 2000 < this.io.now()) this.record(kind);
    }
  }

  expectProxy(port?: number) {
    if (this.proxy.expectedPort === port) return;
    this.proxyRevision++;
    this.checking = undefined;
    this.proxy = port ? { condition: 'checking', expectedPort: port } : { condition: 'inactive' };
    this.nextCheck = 0;
    this.changed();
  }

  async checkProxy() {
    if (this.checking) return this.checking;
    const expectedPort = this.proxy.expectedPort;
    if (!expectedPort) return;
    const rev = this.proxyRevision;
    this.checking = this.io.proxy(expectedPort).catch((error): ProxyCheck => {
      if (rev === this.proxyRevision) this.io.detail('读取系统代理失败 · ' + String(error), 'warn');
      return { condition: 'unknown', expectedPort };
    })
      .then(result => {
        if (rev !== this.proxyRevision) return;
        const old = this.proxy;
        this.proxy = { ...result, expectedPort, checkedAt: this.io.now() };
        this.nextCheck = this.io.now() + 20_000;
        if (old.condition === result.condition && old.localPort === result.localPort) this.changed();
        else if (proxyConflict(result.condition)) this.record('proxy-conflict', { proxy: result.condition, localPort: result.localPort });
        else if (result.condition === 'unknown') this.record('proxy-unknown');
        else if (proxyConflict(old.condition) || old.condition === 'unknown') this.record('proxy-restored');
        else this.changed();
      }).finally(() => { if (rev === this.proxyRevision) this.checking = undefined; });
    return this.checking;
  }

  tick() {
    const now = this.io.now();
    if (this.proxy.expectedPort && now >= this.nextCheck) void this.checkProxy();
    if (this.controller && now >= this.nextSample) void this.sample();
    if (this.events.length && this.events[0].at < now - 2 * 60 * 60_000) this.changed();
  }

  private sample() {
    if (this.sampling) return this.sampling;
    if (!this.controller) return Promise.resolve(undefined);
    const epoch = this.generation;
    this.sampling = this.io.tasks(this.controller, this.transports).catch(error => {
      if (epoch === this.generation) this.io.detail('本地连接采样失败 · 端口 ' + this.controller + ' · ' + String(error), 'warn');
      return undefined;
    }).then(tasks => {
      if (epoch !== this.generation) return;
      const now = this.io.now();
      this.nextSample = now + (this.waiting.size ? 3000 : 10_000);
      if (tasks === undefined) {
        if (++this.failures === 2) this.record('control-offline');
        if (this.waiting.size && this.pending && this.pending.phase !== 'unknown') {
          this.pending = { ...this.pending, phase: 'unknown' };
          this.changed();
        }
        return;
      }
      if (this.failures >= 2) this.record('control-online');
      this.failures = 0;
      const live = new Set(tasks.map(t => t.id));
      const current = new Map(atRisk(tasks, now).map(t => [t.id, t]));
      for (const t of tasks) if (!this.sampled.has(t.id) && !current.has(t.id)) this.io.detail('观察到 TCP 连接 · ' + t.detail);
      // A long-lived socket can outlast the original event by hours. Keep
      // cumulative byte counts available without recording each polling cycle.
      if (now >= this.nextProgress) {
        for (const t of current.values()) if (this.seen.has(t.id)) {
          this.io.detail('长连接采样 · 已持续 ' + (now - t.start) + ' ms · ' + t.detail);
        }
        this.nextProgress = now + 60_000;
      }
      this.sampled = live;
      if (this.waiting.size && this.pending) {
        for (const id of this.waiting) if (!live.has(id)) this.waiting.delete(id);
        if (!this.waiting.size) this.ready();
        else if (this.pending.remaining !== this.waiting.size || this.pending.phase === 'unknown') {
          this.pending = { ...this.pending, phase: 'waiting', remaining: this.waiting.size };
          this.changed();
        }
      }
      this.summarize('task-ended', [...this.seen.values()].filter(t => !live.has(t.id)));
      this.lastSample = now;
      this.summarize('task-seen', [...current.values()].filter(t => !this.seen.has(t.id)));
      this.seen = current;
      return tasks;
    }).finally(() => { if (epoch === this.generation) this.sampling = undefined; });
    return this.sampling;
  }

  private summarize(kind: 'task-ended' | 'task-seen' | 'task-at-stop', tasks: Task[]) {
    const byApp = new Map<string, { app: string; outlet: Task['outlet']; count: number; elapsed: number; logId?: string }>();
    for (const { app, outlet, detail, start } of tasks) {
      const elapsed = Math.max(0, this.lastSample - start);
      const id = this.io.detail(timelineLabels[kind] + ' · 末次采样=' + new Date(this.lastSample).toISOString() +
        ' · 已持续 ' + elapsed + ' ms · ' + detail, 'info');
      const key = app + ':' + outlet;
      const group = byApp.get(key) ?? { app, outlet, count: 0, elapsed, logId: id || undefined };
      group.count++;
      group.elapsed = Math.max(group.elapsed, elapsed);
      byApp.set(key, group);
    }
    for (const entry of byApp.values()) this.events.push({ ...entry, kind, seq: ++this.seq, at: this.io.now() });
    if (byApp.size) this.changed();
  }

  async recordingStarted() {
    const tasks = await this.sample();
    if (tasks) {
      this.io.detail('录制开始时共有 ' + tasks.length + ' 条 TCP 连接', 'info');
      for (const t of tasks) this.io.detail('录制起点 · ' + t.detail);
    } else this.io.detail('录制开始时无法读取连接列表，控制端口=' + (this.controller ?? '未开启'), 'warn');
  }

  async inspect(issueTicket = true): Promise<TaskImpact> {
    const epoch = this.generation;
    const list = await this.sample();
    const now = this.io.now();
    const tasks = list && epoch === this.generation ? atRisk(list, now) : undefined;
    const result = impact(tasks, this.pending?.areas ?? [], now);
    this.io.detail('保存前检查 · ' + (tasks ? '需保护 ' + tasks.length + ' 条 TCP 连接' : '无法读取连接') +
      ' · 待应用=' + (result.pending.join(',') || '无'), 'info');
    if (issueTicket) this.ticket = { token: result.ticket, ids: new Set(tasks?.map(t => t.id)) };
    return result;
  }

  defer(areas: RoutingArea[], choice: ApplyChoice) {
    // Additional edits join the same hold. In particular a newly opened
    // connection must not replace the ones the user chose to wait for.
    if (choice.when === 'continue' && this.pending) {
      this.pending = { ...this.pending, areas };
      this.io.detail('继续暂存 · ' + areas.join(',') + ' · ' + this.pending.phase +
        ' · 剩余原连接=' + this.waiting.size, 'info');
      this.changed();
      return;
    }
    const ids = choice.when === 'remind' && choice.ticket === this.ticket?.token ? this.ticket?.ids : undefined;
    this.ticket = undefined;
    this.waiting = ids || new Set();
    this.pending = { areas, phase: this.waiting.size ? 'waiting' : 'next', remaining: this.waiting.size };
    this.io.detail('保存待应用配置 · ' + areas.join(',') + ' · ' + this.pending.phase +
      ' · 等待连接 ID=' + [...this.waiting].join(','), 'info');
    this.nextSample = 0;
    this.record('deferred', { area: areas.at(-1) });
  }
  private ready() {
    this.waiting.clear();
    this.io.detail('所选连接已结束，等待手动确认，不自动重载', 'info');
    if (this.pending) this.pending = { ...this.pending, phase: 'ready', remaining: 0 };
    this.record('ready');
  }
  finish(kind?: 'applied' | 'discarded' | 'reset') {
    this.waiting.clear();
    this.ticket = undefined;
    if (!this.pending) return;
    this.pending = undefined;
    if (kind) this.record(kind);
    else this.changed();
  }
}
