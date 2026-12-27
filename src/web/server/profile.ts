import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { ProxyNode, RouteRule } from '../../types';
import type { VpnRuntime } from '../../types/corporateVpn';
import { defaultSettings, defaultDns, defaultRules } from '../../main/core/Defaults';
import { ConfigGenerator } from '../../main/core/ConfigGenerator';
import { UniversalSubscriptionParser } from '../../main/net/UniversalSubscriptionParser';
import { nodeKey, validNode, visible } from '../../main/net/Profiles';
import { webNode, webTransferLimit } from '../../main/net/Transfer';
import { PROFILE_TRANSFER_FORMAT } from '../../utils/backupFormat';
import { parseDnsAddress } from '../../utils/dnsAddress';
import { sitePattern } from '../../utils/sitePatterns';
import type { Command, Mode, Preferences, Site } from '../contract';
import { readPrivate, RequestError } from './storage';
import { validSavedSync } from './sync';

export type Profile = {
  savedSync?: import('./sync').SavedSync;
  nodes: ProxyNode[]; selected: string; mode: Mode; rules: Site[]; prefs: Preferences;
};

export function routeFields(p:Profile) {
  const {remoteDns,directDns,blockAds}=p.prefs;
  return {mode:p.mode,rules:p.rules,remoteDns,directDns,blockAds};
}

export function routePolicy(p:Profile):import('../../types/publicPolicy').PublicPolicy {
  const {rules,dns}=publicRouting(p);
  return {mode:p.mode,apps:[],adaptive:false,sites:rules,dns};
}

function requireValid(value: unknown, message = '输入格式不正确。'): asserts value {
  if (!value) throw new RequestError(message);
}

function validatePrefs(prefs: Preferences, webPort: number): Preferences {
  requireValid(prefs && Number.isInteger(prefs.port) && prefs.port >= 1024 && prefs.port <= 65535 &&
    prefs.port !== webPort, '代理端口应为 1024 至 65535，不能与管理端口相同。');
  const { port, autoStart, blockAds, directDns, remoteDns } = prefs;
  requireValid(typeof autoStart === 'boolean' && typeof blockAds === 'boolean');
  for (const address of [directDns, remoteDns]) {
    requireValid(visible(address) && address.length <= 300 && !address.includes('@'), 'DNS 地址无效。');
    try { parseDnsAddress(address); } catch { throw new RequestError('DNS 地址无效。'); }
  }
  return { port, autoStart, blockAds, directDns: directDns.trim(), remoteDns: remoteDns.trim() };
}

function validateSite({ pattern, action }: Omit<Site, 'id'>) {
  requireValid(visible(pattern) && pattern.length <= 300 && ['proxy','direct','block'].includes(action));
  try { return { pattern: sitePattern(pattern).text, action }; }
  catch { throw new RequestError('请输入域名、*.example.com、IP 或网段。'); }
}

export function loadProfile(file: string, webPort: number): Profile {
  const dns = defaultDns();
  if (!fs.existsSync(file)) return {
    nodes: [], selected: '', mode: 'rule', rules: [],
    prefs: { port: webPort === 2080 ? 2081 : 2080, autoStart: false, blockAds: true,
      directDns: dns.directDns, remoteDns: dns.remoteDns },
  };
  const profile: Profile = JSON.parse(readPrivate(file));
  requireValid(profile && Array.isArray(profile.nodes) && profile.nodes.length <= 200 &&
    profile.nodes.every(n => validNode(n) && !n.rawOutbound && visible(n.name) && visible(n.id)) &&
    (profile.nodes.length ? profile.nodes.some(n => n.id === profile.selected) : profile.selected === '') &&
    ['rule','direct','global'].includes(profile.mode) && Array.isArray(profile.rules) &&
    profile.rules.length <= 200 && profile.rules.every(r => visible(r.id) && validateSite(r)) && validSavedSync(profile));
  profile.prefs = validatePrefs(profile.prefs, webPort);
  return profile;
}

