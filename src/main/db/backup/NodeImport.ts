import { randomUUID } from 'node:crypto';
import type { ProxyNode } from '../../../types';
import { canPairUdp } from '../../../utils/routingPools';

const endpoint = (n: ProxyNode) => JSON.stringify([n.type, n.server?.toLowerCase(), n.port]);

// Resolve identities before copying references. Source and destination IDs are
// local to each installation. A server can host multiple unrelated accounts.
export function planNodeMerge(current: ProxyNode[], incoming: ProxyNode[]) {
  const byId = new Map(current.map(n => [n.id, n]));
  const byAddress = new Map<string, ProxyNode[]>();
  for (const n of current) {
    const key = endpoint(n);
    const bucket = byAddress.get(key) ?? [];
    bucket.push(n);
    byAddress.set(key, bucket);
  }
  const used = new Set(byId.keys());
  const mapped = new Map<string, string>();
  const updates = new Set<string>();
  const sources = new Map<string, ProxyNode>();
  for (const n of incoming) {
    if (!n.id || sources.has(n.id)) throw new Error('备份中存在缺失或重复的节点编号，请重新导出。');
    sources.set(n.id, n);
    const exact = byId.get(n.id);
    const candidates = byAddress.get(endpoint(n)) ?? [];
    const match = exact && endpoint(exact) === endpoint(n) ? exact :
      candidates.length === 1 ? candidates[0] : undefined;
    if (match && !updates.has(match.id) && (!n.uuid || !match.uuid || n.uuid === match.uuid)) {
      mapped.set(n.id, match.id);
      updates.add(match.id);
    } else {
      const id = used.has(n.id) ? randomUUID() : n.id;
      used.add(id);
      mapped.set(n.id, id);
    }
  }

  // A complete pair carries its own transport and trust settings. A stale
  // rawOutbound, password or insecure flag must not shadow those settings.
  const paired = new Set<string>();
  for (const n of incoming) {
    const udp = n.protocolFallbackId && sources.get(n.protocolFallbackId);
    if (n.uuid && udp && canPairUdp(n, udp)) {
      paired.add(n.id);
      paired.add(udp.id);
    }
  }
  for (const n of incoming) {
    const id = mapped.get(n.id)!;
    const existing = byId.get(id);
    const next = paired.has(n.id) ? { ...n, id } : { ...existing, ...n, id };
    if (n.protocolFallbackId) {
      // Do not attach a backup to an unrelated local node with a coincident ID.
      if (paired.has(n.id)) next.protocolFallbackId = mapped.get(n.protocolFallbackId);
      else if (existing?.protocolFallbackId) next.protocolFallbackId = existing.protocolFallbackId;
      else delete next.protocolFallbackId;
    }
    byId.set(id, next);
  }
  return { nodes: [...byId.values()], mapped, updates };
}
