import type { VpnProfile, VpnSnapshot, VpnTarget } from '../../types/corporateVpn';
import { isValidIpLiteral } from '../../utils/ip';
import { containsAddress, matchesSite } from '../../utils/sitePatterns';
import { orderedVpnProfiles } from '../../utils/vpnRouting';
import { matchesVpnAddress, matchesVpnTarget, parseDestination, type Destination } from '../overview/diagnosis';

export type ResourceRow = { target: VpnTarget; source: string; learned?: boolean };

export function resourceRows(profile: VpnProfile, snapshot: VpnSnapshot): ResourceRow[] {
  const current = snapshot.states[profile.id];
  const resources = current?.resources;
  const historical = current?.state === 'idle' || current?.state === 'failed';
  const learned = profile.autoDiscoverPrivate !== false && (profile.trafficMode ?? 'split') === 'split'
    ? snapshot.discoveredTargets?.[profile.id] ?? [] : [];
  return [
    ...profile.targets.map(target => ({ target, source:'用户自定义' })),
    ...Object.entries({ ...resources?.hosts, ...profile.hosts }).map(([domain, ips]) => ({
      target:{ domains:[domain], cidrs:ips },
      source:Object.hasOwn(profile.hosts,domain) ? '用户固定解析' : historical ? '上次网关解析' : '网关固定解析',
    })),
    ...learned.map(target => ({ target, source:'自动识别', learned:true })),
    ...(resources?.targets ?? []).map(target => ({
      target, source:profile.protocol === 'softether' ? (historical ? '上次网络发现' : '网络发现')
        : (historical ? '上次网关下发' : '网关下发'),
    })),
  ];
}

// A text search can also find rules that contain a concrete destination.
// Keep port / protocol mismatches visible so the user can see why it failed.
export function filterResources(rows: ResourceRow[], query: string): (ResourceRow & { match?: string })[] {
  const text = query.trim().toLowerCase();
  if (!text) return rows;
  const address = parseDestination(text);
  const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
  const results: (ResourceRow & { match?: string })[] = [];
  for (const row of rows) {
    const { target,source } = row;
    // Show what actually matched, even when the rule has hundreds of other
    // addresses. The original order is still available in the disclosure.
    const match = target.domains.find(value=>value.toLowerCase().includes(text)) ??
      target.cidrs.find(value=>value.includes(text)) ??
      (address && (address.ip ? target.cidrs.find(value=>containsAddress(value,address.host))
        : target.domains.find(value=>matchesSite(address.host,'*.' + value))));
    if (match) {
      results.push({...row,match});
      continue;
    }
    if (source.includes(text) || target.network === text || target.ports?.some(p => {
      if (p.includes(text)) return true;
      if (!port || !p.includes(':')) return false;
      const [start,end] = p.split(':').map(Number);
      return start <= port && port <= end;
    })) results.push(row);
  }
  return results;
}

// A matching domain/subnet is insufficient: a service can be on another
// port, UDP only, or protected by a guard without a forwarding rule.
export function checkResource(rows: ResourceRow[], address: Destination) {
  const covered = rows.find(row => !row.learned && matchesVpnTarget(address,row.target));
  if (covered) return { covered };
  const other = rows.find(row => !row.learned && matchesVpnAddress(address,row.target));
  if (!other) return {};
  const {target} = other;
  const service = target.guardOnly ? '仅保护，不转发'
    : (target.network?.toUpperCase() || 'TCP') + ' ' + (target.ports?.join('、') || '全部端口');
  return { other: other.source + '规则（' + service + '）未包含 TCP ' + address.port + '。' };
}

type Span = [number, number];
function portSpans(target: VpnTarget): Span[] {
  if (!target.ports?.length) return [[1,65535]];
  return target.ports.map<Span>(value => {
    const [a,b = a] = value.split(':').map(Number);
    return [a,b];
  }).sort((a,b) => a[0] - b[0]);
}

function commonPorts(a: Span[], b: Span[]): Span | undefined {
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const start = Math.max(a[i][0], b[j][0]);
    const end = Math.min(a[i][1], b[j][1]);
    if (start <= end) return [start,end];
    if (a[i][1] < b[j][1]) i++; else j++;
  }
}

