import type { VpnProfile as CorporateVpnProfile } from './corporateVpn';
export type ProxyType =
  | 'vless'
  | 'vmess'
  | 'trojan'
  | 'shadowsocks'
  | 'shadowsocksr'
  | 'hysteria'
  | 'hysteria2'
  | 'tuic'
  | 'wireguard'
  | 'snell'
  | 'socks'
  | 'http'
  | 'naive';

export interface ProxyNode {
  /** Runtime-only: protected data is retained on disk until unlocked. */
  credentialsUnavailable?: boolean;
  id: string;
  name: string;
  type: ProxyType;
  server: string;
  port: number;
  groupId: string;
  starred?: boolean;
  ping?: number; // ms (-1 for timeout)
  httpLatency?: number; // ms (-1 for timeout)
  downloadSpeed?: number; // bits per second
  trafficUp?: number; // bytes
  trafficDown?: number; // bytes
  lastTested?: number; // timestamp
  
  // Auth & Security
  uuid?: string;
  username?: string;
  password?: string;
  method?: string; // SS / VMess cipher
  alterId?: number; // VMess
  network?: string; // tcp, udp
  flow?: string; // xtls-rprx-vision
  smuxMode?: 'parallel' | 'reuse';
  
  // TLS & Reality
  tls?: boolean;
  sni?: string;
  alpn?: string[];
  insecure?: boolean;
  reality?: boolean;
  publicKey?: string;
  shortId?: string;
  fingerprint?: string; // chrome, firefox, etc.
  
  // Transport
  transport?: 'tcp' | 'ws' | 'grpc' | 'http' | 'xhttp';
  transportPath?: string;
  transportHost?: string;
  xhttpMode?: 'auto' | 'download' | 'upload' | 'stream-up' | 'stream-one';
  xhttpExtraHeaders?: Record<string, string>;
  
  // WireGuard specific
  privateKey?: string;
  peerPublicKey?: string;
  localAddress?: string;
  presharedKey?: string;
  mtu?: number;
  reserved?: number[];
  
  // Same-host, authenticated UDP failover for a VLESS TCP node.
  protocolFallbackId?: string;
  // Public trust anchor for a private Hysteria 2 server (PEM, never a private key).
  tlsCertificate?: string;
  // Hysteria / TUIC specific
  upMbps?: number;
  downMbps?: number;
  obfs?: string;
  congestionControl?: string; // bbr, cubic
  authStr?: string; // Hysteria 1
  protocol?: string; // Hysteria 1 protocol
  
  // Raw Sing-box Outbound JSON option fallback
  rawOutbound?: Record<string, any>;
}

export interface Subscription {
  credentialsUnavailable?: boolean;
  id: string;
  name: string;
  url: string;
  nodeCount: number;
  lastUpdate: number;
  autoUpdate: boolean;
  updateIntervalHours: number;
  status: 'idle' | 'updating' | 'success' | 'error';
  errorMessage?: string;
  userInfo?: {
    upload?: number;
    download?: number;
    total?: number;
    expire?: number;
  };
}

/** Projected for the UI only. The candidate nodes and credentials stay in the main process. */
export interface NodeBinding {
  node: string;
  owner: string;
  origin: 'rule' | 'held' | 'fallback';
}

export interface RemovalTarget {
  kind: 'node' | 'subscription';
  id: string;
}

export interface RemovalPlan extends RemovalTarget {
  label: string;
  nodeIds: string[];
  source?: string;
  binding?: NodeBinding;
  blockedName?: string;
  active?: string;
}

export interface SubscriptionReview {
  token: string;
  added: number;
  retained: number;
  removed: number;
  renamed: number;
  favorites: number;
  paired: number;
  multiplex: number;
  protectedIds: string[];
  removedIds: string[];
  replacedIds: string[];
  changes: { id?: string; name: string; type: ProxyType; server: string; port: number }[];
  blockedIds: string[];
  binding?: NodeBinding;
  activeRemoved: boolean;
}

export type SubscriptionView = Subscription & {
  review?: SubscriptionReview;
  /** Only meaningful in the current session's log. Never persisted. */
  failureAttempt?: string;
};
export type SubscriptionOutcome = boolean | 'review';

export interface RouteRule {
  id: string;
  name: string;
  enabled: boolean;
  domains?: string[]; // example.com (精确), *.example.com (包括主域和子域), geosite:cn
  ip?: string[]; // cidr, geoip:xxx
  port?: string; // 80,443, 1000:2000
  sourcePort?: string;
  network?: string; // tcp, udp
  protocol?: string; // http, tls, dns, bittorrent
  processName?: string[]; // chrome.exe
  processPath?: string[];
  /** A separate multiplex client for this rule's fixed node. */
  independentConnection?: boolean;
  /** Built-in VLESS only. Absent means automatic recovery when the local API is available. */
  independentMode?: 'reuse' | 'fresh';
  /** Explicit opt-in for a measured upload fallback on this rule only. */
  uploadFallbackId?: string;
  outbound: 'proxy' | 'direct' | 'block' | string; // 'proxy' or node ID
}