// Portable files use the same additive policy as individual links. The
// subscription URLs and pair references never enter the web profile.
export function inspectTransfer(p: Profile, text: string) {
  requireValid(visibleLines(text) && Buffer.byteLength(text) <= webTransferLimit, '请选择 128 KiB 以内的 BlueWing 配置。');
  let file;
  try { file = JSON.parse(text); } catch { throw new RequestError('配置文件格式错误。'); }
  requireValid(file?.format === PROFILE_TRANSFER_FORMAT && Array.isArray(file.nodes) &&
    file.nodes.length <= 200, '请选择「传到其他设备」导出的文件，最多 200 个节点。');
  const existing = new Set(p.nodes.map(nodeKey));
  const nodes: ProxyNode[] = [];
  let duplicate = 0, unsupported = 0, pairs = 0;
  for (const row of file.nodes) {
    if (row?.protocolFallbackId) pairs++;
    const next = webNode(row);
    if (!next) { unsupported++; continue; }
    const key = nodeKey(next);
    if (existing.has(key)) { duplicate++; continue; }
    next.id = randomUUID();
    existing.add(key);
    nodes.push(next);
  }
  requireValid(p.nodes.length + nodes.length <= 200, '最多保存 200 个节点，请分批整理后再导入。');
  return { nodes, summary: { added:nodes.length, duplicate, unsupported, pairs,
    subscriptions:Array.isArray(file.subscriptions) ? file.subscriptions.length : 0 } };
}

// Only parse explicit share links. Never pass arbitrary raw core JSON, file paths,
// a shell command or an arbitrary subscription fetch URL to a privileged process.
function importLinks(p: Profile, text: string) {
  requireValid(visibleLines(text), '请粘贴节点链接，每行一个。');
  if (text.trimStart().startsWith('{')) {
    const {nodes} = inspectTransfer(p, text);
    requireValid(nodes.length, '没有可新增的节点。');
    p.nodes.push(...nodes);
    p.selected ||= nodes[0].id;
    return '已导入 ' + nodes.length + ' 个节点';
  }
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  requireValid(lines.length <= 200 && lines.every(s => s.length <= 8192), '一次最多导入 200 个节点。');
  const existing = new Set(p.nodes.map(nodeKey));
  const before = p.nodes.length;
  for (const [i, line] of lines.entries()) {
    if (/^https?:\/\//.test(line)) {
      let url: URL;
      try { url = new URL(line); } catch { throw new RequestError('第 ' + (i+1) + ' 行网址无效。'); }
      requireValid(url.pathname === '/' && !url.search, '仅支持节点分享链接，不能导入订阅网址。');
    }
    const [node] = UniversalSubscriptionParser.parseUriLines(line);
    requireValid(node && validNode(node) && !node.rawOutbound && visible(node.name) && node.name.length <= 100 &&
      !/[\u0000-\u001f]/.test(line), '第 ' + (i+1) + ' 行节点无效，请检查协议、地址和凭据。');
    const key = nodeKey(node);
    if (existing.has(key)) continue;
    existing.add(key);
    node.id = randomUUID();
    node.name = node.name.trim();
    p.nodes.push(node);
    p.selected ||= node.id;
  }
  requireValid(p.nodes.length <= 200, '最多保存 200 个节点。');
  requireValid(p.nodes.length > before, '这些节点已经存在。');
  return '已导入 ' + (p.nodes.length - before) + ' 个节点';
}

function visibleLines(text: unknown): text is string {
  return typeof text === 'string' && !!text.trim() && text.length <= 128 * 1024;
}

