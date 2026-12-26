import { defaultAppearance } from '../../types/appearance';
import path from 'path';
import fs from 'fs';
import { isDeepStrictEqual } from 'node:util';
import { ProxyNode, Subscription, RouteRule, AppRule, DnsConfig, AppSettings, WireGuardProfile } from '../../types';
import { readWireGuardProfile, readWireGuardProfiles } from '../security/VpnConfigSecurity';
import { CredentialSecurity } from '../security/CredentialSecurity';
import { storedNode, storedWireGuard, storedSettings } from '../security/SecretFields';
import { ImportJournal } from './backup/ImportJournal';
import type { RoutingArea } from '../../types/networkCare';

type RoutingValues = { sites: RouteRule[]; apps: AppRule[]; dns: DnsConfig; logLevel: AppSettings['logLevel'] };

export class UnsupportedDatabaseVersion extends Error {}

function requireCurrentSchema(data: unknown): void {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !('schemaVersion' in data) || data.schemaVersion !== Database.CURRENT_SCHEMA_VERSION) {
    throw new UnsupportedDatabaseVersion('数据文件版本不受支持。原文件已保留，请使用当前版本创建的配置。');
  }
}

export class Database {
  public static readonly CURRENT_SCHEMA_VERSION = 3;
  private static instance: Database | null = null;
  private static customDir: string | null = null;

  private dataDir: string;
  private dbPath: string;

  private activeNodeId: string = '';
  private nodes: ProxyNode[] = [];
  private subscriptions: Subscription[] = [];
  private rules: RouteRule[] = [];
  private appRules: AppRule[] = [];
  private dns: DnsConfig;
  // Editors and backups see the saved values. Until the next genuine start
  // all runtime builders, including VPN-initiated reloads, see the old ones.
  private held: Partial<RoutingValues> = {};
  private settings: AppSettings;
  private vpnProfiles: WireGuardProfile[] = [];

  private saveTimer: NodeJS.Timeout | null = null;
  private lockedRecords = 0;
  private lockedSettings: string[] = [];
  private sessionOnly = false;
  private pendingChanges = false;

  public credentialStatus() {
    return {
      mode: this.lockedRecords || this.lockedSettings.length ? 'locked' as const : this.sessionOnly ? 'session' as const : 'normal' as const,
      lockedRecords: this.lockedRecords, lockedSettings: [...this.lockedSettings], pendingChanges: this.pendingChanges,
      message: this.lockedRecords || this.lockedSettings.length
        ? '已保存的密码暂时无法读取，原始配置已保留。软件可继续使用，本次修改仅在会话中生效。'
        : this.sessionOnly ? '系统加密暂不可用，本次修改仅在当前会话使用，尚未保存。原始配置保持不变。'
        : '',
    };
  }


  private constructor(customDir?: string) {
    if (customDir) {
      this.dataDir = customDir;
    } else {
      // 便携模式:主进程设置 BLUEWING_DATA_DIR(exe 同级 data/);未设置时回退 %APPDATA%\BlueWingConnect
      const appData =
        process.env.BLUEWING_DATA_DIR ||
        path.join(process.env.APPDATA || path.join(process.env.USERPROFILE || 'C:\\', 'AppData', 'Roaming'), 'BlueWingConnect');
      this.dataDir = appData;
    }

    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }

    this.dbPath = path.join(this.dataDir, 'bluewing.json');

    // Default DNS
    this.dns = {
      mode: 'standard',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      hosts: [],
      servers: [
        { id: '1', tag: 'remote-dns', address: 'https://1.1.1.1/dns-query', detour: 'proxy' },
        { id: '2', tag: 'direct-dns', address: '223.5.5.5', detour: 'direct' },
      ],
    };

    // Default Settings
    this.settings = {
      theme: 'system',
      appearance: defaultAppearance(),
      language: 'zh-CN',
      startOnBoot: false,
      startMinimized: false,
      autoConnectOnLaunch: false,
      closeToTray: true,

      mixedPort: 2080,
      allowLan: false,
      inboundAuth: false,
      systemProxyEnabled: true,
      systemProxyBypassLan: true,

      tunEnabled: false,
      tunMtu: 9000,
      tunStack: 'native',
      tunAutoRoute: true,
      tunStrictRoute: false,
      tunDnsHijack: true,
      tunIPv6: false,
      tunEndpointIndependentNat: true,

      dnsCache: true,
      dnsOptimistic: true,

      routingMode: 'rule',
      adaptivePublicRouting: false,
      logLevel: 'info',
      clashApiEnabled: true,
      clashApiPort: 9090,

      testUrl: 'http://cp.cloudflare.com/generate_204',
      testTimeoutMs: 5000,
      testConcurrent: 10,

      webdav: {
        serverUrl: '',
        username: '',
        password: '',
        remotePath: 'BlueWingConnect',
        autoSync: false,
      },
    };

