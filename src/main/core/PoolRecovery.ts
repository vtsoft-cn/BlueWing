import { protocolPairs } from './ProtocolPair';
import { ProtocolMonitor } from './ProtocolMonitor';
import http from 'node:http';
import { SpeedTestRunner } from '../net/SpeedTestRunner';
import { Connection, fasterUpload, isHttpsCandidate, UploadHealth } from './UploadHealth';
import type { RuleHealth } from '../../types';

interface Group {
  selector: string;
  fresh: string;
  backup?: string;
  current: string;
  nextCheck: number;
  checking?: boolean;
}

// Count separate stalled TLS handshakes, never a slow response after any
// server bytes were received. Keep only opaque IDs, not destinations or paths.
export class PoolStalls {
  private last = new Map<string, { id: string; time: number }>();

  observe(connections: Connection[], pools: ReadonlySet<string>, now = Date.now()): Set<string> {
    const stalled = new Set<string>();
    for (const [pool, hit] of this.last) {
      if (now - hit.time > 60_000 || !pools.has(pool)) this.last.delete(pool);
    }
    for (const conn of connections) {
      if (!isHttpsCandidate(conn) || conn.upload === 0 || conn.upload > 8192 || conn.download !== 0) continue;
      const age = now - Date.parse(conn.start);
      if (!(age >= 7000 && age <= 30000)) continue;
      const pool = conn.chains.find(tag => pools.has(tag));
      if (!pool) continue;
      const prior = this.last.get(pool);
      if (!prior) this.last.set(pool, { id: conn.id, time: now });
      else if (prior.id !== conn.id) stalled.add(pool);
    }
    return stalled;
  }
}

