import http from 'http';
import type { ProxyNode } from '../../types';
import { sameNodeConfig } from './NodeRuntime';
import { coreApiSecret } from '../security/CoreApiAuth';
import { Database } from '../db/Database';
import { SingBoxManager } from './SingBoxManager';
import { LogManager } from '../log/LogManager';

interface SelectionResult {
  success: boolean;
  hotSwitched: boolean;
  requiresReload?: boolean;
  error?: string;
}

export class ProxySelectionService {
  private static mutation: Promise<unknown> = Promise.resolve();
  private static exclusive<T>(job: () => Promise<T>): Promise<T> {
    const next = this.mutation.then(job, job);
    this.mutation = next.catch(() => {});
    return next;
  }
  private static updateTray():void {if(process.versions.electron){const {TrayManager}=require('../tray/TrayManager') as typeof import('../tray/TrayManager');TrayManager.getInstance().updateMenu();}}
  /**
   * Gets currently active node ID from database state
   */
  public static getActiveNodeId(): string {
    return Database.getInstance().getActiveNodeId();
  }

  static selectNode(nodeId: string, allowReload = true): Promise<SelectionResult> {
    return this.select(nodeId, allowReload);
  }

  static selectDirect(allowReload = true): Promise<SelectionResult> {
    return this.select(undefined, allowReload);
  }

  /** Try the existing selector first. If a rebuild is needed, give the caller
   * a chance to check long-running work before changing any saved preference. */
  private static select(id: string | undefined, allowReload: boolean): Promise<SelectionResult> {
    return this.exclusive(async () => {
      const db = Database.getInstance(), core = SingBoxManager.getInstance();
      const trace = LogManager.getInstance().operation('出口切换', 'core');
      const nodes = db.getNodes(), target = nodes.find(n => n.id === id);
      if (id !== undefined && (!target || target.credentialsUnavailable)) {
        trace.step('节点不存在或凭据不可用 · ID=' + id, 'error');
        return { success:false, hotSwitched:false, error:'请检查节点和凭据' };
      }
      if (core.getState() === 'starting' || core.getState() === 'stopping') {
        trace.step('核心正在切换状态，保留原出口', 'warn');
        return { success:false, hotSwitched:false, error:'请等待连接操作完成' };
      }
      trace.step(target ? '请求切换出口 · ' + target.name + ' · ' + target.type + ' · ' + target.server +
        ':' + target.port + ' · ID=' + target.id : '选择本机直连');
      const running = core.getState() === 'running', pid = core.getPid();
      let live: any;
      if (running) try { live = JSON.parse(core.getLiveConfig()); } catch {}
      const settings = db.getSettings();
      const selector = live?.outbounds?.find((o: any) => o.tag === 'proxy');
      const tag = 'node-' + id;
      const hot = !!(target && settings.routingMode !== 'direct' && settings.clashApiEnabled !== false &&
        live?.route?.final === 'proxy' && selector?.outbounds?.includes(tag) && core.hasCurrentNode(target, nodes));
      const switched = hot && await this.putClashSelector(settings.clashApiPort || 9090, 'proxy', tag, coreApiSecret());
      if (running && (core.getState() !== 'running' || core.getPid() !== pid ||
          (target && !db.getNodes().some(n => n.id === id)))) {
        trace.step('请求期间核心或节点已变化，取消后续重载', 'warn');
        return { success:false, hotSwitched:false };
      }
      const reload = running && !switched && (target ? true : live?.route?.final !== 'direct');
      if (reload && !allowReload) {
        trace.step(hot ? '热切换未完成，先检查长连接' : '出口需要重载，先检查长连接', 'info');
        return { success:false, hotSwitched:false, requiresReload:true };
      }
      if (reload) {
        const plan = await this.prepareReload({ id });
        if (!plan || !plan.current()) return { success:false, hotSwitched:false, error:'出口配置无效或已变化，保留原线路' };
        db.selectExit(id);
        trace.step('重载路由和 DNS 配置');
        const success = await core.start(plan.config);
        this.updateTray();
        return { success, hotSwitched:false, ...(success ? {} : { error:'出口配置应用失败，请查看日志后重试连接' }) };
      }
      db.selectExit(id);
      this.updateTray();
      trace.step(switched ? '热切换完成，保留现有连接' : '已保存，无需重载');
      return { success:true, hotSwitched:switched };
    });
  }

  /** Check public changes before saving or stopping a working core. No
   * company tunnel is prepared here. start() enriches and checks the final
   * configuration again with the then current company sessions. */
  static async prepareReload(change: {id?: string} | {edited: ProxyNode}) {
    const db = Database.getInstance(), core = SingBoxManager.getInstance();
    const pid = core.getPid(), originalId = db.getActiveNodeId(), settings = db.getSettings();
    const routes = db.liveRouting, before = db.getNodes().slice();
    const editing = 'edited' in change;
    const nodes = editing ? before.map(n => n.id === change.edited.id ? change.edited : n) : before;
    const id = editing ? originalId : change.id ?? originalId;
    const routingMode = editing ? settings.routingMode : db.exitMode(change.id);
    try {
      const { ConfigGenerator } = await import('./ConfigGenerator');
      const { VpnEngineManager } = await import('../system/vpn/VpnEngineManager');
      const config = ConfigGenerator.generate(id, nodes, routes.sites, routes.apps, routes.dns,
        { ...settings, routingMode, logLevel: routes.logLevel }, undefined, undefined, VpnEngineManager.getInstance().getSplitConfig());
      if (routingMode !== 'direct' && id && config.outbounds.find((o: any) => o.tag === 'proxy')?.default !== 'node-' + id) {
        throw new Error('无法生成所选节点的出站配置');
      }
      const check = await core.validate(config);
      if (!check.valid) throw new Error(check.error || '核心拒绝了候选配置');
      // Another edit, subscription refresh or restart may have completed
      // during the async check. Telemetry-only changes are harmless.
      return { config, current: () => {
        const live = db.liveRouting, latest = db.getNodes();
        return core.getState() === 'running' && core.getPid() === pid && db.getActiveNodeId() === originalId &&
          db.getSettings() === settings && live.sites === routes.sites && live.apps === routes.apps &&
          live.dns === routes.dns && live.logLevel === routes.logLevel && latest.length === before.length &&
          before.every((n,i) => latest[i] === n || (latest[i].name === n.name && latest[i].groupId === n.groupId &&
            sameNodeConfig(n,latest[i])));
      } };
    } catch (error) {
      LogManager.getInstance().addLog('error', '出口预检失败，保留原线路 · ' + String(error), 'core');
      return undefined;
    }
  }

  private static putClashSelector(
    port: number,
    selectorTag: string,
    targetTag: string,
    secret?: string
  ): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        const payload = JSON.stringify({ name: targetTag });
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(payload)),
        };
        if (secret) {
          headers['Authorization'] = `Bearer ${secret}`;
        }

        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: `/proxies/${encodeURIComponent(selectorTag)}`,
            method: 'PUT',
            headers,
            timeout: 2500,
          },
          (res) => {
            res.resume();
            resolve(res.statusCode === 204 || res.statusCode === 200);
          }
        );

        req.on('error', () => resolve(false));
        req.on('timeout', () => {
          req.destroy();
          resolve(false);
        });

        req.write(payload);
        req.end();
      } catch {
        resolve(false);
      }
    });
  }
}