export function editProfile(p: Profile, command: Command, webPort: number): string {
  switch (command.op) {
    case 'import': return importLinks(p, command.links);
    case 'select':
    case 'remove':
    case 'rename': {
      const node = p.nodes.find(n => n.id === command.id);
      requireValid(node, '节点不存在，请刷新后重试。');
      if (command.op === 'select') {
        p.selected = node.id;
        return '已选择 ' + node.name;
      }
      if (command.op === 'rename') {
        requireValid(visible(command.name) && command.name.length <= 100, '名称须为 1 至 100 个字符。');
        node.name = command.name.trim();
        return '已修改节点名称';
      }
      p.nodes = p.nodes.filter(n => n.id !== node.id);
      if (p.savedSync) {
        p.savedSync.pairs = p.savedSync.pairs.filter(pair => !pair.includes(node.id));
        if(!p.savedSync.groups.length && !p.savedSync.pairs.length) delete p.savedSync;
      }
      if (node.id === p.selected) p.selected = p.nodes[0]?.id || '';
      if (!p.selected && p.mode !== 'direct') p.prefs.autoStart = false;
      return '已删除 ' + node.name;
    }
    case 'forgetSync': {
      requireValid(p.savedSync, '没有保留的订阅或主备配对。');
      const ids = new Set(p.savedSync.groups.map(s => s.id));
      p.nodes = p.nodes.map(n => ids.has(n.groupId) ? {...n,groupId:'default'} : n);
      delete p.savedSync;
      return '已清除扫码保留的订阅与主备关系，节点未删除';
    }
    case 'mode':
      requireValid(['rule','global','direct'].includes(command.mode));
      p.mode = command.mode;
      return '已切换至' + { rule: '规则分流', direct: '直连模式', global: '全局代理' }[p.mode];
    case 'rule': {
      const site = validateSite(command);
      p.rules = p.rules.filter(rule => rule.pattern !== site.pattern);
      requireValid(p.rules.length < 200, '最多保存 200 条规则。');
      p.rules.unshift({ id: randomUUID(), ...site });
      return '已保存规则 ' + site.pattern;
    }
    case 'deleteRule':
      requireValid(p.rules.some(r => r.id === command.id), '规则不存在。');
      p.rules = p.rules.filter(r => r.id !== command.id);
      return '已删除规则';
    case 'save':
      p.prefs = validatePrefs(command.prefs, webPort);
      requireValid(!p.prefs.autoStart || p.selected || p.mode === 'direct', '请先添加节点或选择直连模式。');
      return '已保存代理设置';
    default: throw new RequestError('不支持的操作。');
  }
}

export function publicRouting(p: Profile) {
  const settings = { ...defaultSettings(), mixedPort: p.prefs.port, routingMode: p.mode,
    systemProxyEnabled: false, clashApiEnabled: false };
  const dns = { ...defaultDns(), directDns: p.prefs.directDns, remoteDns: p.prefs.remoteDns };
  const rules = defaultRules();
  for (const rule of rules) if (rule.id === 'rule-adblock') rule.enabled = p.prefs.blockAds;
  // Keep explicit exceptions ahead of region lists. ConfigGenerator owns
  // mode semantics (including blocks in direct mode) on both desktops and web.
  const sites = p.rules.map(({id, pattern, action}): RouteRule => {
    const site = sitePattern(pattern);
    const ip = site.kind === 'ip' || site.kind === 'network';
    return { id, name: pattern, enabled: true, outbound: action, ...(ip ? { ip: [pattern] } : { domains: [pattern] }) };
  });
  rules.splice(1, 0, ...sites);
  return { settings, dns, rules };
}

export function coreConfig(p: Profile, checkAll = false, corporate?: VpnRuntime) {
  const { settings, dns, rules } = publicRouting(p);
  const nodes = checkAll ? p.nodes : p.nodes.filter(n => n.id === p.selected && p.mode !== 'direct');
  const config = ConfigGenerator.generate(p.selected, nodes, rules, [], dns, settings, true, corporate);
  const tags = [...config.outbounds, ...(config.endpoints || [])].map(o => o.tag);
  requireValid(nodes.every(n => tags.includes('node-' + n.id)), '存在不受支持的节点配置。');
  // Headless runs a single loopback mixed listener, without desktop speed test or control ports.
  config.inbounds = config.inbounds.filter((inbound: any) => inbound.tag === 'mixed-in');
  config.outbounds = config.outbounds.filter((o: any) => o.tag !== 'speedtest-selector');
  config.route.rules = config.route.rules.filter((r: any) => r.outbound !== 'speedtest-selector');
  config.log.disabled = false;
  config.log.timestamp = false;
  return JSON.stringify(config);
}
