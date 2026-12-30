export { containsAddress } from '../../utils/sitePatterns';
import { containsAddress, matchesSite, validSiteRule } from '../../utils/sitePatterns';
import type { RouteRule } from '../../types';
import type { VpnTarget, VpnSnapshot } from '../../types/corporateVpn';
import { orderedVpnProfiles } from '../../utils/vpnRouting';
import { formatEndpoint, isValidIpLiteral } from '../../utils/ip';
import { parseVpnGateway } from '../../utils/vpnGateway';
import { vpnState } from './outlets';

export type Destination = { host: string; port: number; ip: boolean; origin: string };

export function parseDestination(value: string): Destination | undefined {
  const raw = value.trim();
  if (!raw || raw.length > 4096 || /[\u0000-\u001f\\]/.test(raw)) return;
  // A bare IPv4 subnet must never silently become a single host rule.
  // An explicit URL such as https://10.0.0.1/24 still has a valid path.
  if (/^(?:\d+\.){3}\d+\/\d+\/?$/.test(raw)) return;
  const scheme = /^https?:\/\//i.exec(raw)?.[0].toLowerCase() ?? 'https://';
  const authority = raw.replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0];
  try {
    // Use the same strict host and port validation as the connection editor.
    // Never turn a partial IPv4 address (e.g. 10.1) into an unrelated route.
    const { host: address, port } = parseVpnGateway(authority, scheme === 'http://' ? 80 : 443);
    const url = new URL(scheme + formatEndpoint(address, port));
    const host = url.hostname.replace(/^\[|\]$/g, '');
    return {host, port, ip: isValidIpLiteral(host), origin: url.origin};
  } catch {
    return;
  }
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

function vpnPermits(d: Destination, t: VpnTarget) {
  return !t.guardOnly && (!t.network || t.network === 'tcp') &&
    (!t.ports?.length || t.ports.some(p => portMatches(d.port,p)));
}

export function matchesVpnAddress(d: Destination, t: VpnTarget) {
  return addressesMatch(d,t,true);
}

export function matchesVpnTarget(d: Destination, t: VpnTarget) {
  return vpnPermits(d,t) && matchesVpnAddress(d,t);
}

/** A quick rule covers only this service, never the entire subnet. */
export function vpnServiceTarget(d: Destination): VpnTarget | undefined {
  // The gateway may accept IPv6, but the company tunnel carries IPv4 services.
  if (d.ip && d.host.includes(':')) return;
  return {
    domains: d.ip ? [] : [d.host],
    cidrs: d.ip ? [d.host + '/32'] : [],
    ports: [String(d.port)],
    network: 'tcp',
  };
}

export function vpnMatches(d: Destination, snapshot: VpnSnapshot) {
  const covers = (t: VpnTarget) => matchesVpnAddress(d,t);
  const permits = (t: VpnTarget) => vpnPermits(d,t);
  // CorporatePolicy adds targets from { ...gateway.hosts, ...profile.hosts }.
  // An overridden gateway address can still be protected by a historical
  // guard, but it is no longer a live route from this host mapping.
  const fixed = (hosts: Record<string,string[]>, overrides?: Record<string,string[]>) =>
    Object.keys(hosts).some(host => !(overrides && Object.hasOwn(overrides,host)) &&
      (d.ip ? hosts[host].some(ip => containsAddress(ip, d.host)) : matchesSite(d.host, '*.' + host)));
  return orderedVpnProfiles(snapshot.profiles).flatMap(profile => {
    const state = vpnState(snapshot, profile.id);
    const resources = state?.resources;
    const connected = state?.state === 'connected';
    const custom = profile.targets.filter(covers);
    const gateway = resources?.targets.filter(covers) ?? [];
    const localHost = fixed(profile.hosts);
    const gatewayHost = resources && fixed(resources.hosts, profile.hosts);
    // CorporatePolicy builds the guard from the address, even if the
    // allowed route is limited to a protocol or a particular port.
    const allowed = localHost || gatewayHost || custom.some(permits) || gateway.some(permits);
    const guarded = !!state?.trafficProtected && (!connected || !allowed) &&
      (localHost || !!gatewayHost || !!custom.length || !!gateway.length);
    const sources: string[] = [];
    if (custom.some(permits) || (guarded && custom.length)) sources.push('自定义规则');
    if (localHost) sources.push('固定解析');
    if (gatewayHost || gateway.some(permits) || (guarded && gateway.length)) sources.push('网关资源');
    if (profile.autoDiscoverPrivate !== false && (profile.trafficMode || 'split') === 'split' &&
        snapshot.discoveredTargets?.[profile.id]?.some(t => permits(t) && covers(t))) sources.push('自动识别');
    if (!sources.length) return [];
    const pending = !!state && (state.preparingRouting || ['starting','authenticating','applying_policy','waiting_user','reconnect_wait'].includes(state.state));
    const status = guarded ? '保护中' : connected ? '已连接' : pending ? '连接中' : '未连接';
    return [{ profile, sources, connected, guarded, status, priority:profile.routingPriority ?? 100,
      active: connected && allowed, automatic: !allowed && !guarded }];
  });
}

// Explain only the relative order of the enterprise rules. A blocked
// application, DNS and already-open connections can affect the actual path.
export function vpnPrediction(matches: ReturnType<typeof vpnMatches>, running: boolean) {
  if (!matches.length) return;
  const first = matches.find(m => m.active || m.guarded);
  if (!running) return { label:'企业 VPN 资源', reason:'分流服务未运行，当前仅核对已保存的资源。' };
  if (first) {
    const {profile, priority, guarded, connected} = first;
    // An address guard may match the host without permitting this port.
    // Count only active forwarding rules when explaining competing routes.
    const permitted = matches.filter(m => m.active);
    const reason = guarded ? (connected ? '此地址受保护，当前 TCP 端口没有放行规则。' :
      '接入尚未恢复，地址保护会阻止流量转给其他出口。')
      : matches.length === 1 ? '匹配' + first.sources.join('、') + '，实际出口可在流量路径核对。'
      : first !== matches[0] ? '排在前面的接入没有生效的显式规则或地址保护。此接入优先级为 ' + priority + '。'
      : permitted.length === 1 ? '已连接的接入中，只有「' + profile.name + '」的规则包含此端口。'
      : permitted.length + ' 个已连接的接入都包含此端口，' +
        (permitted[1].priority === priority ? '优先级相同，按原始配置顺序选择。' : '优先使用「' + profile.name + '」（优先级 ' + priority + '）。');
    return { label:(guarded ? '地址保护 · ' : '企业 VPN · ') + profile.name, reason, id:profile.id };
  }
  if (matches.some(m => m.automatic)) return { label:'自动识别的企业资源', reason:'曾通过企业接入访问，当前路径需在流量路径核对。' };
  return { label:'企业 VPN 资源', reason:'接入尚未就绪，请检查下方的企业 VPN 状态。' };
}
