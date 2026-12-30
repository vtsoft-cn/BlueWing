import catalog from './nodeRegions.json';

export type NodeRegion = { id: string; name: string; flag: string };

const regions: [NodeRegion, RegExp][] = catalog.map(({pattern, ...region}) =>
  [region, new RegExp(pattern, 'i')]);
const other = { id: 'other', name: '其它', flag: '🌐' };

// Prefer the provider's label over the gateway hostname. Short country codes
// accept numeric suffixes (jp01) without matching words like "node" or "status".
export function detectRegion(nodeName: string, server = ''): NodeRegion {
  for (const text of [nodeName, server]) {
    if (!text) continue;
    for (const [region, pattern] of regions) {
      if (pattern.test(text) || text.includes(region.flag)) return region;
    }
  }
  return other;
}
