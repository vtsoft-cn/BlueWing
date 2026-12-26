import type { WireGuardProfile } from '../../types';

export function validateVpnId(id: string): void {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new Error('VPN 配置 ID 不正确');
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

/** Project both IPC and persisted records onto the same supported fields. */
export function readWireGuardProfile(input: unknown): WireGuardProfile | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const p = input as WireGuardProfile;
  if (p.type !== 'wireguard' || typeof p.name !== 'string' || !p.name.trim() ||
      typeof p.server !== 'string' || !p.server.trim() || !Number.isSafeInteger(p.createdAt) || p.createdAt < 0) return;
  try { validateVpnId(p.id); } catch { return; }
  const result: WireGuardProfile = {
    id: p.id, type: 'wireguard', name: p.name, server: p.server, createdAt: p.createdAt,
  };
  for (const key of ['privateKey', 'peerPublicKey', 'presharedKey', 'localAddress', 'corpDns'] as const) {
    const value = p[key];
    if (value === undefined) continue;
    if (typeof value !== 'string') return;
    result[key] = value;
  }
  for (const key of ['port', 'wireguardMtu', 'lastConnected'] as const) {
    const value = p[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0 || (key !== 'lastConnected' && value > 65535)) return;
    result[key] = value;
  }
  for (const key of ['extraRoutes', 'customDomains'] as const) {
    if (p[key] === undefined) continue;
    if (!strings(p[key])) return;
    result[key] = [...p[key]];
  }
  if (p.hosts !== undefined) {
    if (!p.hosts || typeof p.hosts !== 'object' || Array.isArray(p.hosts) || !Object.values(p.hosts).every(strings)) return;
    result.hosts = Object.fromEntries(Object.entries(p.hosts).map(([name, ips]) => [name, [...ips]]));
  }
  return result;
}

export function readWireGuardProfiles(input: unknown): WireGuardProfile[] {
  if (!Array.isArray(input)) return [];
  return input.map(readWireGuardProfile).filter((p): p is WireGuardProfile => p !== undefined);
}
