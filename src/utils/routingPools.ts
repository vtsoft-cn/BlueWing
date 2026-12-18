import type { ProxyNode } from '../types';

export function supportsTcpPrimary(node: Partial<ProxyNode>): boolean {
  return node.type === 'vless' && !node.rawOutbound && (!node.transport || node.transport === 'tcp');
}

export function canPairUdp(primary: Partial<ProxyNode>, candidate: ProxyNode): boolean {
  return supportsTcpPrimary(primary) && !!primary.server && !!candidate.id && candidate.id !== primary.id &&
    candidate.type === 'hysteria2' && !candidate.rawOutbound && !candidate.credentialsUnavailable &&
    !!candidate.password && !candidate.insecure && !!candidate.server &&
    candidate.server.toLowerCase() === primary.server.toLowerCase();
}

export function smuxOptions(mode: ProxyNode['smuxMode']) {
  if (mode !== 'parallel' && mode !== 'reuse') return undefined;
  return { enabled: true, protocol: 'smux', max_connections: 4, min_streams: mode === 'parallel' ? 1 : 4 };
}

export function supportsIndependentConnection(node?: ProxyNode): boolean {
  if (!node || node.credentialsUnavailable) return false;
  if (node.rawOutbound) return node.rawOutbound.multiplex?.enabled === true;
  return node.type === 'vless' && !!smuxOptions(node.smuxMode);
}

// A subscription can also contain routing actions, local bypasses and groups.
// Only a concrete proxy the user chose can receive a rule's traffic.
const proxyTypes = new Set([
  'vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria', 'hysteria2',
  'tuic', 'socks', 'http', 'naive', 'anytls', 'shadowtls', 'ssh',
]);

export function canBackUpUpload(node: ProxyNode, primaryId: string): boolean {
  const outbound = node.rawOutbound || node;
  return !!node.id && node.id !== primaryId && !node.credentialsUnavailable &&
    !!outbound.server && !node.rawOutbound?.detour && proxyTypes.has(outbound.type);
}