    // Default Route Rules
    this.rules = [
      {
        id: 'rule-lan',
        name: '局域网直连 (Private IPs)',
        enabled: true,
        ip: ['geoip:private'],
        outbound: 'direct',
      },
      {
        id: 'rule-cn-domains',
        name: '国内域名直连 (GeoSite CN)',
        enabled: true,
        domains: ['geosite:cn'],
        outbound: 'direct',
      },
      {
        id: 'rule-cn-ips',
        name: '国内 IP 直连 (GeoIP CN)',
        enabled: true,
        ip: ['geoip:cn'],
        outbound: 'direct',
      },
      {
        id: 'rule-adblock',
        name: '广告与恶意域名拦截 (GeoSite Category Ads)',
        enabled: true,
        domains: ['geosite:category-ads-all'],
        outbound: 'block',
      },
    ];

    // Default App Rules
    this.appRules = [
      { id: 'app-chrome', name: 'Google Chrome', exePath: 'chrome.exe', action: 'proxy', enabled: true },
      { id: 'app-edge', name: 'Microsoft Edge', exePath: 'msedge.exe', action: 'proxy', enabled: true },
      { id: 'app-telegram', name: 'Telegram Desktop', exePath: 'Telegram.exe', action: 'proxy', enabled: true },
      { id: 'app-discord', name: 'Discord', exePath: 'Discord.exe', action: 'proxy', enabled: true },
      { id: 'app-steam', name: 'Steam Client', exePath: 'steam.exe', action: 'direct', enabled: true },
    ];

    this.nodes = [];
    this.activeNodeId = '';

