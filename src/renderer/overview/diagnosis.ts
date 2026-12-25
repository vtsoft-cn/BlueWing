import { addressPattern, matchesSite, validSiteRule } from '../../utils/sitePatterns';
import type { RouteRule } from '../../types';
import type { VpnTarget, VpnSnapshot } from '../../types/corporateVpn';
import { orderedVpnProfiles } from '../../utils/vpnRouting';
import { isValidDomain, isValidIpLiteral } from '../../utils/ip';
import { vpnState } from './outlets';

export type Destination = { host: string; port: number; ip: boolean; origin: string };

export function parseDestination(value: string): Destination | undefined {
  let raw = value.trim();
  if (!raw || raw.length > 4096 || /[\u0000-\u001f\\]/.test(raw)) return;
  if (raw.includes(':') && isValidIpLiteral(raw) && !raw.startsWith('[')) raw = '[' + raw + ']';
  try {
    const url = new URL(raw.includes('://') ? raw : 'https://' + raw);
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    const port = Number(url.port || (url.protocol === 'http:' ? 80 : 443));
    const ip = isValidIpLiteral(host);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || port < 1 ||
        (!ip && !isValidDomain(host))) return;
    // Return only the origin. Drop query strings, path and fragment before
    // handing an input to another page, even for pasted signed links.
    return {host, port, ip, origin: url.origin};
  } catch {
    return;
  }
}

function ipParts(addr: string) {
  if (!isValidIpLiteral(addr)) return;
  if (!addr.includes(':')) return addr.split('.').map(Number);
  const [a,b] = addr.replace(/^\[|\]$/g, '').split('::');
  const hi = a ? a.split(':') : [];
  const lo = b ? b.split(':') : [];
  const groups: string[] = [...hi, ...Array(8 - hi.length - lo.length).fill('0'), ...lo];
  return groups.flatMap(group => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]);
}

export function containsAddress(cidr: string, address: string) {
  if (cidr.endsWith('.*')) {
    try { cidr = addressPattern(cidr).value; } catch { return false; }
  }
  const [base, prefix, ...extra] = cidr.split('/');
  const lhs = ipParts(base);
  const rhs = ipParts(address);
  if (!lhs || !rhs || lhs.length !== rhs.length || extra.length || (prefix !== undefined && !/^\d+$/.test(prefix))) return false;
  const bits = prefix === undefined ? lhs.length * 8 : Number(prefix);
  return bits <= lhs.length * 8 && lhs.every((octet, i) => {
    const rightShift = Math.min(8, Math.max(0, 8 * (i + 1) - bits));
    return (octet >>> rightShift) === (rhs[i] >>> rightShift);
  });
}

function portMatches(port: number, pattern: string) {
  const [start, end = start] = pattern.trim().split(':');
  return port >= Number(start || 1) && port <= Number(end || 65535);
}

function addressesMatch(d: Destination, record: {domains?: string[]; cidrs?: string[]}, company = false) {
  return d.ip ? record.cidrs?.some(group => containsAddress(group, d.host))
    : record.domains?.some(suffix => matchesSite(d.host, company ? '*.' + suffix : suffix));
}

export function configuredMatches(d: Destination, rules: RouteRule[]) {
  return rules.filter(r => r.enabled && validSiteRule(r) && (!r.network || r.network === 'tcp') &&
    (!r.port || r.port.split(',').some(p => portMatches(d.port,p))) &&
    addressesMatch(d, {domains: r.domains, cidrs: r.ip}));
}

export function vpnMatches(d: Destination, snapshot: VpnSnapshot) {
  const matches = (t: VpnTarget) => !t.guardOnly && (!t.network || t.network === 'tcp') &&
    (!t.ports?.length || t.ports.some(p => portMatches(d.port,p))) && addressesMatch(d, t, true);
  return orderedVpnProfiles(snapshot.profiles).flatMap(profile => {
    const state = vpnState(snapshot, profile.id);
    const resources = state?.resources;
    const sources: string[] = [];
    if (profile.targets.some(matches)) sources.push('自定义规则');
    if (profile.hosts[d.host]?.length) sources.push('固定解析');
    if (snapshot.discoveredTargets?.[profile.id]?.some(matches)) sources.push('自动识别');
    if (resources?.targets.some(matches) || resources?.hosts[d.host]?.length) sources.push('网关资源');
    return sources.length ? [{ profile, sources, connected: state?.state === 'connected' }] : [];
  });
}
