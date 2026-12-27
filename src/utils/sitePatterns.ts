import type { AppRule, HostsRecord, RouteRule } from '../types';
import { activeHostMappings, mappingBase, matchesHost } from './hostMappings';
import { isValidDomain, isValidIpLiteral } from './ip';

export type SitePattern = {
  /** Normalized notation shown to users and kept in routing rules. */
  text: string;
  kind: 'exact' | 'suffix' | 'ip' | 'network';
  value: string;
};

const advanced = /^(?:regexp|keyword):.+|^geosite:[a-zA-Z0-9_@.-]+$/;
const invalid = '请填写 *.example.com、具体域名或 IP 地址';

function ipPattern(ip: string, prefix?: string): SitePattern {
  if (!isValidIpLiteral(ip) || /^\[|\]$/.test(ip) || /(?:^|\.)0\d/.test(ip) && !ip.includes(':')) throw Error(invalid);
  if (ip.includes(':')) ip = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  if (prefix === undefined) return { text: ip, kind: 'ip', value: ip };
  const bits = Number(prefix);
  if (!/^(0|[1-9]\d*)$/.test(prefix) || bits > (ip.includes(':') ? 128 : 32)) throw Error('网段长度无效');
  const text = ip + '/' + bits;
  return { text, kind: 'network', value: text };
}