export interface RuleHealth {
  ruleId: string;
  nodeId: string;
  path: 'primary' | 'fresh' | 'backup';
  reason: 'fresh' | 'slow' | 'checking' | 'backup' | 'no-improvement' | 'rollback' | 'udp-active' | 'tcp-restored';
}

export interface AppRule {
  id: string;
  name: string;
  exePath: string;
  icon?: string;
  action: 'proxy' | 'direct' | 'block';
  enabled: boolean;
}

export interface DnsServerItem {
  id: string;
  tag: string;
  address: string; // e.g., https://1.1.1.1/dns-query, udp://223.5.5.5
  detour?: string; // 'direct' or 'proxy'
}

/** 应用内 Hosts 映射:域名 -> 指定 IP,由核心 DNS 直接返回,不修改系统 hosts 文件 */
export interface HostsRecord {
  id: string;
  domain: string; // example.com 精确匹配，*.example.com 匹配该域及任意层级子域
  ip: string; // IPv4 或 IPv6
  enabled: boolean;
  remark?: string;
}

export interface DnsConfig {
  mode: 'standard' | 'fakeip';
  remoteDns: string;
  directDns: string;
  fakeIpRange: string;
  enableDnsRouting: boolean;
  servers: DnsServerItem[];
  /** 应用内 Hosts 映射记录 */
  hosts?: HostsRecord[];
}

export interface WebDAVConfig {
  /** Encrypts cloud backup content; protected by OS storage locally. */
  backupPassphrase?: string;
  serverUrl: string;
  username: string;
  password: string;
  remotePath: string; // default: "BlueWingConnect"
  autoSync: boolean;
  lastSyncTime?: number;
}

export interface AppSettings {
  // General
  theme: 'system' | 'light' | 'dark';
  appearance?: import('./appearance').Appearance;
  language: 'zh-CN' | 'en-US';
  startOnBoot: boolean;
  startMinimized: boolean;
  autoConnectOnLaunch: boolean;
  autoCheckUpdates?: boolean;
  closeToTray: boolean;
  
  // Inbound & Proxy
  mixedPort: number;
  allowLan: boolean;
  inboundAuth: boolean;
  inboundUser?: string;
  inboundPass?: string;
  systemProxyEnabled: boolean;
  systemProxyBypassLan: boolean;
  
  // TUN Mode
  tunEnabled: boolean;
  tunMtu: number;
  tunStack: 'native' | 'system' | 'gvisor' | 'mixed';
  tunAutoRoute: boolean;
  tunStrictRoute: boolean;
  tunDnsHijack: boolean;
  tunIPv6: boolean;
  tunEndpointIndependentNat?: boolean;

  // DNS
  dnsCache?: boolean;
  dnsOptimistic?: boolean;
  
  // Core & Routing
  routingMode: 'rule' | 'global' | 'direct';
  adaptivePublicRouting?: boolean;
  logLevel: 'panic' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  clashApiEnabled: boolean;
  clashApiPort: number;
  clashApiSecret?: string;
  
  // Speed Test
  testUrl: string;
  testTimeoutMs: number;
  testConcurrent: number;
  
  // WebDAV
  webdav: WebDAVConfig;
}

export type CoreState = 'stopped' | 'starting' | 'running' | 'stopping' | 'error' | 'crashed';

/** An unavailable probe has no node measurement to save. */
export type DownloadResult = number | { unavailable: string };
export interface LatencyResult {
  latency: number; // ms; -1 = 失败
  via: 'proxy-probe' | 'unavailable' | 'proxy-port' | 'direct' | 'watchdog'; // watchdog=墙钟兜底强制结算
  reason?: string;
}

interface TrafficCounters {
  uploadSpeed: number; // bytes/s
  downloadSpeed: number; // bytes/s
  totalUpload: number; // bytes
  totalDownload: number; // bytes
}

/** Local outlet selected by the core, aggregated without destination information. */
export interface OutletTraffic extends TrafficCounters {
  tag: string;
  active: number;
  matched: boolean;
  final: boolean;
}

export interface ApplicationTraffic extends TrafficCounters {
  paths?: OutletTraffic[];
  name: string;
  recentDownload: number; // bytes in the last minute
  recentUpload: number;
}

export interface TrafficStats extends TrafficCounters {
  latency: number; // ms
  uptime: number; // seconds
  activeConnections: number;
  applications?: ApplicationTraffic[];
  applicationStatus?: 'sampling' | 'ready' | 'disabled' | 'unavailable' | 'unsupported';
}

export const LOG_WINDOW = 1000;
export interface RecordingState {
  status: 'idle' | 'recording' | 'stopped' | 'limit' | 'slow' | 'failed';
  file?: string;
}
export interface LogBatch {
  reset: boolean;
  entries: LogEntry[];
}

