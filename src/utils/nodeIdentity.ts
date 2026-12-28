import type { ProxyNode } from '../types';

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

export function sameNodeConfig(left: ProxyNode, right: ProxyNode) {
  return left.id === right.id && left.protocolFallbackId === right.protocolFallbackId &&
    !!left.credentialsUnavailable === !!right.credentialsUnavailable && nodeKey(left) === nodeKey(right);
}
