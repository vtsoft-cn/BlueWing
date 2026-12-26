import { isDeepStrictEqual } from 'node:util';
import type { Database } from '../Database';
import { canReuseNode } from '../../core/NodeRuntime';
import { settingsReload } from '../../../utils/networkSettings';

/** Take this snapshot after a remote download. A failed or slow WebDAV
 * request cannot disconnect a company session or restart a later proxy. */
export function captureRestore(db: Database) {
  return {
    selected: db.getActiveNodeId(),
    nodes: new Map(db.getNodes().map(n => [n.id, n])),
    saved: db.savedRouting,
    live: db.liveRouting,
    settings: db.getSettings(),
    subscriptions: db.getSubscriptions(),
  };
}

export function restoreNeedsReload(before: ReturnType<typeof captureRestore>, db: Database) {
  const settings = db.getSettings();
  if (settings.systemProxyEnabled !== before.settings.systemProxyEnabled ||
      settingsReload(before.settings, settings) || !isDeepStrictEqual(before.live, db.liveRouting)) return true;
  const ids = new Set<string>();
  if (settings.routingMode !== 'direct') {
    if (before.selected !== db.getActiveNodeId()) return true;
    if (before.selected) ids.add(before.selected);
  }
  for (const rule of db.liveRouting.sites) if (rule.enabled) {
    if (!['proxy', 'direct', 'block'].includes(rule.outbound)) ids.add(rule.outbound);
    if (rule.uploadFallbackId) ids.add(rule.uploadFallbackId);
  }
  const nodes = db.getNodes();
  const current = new Map(nodes.map(n => [n.id, n]));
  for (const id of ids) {
    const n = current.get(id);
    if (n ? !canReuseNode(before.nodes, n, nodes) : before.nodes.has(id)) return true;
  }
  return false;
}
