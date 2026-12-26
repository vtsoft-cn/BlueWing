import { isDeepStrictEqual } from 'node:util';
import type { NodeBinding, ProxyNode, RemovalPlan, RemovalTarget, RouteRule } from '../../types';
import type { Database } from '../db/Database';

type Store = Pick<Database, 'getNodes' | 'getSubscriptions' | 'getActiveNodeId' | 'getSettings' | 'getRules' |
  'liveRouting' | 'deleteNode' | 'deleteSubscriptionCascade'>;

/** A saved or still-running rule must remain valid, even across a later undo.
 * Pairings wholly inside the removal can disappear together. */
export function nodeBindings(remaining: ProxyNode[], rules: RouteRule[], live: RouteRule[]) {
  const refs = new Map<string, NodeBinding>();
  for (const [list, origin] of [[live === rules ? [] : live, 'held'], [rules, 'rule']] as const) {
    for (const rule of list) {
      for (const node of [rule.outbound, rule.uploadFallbackId]) {
        if (node) refs.set(node, { origin, node, owner: rule.name || rule.domains?.[0] || rule.ip?.[0] || rule.id });
      }
    }
  }
  for (const n of remaining) if (n.protocolFallbackId) {
    refs.set(n.protocolFallbackId, { origin: 'fallback', node: n.protocolFallbackId, owner: n.name });
  }
  return refs;
}

export function inspectRemoval(db: Store, running: boolean, target: RemovalTarget): RemovalPlan | undefined {
  if (!target?.id || (target.kind !== 'node' && target.kind !== 'subscription')) return;
  const { kind, id } = target;
  const all = db.getNodes();
  const deleting = all.filter(n => kind === 'node' ? n.id === id : n.groupId === id);
  const source = kind === 'node' ? deleting[0]?.groupId : id;
  const sub = db.getSubscriptions().find(s => s.id === source);
  const item = kind === 'node' ? deleting[0] : sub;
  if (!item) return;
  const ids = new Set(deleting.map(n => n.id));
  const refs = nodeBindings(all.filter(n => !ids.has(n.id)), db.getRules(), db.liveRouting.sites);
  const blocked = deleting.find(n => refs.has(n.id));
  const selected = running && db.getSettings().routingMode !== 'direct' && deleting.find(n => n.id === db.getActiveNodeId());
  return {
    kind, id, label: item.name, nodeIds: [...ids],
    ...(sub && { source: sub.id }),
    ...(blocked && { binding: refs.get(blocked.id), blockedName: blocked.name }),
    ...(selected && { active: selected.name || selected.server }),
  };
}

/** Recheck synchronously with the write. The dialog may have been open while
 * a refresh completed, a node was selected from the tray or a rule changed. */
export function removeReviewed(db: Store, running: boolean, review: RemovalPlan): 'removed' | 'changed' | 'blocked' {
  const current = inspectRemoval(db, running, review);
  if (!current) return 'changed';
  if (current.binding || current.active) return 'blocked';
  if (!isDeepStrictEqual(current, review)) return 'changed';
  const removed = current.kind === 'node' ? db.deleteNode(current.id) : db.deleteSubscriptionCascade(current.id);
  return removed ? 'removed' : 'changed';
}