type Entry = {
  profile: VpnProfile; key: string; value: string;
  ports: Span[]; source: string; network?: VpnTarget['network'];
};
export type ResourceOverlap = {
  peer: VpnProfile; target: string; network:'tcp'|'udp'; ports: Span;
  ownSource: string; peerSource: string; first: VpnProfile;
};

// Sort reversed domain labels and network bits. Prefixes nest, so only
// ancestors can overlap a given entry. No profile-by-profile Cartesian join.
function networkKey(cidr: string) {
  const [ip, bits = '32'] = cidr.split('/');
  if (ip.includes(':') || !isValidIpLiteral(ip) || !(+bits > 0 && +bits <= 32)) return;
  const binary = ip.split('.').map(n => (+n).toString(2).padStart(8,'0')).join('');
  const prefix = binary.slice(0, +bits);
  const base = prefix.padEnd(32,'0').match(/.{8}/g)!.map(s => parseInt(s,2)).join('.');
  return { key:'i' + prefix, value:+bits === 32 ? base : base + '/' + bits };
}

/** Return representative overlaps, never change gateway or local priorities.
 * The address checker handles guard-only and learned routes separately. */
export function resourceOverlaps(snapshot: VpnSnapshot, selected: string) {
  const examples: ResourceOverlap[] = [];
  if (snapshot.profiles.length < 2) return { examples, limited:false };
  const ordered = orderedVpnProfiles(snapshot.profiles);
  const ranks = new Map(ordered.map((p,i) => [p.id,i]));
  const entries: Entry[] = [];
  let budget = 100_000;
  // Avoid blocking navigation on pathological configurations. Never report
  // that an incomplete scan proved the absence of overlapping routes.
  scan: for (const profile of ordered) {
    for (const {target,source,learned} of resourceRows(profile,snapshot)) {
      if (learned || target.guardOnly || (target.network === 'udp' && profile.protocol !== 'softether')) continue;
      budget -= 1 + (target.ports?.length ?? 0);
      if (budget < 0) break scan;
      const base = {profile,source,ports:portSpans(target),network:target.network};
      for (const domain of target.domains) {
        if (--budget < 0 || entries.length >= 24000) { budget = -1; break scan; }
        const value = domain.toLowerCase().replace(/^\*\./,'').replace(/\.$/,'');
        entries.push({...base, value, key:'d.' + value.split('.').reverse().join('.') + '.'});
      }
      for (const cidr of target.cidrs) {
        if (--budget < 0 || entries.length >= 24000) { budget = -1; break scan; }
        const network = networkKey(cidr);
        if (network) entries.push({...base,...network});
      }
    }
  }
  entries.sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const stack: Entry[] = [];
  const seen = new Set<string>();
  let work = 150000;
  for (const entry of entries) {
    while (stack.length && !entry.key.startsWith(stack[stack.length - 1].key)) stack.pop();
    for (const prior of stack) {
      if (--work < 0) return { examples, limited:true };
      const [own,peer] = entry.profile.id === selected ? [entry,prior] : [prior,entry];
      if (own.profile.id !== selected || peer.profile.id === selected ||
          (own.network && peer.network && own.network !== peer.network)) continue;
      const network = own.network || peer.network || 'tcp';
      if (network === 'udp' && (own.profile.protocol !== 'softether' || peer.profile.protocol !== 'softether')) continue;
      work -= own.ports.length + peer.ports.length;
      const ports = commonPorts(own.ports,peer.ports);
      if (!ports) continue;
      const key = [peer.profile.id,entry.key,network,...ports].join('|');
      if (seen.has(key)) continue;
      if (examples.length === 48) return { examples, limited:true };
      seen.add(key);
      const first = ranks.get(selected)! < ranks.get(peer.profile.id)! ? own.profile : peer.profile;
      examples.push({peer:peer.profile, target:entry.value, network, ports, first,
        ownSource:own.source, peerSource:peer.source});
    }
    stack.push(entry);
  }
  return { examples, limited:budget < 0 };
}
