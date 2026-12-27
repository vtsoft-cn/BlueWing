import { isIP } from 'node:net';
import type { AppSettings, DnsConfig, ProxyNode, RouteRule, RuleHealth, WireGuardSplitConfig } from '../../types';
import type { WebsiteInput, WebsiteMode } from '../../types/website';
import { websiteInput } from '../../utils/website';
import { ConfigGenerator } from '../core/ConfigGenerator';
import type { CorporateVpnManager } from '../vpn/CorporateVpnManager';
import { vpnRouting } from '../../utils/vpnRouting';
import { containsAddress } from '../../utils/sitePatterns';

export type WebsiteContext = {
  binary: string;
  selected: string;
  nodes: ProxyNode[];
  routing: (mode: WebsiteMode) => { rules: RouteRule[]; settings: AppSettings; dns: DnsConfig };
  companies: Pick<CorporateVpnManager, 'profiles' | 'policy'>;
  wireguard?: WireGuardSplitConfig | null;
  health?: RuleHealth[];
};

export class WebsiteError extends Error {}
export type TunnelScope = Pick<WebsiteContext, 'companies' | 'wireguard'>;

// Reject known company names before any DNS lookup. Pass only IP exclusions
// to the worker, never account data, VPN endpoints, corporate DNS or keys.
function guard(host: string, { companies, wireguard }: TunnelScope) {
  const ranges = new Set<string>();
  const add = (value: string) => {
    if (value.includes('/')) ranges.add(value);
    else if (isIP(value)) ranges.add(value + (isIP(value) === 4 ? '/32' : '/128'));
  };
  const check = (value: string) => {
    const domain = value.toLowerCase().replace(/^(\*\.)?\.?/, '').replace(/\.$/, '');
    if (host === domain || host.endsWith('.' + domain))
      throw new WebsiteError('此地址属于企业 VPN，已在解析前停止。请使用企业接入中的诊断工具。');
  };
  const profiles = companies.profiles.list();
  for (const p of profiles) {
    const policy = companies.policy;
    if (policy.isActive(p.id)) {
      const rules = vpnRouting(p, true);
      if (rules.domestic === 'vpn' || rules.foreign === 'vpn')
        throw new WebsiteError('当前企业策略要求公网流量经过 VPN，已暂停公网对比。');
    }
    if (isIP(p.gateway.host)) add(p.gateway.host);
    else check(p.gateway.host);
    for (const target of policy.reservedTargets(p)) {
      target.domains.forEach(check);
      target.cidrs.forEach(add);
    }
  }
  if (wireguard) {
    wireguard.domainSuffixes.forEach(check);
    wireguard.routes.forEach(add);
    for (const [name, ips] of Object.entries(wireguard.hosts ?? {})) {
      check(name);
      ips.forEach(add);
    }
  }
  return [...ranges];
}

// The same boundary applies to read-only predictions and independent probes.
// Never return the list of company networks, gateways or host mappings to a client.
export function reservedForTunnel(host: string, scope: TunnelScope): boolean {
  try {
    const ranges = guard(host.toLowerCase().replace(/\.$/, ''), scope);
    return !!isIP(host) && ranges.some(range => containsAddress(range, host));
  } catch (e) {
    if (e instanceof WebsiteError) return true;
    throw e;
  }
}

