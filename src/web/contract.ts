import type { AppSettings, ProxyNode } from '../types';

export type Mode = AppSettings['routingMode'];
export type Action = 'proxy' | 'direct' | 'block';
export type Site = { id: string; pattern: string; action: Action };
export type Preferences = { port: number; autoStart: boolean; blockAds: boolean; directDns: string; remoteDns: string };
export type PublicNode = Pick<ProxyNode, 'id' | 'name' | 'type' | 'server' | 'port'>;
export type Command =
  | { op: 'start' | 'stop' | 'restart' }
  | { op: 'import'; links: string }
  | { op: 'select' | 'remove' | 'deleteRule'; id: string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'mode'; mode: Mode }
  | { op: 'rule'; pattern: string; action: Action }
  | { op: 'save'; prefs: Preferences };
export type Event = { at: number; level: 'info' | 'warn' | 'error'; message: string };
export type Snapshot = {
  revision: string; version: string; host: string; arch: string;
  nodes: PublicNode[]; selected: string; mode: Mode; rules: Site[]; prefs: Preferences;
  startedAt: number | null; busy: boolean; events: Event[];
};
