import type { ProxyNode } from '../types';
import { formatEndpoint } from './ip';
import { detectRegion } from './nodeRegion';

export type NodeGroup = { id: string; name: string };
const fold = (text: string) => text.normalize('NFKC').trim().toLowerCase();

// Index only what a user can see. Searching a password or a subscription
// URL should never identify a matching account.
export function indexNodes(nodes: ProxyNode[], subscriptions: readonly NodeGroup[] = []) {
  const names = new Map(subscriptions.map(s => [s.id, s.name]));
  const byId = new Map<string, ProxyNode>();
  const regions = new Map<string, ReturnType<typeof detectRegion>>();
  const groups = new Map<string, number>();
  const keywords = new Map<string, string>();
  const seen = new Set<string>();
  const repeated = new Set<string>();
  let favorites = 0;
  for (const node of nodes) {
    const region = detectRegion(node.name, node.server);
    const group = node.groupId || 'default';
    const label = fold(node.name);
    if (seen.has(label)) repeated.add(label);
    else seen.add(label);
    byId.set(node.id, node);
    regions.set(node.id, region);
    groups.set(group, (groups.get(group) ?? 0) + 1);
    if (node.starred) favorites++;
    keywords.set(node.id, fold([
      node.name, formatEndpoint(node.server, node.port), node.type, node.transport,
      node.reality ? 'reality' : node.tls ? 'tls' : '',
      region.name, region.id, region.flag, names.get(group) || (group === 'default' ? '自建 未分组 手动导入' : ''),
    ].join(' ')));
  }
  function match(query: string, favoritesOnly = false) {
    const terms = fold(query).split(/\s+/).filter(Boolean);
    return (node: ProxyNode) => (!favoritesOnly || !!node.starred) &&
      terms.every(term => keywords.get(node.id)?.includes(term));
  }
  function address(node: ProxyNode) {
    const endpoint = formatEndpoint(node.server, node.port);
    if (!repeated.size || !repeated.has(fold(node.name))) return endpoint;
    const source = node.groupId && node.groupId !== 'default' ? names.get(node.groupId) : '手动导入';
    return source ? source + ' · ' + endpoint : endpoint;
  }
  return { byId, regions, groups, names, favorites, match, address };
}