/** Parse the address locally. Never resolve it or carry a URL path/query into a rule. */
export function sitePattern(input: string): SitePattern {
  let raw = input.trim();
  if (!raw || /[\s\\\u0000-\u001f]/.test(raw)) throw Error(invalid);
  const ipv4Glob = raw.match(/^((?:\d{1,3}\.){1,3})\*$/);
  if (ipv4Glob) {
    const parts = ipv4Glob[1].slice(0,-1).split('.');
    const ip = parts.concat(Array(4 - parts.length).fill('0')).join('.');
    return { ...ipPattern(ip, String(parts.length * 8)), text: raw };
  }
  const literal = raw.match(/^(?:\[([:\da-f]+)\]|([:\da-f.]+))(?:\/(\d+))?$/i);
  if (literal && isValidIpLiteral(literal[1] ?? literal[2])) {
    return ipPattern(literal[1] ?? literal[2], literal[3]);
  }
  if (/^[a-z][\w+.-]*:\/\//i.test(raw) && !/^https?:\/\//i.test(raw)) throw Error('网址请使用 http 或 https');
  const withProtocol = /^https?:\/\//i.test(raw);
  raw = raw.replace(/^https?:\/\//i, '');
  const wildcard = raw.startsWith('*.');
  if (wildcard) raw = raw.slice(2);
  const authority = raw.split(/[/?#]/, 1)[0];
  if (!authority || authority.endsWith(':') || authority.includes('@') || authority.includes('%')) throw Error(invalid);
  if (authority.includes('*')) throw Error('通配符只能写在开头，例如 *.example.com');
  if (!withProtocol && !wildcard && raw !== authority && !/[.:]/.test(authority)) throw Error(invalid);
  let url: URL;
  try { url = new URL('https://' + raw); } catch { throw Error(invalid); }
  if (url.username || url.password || url.port === '0') throw Error(invalid);
  const host = url.hostname.replace(/\.$/, '');
  if (isValidIpLiteral(host)) {
    if (wildcard || !host.startsWith('[') && host !== authority.split(':')[0]) throw Error(invalid);
    return ipPattern(host.replace(/^\[|\]$/g,''));
  }
  if (!isValidDomain(host) || host.endsWith('.') || /^\d+(\.\d+)*$/.test(host)) throw Error(invalid);
  return { text: wildcard ? '*.' + host : host, kind: wildcard ? 'suffix' : 'exact', value: host };
}

export function parseSites(input: string): SitePattern[] {
  const items = new Map<string, SitePattern>();
  for (const part of input.trim().split(/[\s，；、]+/)) {
    // Commas or semicolons in a pasted URL may be part of its query string.
    for (const item of /^https?:\/\/[^/;,?#]+[/?#]/i.test(part)
      ? [part] : part.split(/[,;]+/)) {
      if (!item) continue;
      const pattern = sitePattern(item);
      items.set(pattern.kind + ':' + pattern.value, pattern);
    }
  }
  return [...items.values()];
}

export function parseRuleDomains(input: string): string[] {
  const entries = new Set<string>();
  for (const line of input.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
    if (advanced.test(line)) entries.add(line);
    else for (const site of parseSites(line)) {
      if (site.kind === 'ip' || site.kind === 'network') throw Error('IP 地址请填在“IP 与网段”中');
      entries.add(site.text);
    }
  }
  return [...entries];
}

export function addressPattern(entry: string): SitePattern {
  const result = sitePattern(entry);
  if (result.kind === 'exact' || result.kind === 'suffix') throw Error('请检查 IP 地址或网段格式');
  return result;
}

export function modeIncludesRule(mode: 'rule'|'global'|'direct', id: string) {
  return mode === 'rule' || (id !== 'rule-cn-domains' && id !== 'rule-cn-ips');
}

export function validSiteRule(rule: RouteRule) {
  try {
    for (const d of rule.domains ?? []) {
      if (!advanced.test(d) && parseRuleDomains(d)[0] !== d.toLowerCase()) return false;
    }
    for (const entry of rule.ip ?? []) {
      if (!/^geoip:[a-zA-Z0-9_.-]+$/.test(entry)) addressPattern(entry);
    }
    return true;
  } catch { return false; }
}

export function matchesSite(host: string, entry: string): boolean {
  const pattern = entry.toLowerCase().replace(/\.$/, '');
  if (pattern.startsWith('keyword:')) return pattern.length > 8 && host.includes(pattern.slice(8));
  return matchesHost(host, pattern);
}

export function isSiteOnly(rule: RouteRule) {
  return !rule.port && !rule.sourcePort && !rule.network && !rule.protocol &&
    !rule.processName?.length && !rule.processPath?.length &&
    !!(rule.domains?.length || rule.ip?.length) &&
    !rule.domains?.some(d => advanced.test(d)) && !rule.ip?.some(d => d.startsWith('geoip:'));
}

/** WinINet cannot express ordered overrides. Only bypass unconditional direct
 * destinations at the head of the policy. All other traffic goes to the core
 * so priority, application blocks and company policies still take effect. */
export function windowsExclusions(rules: RouteRule[], apps: AppRule[], hosts?: HostsRecord[]): string[] {
  if (apps.some(app => app.enabled && app.action === 'block')) return [];
  const items = new Set<string>();
  const mappings = activeHostMappings(hosts);
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.outbound !== 'direct') break;
    if (!isSiteOnly(rule) || !validSiteRule(rule)) continue;
    for (const entry of [...(rule.domains || []), ...(rule.ip || [])]) {
      let pattern: SitePattern;
      try { pattern = sitePattern(entry); } catch { continue; }
      if (pattern.kind === 'network') {
        if (pattern.text.endsWith('.*')) items.add(pattern.text);
        continue;
      }
      // An OS bypass cannot resolve a BlueWing-only address. The core still
      // handles direct access for the other names covered by this rule.
      if ((pattern.kind === 'exact' || pattern.kind === 'suffix') && mappings.some(({domain}) =>
        matchesHost(pattern.value, domain) || matchesHost(mappingBase(domain), pattern.text))) continue;
      items.add(pattern.kind === 'ip' && pattern.value.includes(':') ? '[' + pattern.value + ']' : pattern.value);
      if (pattern.kind === 'suffix') items.add(pattern.text);
    }
  }
  return [...items];
}

/** Windows applies ProxyOverride before the core sees a process or port.
 * Keep these requests in the core when a prior rule can override LAN access. */
export function windowsBypass(rules: RouteRule[], apps: AppRule[], fallback = true, hosts?: HostsRecord[]): [boolean, string[]] {
  if (apps.some(app => app.enabled && app.action === 'block')) return [false, []];
  let lan = fallback;
  for (const rule of rules) {
    if (rule.id === 'rule-lan') { lan = !!rule.enabled; break; }
    if (rule.enabled && rule.outbound !== 'direct') { lan = false; break; }
  }
  return [lan, windowsExclusions(rules, apps, hosts)];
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