    ImportJournal.recover(this.dataDir);
    this.load();
  }

  public static getInstance(customDir?: string): Database {
    if (customDir && customDir !== Database.customDir) {
      Database.customDir = customDir;
      Database.instance = new Database(customDir);
      return Database.instance;
    }
    if (!Database.instance) {
      Database.instance = new Database(Database.customDir || undefined);
    }
    return Database.instance;
  }

  public static resetInstance(): void {
    if (Database.instance && Database.instance.saveTimer) {
      clearTimeout(Database.instance.saveTimer);
      Database.instance.saveTimer = null;
    }
    Database.instance = null;
    Database.customDir = null;
  }

  /** 数据目录唯一事实来源:备份/日志/核心等模块一律从这里取,禁止各自回退到 %APPDATA% */
  public getDataDir(): string {
    return this.dataDir;
  }
  public flushPending(): void { if (this.pendingChanges || this.saveTimer) this.flush(); }
  public reloadFromDisk():void {if(this.saveTimer){clearTimeout(this.saveTimer);this.saveTimer=null;}this.load();}

  public replaceForImport(next: { nodes: ProxyNode[]; subscriptions: Subscription[]; rules: RouteRule[]; appRules: AppRule[]; dns: DnsConfig; settings: AppSettings; activeNodeId: string }): void {
    const previous = { nodes: this.nodes, subscriptions: this.subscriptions, rules: this.rules, appRules: this.appRules, dns: this.dns, settings: this.settings, activeNodeId: this.activeNodeId };
    Object.assign(this, next);
    try { this.flush(); }
    catch (error) { Object.assign(this, previous); throw error; }
  }

  private load(): void {
    try {
      if (fs.existsSync(this.dbPath)) {
        // Guard against zero-byte corrupted files
        const stat = fs.statSync(this.dbPath);
        if (stat.size === 0) {
          console.warn('Database file is 0 bytes, recovering from backup...');
          this.recoverFromBackup();
          return;
        }

        let raw = '';
        try {
          raw = fs.readFileSync(this.dbPath, 'utf8');
        } catch (readErr: any) {
          console.error('Failed to read database file:', readErr);
          this.recoverFromBackup();
          return;
        }

        try {
          const data = JSON.parse(raw);
          this.applyData(data);
        } catch (jsonErr: any) {
          if (jsonErr instanceof UnsupportedDatabaseVersion || CredentialSecurity.isLockedError(jsonErr)) throw jsonErr;
          console.error('Database JSON parse error, isolating corrupt file:', jsonErr);
          const corruptPath = `${this.dbPath}.corrupted.${Date.now()}`;
          try {
            fs.copyFileSync(this.dbPath, corruptPath);
          } catch {}
          this.recoverFromBackup();
        }
      } else {
        this.flush();
      }
    } catch (e) {
      console.error('Failed to load database:', e);
      if (e instanceof UnsupportedDatabaseVersion || CredentialSecurity.isLockedError(e)) throw e;
    }
  }

  private applyData(data: any): void {
    requireCurrentSchema(data);
    let lockedRecords = 0;
    // Ordinary fields are JSON values. An encrypted token in one is not a usable endpoint.
    const validRecord = (value: any, keys: string[]): boolean => {
      if (!value?.id) return false;
      if (!keys.some(key => typeof value[key] === 'string' && value[key].startsWith('enc:'))) return true;
      lockedRecords++;
      return false;
    };
    const lockedSettings: string[] = [];
    const decode = <T>(value: T, fn: (value:T, seal:boolean, onLocked?:(field:string)=>void)=>T): T => {
      let unavailable = false;
      const next = fn(value, false, () => { unavailable = true; });
      if (unavailable) { lockedRecords++; return { ...next, credentialsUnavailable: true }; }
      return next;
    };
    const nodes = Array.isArray(data.nodes)
      ? data.nodes.filter((n: ProxyNode) => validRecord(n, ['uuid', 'rawOutbound', 'xhttpExtraHeaders']))
          .map((n: ProxyNode) => decode(n, storedNode))
      : [];
    const subscriptions = Array.isArray(data.subscriptions)
      ? data.subscriptions.filter((s: Subscription) => validRecord(s, ['url']))
      : [];
    const vpnProfiles = readWireGuardProfiles(data.vpnProfiles).map(profile => decode(profile, storedWireGuard));
    const settings = data.settings && typeof data.settings === 'object'
      ? {...this.settings,...storedSettings(data.settings,false,key => lockedSettings.push(key))} : this.settings;
    this.nodes = nodes; this.subscriptions = subscriptions; this.vpnProfiles = vpnProfiles; this.settings = settings;
    this.lockedRecords = lockedRecords; this.lockedSettings = lockedSettings;
    this.sessionOnly = !!lockedRecords || !!lockedSettings.length; this.pendingChanges = false;
    if (Array.isArray(data.rules)) this.rules = data.rules.filter((r:any)=>r?.id);
    if (Array.isArray(data.appRules)) this.appRules = data.appRules.filter((r:any)=>r?.id);
    if (data.dns && typeof data.dns === 'object') this.dns = {...this.dns,...data.dns};
    if (typeof data.activeNodeId === 'string') this.activeNodeId = data.activeNodeId;
  }

  private recoverFromBackup(): void {
    const bakPath = `${this.dbPath}.bak`;
    if (fs.existsSync(bakPath)) {
      try {
        const raw = fs.readFileSync(bakPath, 'utf8');
        const data = JSON.parse(raw);
        this.applyData(data);
        console.log('Successfully recovered database from .bak backup');
        this.flush();
        return;
      } catch (e) {
        if (e instanceof UnsupportedDatabaseVersion || CredentialSecurity.isLockedError(e)) throw e;
        console.error('Failed to recover from .bak backup:', e);
      }
    }
    // If no backup exists or backup corrupted, initialize with default empty state
    this.flush();
  }

  /**
   * Saves database state. If debounceMs > 0, coalesces multiple writes to prevent disk I/O thrashing.
   */
  public save(debounceMs = 0): void {
    if (debounceMs > 0) {
     
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
      }
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        try { this.flush(); } catch { console.error('Deferred configuration save failed; existing file retained'); }
      }, debounceMs);
    } else {
      this.flush();
    }
  }

  /**
   * High-frequency debounced save (default 300ms window).
   */
  public saveDebounced(debounceMs = 300): void {
    this.save(debounceMs);
  }

  /**
   * Immediately flushes any pending changes to disk atomically.
   */
  public flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.lockedRecords || this.lockedSettings.length) {
      this.pendingChanges = true;
      return; // Never replace unreadable ciphertext with empty UI placeholders.
    }

    const tempPath = `${this.dbPath}.tmp`;
    const bakPath = `${this.dbPath}.bak`;
    try {
      // Encrypt sensitive fields on disk
      const diskSettings = storedSettings(this.settings, true);

      const data = {
        schemaVersion: Database.CURRENT_SCHEMA_VERSION,
        activeNodeId: this.activeNodeId,
        nodes: this.nodes.map(n => storedNode(n, true)),
        subscriptions: this.subscriptions,
        rules: this.rules,
        appRules: this.appRules,
        dns: this.dns,
        settings: diskSettings,
        vpnProfiles: this.vpnProfiles.map(p => storedWireGuard(p, true)),
      };

      const jsonStr = JSON.stringify(data, null, 2);

      // 1. Atomic write to temporary file
      fs.writeFileSync(tempPath, jsonStr, 'utf8');

      // 2. Create/update backup file from currently working dbPath
      if (fs.existsSync(this.dbPath)) {
        try {
          const previous = JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
          requireCurrentSchema(previous);
          if (Array.isArray(previous.nodes)) previous.nodes = previous.nodes.map((n: ProxyNode) => storedNode(storedNode(n, false), true));
          if (Array.isArray(previous.vpnProfiles)) previous.vpnProfiles = readWireGuardProfiles(previous.vpnProfiles).map((p: WireGuardProfile) => storedWireGuard(storedWireGuard(p, false), true));
          if (previous.settings) previous.settings = storedSettings(storedSettings(previous.settings, false), true);
          const backupTemp = `${bakPath}.tmp`;
          fs.writeFileSync(backupTemp, JSON.stringify(previous), { mode: 0o600 });
          fs.renameSync(backupTemp, bakPath);
        } catch (error) {
          if (error instanceof UnsupportedDatabaseVersion || CredentialSecurity.isLockedError(error)) throw error;
        }
      }

      // 3. Rename temp file to target file
      fs.renameSync(tempPath, this.dbPath);
      this.sessionOnly = false; this.pendingChanges = false;
     
    } catch (e) {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {}
      if (CredentialSecurity.isLockedError(e)) {
        this.sessionOnly = true; this.pendingChanges = true;
        console.warn('Credential storage temporarily unavailable; configuration kept in memory, original file retained');
        return;
      }
      console.error('Failed to save database atomically:', e);
      throw e;
    }
  }

  public getActiveNodeId(): string {
    return this.activeNodeId;
  }

  public setActiveNodeId(id: string): void {
    this.activeNodeId = id;
    this.save();
  }

  public exitMode(id?: string): AppSettings['routingMode'] {
    return id === undefined ? 'direct' : this.settings.routingMode === 'direct' ? 'rule' : this.settings.routingMode;
  }

  /** The remembered node and public routing mode make up a single selection. */
  public selectExit(id?: string): void {
    const settings = this.settings, activeNodeId = this.activeNodeId;
    const routingMode = this.exitMode(id);
    if (routingMode === settings.routingMode && (id === undefined || id === activeNodeId)) return;
    this.settings = { ...settings, routingMode };
    this.activeNodeId = id ?? activeNodeId;
    try { this.save(); }
    catch (error) { Object.assign(this, {settings, activeNodeId}); throw error; }
  }

  public getNodes(): ProxyNode[] {
    return this.nodes;
  }

  public saveNodes(nodes: ProxyNode[]): void {
    this.nodes = nodes;
    if (this.nodes.length === 0) {
      this.activeNodeId = '';
    } else if (!this.nodes.some((n) => n.id === this.activeNodeId)) {
      this.activeNodeId = this.nodes[0].id;
    }
    this.save();
  }

  // ---- 定向节点操作(渲染层不再全量回传列表,主进程为唯一事实源) ----

  public addNode(node: ProxyNode): void {
    this.nodes.push(node);
    // 空列表首节点即活跃,与 saveNodes 回落语义一致
    if (!this.activeNodeId) this.activeNodeId = node.id;
    this.save();
  }

  /** 编辑节点:同 id 整体替换 */
  public updateNode(node: ProxyNode): boolean {
    const idx = this.nodes.findIndex((n) => n.id === node.id);
    if (idx < 0) return false;
    const previous = this.nodes[idx];
    this.nodes[idx] = { ...node, id: previous.id };
    try { this.save(); }
    catch (error) { this.nodes[idx] = previous; throw error; }
    return true;
  }

  /** 字段级补丁(测速/星标等),id 不可变;高频调用走去抖落盘 */
  public updateNodeFields(id: string, patch: Partial<ProxyNode>): boolean {
    const idx = this.nodes.findIndex((n) => n.id === id);
    if (idx < 0) return false;
    this.nodes[idx] = { ...this.nodes[idx], ...patch, id };
    this.saveDebounced();
    return true;
  }

  public bulkUpdateNodeFields(patches: { id: string; patch: Partial<ProxyNode> }[]): number {
    if (patches.length === 0) return 0;
    const map = new Map(patches.map((p) => [p.id, p.patch]));
    let applied = 0;
    this.nodes = this.nodes.map((node) => {
      const patch = map.get(node.id);
      if (!patch) return node;
      applied++;
      return { ...node, ...patch, id: node.id };
    });
    if (applied > 0) this.saveDebounced();
    return applied;
  }

  private removeMembership(nodes: ProxyNode[], subscriptions: Subscription[]) {
    const previous = { nodes: this.nodes, subscriptions: this.subscriptions, activeNodeId: this.activeNodeId };
    this.subscriptions = subscriptions;
    try { this.saveNodes(nodes); }
    catch (error) { Object.assign(this, previous); throw error; }
    return true;
  }

  public deleteNode(id: string): boolean {
    const target = this.nodes.find(n => n.id === id);
    if (!target) return false;
    const nodes = this.nodes.filter(n => n.id !== id);
    return this.removeMembership(nodes, this.subscriptions.map(s => s.id === target.groupId
      ? { ...s, nodeCount: nodes.filter(n => n.groupId === s.id).length } : s));
  }

  public getSubscriptions(): Subscription[] {
    return this.subscriptions;
  }

  public saveSubscriptions(subs: Subscription[]): void {
    this.subscriptions = subs;
    this.save();
  }

  /** The membership, selection and usage timestamp must commit together. */
  public commitSubscription(sub: Subscription, nodes: ProxyNode[]): void {
    const previous = { nodes: this.nodes, subscriptions: this.subscriptions, activeNodeId: this.activeNodeId };
    const before = this.nodes.findIndex(n => n.groupId === sub.id);
    const others = this.nodes.filter(n => n.groupId !== sub.id);
    this.nodes = before < 0 ? others.concat(nodes) : others.slice(0, before).concat(nodes, others.slice(before));
    this.subscriptions = this.subscriptions.map(s => s.id === sub.id ? sub : s);
    if (!this.nodes.some(n => n.id === this.activeNodeId)) this.activeNodeId = nodes[0]?.id || '';
    try { this.save(); }
    catch (error) { Object.assign(this, previous); throw error; }
  }

  /**
   * 级联删除订阅及其全部节点(节点以 groupId === 订阅 id 关联)。
   * 单次落盘;活跃节点被删时由 saveNodes 语义回落(列表清空归空,否则取首节点)。
   */
  public deleteSubscriptionCascade(id: string): boolean {
    if (!this.subscriptions.some((s) => s.id === id)) return false;
    return this.removeMembership(this.nodes.filter(n => n.groupId !== id), this.subscriptions.filter(s => s.id !== id));
  }

  public getRules(): RouteRule[] {
    return this.rules;
  }

  public get savedRouting(): RoutingValues {
    return { sites: this.rules, apps: this.appRules, dns: this.dns, logLevel: this.settings.logLevel };
  }

  public get liveRouting(): RoutingValues {
    return { ...this.savedRouting, ...this.held };
  }

  public get pendingAreas() { return Object.keys(this.held) as RoutingArea[]; }

  public saveRouting(area: RoutingArea, value: RoutingValues[RoutingArea], defer: boolean) {
    const old = { rules: this.rules, appRules: this.appRules, dns: this.dns, settings: this.settings };
    const active = this.liveRouting;
    try {
      if (area === 'sites') this.saveRules(value as RouteRule[]);
      else if (area === 'apps') this.saveAppRules(value as AppRule[]);
      else if (area === 'logLevel') this.saveSettings({ logLevel: value as AppSettings['logLevel'] });
      else this.saveDns(value as DnsConfig);
    } catch (error) { Object.assign(this, old); throw error; }
    if (!defer) this.held = {};
    else if (isDeepStrictEqual(active[area], value)) delete this.held[area];
    else this.held = { ...this.held, [area]: active[area] };
  }

  /** A partial restore supersedes only the fields it actually changed.
   * Keeping other holds also keeps undo scoped to the user's earlier edits. */
  public reconcileRouting(previous: RoutingValues) {
    const saved = this.savedRouting;
    const cleared = this.pendingAreas.filter(area => !isDeepStrictEqual(previous[area], saved[area]));
    for (const area of cleared) delete this.held[area];
    return cleared;
  }

  public releaseRouting(discard = false) {
    if (discard && this.pendingAreas.length) {
      const old = { rules: this.rules, appRules: this.appRules, dns: this.dns, settings: this.settings };
      const active = this.liveRouting;
      this.rules = active.sites;
      this.appRules = active.apps;
      this.dns = active.dns;
      this.settings = { ...this.settings, logLevel: active.logLevel };
      try { this.save(); }
      catch (error) { Object.assign(this, old); throw error; }
    }
    this.held = {};
  }

  public saveRules(rules: RouteRule[]): void {
    this.rules = rules;
    this.save();
  }

  public getAppRules(): AppRule[] {
    return this.appRules;
  }

  public saveAppRules(appRules: AppRule[]): void {
    this.appRules = appRules;
    this.save();
  }

  // ---- VPN 账号(应用内直接登录第三方 VPN) ----

  public getVpnProfiles(): WireGuardProfile[] {
    return this.vpnProfiles;
  }

  /** 新增或按 id 整体替换 */
  public upsertVpnProfile(input: WireGuardProfile): boolean {
    const profile = readWireGuardProfile(input);
    if (!profile || input.credentialsUnavailable) return false;
    const idx = this.vpnProfiles.findIndex((p) => p.id === profile.id);
    if (idx >= 0) this.vpnProfiles[idx] = { ...profile, id: this.vpnProfiles[idx].id };
    else this.vpnProfiles.push(profile);
    this.save();
    return true;
  }

  public deleteVpnProfile(id: string): boolean {
    if (!this.vpnProfiles.some((p) => p.id === id)) return false;
    this.vpnProfiles = this.vpnProfiles.filter((p) => p.id !== id);
    this.save();
    return true;
  }

  public getDns(): DnsConfig {
    return this.dns;
  }

  public saveDns(dns: DnsConfig): void {
    this.dns = { ...dns, hosts: Array.isArray(dns.hosts) ? dns.hosts : [] };
    this.save();
  }

  public getSettings(): AppSettings {
    return this.settings;
  }

  public saveSettings(settings: Partial<AppSettings>): void {
    this.settings = { ...this.settings, ...settings };
    this.save();
  }

  public resetSettings(): AppSettings {
    this.settings = {
      theme: 'system',
      appearance: defaultAppearance(),
      language: 'zh-CN',
      startOnBoot: false,
      startMinimized: false,
      autoConnectOnLaunch: false,
      closeToTray: true,

      mixedPort: 2080,
      allowLan: false,
      inboundAuth: false,
      systemProxyEnabled: true,
      systemProxyBypassLan: true,

      tunEnabled: false,
      tunMtu: 9000,
      tunStack: 'native',
      tunAutoRoute: true,
      tunStrictRoute: false,
      tunDnsHijack: true,
      tunIPv6: false,
      tunEndpointIndependentNat: true,

      dnsCache: true,
      dnsOptimistic: true,

      routingMode: 'rule',
      adaptivePublicRouting: false,
      logLevel: 'info',
      clashApiEnabled: true,
      clashApiPort: 9090,

      testUrl: 'http://cp.cloudflare.com/generate_204',
      testTimeoutMs: 5000,
      testConcurrent: 10,

      webdav: {
        serverUrl: '',
        username: '',
        password: '',
        remotePath: 'BlueWingConnect',
        autoSync: false,
      },
    };
    this.save();
    delete this.held.logLevel;
    return this.settings;
  }
}
