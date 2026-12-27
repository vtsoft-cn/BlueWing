import { randomUUID } from 'node:crypto';
import type { ProxyNode } from '../../types';
import { canPairUdp } from '../../utils/routingPools';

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
  // Match the defaults actually used by ConfigGenerator. Mobile files omit
  // these fields while URI imports often spell out the same settings.
  else if (n.type === 'vless') {
    value.transport ||= 'tcp';
    value.reality ??= false;
    value.tls = value.reality || (value.tls ?? false);
    value.insecure ??= false;
    if (value.tls) {
      if (!value.sni || typeof value.sni === 'string') value.sni = (value.sni || value.server).toLowerCase();
      value.fingerprint ||= 'chrome';
      if (value.alpn?.length === 0) delete value.alpn;
    }
  }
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

// A local SMUX choice does not turn a subscription node into a different
// account. Keep the stricter key for ordinary imports and raw outbounds.
export function subscriptionKey(n: ProxyNode) {
  return nodeKey(n.type === 'vless' && !n.rawOutbound ? { ...n, smuxMode: undefined } : n);
}

export function refreshedNodes(previous: ProxyNode[], parsed: ProxyNode[], groupId: string,
  other: ProxyNode[] = [], preserve = true) {
  const existing = new Map(previous.map(n => [subscriptionKey(n), n]));
  const seen = new Set<string>();
  const ids = new Map<string, string>();
  const nodes: ProxyNode[] = [];
  for (const n of parsed) {
    if (!validNode(n)) continue;
    const key = subscriptionKey(n);
    if (seen.has(key)) continue;
    seen.add(key);
    const old = existing.get(key);
    const id = old?.id ?? randomUUID();
    if (visible(n.id)) ids.set(n.id, id);
    const next = { ...n, id, groupId, name: visible(n.name) ? n.name : n.server,
      ping: old?.ping, httpLatency: old?.httpLatency, downloadSpeed: old?.downloadSpeed,
      lastTested: old?.lastTested, trafficUp: old?.trafficUp, trafficDown: old?.trafficDown,
      starred: preserve ? old?.starred : undefined };
    if (preserve && old?.smuxMode && n.type === 'vless' && !n.rawOutbound) next.smuxMode = old.smuxMode;
    nodes.push(next);
  }
  const byId = new Map([...other, ...nodes].map(n => [n.id, n]));
  const previousById = new Map(previous.map(n => [n.id, n]));
  for (const node of nodes) {
    const local = preserve && previousById.get(node.id)?.protocolFallbackId;
    // Only a local binding may refer outside this source. An upstream ID
    // must resolve within this one response, even if a local ID collides.
    const id = local || (node.protocolFallbackId && ids.get(node.protocolFallbackId));
    const udp = id && byId.get(id);
    if (udp && canPairUdp(node, udp)) node.protocolFallbackId = udp.id;
    else delete node.protocolFallbackId;
  }
  return nodes;
}
