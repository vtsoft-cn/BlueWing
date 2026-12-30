import type { HostsRecord } from '../types';
import { isValidDomain, isValidIpLiteral } from './ip';

export const hostName = (value: string) => value.trim().toLowerCase().replace(/\.$/, '');
export const mappingBase = (pattern: string) => pattern.startsWith('*.') ? pattern.slice(2) : pattern;

/** DNS names only. In particular, never turn a URL, an IP or a bare star into a suffix. */
export function isHostName(value: string): boolean {
  const name = hostName(value);
  return !name.endsWith('.') && !/^[\d.]+$/.test(name) && isValidDomain(name);
}

export function validateRecord(next: HostsRecord, rows: readonly HostsRecord[] = []): string | undefined {
  const domain = next.domain.trim();
  const base = mappingBase(domain);
  if (base !== base.trim() || !isHostName(base)) return '请填写具体域名或 *.example.com，星号只能放在最前面';
  const ip = next.ip.trim();
  if (!isValidIpLiteral(ip) || /[\[\]]/.test(ip) || (!ip.includes(':') && /(?:^|\.)0\d/.test(ip))) {
    return '请填写有效的 IPv4 或 IPv6 地址';
  }
  if (next.enabled && rows.some(r => r.id !== next.id && r.enabled && hostName(r.domain) === hostName(domain) &&
    r.ip.includes(':') === ip.includes(':'))) return '该域名已有相同类型的记录，请修改已有记录';
}

export function matchesHost(host: string, pattern: string): boolean {
  return pattern.startsWith('*.')
    ? host === pattern.slice(2) || host.endsWith(pattern.slice(1))
    : host === pattern;
}

/** The preview, diagnostics and core must agree on a single winning RR set.
 * Keep A and AAAA together and never fill a missing family from a broader rule. */
export function activeHostMappings(rows: readonly HostsRecord[] = []): HostsRecord[] {
  const valid = new Map<string, HostsRecord>();
  for (const row of rows) {
    if (!row?.enabled || typeof row.domain !== 'string' || typeof row.ip !== 'string' || validateRecord(row)) continue;
    const domain = hostName(row.domain), ip = row.ip.trim();
    valid.set(domain + (ip.includes(':') ? '/6' : '/4'), { ...row, domain, ip });
  }
  return [...valid.values()].sort((a, b) => {
    const wildcard = Number(a.domain.startsWith('*.')) - Number(b.domain.startsWith('*.'));
    return wildcard || b.domain.length - a.domain.length;
  });
}

export function matchingRecords(rows: readonly HostsRecord[] | undefined, query: string) {
  return query ? matchingActiveRecords(activeHostMappings(rows), query) : [];
}

/** Use the same normalized, specificity-ordered list for successive keystrokes. */
export function matchingActiveRecords(valid: readonly HostsRecord[], query: string) {
  if (!isHostName(query)) return [];
  const host = hostName(query);
  const pattern = valid.find(r => matchesHost(host, r.domain))?.domain;
  return pattern ? valid.filter(r => r.domain === pattern) : [];
}
