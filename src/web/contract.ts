import type { AppSettings, ProxyNode } from '../types';
import type { VpnProfile, VpnAuthMethod, VpnState } from '../types/corporateVpn';

export type Mode = AppSettings['routingMode'];
export type Action = 'proxy' | 'direct' | 'block';
export type Site = { id: string; pattern: string; action: Action };
export type Preferences = { port: number; autoStart: boolean; blockAds: boolean; directDns: string; remoteDns: string };
export type PublicNode = Pick<ProxyNode, 'id' | 'name' | 'type' | 'server' | 'port' | 'starred'>;
// Deliberately narrower than the desktop IPC model. Runtime ports, local
// paths, session data and credential persistence are never browser options.
export type CompanyProfile = Pick<VpnProfile, 'name' | 'protocol' | 'gateway' | 'username' | 'loginDomain'> & {
  id: string;
  authMethod: 'auth/psw' | 'auth/smsCheckCode' | 'softether/radius';
  routingPriority: number;
  targets: string[];
  tls: Pick<VpnProfile['tls'], 'caPem' | 'pinSha256' | 'serverName' | 'tunnelPinSha256'>;
};
export type Company = {
  profile: CompanyProfile;
  methods: VpnAuthMethod[];
  status: Pick<VpnState, 'state' | 'generation' | 'challenge' | 'atrustHealth' | 'trafficProtected' | 'error'> & {reason?: string};
  resources: { rules: number; hosts: number; dns: number };
};
export type VpnCommand =
  | { op: 'vpn.save'; profile: CompanyProfile }
  | { op: 'vpn.remove' | 'vpn.discover'; id: string }
  | { op: 'vpn.connect'; id: string; password: string }
  | { op: 'vpn.disconnect' | 'vpn.reprobe'; id: string; generation: number }
  | { op: 'vpn.respond'; id: string; generation: number; challengeId: string; value: string };
export type TransferCheck = {
  revision: string; added: number; duplicate: number; unsupported: number; subscriptions: number; pairs: number;
};
export type Command =
  | VpnCommand
  | { op: 'start' | 'stop' | 'restart' | 'retryNetwork' | 'forgetSync' }
  | { op: 'import'; links: string }
  | { op: 'select'; id: string; comparison?:string }
  | { op: 'remove' | 'deleteRule'; id: string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'mode'; mode: Mode }
  | { op: 'undo'; id: string }
  | { op: 'rule'; pattern: string; action: Action }
  | { op: 'save'; prefs: Preferences };
export type Event = { at: number; level: 'info' | 'warn' | 'error'; message: string };
// One server-side sample per second, scoped to the current proxy process.
export type TrafficSample = [time: number, totalUpload: number, totalDownload: number];
export type TrafficBatch = { startedAt: number | null; samples: TrafficSample[] };
export type Snapshot = {
  recovery?: import('../types/recovery').RecoveryStatus;
  publicPolicy:import('../types/publicPolicy').PublicPolicy;
  activity:{at:number;message:string}[];
  undoId?: string;
  revision: string; version: string; host: string; arch: string;
  companies: Company[]; vpnOnly: boolean;
  savedSync?: { groups:number; pairs:number };
  nodes: PublicNode[]; selected: string; mode: Mode; rules: Site[]; prefs: Preferences;
  serverTime: number; startedAt: number | null; busy: boolean; events: Event[];
};
