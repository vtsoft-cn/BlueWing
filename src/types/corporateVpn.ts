export type VpnProtocol = 'easyconnect' | 'atrust' | 'softether';
export type VpnOutlet = 'direct' | 'proxy' | 'vpn';
export interface VpnTarget {
  guardOnly?: boolean;
  gatewayResolves?: boolean;
  domains: string[];
  cidrs: string[];
  ports?: string[];
  network?: 'tcp' | 'udp';
}
export interface VpnProfile {
  id: string;
  name: string;
  protocol: VpnProtocol;
  gateway: { host: string; port: number };
  username: string;
  authMethod: string;
  loginDomain: string;
  authName?: string;
  authChoices?: VpnAuthMethod[];
  diagnosticMode?: 'off' | 'detail' | 'full';
  trafficMode?: 'split' | 'vpn' | 'custom';
  autoDiscoverPrivate?: boolean;
  routingPriority?: number;
  customRouting?: { domestic: VpnOutlet; foreign: VpnOutlet; lan: VpnOutlet };
  rememberPassword: boolean;
  rememberSession: boolean;
  tls: {
    caPem?: string;
    pinSha256?: string;
    tunnelPinSha256?: string;
    serverName?: string;
    trustMode?: 'auto' | 'strict';
    autoTrustAnchor?: 'system' | 'pin';
  };
  targets: VpnTarget[];
  hosts: Record<string, string[]>;
  bindInterface: string;
  socksPort: number;
  dnsPort: number;
}
export interface VpnAuthMethod {
  loginDomain: string;
  authType: string;
  authName: string;
  supported: boolean;
}
export interface VpnCertificate {
  fingerprint: string;
  subject: string;
  issuer: string;
  validTo: string;
  chainTrusted: boolean;
  validFrom?: string;
  dnsNames?: string[];
  ipAddresses?: string[];
  trustIssues?: string[];
  verificationError?: string;
}
export interface VpnResources {
  targets: VpnTarget[];
  hosts: Record<string, string[]>;
  dnsServers: string[];
}
export interface VpnChallenge {
  id: string;
  generation: number;
  profileId: string;
  kind: 'otp' | 'otp-or-sms' | 'sms' | 'image' | 'structured' | 'confirm-sms';
  title: string;
  expiresAt: number;
  imageBase64?: string;
  mime?: string;
}
/** aTrust endpoint reachability, independent of the local policy check. */
export interface ATrustHealth {
  groups: number;
  failedGroups: number;
  checking: boolean;
  lastCheckedAt: number;
  lastSuccessAt: number;
  nextProbeAt: number;
  sessionRetrying: boolean;
}
export interface VpnState {
  atrustHealth?: ATrustHealth;
  trafficProtected?: boolean;
  state:
    | 'idle'
    | 'starting'
    | 'authenticating'
    | 'waiting_user'
    | 'applying_policy'
    | 'connected'
    | 'failed'
    | 'stopping'
    | 'reconnect_wait';
  generation: number;
  profileId?: string;
  challenge?: VpnChallenge;
  error?: string;
  errorDetail?: { stage: string; message: string; serverCode?: string; endpoint?: string; tunnelStatus?: number };
  resources?: VpnResources;
  requiresCoreRebuild?: boolean;
  revision?: string;
  coreAvailable?: boolean;
  preparingRouting?: boolean;
}
export interface VpnDiagnosticStep {
  event: string;
  title: string;
  time: string;
  elapsedMs?: number;
  deltaMs?: number;
  message?: string;
  record?: string;
  raw: string;
}
export interface VpnDiagnosticReport {
  attempt?: string;
  previousSuccess?: string;
  steps: VpnDiagnosticStep[];
  partial: boolean;
}
export interface VpnSnapshot {
  profiles: VpnProfile[];
  state: VpnState;
  states: Record<string, VpnState>;
  defaultProfileId?: string;
  encryptionAvailable: boolean;
  passwordSaved?: Record<string, boolean>;
  diagnostics?: Record<string, { exists: boolean; path: string; mode: string; error?: string; attempt?: string; discovery?: string }>;
  discoveredTargets?: Record<string, VpnTarget[]>;
  warnings?: string[];
}
export interface VpnRuntimeProfile {
  profile: VpnProfile;
  socksUser: string;
  socksPassword: string;
  routePath: string;
  guardPath: string;
  dnsPath: string;
  gatewayDnsPath?: string;
  internetPath?: string;
  internetDnsPath?: string;
  discoveredGuardPath?: string;
  packet?: VpnPacketLink & { icmp?: VpnPacketLink };
}
export interface VpnPacketLink { privateKey: string; publicKey: string; port?: number; serverPublicKey?: string; loopbackInterface?: string }
export interface VpnRuntime {
  companyResourcesOnly?: boolean;
  profiles: VpnRuntimeProfile[];
  coreProcessName: string;
  privateProxy?: { port: number; user: string; password: string; rulePath: string };
}
/** Minimal identity of the session(s) shown in a confirmation dialog. */
export type VpnDisconnectCheck = Pick<VpnState, 'generation' | 'state'> & { profileId: string };

export interface CorporateVpnAPI {
  snapshot(): Promise<VpnSnapshot>;
  save(
    profile: VpnProfile,
  ): Promise<{ profile: VpnProfile; requiresCoreRebuild: boolean }>;
  remove(id: string): Promise<void>;
  connect(id: string, password: string): Promise<void>;
  disconnect(id?: string, expected?: VpnDisconnectCheck[]): Promise<void>;
  discover(id: string): Promise<VpnAuthMethod[]>;
  certificate(id: string): Promise<VpnCertificate>;
  respond(id: string, generation: number, value: string, profileId: string): Promise<void>;
  clearCredentials(id: string): Promise<void>;
  savePassword(id: string, password: string, remember: boolean): Promise<void>;
  listHttp(id: string): Promise<import('./exchanges').ExchangeIndex[]>;
  readHttp(id: string, name: string): Promise<import('./exchanges').HttpExchange>;
  readDiagnostics(id: string, attempt?: string): Promise<VpnDiagnosticReport>;
  openDiagnostics(id: string): Promise<void>;
  clearDiagnostics(id: string): Promise<void>;
  reprobe(id: string, generation: number): Promise<boolean>;
  clearDiscoveredTargets(id: string): Promise<void>;
  apply(): Promise<boolean>;
  onState(callback: (state: VpnState) => void): () => void;
}
