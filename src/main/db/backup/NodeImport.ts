import { randomUUID } from 'node:crypto';
import type { ProxyNode, Subscription } from '../../../types';
import { subscriptionUrl } from '../../net/Profiles';
import { canPairUdp } from '../../../utils/routingPools';

const endpoint = (n: ProxyNode) => JSON.stringify([n.groupId || 'default', n.type, n.server?.toLowerCase(), n.port]);
const groupKey = (s: Subscription) => s.url ? 'url:' + (subscriptionUrl(s.url)?.href || s.url) : 'name:' + s.name;

export function countMembers(subscriptions: Subscription[], nodes: ProxyNode[]) {
  const totals = new Map<string,number>();
  for (const node of nodes) totals.set(node.groupId, (totals.get(node.groupId) || 0) + 1);
  return subscriptions.map(s => ({ ...s, nodeCount: totals.get(s.id) || 0 }));
}

/** A source ID belongs to its installation. Resolve it before deduplicating
 * the nodes or sandboxing the IDs referenced by routes and fallback pairs. */
export function planProfileMerge(
  local: Subscription[], current: ProxyNode[], subscriptions: Subscription[], incoming: ProxyNode[]
) {
  const groups = new Map(local.map(s => [s.id, s]));
  const used = new Set(['default', ...groups.keys(), ...current.map(n => n.groupId)]);
  const indexed = new Map(local.map(s => [groupKey(s), s.id]));
  const mapped = new Map<string, string>(), updatedGroups = new Set<string>();
  for (const source of subscriptions) {
    if (!source.id || mapped.has(source.id)) throw new Error('备份中存在缺失或重复的订阅编号，请重新导出。');
    const key = groupKey(source);
    const match = indexed.get(key);
    const id = match || (used.has(source.id) ? randomUUID() : source.id);
    used.add(id);
    indexed.set(key, id);
    mapped.set(source.id, id);
    if (match) updatedGroups.add(source.id);
    groups.set(id, { ...groups.get(id), ...source, id });
  }
  const nodes = incoming.map(n => ({ ...n, groupId: mapped.get(n.groupId) || 'default' }));
  const plan = planNodeMerge(current, nodes);
  return { ...plan, subscriptions: countMembers([...groups.values()], plan.nodes), updatedGroups };
}

function sameAccount(a: ProxyNode, b: ProxyNode) {
  // Missing values from a non-secret backup can be filled by the local
  // profile. Two explicit accounts on the same host must remain separate.
  for (const key of ['uuid', 'username', 'password', 'privateKey', 'authStr'] as const) {
    const left = a[key] || a.rawOutbound?.[key], right = b[key] || b.rawOutbound?.[key];
    if (left && right && left !== right) return false;
  }
  return true;
}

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
    const candidates = (byAddress.get(endpoint(n)) ?? []).filter(c => sameAccount(c, n));
    const match = exact && candidates.includes(exact) ? exact : candidates.length === 1 ? candidates[0] : undefined;
    if (match && !updates.has(match.id)) {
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
