import { randomUUID } from 'node:crypto';
import type { ProxyNode, RouteRule, Subscription, SubscriptionOutcome, SubscriptionReview, SubscriptionView } from '../../types';
import type { Database } from '../db/Database';
import { failureCode, Operation } from '../log/Operation';
import { redactLogMessage } from '../security/DiagnosticRedaction';
import type { SubscriptionFetchResult } from './SubscriptionFetcher';
import { UniversalSubscriptionParser } from './UniversalSubscriptionParser';
import { refreshedNodes } from './Profiles';
import { nodeBindings } from './NodeRemoval';

type Store = Pick<Database, 'getNodes' | 'getSubscriptions' | 'getActiveNodeId' | 'getSettings' | 'getRules' | 'liveRouting' | 'saveSubscriptions' | 'commitSubscription'>;
interface Source {
  db(): Store;
  running(): boolean;
  fetch(url: string, step: (message: string) => void): Promise<SubscriptionFetchResult>;
  trace(): Operation;
  changed(): void;
  applied(previous: string): void;
}
interface Candidate {
  parsed: ProxyNode[];
  usage?: Subscription['userInfo'];
  url: string;
  review: SubscriptionReview;
  timer: NodeJS.Timeout;
}

/** No matching by hostname or display name. Recompute from the latest local
 * state on acceptance so a simultaneous edit or speed test is never lost. */
export function planRefresh(group: string, parsed: ProxyNode[], all: ProxyNode[], rules: RouteRule[],
  activeId: string, preserve = true, liveRules: RouteRule[] = []) {
  const previous = all.filter(n => n.groupId === group);
  const other = all.filter(n => n.groupId !== group);
  const nodes = refreshedNodes(previous, parsed, group, other, preserve);
  const retained = new Map(nodes.map(n => [n.id, n]));
  const removed = previous.filter(n => !retained.has(n.id));
  const refs = nodeBindings(all.filter(n => n.groupId !== group || retained.has(n.id)), rules, liveRules);
  const blockedIds = removed.filter(n => refs.has(n.id)).map(n => n.id);
  const matched = previous.filter(n => retained.has(n.id));
  const byId = new Map(previous.map(n => [n.id,n]));
  // Endpoint equality is only an explanation for the preview. It must
  // never grant a new tenant a previous account's settings or rule IDs.
  const endpoint = (n: ProxyNode) => n.type + '|' + n.server.toLowerCase() + '|' + n.port;
  const newEndpoints = new Set(nodes.filter(n => !byId.has(n.id)).map(endpoint));
  const changes = nodes.filter(n => byId.get(n.id)?.name !== n.name).slice(0, 50)
    .map(({id,name,type,server,port}) => ({id:byId.has(id) ? id : undefined, name,type,server,port}));
  const review: Omit<SubscriptionReview,'token'> = {
    added: nodes.length - matched.length, retained: matched.length, removed: removed.length,
    renamed: matched.filter(n => retained.get(n.id)!.name !== n.name).length,
    favorites: matched.filter(n => n.starred).length,
    paired: matched.filter(n => n.protocolFallbackId && n.protocolFallbackId === retained.get(n.id)!.protocolFallbackId).length,
    multiplex: matched.filter(n => n.smuxMode).length,
    protectedIds: matched.filter(n => n.starred || n.protocolFallbackId || n.smuxMode).map(n => n.id),
    removedIds: removed.map(n => n.id), blockedIds, binding: refs.get(blockedIds[0]),
    replacedIds: removed.filter(n => newEndpoints.has(endpoint(n))).map(n => n.id), changes,
    activeRemoved: removed.some(n => n.id === activeId),
  };
  return { nodes, review };
}

export class SubscriptionRefresh {
  private reviews = new Map<string, Candidate>();
  private failedAttempts = new Map<string, string>();
  private flights = new Map<string, { url: string; preview: boolean; promise: Promise<SubscriptionOutcome> }>();

  constructor(private source: Source) {}

  list(): SubscriptionView[] {
    return this.source.db().getSubscriptions().map(s => {
      const staged = this.reviews.get(s.id);
      if (staged?.url === s.url) return { ...s, review: staged.review };
      if (this.flights.get(s.id)?.url === s.url) return { ...s, status: 'updating' };
      const failureAttempt = this.failedAttempts.get(s.id);
      if (s.status === 'error' && failureAttempt) return { ...s, failureAttempt };
      return s;
    });
  }

  invalidate(id: string) {
    this.failedAttempts.delete(id);
    const staged = this.reviews.get(id);
    if (staged) clearTimeout(staged.timer);
    this.reviews.delete(id);
    this.flights.delete(id);
  }

  reset() {
    for (const id of this.reviews.keys()) this.invalidate(id);
    this.flights.clear();
    this.failedAttempts.clear();
  }

