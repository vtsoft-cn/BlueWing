import { randomUUID } from 'node:crypto';
import type { ProxyNode } from '../../types';
import { canPairUdp } from '../../utils/routingPools';
import { nodeKey } from '../../utils/nodeIdentity';
export { nodeKey };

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