export interface LogEntry {
  id: string;
  timestamp: string;
  timeFormatted?: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  source: 'core' | 'app' | 'net' | 'system';
}

export interface SpeedTestResult {
  nodeId: string;
  nodeName: string;
  ping: number; // ms
  downloadSpeed?: number; // bits/s
  uploadSpeed?: number; // bits/s
  status: 'pending' | 'testing' | 'success' | 'error';
  errorMessage?: string;
}

export interface BackupData {
  corporateVpn?: CorporateVpnProfile[];
  schema_version: number;
  app_version: string;
  timestamp: number;
  nodes: ProxyNode[];
  subscriptions: Subscription[];
  routing: {
    mode: 'rule' | 'global' | 'direct';
    rules: RouteRule[];
    appRules: AppRule[];
  };
  dns: DnsConfig;
  settings: Partial<AppSettings>;
  appearance: {
    theme: string;
  };
  webdav?: Partial<WebDAVConfig>;
}

export interface ApplicationIdentity {
  process: string;
  label: string;
  paths: string[];
  icon?: string;
  lightIcon?: string;
  /** The native icon reader was interrupted. Retry with the next short batch. */
  iconPending?: boolean;
  /** Session-only application ownership. Never a process routing key. */
  applicationId?: string;
}

export interface InstalledAppInfo {
  name: string;
  exePath: string;
  icon?: string;
  publisher?: string;
  version?: string;
}

// ---------------------------------------------------------------------------
// VPN 接入(在应用内直接登录第三方 VPN 账号)
// ---------------------------------------------------------------------------

/** WireGuard 由分流核心直接提供。企业接入档案定义在 corporateVpn.ts。 */
export interface WireGuardProfile {
  type: 'wireguard';
  id: string;
  name: string;
  server: string;
  port?: number;
  privateKey?: string;
  peerPublicKey?: string;
  presharedKey?: string;
  localAddress?: string;
  wireguardMtu?: number;
  extraRoutes?: string[];
  customDomains?: string[];
  hosts?: Record<string, string[]>;
  corpDns?: string;
  createdAt: number;
  lastConnected?: number;
  /** 仅在本次运行无法解密时设置。 */
  credentialsUnavailable?: boolean;
}

export interface WireGuardRuntime {
  profileId: string;
  profileName: string;
  state: 'disconnected' | 'enabled' | 'error';
  routes: string[];
  dnsServers: string[];
  message?: string;
  since: number;
}

export interface WireGuardSplitConfig {
  routes: string[];
  hosts?: Record<string, string[]>;
  dnsServers: string[];
  domainSuffixes: string[];
  wireguard: {
    server: string;
    port: number;
    privateKey: string;
    peerPublicKey: string;
    presharedKey?: string;
    localAddress: string;
    mtu?: number;
  };
}

export interface BackupCategories {
  corporateVpn?: boolean; // Company configuration only; never credentials or sessions
  profiles: boolean; // 分组和配置 (groups + nodes)
  rules: boolean;    // 路由规则 (rules + appRules)
  settings: boolean; // 设置 (settings + dns + webdav)
}

export interface BackupPreviewItem {
  type: 'group' | 'node' | 'rule' | 'appRule' | 'setting' | 'corporateVpn';
  name: string;
  action: 'add' | 'update' | 'skip';
  detail?: string;
}

export interface BackupPreviewResult {
  valid: boolean;
  format: 'bluewing_windows' | 'bluewing_profiles' | 'singbox_config' | 'unknown';
  categories: BackupCategories;
  counts: {
    corporateVpn?: { total:number; add:number; update:number; skip:number };
    groups: { total: number; add: number; update: number; skip: number };
    nodes: { total: number; add: number; update: number; skip: number };
    rules: { total: number; add: number; update: number; skip: number };
    appRules: { total: number; add: number; update: number; skip: number };
    settings: { total: number; changed: number };
    unparseable: number;
  };
  itemsPreview: BackupPreviewItem[];
  warnings: string[];
  error?: string;
}

export interface BackupImportResult {
  success: boolean;
  message: string;
  snapshotPath?: string;
  importedCounts: {
    corporateVpn?: number;
    groups: number;
    nodes: number;
    rules: number;
    appRules: number;
    settings: number;
  };
}

export type TransferTarget = 'desktop' | 'android' | 'web';
export type TransferReview = {
  target: TransferTarget; nodes: number; groups: number; pairs: number; revision: string;
  unsupported: string[]; notes: string[]; problem: string;
};

export interface ImportDecision {
  revision: string;
  pairIds: string[];
}

export type QuickImportResult =
  | { state: 'error'; message: string }
  | { state: 'preview'; message: string; revision: string; counts: BackupImportResult['importedCounts'];
      duplicate: number; skipped: number; notes: string[]; pairs: {id:string; primary:string; backup:string}[];
      linked: number }
  | { state: 'done'; message: string; counts: BackupImportResult['importedCounts'];
      duplicate: number; skipped: number; subscriptions: string[]; notes: string[]; repaired: number };