// Use the same generator as each host's public router. No fake IP, automatic
// competing probes, process matching, WireGuard peers, ports, or on-disk state.
function workerConfig(ctx: WebsiteContext, mode: WebsiteMode, selected: ProxyNode) {
  const { rules, dns, settings } = ctx.routing(mode);
  const sites = rules.filter(r => !r.processName?.length && !r.processPath?.length);
  const ids = new Set([selected.id]);
  for (const r of sites) if (r.enabled) {
    ids.add(r.outbound);
    if (r.uploadFallbackId) ids.add(r.uploadFallbackId);
  }
  for (const n of ctx.nodes) if (ids.has(n.id) && n.protocolFallbackId) ids.add(n.protocolFallbackId);
  const nodes = ctx.nodes.filter(n => ids.has(n.id));
  const config = ConfigGenerator.generate(selected.id, nodes, sites, [], { ...dns, mode: 'standard' },
    { ...settings, routingMode: mode, adaptivePublicRouting: false }, true);
  const main = config.outbounds.find((o: any) => o.tag === 'proxy');
  if (main?.default !== 'node-' + selected.id) throw new WebsiteError('所选节点不可用，请检查节点配置。');
  if (config.route.rule_set.some((r: any) => r.type !== 'local'))
    throw new WebsiteError('实测需要本地规则集，请先更新规则数据。');
  // Starting another copy of a WireGuard peer could cause the live peer to roam.
  for (const endpoint of config.endpoints ?? []) config.outbounds.push({ type:'block', tag:endpoint.tag });
  const paths = ConfigGenerator.rulePaths.get(config);
  for (const out of config.outbounds) {
    if (out.type !== 'selector') continue;
    const ruleId = paths?.get(out.tag)?.ruleId ?? '@' + out.tag;
    const state = ctx.health?.find(h => h.ruleId === ruleId);
    if (!state || state.path === 'primary') continue;
    const target = state.path === 'fresh' ? out.default.replace('rule-pool-', 'rule-fresh-') : 'node-' + state.nodeId;
    if (out.outbounds.includes(target)) out.default = target;
  }
  return {
    dns: config.dns, http_clients: config.http_clients,
    route: { ...config.route, find_process: false, auto_detect_interface: !!settings.tunEnabled,
      rules: config.route.rules.filter((r: any) => r.outbound !== 'speedtest-selector') },
    outbounds: config.outbounds.filter((o: any) => o.tag !== 'speedtest-selector'),
  };
}

export function qualityPayload(ctx:WebsiteContext,id:string,kind:import('../../types/quality').Purpose|'check') {
  const node=ctx.nodes.find(n=>n.id===id);
  if (!node || node.credentialsUnavailable || node.type==='wireguard' || node.rawOutbound)
    throw new WebsiteError('请选择可独立测试的节点，暂不支持 WireGuard 或自定义出站。');
  const excluded=guard('speed.cloudflare.com',ctx);
  // A measurement must not silently time a fallback node. Keep explicit
  // blocks and bypass rules, and let the worker reject a different outlet.
  const selected={...node,protocolFallbackId:undefined};
  const config=workerConfig({...ctx,selected:id,nodes:[selected],health:undefined},'global',selected);
  const payload=JSON.stringify({kind,excluded,config});
  if (Buffer.byteLength(payload)>15*1024*1024) throw new WebsiteError('实测配置过大，请检查规则。');
  return payload;
}

export function websitePlan(raw: WebsiteInput, ctx: WebsiteContext) {
  let input: WebsiteInput;
  try { input = websiteInput(raw); }
  catch (e) { throw new WebsiteError((e as Error).message); }
  const selected = ctx.nodes.find(n => n.id === ctx.selected) ?? (!ctx.selected ? ctx.nodes[0] : undefined);
  if (!selected || selected.credentialsUnavailable) throw new WebsiteError('请先在节点页选择一个可用的公网节点。');
  if (selected.type === 'wireguard') throw new WebsiteError('为避免影响现有隧道，暂不重复启动 WireGuard 节点。');
  const excluded = guard(new URL(input.url).hostname, ctx);
  const names = { rule: new Map<string, string>(), global: new Map<string, string>() };
  const payload = (mode: WebsiteMode) => {
    const config = workerConfig(ctx, mode, selected);
    for (const node of ctx.nodes) {
      names[mode].set('node-' + node.id, node.name);
      names[mode].set('transport-tcp-' + node.id, node.name);
    }
    for (const out of config.outbounds) {
      const name = ConfigGenerator.independentNames.get(out);
      if (name) names[mode].set(out.tag, name + ' · 独立连接');
    }
    const text = JSON.stringify({ ...input, excluded, config });
    if (Buffer.byteLength(text) > 15 * 1024 * 1024) throw new WebsiteError('实测配置过大，请检查分流规则。');
    return text;
  };
  // Prepare both paths before starting either one.
  return { input, node: selected.name, rule: payload('rule'), global: payload('global'), names };
}
