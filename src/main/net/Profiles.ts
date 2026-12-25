import { randomUUID } from 'node:crypto';
import type { ProxyNode } from '../../types';

const types = new Set(['vless', 'vmess', 'trojan', 'shadowsocks', 'shadowsocksr', 'hysteria', 'hysteria2',
  'tuic', 'wireguard', 'snell', 'socks', 'http', 'naive']);
export const visible = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && !/[\x00-\x1f\x7f]/.test(s);
const hasSecret = (s: unknown) => visible(s) && !s.startsWith('enc:');
export function validNode(n: ProxyNode) {
  if (!n || !types.has(n.type) || !visible(n.server) || /[\s/\\?#@]/.test(n.server) ||
    !Number.isInteger(n.port) || n.port < 1 || n.port > 65535 || n.credentialsUnavailable) return false;
  const out = n.rawOutbound;
  if (out && (out.type !== n.type || out.server !== n.server || out.server_port !== n.port)) return false;
  switch (n.type) {
    case 'vless': case 'vmess': return hasSecret(n.uuid ?? out?.uuid);
    case 'tuic': return hasSecret(n.uuid ?? out?.uuid) && hasSecret(n.password ?? out?.password);
    case 'wireguard': return hasSecret(n.privateKey ?? out?.private_key);
    case 'hysteria': return hasSecret(n.authStr ?? n.password ?? out?.auth_str ?? out?.auth);
    case 'socks': case 'http': return !n.username || hasSecret(n.password ?? out?.password);
    default: return hasSecret(n.password ?? out?.password);
  }
}

// Endpoint alone is never a node identity. Distinct accounts, transports,
// routes through a relay and TLS options at the same address must coexist.
export function nodeKey(n: ProxyNode) {
  const { id, groupId, name, starred, ping, httpLatency, lastTested, downloadSpeed,
    trafficUp, trafficDown, credentialsUnavailable, protocolFallbackId, ...rest } = n;
  const value = { ...rest, server: String(n.server).toLowerCase() };
  if (value.rawOutbound) value.rawOutbound = { ...value.rawOutbound, tag: undefined };
  return JSON.stringify(value, (_key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)) : v);
}

export function subscriptionUrl(text: string): URL | undefined {
  if (!/^https?:\/\/[^\s]+$/i.test(text)) return;
  try {
    const url = new URL(text);
    if (!url.username && !url.password && url.hostname) return url;
  } catch {}
}

/** Refresh one subscription without invalidating node bookmarks, active
 * selections or per-node rules when a server merely reorders its output. */
export function refreshedNodes(previous: ProxyNode[], parsed: ProxyNode[], groupId: string) {
  const existing = new Map(previous.map(n => [nodeKey(n), n]));
  const seen = new Set<string>();
  const ids = new Map<string, string>();
  const nodes: ProxyNode[] = [];
  for (const n of parsed) {
    if (!validNode(n)) continue;
    const key = nodeKey(n);
    if (seen.has(key)) continue;
    seen.add(key);
    const old = existing.get(key);
    const id = old?.id ?? randomUUID();
    if (visible(n.id)) ids.set(n.id, id);
    const next = { ...n, id, groupId, name: visible(n.name) ? n.name : n.server,
      ping: old?.ping, httpLatency: old?.httpLatency, downloadSpeed: old?.downloadSpeed,
      lastTested: old?.lastTested, trafficUp: old?.trafficUp, trafficDown: old?.trafficDown,
      starred: old?.starred };
    nodes.push(next);
  }
  for (const node of nodes) {
    if (node.protocolFallbackId) node.protocolFallbackId = ids.get(node.protocolFallbackId);
  }
  return nodes;
}