  update(id: string, preview = false): Promise<SubscriptionOutcome> {
    const sub = this.source.db().getSubscriptions().find(s => s.id === id);
    if (!sub?.url || sub.credentialsUnavailable) return Promise.resolve(false);
    const staged = this.reviews.get(id);
    if (staged?.url === sub.url) {
      // Re-open the candidate against today's bindings, without another
      // download. A previously blocked removal may have been unbound.
      this.recheck(id, staged);
      return Promise.resolve('review');
    }
    const current = this.flights.get(id);
    if (current?.url === sub.url) {
      current.preview ||= preview;
      return current.promise;
    }
    this.invalidate(id);
    const task = { url: sub.url, preview, promise: Promise.resolve<SubscriptionOutcome>(false) };
    this.flights.set(id, task);
    task.promise = this.download(sub, () => this.flights.get(id) === task, () => task.preview).finally(() => {
      if (this.flights.get(id) === task) {
        this.flights.delete(id);
        this.source.changed();
      }
    });
    this.source.changed();
    return task.promise;
  }

  private plan(id: string, parsed: ProxyNode[], preserve = true) {
    const db = this.source.db();
    const saved = db.getRules();
    const live = db.liveRouting.sites;
    // A held edit may have removed a rule which still owns an active path.
    const selected = db.getSettings().routingMode === 'direct' ? '' : db.getActiveNodeId();
    return planRefresh(id, parsed, db.getNodes(), saved, selected, preserve, live === saved ? [] : live);
  }

  private recheck(id: string, staged: Candidate) {
    const { nodes, review } = this.plan(id, staged.parsed);
    if (JSON.stringify({ ...review, token: staged.review.token }) !== JSON.stringify(staged.review)) {
      staged.review = { ...review, token: randomUUID() };
      this.source.changed();
      return;
    }
    return nodes;
  }

  private async download(sub: Subscription, current: () => boolean, preview: () => boolean): Promise<SubscriptionOutcome> {
    const trace = this.source.trace();
    const db = this.source.db();
    const latest = () => current() && db.getSubscriptions().find(s => s.id === sub.id && s.url === sub.url);
    trace.step('开始更新 · 订阅=' + sub.name + ' · ID=' + sub.id + ' · 原有节点 ' + sub.nodeCount);
    try {
      const result = await this.source.fetch(sub.url, step => trace.step(step));
      const target = latest();
      if (!target) return false;
      const parsed = UniversalSubscriptionParser.parse(result.content);
      const { nodes, review } = this.plan(sub.id, parsed);
      if (!nodes.length) throw new Error('未能从订阅源解析出有效节点');
      // An omitted counter is unknown. Do not turn a quota-only header into
      // a claim that the entire allowance is still available.
      const usage = result.userInfo;
      trace.step('解析完成 · 新增 ' + review.added + ' · 保留 ' + review.retained + ' · 移除 ' + review.removed);
      // An ordinary refresh takes one click. Only ask before a removal or
      // when the user explicitly wants to review an existing subscription.
      if (review.removed || (preview() && review.retained)) {
        if (this.reviews.size >= 16) throw new Error('请先处理待确认的订阅更新');
        const timer = setTimeout(() => {
          this.invalidate(sub.id);
          this.source.changed();
        }, 15 * 60_000);
        timer.unref();
        this.reviews.set(sub.id, { parsed, usage, url: sub.url, timer, review: { ...review, token: randomUUID() } });
        trace.step('等待确认，原有节点继续使用');
        return 'review';
      }
      this.commit(target, nodes, usage);
      trace.step('订阅更新完成');
      return true;
    } catch (e) {
      const target = latest();
      if (!target) return false;
      const errorMessage = redactLogMessage(e instanceof Error ? e.message : '更新订阅失败');
      db.saveSubscriptions(db.getSubscriptions().map(s => s.id === target.id ? { ...s, status: 'error', errorMessage } : s));
      this.failedAttempts.set(target.id, trace.attempt);
      trace.step('更新失败 · ' + failureCode(e) + ' · ' + errorMessage, 'error');
      return false;
    }
  }

  resolve(id: string, token: string, decision: 'keep' | 'reset' | 'cancel') {
    const staged = this.reviews.get(id);
    const db = this.source.db();
    const sub = db.getSubscriptions().find(s => s.id === id);
    if (!staged || !sub || staged.url !== sub.url || staged.review.token !== token) return 'expired';
    if (decision === 'cancel') {
      this.invalidate(id);
      this.source.changed();
      return 'cancelled';
    }
    if (decision !== 'keep' && decision !== 'reset') return 'expired';
    const nodes = this.recheck(id, staged);
    if (!nodes) return 'changed';
    const review = staged.review;
    if (review.blockedIds.length) return 'bound';
    if (this.source.running() && (review.activeRemoved || (decision === 'reset' && (review.multiplex || review.paired)))) return 'running';
    this.commit(sub, decision === 'keep' ? nodes : this.plan(id, staged.parsed, false).nodes, staged.usage);
    this.invalidate(id);
    this.source.changed();
    return 'applied';
  }

  private commit(sub: Subscription, nodes: ProxyNode[], userInfo?: Subscription['userInfo']) {
    const db = this.source.db();
    const previous = db.getActiveNodeId();
    db.commitSubscription({ ...sub, userInfo, errorMessage: undefined, nodeCount: nodes.length,
      lastUpdate: Date.now(), status: 'success' }, nodes);
    this.source.applied(previous);
  }
}
