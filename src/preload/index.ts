import type { LogQuery, LogScope } from '../utils/logQuery';
import type { WebsiteAPI } from '../types/website';
import type { SyncBackend } from '../utils/syncCode';
import { contextBridge, ipcRenderer } from 'electron';
import type { ApplyChoice, NetworkSnapshot, ProxyCheck, TaskImpact } from '../types/networkCare';
import type { RecordingState, SubscriptionView, SubscriptionOutcome, RemovalPlan, RemovalTarget } from '../types';
import type { AppUpdateState } from '../types/updates';
import type { RuleHealth, QuickImportResult, ApplicationIdentity } from '../types';
import { ProxyNode, Subscription, RouteRule, AppRule, DnsConfig, AppSettings, LogBatch, DownloadResult, LatencyResult, TrafficStats, WireGuardProfile, WireGuardRuntime } from '../types';
import { CorporateVpnAPI, VpnDisconnectCheck, VpnProfile, VpnState } from '../types/corporateVpn';

async function syncCall<T>(channel:string,...args:unknown[]): Promise<T> {
  const reply = await ipcRenderer.invoke(channel,...args);
  if (reply.error) throw new Error(reply.error);
  return reply;
}

export const api = {
  platform: process.platform,
  architecture: process.arch,
  systemProxyAvailable: process.platform !== 'linux' || process.argv.includes('--bluewing-gnome-proxy'),
  corporateVpn: {
    snapshot: () => ipcRenderer.invoke('vpn:snapshot'),
    save: (profile: VpnProfile) => ipcRenderer.invoke('vpn:save', profile),
    remove: (id: string) => ipcRenderer.invoke('vpn:remove', id),
    connect: (id: string, password: string) => ipcRenderer.invoke('vpn:connect', id, password),
    disconnect: (id?: string, expected?: VpnDisconnectCheck[]) => ipcRenderer.invoke('vpn:disconnect', id, expected),
    discover: (id: string) => ipcRenderer.invoke('vpn:discover', id),
    certificate: (id: string) => ipcRenderer.invoke('vpn:certificate', id),
    respond: (id: string, generation: number, value: string, profileId: string) => ipcRenderer.invoke('vpn:respond', id, generation, value, profileId),
    clearCredentials: (id: string) => ipcRenderer.invoke('vpn:clearCredentials', id),
    savePassword: (id: string, password: string, remember: boolean) => ipcRenderer.invoke('vpn:savePassword', id, password, remember),
    apply: () => ipcRenderer.invoke('vpn:apply'),
    listHttp: (id: string) => ipcRenderer.invoke('vpn:listHttp', id),
    readHttp: (id: string, name: string) => ipcRenderer.invoke('vpn:readHttp', id, name),
    readDiagnostics: (id: string, attempt?: string) => ipcRenderer.invoke('vpn:readDiagnostics', id, attempt),
    openDiagnostics: (id: string) => ipcRenderer.invoke('vpn:openDiagnostics', id),
    clearDiagnostics: (id: string) => ipcRenderer.invoke('vpn:clearDiagnostics', id),
    reprobe: (id: string, generation: number) => ipcRenderer.invoke('vpn:reprobe', id, generation),
    clearDiscoveredTargets: (id: string) => ipcRenderer.invoke('vpn:clearDiscoveredTargets', id),
    onState: (callback: (state: VpnState) => void) => {
      const handler = (_: unknown, state: VpnState) => callback(state);
      ipcRenderer.on('vpn:state', handler);
      return () => ipcRenderer.removeListener('vpn:state', handler);
    },
  } satisfies CorporateVpnAPI,
  // Window controls
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    close: () => ipcRenderer.send('window:close'),
    // 页头手动拖动(绕开 Chromium 滚动后 app-region 失效缺陷,详见主进程注释)
    beginDrag: () => ipcRenderer.send('window:drag-begin'),
    endDrag: () => ipcRenderer.send('window:drag-end'),
  },

  care: {
    retryNetwork: ():Promise<boolean> => ipcRenderer.invoke('care:retryNetwork'),
    get: (): Promise<NetworkSnapshot> => ipcRenderer.invoke('care:get'),
    check: (): Promise<ProxyCheck> => ipcRenderer.invoke('care:check'),
    reclaim: (): Promise<boolean> => ipcRenderer.invoke('care:reclaim'),
    clear: (): Promise<void> => ipcRenderer.invoke('care:clear'),
    mark: (): Promise<void> => ipcRenderer.invoke('care:mark'),
    inspect: (): Promise<TaskImpact> => ipcRenderer.invoke('care:inspect'),
    pending: (action: 'apply' | 'discard'): Promise<boolean> => ipcRenderer.invoke('care:pending', action),
    onChanged(callback: (data: NetworkSnapshot) => void) {
      const listener = (_: unknown, data: NetworkSnapshot) => callback(data);
      ipcRenderer.on('care:changed', listener);
      return () => ipcRenderer.removeListener('care:changed', listener);
    },
  },

  // Sing-box core control
  core: {
    start: () => ipcRenderer.invoke('core:start'),
    stop: async (onAccepted?: () => void) => {
      const accepted = () => onAccepted?.();
      ipcRenderer.once('core:stopAccepted', accepted);
      try { return await ipcRenderer.invoke('core:stop'); }
      finally { ipcRenderer.removeListener('core:stopAccepted', accepted); }
    },
    getState: () => ipcRenderer.invoke('core:getState'),
    getRuleHealth: (): Promise<RuleHealth[]> => ipcRenderer.invoke('core:getRuleHealth'),
    onRuleHealth: (callback: (health: RuleHealth[]) => void) => {
      const listener = (_: unknown, health: RuleHealth[]) => callback(health);
      ipcRenderer.on('core:ruleHealth', listener);
      return () => ipcRenderer.removeListener('core:ruleHealth', listener);
    },
    getVersion: () => ipcRenderer.invoke('core:getVersion'),
    getLiveConfig: (): Promise<string> => ipcRenderer.invoke('core:getLiveConfig'),
    validateConfig: () => ipcRenderer.invoke('core:validateConfig'),
    onStateChange: (callback: (state: string) => void) => {
      const sub = (_: any, state: string) => callback(state);
      ipcRenderer.on('core:stateChange', sub);
      return () => ipcRenderer.removeListener('core:stateChange', sub);
    },
    onTraffic: (callback: (traffic: TrafficStats) => void) => {
      const sub = (_: unknown, t: TrafficStats) => callback(t);
      ipcRenderer.on('core:traffic', sub);
      return () => ipcRenderer.removeListener('core:traffic', sub);
    },
  },

  // Nodes management
  nodes: {
    getAll: (): Promise<ProxyNode[]> => ipcRenderer.invoke('nodes:getAll'),
    /** 字段级补丁(测速/星标等),id 不可变 */
    update: (id: string, patch: Partial<ProxyNode>, expected?: ProxyNode) =>
      ipcRenderer.invoke('nodes:updateFields', id, patch, expected),
    /** 批量字段补丁(批量测速) */
    bulkUpdate: (patches: { id: string; patch: Partial<ProxyNode>; expected?: ProxyNode }[]) =>
      ipcRenderer.invoke('nodes:bulkUpdateFields', patches),
    /** 编辑节点:同 id 整体替换 */
    replace: (node: ProxyNode, opened: ProxyNode, allowReload = false): Promise<boolean | 'changed' | 'confirm' | 'invalidPair' | 'inUse' | 'invalidConfig'> =>
      ipcRenderer.invoke('nodes:updateFull', node, opened, allowReload),
    add: (node: ProxyNode) => ipcRenderer.invoke('nodes:add', node),
    inspectRemoval: (target: RemovalTarget): Promise<RemovalPlan | undefined> => ipcRenderer.invoke('nodes:inspectRemoval', target),
    remove: (plan: RemovalPlan): Promise<'removed' | 'blocked' | 'changed'> => ipcRenderer.invoke('nodes:remove', plan),
    getActiveId: (): Promise<string> => ipcRenderer.invoke('nodes:getActiveId'),
    setActiveId: (id: string, confirmed = false, comparison?:string): Promise<boolean | 'confirm' | 'stale'> =>
      ipcRenderer.invoke('nodes:setActiveId', id, confirmed, comparison),
    selectDirect: (confirmed = false): Promise<boolean | 'confirm'> => ipcRenderer.invoke('nodes:selectDirect', confirmed),
    ping: (host: string, port: number) => ipcRenderer.invoke('nodes:ping', host, port),
    batchPing: (nodes: { id: string; host: string; port: number }[]) =>
      ipcRenderer.invoke('nodes:batchPing', nodes),
    // 托盘菜单切换节点后同步 UI,避免界面显示过期节点
    onNodeChanged: (callback: (id: string) => void) => {
      const sub = (_: any, id: string) => callback(id);
      ipcRenderer.on('node:changed', sub);
      return () => ipcRenderer.removeListener('node:changed', sub);
    },
    // 主进程侧节点列表变更(订阅更新/备份导入/增删改)后刷新 UI,渲染层不再持有列表事实源
    onNodesChanged: (callback: (nodes: ProxyNode[]) => void) => {
      const sub = (_: any, nodes: ProxyNode[]) => callback(nodes);
      ipcRenderer.on('nodes:changed', sub);
      return () => ipcRenderer.removeListener('nodes:changed', sub);
    },
  },

  // Subscriptions
  subscriptions: {
    getAll: (): Promise<SubscriptionView[]> => ipcRenderer.invoke('subs:getAll'),
    upsert: (sub: Pick<Subscription, 'name'|'url'|'autoUpdate'|'updateIntervalHours'> & { id?: string }):
      Promise<{id: string; refresh: boolean}> => ipcRenderer.invoke('subs:upsert', sub),
    update: (id: string, preview = false): Promise<SubscriptionOutcome> => ipcRenderer.invoke('subs:update', id, preview),
    resolve: (id: string, token: string, decision: 'keep' | 'reset' | 'cancel'):
      Promise<'applied' | 'cancelled' | 'running' | 'bound' | 'changed' | 'expired'> =>
      ipcRenderer.invoke('subs:resolve', id, token, decision),
    // 订阅更新(含后台自动更新)状态变化后刷新 UI
    onSubsChanged: (callback: (subs: SubscriptionView[]) => void) => {
      const sub = (_: any, subs: SubscriptionView[]) => callback(subs);
      ipcRenderer.on('subs:changed', sub);
      return () => ipcRenderer.removeListener('subs:changed', sub);
    },
  },

  // Routing
  routing: {
    lookup: (host:string):Promise<import('../types/publicPolicy').RuleMatches>=>ipcRenderer.invoke('routing:lookup',host),
    policy: (): Promise<import('../types/publicPolicy').PolicyView> => ipcRenderer.invoke('routing:policy'),
    undo: (id:string): Promise<boolean> => ipcRenderer.invoke('routing:undo',id),
    getRules: (): Promise<RouteRule[]> => ipcRenderer.invoke('routing:getRules'),
    saveRules: (rules: RouteRule[], choice?: ApplyChoice) => ipcRenderer.invoke('routing:saveRules', rules, choice),
    getAppRules: (): Promise<AppRule[]> => ipcRenderer.invoke('routing:getAppRules'),
    saveAppRules: (rules: AppRule[], choice?: ApplyChoice) => ipcRenderer.invoke('routing:saveAppRules', rules, choice),
    chooseApp: (): Promise<string | undefined> => ipcRenderer.invoke('routing:chooseApp'),
    getRunningApps: () => ipcRenderer.invoke('routing:getRunningApps'),
    identifyApps: (names: string[]): Promise<ApplicationIdentity[]> => ipcRenderer.invoke('routing:identifyApps', names),
    /** 更新分流规则集数据(.srs)到用户数据目录,返回成功/失败清单与核心连接状态 */
    updateRuleSets: (): Promise<{ updated: string[]; failed: string[]; coreRunning: boolean; load:'applied'|'next'|'failed' }> =>
      ipcRenderer.invoke('rules:updateRuleSets'),
    // 备份导入替换规则后刷新 UI
    onRulesChanged: (callback: (rules: RouteRule[]) => void) => {
      const sub = (_: any, rules: RouteRule[]) => callback(rules);
      ipcRenderer.on('rules:changed', sub);
      return () => ipcRenderer.removeListener('rules:changed', sub);
    },
    onAppRulesChanged: (callback: (rules: AppRule[]) => void) => {
      const sub = (_: any, rules: AppRule[]) => callback(rules);
      ipcRenderer.on('apprules:changed', sub);
      return () => ipcRenderer.removeListener('apprules:changed', sub);
    },
  },

  // DNS
  dns: {
    get: (): Promise<DnsConfig> => ipcRenderer.invoke('dns:get'),
    save: (dns: DnsConfig, choice?: ApplyChoice) => ipcRenderer.invoke('dns:save', dns, choice),
    testResolve: (
      domain: string
    ): Promise<{ success: boolean; ip?: string; allIps?: string[]; latency?: number; error?: string }> =>
      ipcRenderer.invoke('dns:testResolve', domain),
    // 备份导入替换 DNS 配置后刷新 UI
    onDnsChanged: (callback: (dns: DnsConfig) => void) => {
      const sub = (_: any, dns: DnsConfig) => callback(dns);
      ipcRenderer.on('dns:changed', sub);
      return () => ipcRenderer.removeListener('dns:changed', sub);
    },
  },

  // Logs
  logs: {
    record: (action: 'get' | 'start' | 'stop' | 'reveal'): Promise<RecordingState> =>
      ipcRenderer.invoke('log:record', action),
    onRecording(callback: (state: RecordingState) => void) {
      const listener = (_: unknown, state: RecordingState) => callback(state);
      ipcRenderer.on('log:recording', listener);
      return () => ipcRenderer.removeListener('log:recording', listener);
    },
    read: (after?: string, original = false, around?: number, query?: LogQuery, focus?: string): Promise<LogBatch> =>
      ipcRenderer.invoke('log:read', after, original, around, query, focus),
    clear: (): Promise<void> => ipcRenderer.invoke('log:clear'),
    exportLogs: (ids?: string[], original = false, scope?: LogScope): Promise<{ success: boolean; filePath?: string; error?: string }> =>
      ipcRenderer.invoke('log:export', ids, original, scope),
  },

  quality: {
    start: input => ipcRenderer.invoke('quality:start', input),
    read: id => ipcRenderer.invoke('quality:read', id),
    cancel: id => ipcRenderer.invoke('quality:cancel', id),
  } satisfies import('../types/quality').ComparisonAPI,
  website: {
    start: input => ipcRenderer.invoke('website:start', input),
    read: id => ipcRenderer.invoke('website:read', id),
    cancel: id => ipcRenderer.invoke('website:cancel', id),
  } satisfies WebsiteAPI,

  // Speed test
  speedTest: {
    testLatency: (url?: string, nodeId?: string): Promise<LatencyResult> =>
      ipcRenderer.invoke('speedtest:latency', url, nodeId),
    testDownload: (url?: string, nodeId?: string): Promise<DownloadResult> =>
      ipcRenderer.invoke('speedtest:download', url, nodeId),
    testUpload: (ids: string[]): Promise<number[]> => ipcRenderer.invoke('speedtest:upload', ids),
    cancel: (nodeId?: string): Promise<void> => ipcRenderer.invoke('speedtest:cancel', nodeId),
  },

  // WebDAV
  webdav: {
    test: (config: any) => ipcRenderer.invoke('webdav:test', config),
    backup: () => ipcRenderer.invoke('webdav:backup'),
    restore: () => ipcRenderer.invoke('webdav:restore'),
  },

  sync: {
    generate: scope => syncCall<import('../utils/syncCode').SyncDisplay>('sync:generate',scope),
    receive: (packet,choice) => syncCall<import('../utils/syncCode').SyncReview>('sync:receive',packet,choice),
    camera: (enabled:boolean) => ipcRenderer.invoke('sync:camera',enabled),
  } satisfies SyncBackend & {camera(enabled:boolean): Promise<void>},

  // Backup & Restore
  backup: {
    quickImport: (text: string, decision?: 'review' | import('../types').ImportDecision): Promise<QuickImportResult> =>
      ipcRenderer.invoke('backup:quickImport', text, decision),
    reviewTransfer: (target: import('../types').TransferTarget): Promise<import('../types').TransferReview> =>
      ipcRenderer.invoke('backup:reviewTransfer', target),
    saveFile: (kind: 'transfer' | 'local', target?: import('../types').TransferTarget, revision?: string): Promise<boolean> =>
      ipcRenderer.invoke('backup:saveFile', kind, target, revision),
    exportData: (categories?: any, passphrase?: string): Promise<string> => ipcRenderer.invoke('backup:export', categories, passphrase),
    previewImport: (content: string, categories?: any, passphrase?: string): Promise<any> =>
      ipcRenderer.invoke('backup:previewImport', content, categories, passphrase),
    importWithTransaction: (content: string, categories?: any, mode?: 'merge' | 'replace', passphrase?: string): Promise<any> =>
      ipcRenderer.invoke('backup:importWithTransaction', content, categories, mode, passphrase),
    createLocalBackup: (): Promise<{ success: boolean; filePath: string }> =>
      ipcRenderer.invoke('backup:createLocalBackup'),
    restoreLocalBackup: (): Promise<any> => ipcRenderer.invoke('backup:restoreLocalBackup'),
    getLatestLocalBackupInfo: (): Promise<{ exists: boolean; timestamp?: number; size?: number; filePath?: string }> =>
      ipcRenderer.invoke('backup:getLatestLocalBackupInfo'),
    importData: (content: string) => ipcRenderer.invoke('backup:import', content),
    importLinks: (text: string): Promise<ProxyNode[]> => ipcRenderer.invoke('backup:importLinks', text),
  },

  // Settings
  settings: {
    credentialStatus: () => ipcRenderer.invoke('settings:credentialStatus'),
    get: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
    save: (settings: Partial<AppSettings>, choice?: ApplyChoice) => ipcRenderer.invoke('settings:save', settings, choice),
    resetDefaults: (): Promise<AppSettings> => ipcRenderer.invoke('settings:resetDefaults'),
    // 托盘菜单切换系统代理/TUN 后同步 UI,避免设置页残留旧值、保存时把旧状态写回
    onSettingsChanged: (callback: (settings: AppSettings) => void) => {
      const sub = (_: any, s: AppSettings) => callback(s);
      ipcRenderer.on('settings:changed', sub);
      return () => ipcRenderer.removeListener('settings:changed', sub);
    },
  },

  updates: {
    get: (): Promise<AppUpdateState> => ipcRenderer.invoke('updates:get'),
    check: (mode?: 'auto'): Promise<void> => ipcRenderer.invoke('updates:check', mode),
    download: (): Promise<void> => ipcRenderer.invoke('updates:download'),
    cancel: (): Promise<void> => ipcRenderer.invoke('updates:cancel'),
    install: (): Promise<void> => ipcRenderer.invoke('updates:install'),
    onChange: (handle: (state: AppUpdateState) => void) => {
      const listener = (_: unknown, state: AppUpdateState) => handle(state);
      ipcRenderer.on('updates:changed', listener);
      return () => ipcRenderer.removeListener('updates:changed', listener);
    },
  },

  // System
  system: {
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('system:openExternal', url),
    isAdmin: (): Promise<boolean> => ipcRenderer.invoke('system:isAdmin'),
    relaunchAsAdmin: (): Promise<void> => ipcRenderer.invoke('system:relaunchAsAdmin'),
    flushDns: (): Promise<{ success: boolean; message: string }> => ipcRenderer.invoke('system:flushDns'),
    getAppVersion: (): Promise<string> => ipcRenderer.invoke('system:getAppVersion'),
    /** 在资源管理器中打开本地目录(不存在则创建;用于 VPN 引擎放置目录) */
    openPath: (p: string): Promise<boolean> => ipcRenderer.invoke('system:openPath', p),
  },

  // WireGuard 端点
  vpn: {
    getProfiles: (): Promise<WireGuardProfile[]> => ipcRenderer.invoke('evpn:getProfiles'),
    saveProfile: (profile: WireGuardProfile): Promise<boolean> => ipcRenderer.invoke('evpn:saveProfile', profile),
    deleteProfile: (id: string): Promise<boolean> => ipcRenderer.invoke('evpn:deleteProfile', id),
    connect: (id: string): Promise<boolean> => ipcRenderer.invoke('evpn:connect', id),
    disconnect: (id: string, since: number): Promise<boolean> => ipcRenderer.invoke('evpn:disconnect', id, since),
    getState: (): Promise<WireGuardRuntime | null> => ipcRenderer.invoke('evpn:getState'),
    onStateChange: (callback: (info: WireGuardRuntime | null) => void): (() => void) => {
      const sub = (_e: unknown, info: WireGuardRuntime | null) => callback(info);
      ipcRenderer.on('evpn:state', sub);
      return () => {
        ipcRenderer.removeListener('evpn:state', sub);
      };
    },
    onProfilesChanged: (callback: (profiles: WireGuardProfile[]) => void): (() => void) => {
      const sub = (_e: unknown, profiles: WireGuardProfile[]) => callback(profiles);
      ipcRenderer.on('evpn:profiles', sub);
      return () => {
        ipcRenderer.removeListener('evpn:profiles', sub);
      };
    },
  },

  // TUN 提权引导(自定义弹窗,不使用系统原生对话框)
  tun: {
    /** 弹窗确认"以管理员身份重启":落库(含互斥联动)并提权重启 */
    enableElevated: (): Promise<boolean> => ipcRenderer.invoke('tun:enableElevated'),
    /**
     * 主进程请求弹窗:开 TUN 被拦截(兜底路径,无上下文)或连接门禁
     * (context='connect':TUN 已开启但非管理员时点连接,取消=关 TUN 改系统代理连接)
     */
    onElevationRequired: (callback: (context?: string) => void): (() => void) => {
      const sub = (_e: unknown, context?: string) => callback(context);
      ipcRenderer.on('tun:elevation-required', sub);
      return () => {
        ipcRenderer.removeListener('tun:elevation-required', sub);
      };
    },
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);