// Select only generated private groups. Never change the global proxy, kill
// existing sockets, retry application requests, or route a request directly.
export function watchIndependentPools(
  config: Record<string, any>,
  onRecovery: (selector: string, reason: RuleHealth['reason'], path: RuleHealth['path'], backupId?: string) => void,
  trace?: (message: string, level?: 'debug' | 'info' | 'warn') => void,
): (() => void) | undefined {
  const api = config.experimental?.clash_api;
  const match = /^127\.0\.0\.1:(\d+)$/.exec(api?.external_controller || '');
  if (!match || !api.secret) return;
  const port = Number(match[1]);
  const groups = new Map<string, Group>();
  const testPort = config.inbounds?.find((i: any) =>
    i.tag === 'speedtest-in' && i.type === 'mixed' && i.listen === '127.0.0.1')?.listen_port;
  const tests = config.outbounds?.find((o: any) => o.tag === 'speedtest-selector' && o.type === 'selector');
  const pairs = protocolPairs(config);
  const managed = new Set(pairs.flatMap(p => [...p.selectors.keys()]));
  for (const group of config.outbounds ?? []) {
    if (managed.has(group.tag)) continue;
    const index = /^rule-path-(\d+)$/.exec(group.tag)?.[1];
    if (!index || group.type !== 'selector' || group.interrupt_exist_connections !== false) continue;
    const pool = 'rule-pool-' + index, fresh = 'rule-fresh-' + index;
    if (group.default === pool && group.outbounds?.[0] === pool && group.outbounds?.[1] === fresh) {
      const candidate = group.outbounds[2];
      const backup = Number.isInteger(testPort) && candidate?.startsWith('node-') &&
        tests?.outbounds?.includes(candidate) ? candidate : undefined;
      groups.set(pool, { selector: group.tag, fresh, current: pool, backup, nextCheck: 0 });
    }
  }
  if (!groups.size && !pairs.length) return;

  const controller = new AbortController();
  const { signal } = controller;
  const stalls = new PoolStalls();
  const backupStalls = new PoolStalls();
  const uploads = new UploadHealth();
  const errorDetail = (step: string, error: unknown) => {
    if (!signal.aborted) trace?.(step + ' · 控制端口=' + port + ' · ' + String(error), 'warn');
  };
  const request = <T = unknown>(path: string, name?: string, probe = false): Promise<T> => new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port, path, signal, timeout: probe ? 7000 : 1500, method: name ? 'PUT' : 'GET',
      headers: { Authorization: 'Bearer ' + api.secret, 'Content-Type': 'application/json' },
    }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200 && res.statusCode !== 204) {
        res.resume();
        // A failed outbound delay test returns 503/504. A controller error
        // (auth, missing tag, etc.) must never cause a path change.
        if (probe && [503, 504].includes(res.statusCode ?? 0)) {
          trace?.('探测失败 · ' + path + ' · HTTP ' + res.statusCode, 'warn');
          resolve({ delay: 0 } as T);
        } else reject(new Error('Local controller ' + path + ' HTTP ' + res.statusCode));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 4 * 1024 * 1024) res.destroy(new Error('Connection list too large'));
      });
      res.on('end', () => {
        try { resolve(name ? undefined as T : JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Local controller timeout ' + path)));
    req.end(name ? JSON.stringify({ name }) : undefined);
  });
  const monitors = pairs.map(pair => new ProtocolMonitor(pair, {
    trace,
    async alive(tag) {
      const url = encodeURIComponent('https://speed.cloudflare.com/cdn-cgi/trace');
      const { delay } = await request<{ delay: number }>('/proxies/' + encodeURIComponent(tag) +
        '/delay?timeout=5000&url=' + url, undefined, true);
      trace?.('线路探测 · ' + tag + ' · ' + decodeURIComponent(url) + ' · 延迟 ' + delay + ' ms · 超时 5000 ms');
      return delay > 0;
    },
    upload: tag => SpeedTestRunner.checkUploadTag(tag, port, testPort, signal),
    async select(selector, name) {
      await request('/proxies/' + encodeURIComponent(selector), name);
      trace?.('选择器已同步 · ' + selector + ' → ' + name + ' · 已有连接保持原线路');
    },
    changed(selector, udp, backup) {
      onRecovery(selector, udp ? 'udp-active' : 'tcp-restored', udp ? 'backup' : 'primary',
        udp ? backup.slice(5) : undefined);
    },
  }, signal));
  let timer: NodeJS.Timeout | undefined;
  const stop = () => { controller.abort(); clearTimeout(timer); };
  const initializing = new Set(groups.keys());
  function report(group: Group, reason: RuleHealth['reason']) {
    const path = group.current === group.backup ? 'backup' : group.current === group.fresh ? 'fresh' : 'primary';
    trace?.('独立分流 · 规则=' + group.selector + ' · 当前线路=' + group.current + ' · 原因=' + reason, 'info');
    onRecovery(group.selector, reason, path, path === 'backup' ? group.backup!.slice(5) : undefined);
  }
  // A measured slow upload is not proof of an outage. Check the user-selected
  // alternative once, and keep the current path on errors or marginal gains.
  async function checkBackup(group: Group, rate: number) {
    const { current, selector, backup } = group;
    trace?.('持续慢上传 · ' + selector + ' · ' + current + ' · 实际传输 ' + Math.round(rate) + ' B/s', 'warn');
    if (!backup) {
      report(group, 'slow');
      return;
    }
    group.checking = true;
    try {
      report(group, 'checking');
      const measured = await SpeedTestRunner.checkUpload(backup.slice(5), port, testPort, signal);
      if (signal.aborted || group.current !== current) return;
      trace?.('备用上传验证 · ' + selector + ' · ' + backup + ' · 实测 ' + Math.round(measured) +
        ' B/s · 原线路 ' + Math.round(rate) + ' B/s');
      if (!fasterUpload(rate, measured)) {
        report(group, 'no-improvement');
        return;
      }
      await request('/proxies/' + selector, backup);
      if (signal.aborted) return;
      group.current = backup;
      report(group, 'backup');
    } catch (error) {
      errorDetail('备用线路验证失败 · ' + selector + ' → ' + backup, error);
      if (!signal.aborted) report(group, 'no-improvement');
    } finally {
      group.checking = false;
    }
  }

  async function poll() {
    try {
      // A selector's choice may have been cached by the previous core.
      for (const pool of initializing) {
        await request('/proxies/' + groups.get(pool)!.selector, pool);
        initializing.delete(pool);
      }
      const { connections } = await request<{connections: Connection[]}>('/connections');
      if (signal.aborted || !Array.isArray(connections)) return;
      if (monitors.length) {
        const { now } = await request<{ now: string }>('/proxies/proxy');
        for (const monitor of monitors) {
          void monitor.tick(connections, monitor.pair.selectors.has(now))
            .catch(error => errorDetail('双协议检查中断 · ' + monitor.pair.primary, error));
        }
      }
      const pooled = new Set([...groups.keys()].filter(key => {
        const g = groups.get(key)!;
        return !g.checking && g.current === key;
      }));
      for (const pool of stalls.observe(connections, pooled)) {
        const group = groups.get(pool)!;
        await request('/proxies/' + group.selector, group.fresh);
        if (signal.aborted) return;
        group.current = group.fresh;
        report(group, 'fresh');
      }
      // Shared backup nodes can carry other traffic. Require both this rule's
      // selector and its selected backup in the chain before counting a stall.
      const onBackup = new Map([...groups.values()].filter(g => g.current === g.backup).map(g => [g.selector, g]));
      const failed = backupStalls.observe(connections.filter(c => isHttpsCandidate(c) &&
        c.chains.some(tag => onBackup.has(tag) && c.chains.includes(onBackup.get(tag)!.current))), new Set(onBackup.keys()));
      for (const tag of failed) {
        const group = onBackup.get(tag)!;
        await request('/proxies/' + tag, group.fresh);
        if (signal.aborted) return;
        group.current = group.fresh;
        group.nextCheck = performance.now() + 10 * 60_000;
        report(group, 'rollback');
      }
      const now = performance.now();
      const eligible = [...groups.values()].filter(g => g.current !== g.backup && !g.checking && now >= g.nextCheck);
      const rates = uploads.observe(connections, new Set(eligible.map(g => g.current)), now);
      for (const group of eligible) {
        const rate = rates.get(group.current);
        if (rate === undefined || now < group.nextCheck) continue;
        group.nextCheck = now + 10 * 60_000;
        void checkBackup(group, rate);
      }
    } catch (error) {
      // Stats are optional. A missing sample must not change a route.
      errorDetail('线路采样失败，保持当前线路', error);
    } finally {
      if (!signal.aborted && (groups.size || monitors.length)) timer = setTimeout(poll, 2000);
    }
  }
  void poll();
  return stop;
}
