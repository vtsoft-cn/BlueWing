import { randomUUID } from 'node:crypto';
import type { AppRule, ProxyNode, RouteRule, Subscription } from '../../../types';
import type { VpnProfile } from '../../../types/corporateVpn';
import type { RawParsedBackupData } from './BackupPreview';
import { canPairUdp } from '../../../utils/routingPools';
import { quickSubscriptionUrl } from '../../../utils/subscriptionLink';
import { nodeKey, subscriptionUrl, validNode, visible } from '../../net/Profiles';
import { UniversalSubscriptionParser } from '../../net/UniversalSubscriptionParser';

interface Existing {
  nodes: ProxyNode[];
  subscriptions: Subscription[];
  rules: RouteRule[];
  appRules: AppRule[];
  corporateVpn: VpnProfile[];
}

const defaults = new Set(['direct', 'proxy', 'block']);
const array = <T>(items: T[] | undefined): T[] => Array.isArray(items) ? items : [];

// A plain web address with a subscription path is a *source*, not a proxy.
// Bare host:port and authenticated HTTP proxy URIs retain their old meaning.
export function parseQuickInput(content: string, decode: (content: string) => RawParsedBackupData) {
  if (content.startsWith('{')) {
    let data;
    try { data = JSON.parse(content); } catch {}
    if (data && ('format' in data || 'schema_version' in data)) return decode(content);
    if (Array.isArray(data?.proxies) && data.proxies.some((p: unknown) => p && typeof p === 'object')) {
      return { format: 'singbox_config' as const, nodes: UniversalSubscriptionParser.parse(content) };
    }
  }
  if (!content.startsWith('{') && !content.startsWith('[') && !content.includes('proxies:')) {
    const rows = content.split(/[\r\n]+/).map(s => s.trim()).filter(Boolean);
    const subscriptions: Subscription[] = [];
    const links: string[] = [];
    for (const row of rows) {
      const url = quickSubscriptionUrl(row);
      if (!url) { links.push(row); continue; }
      subscriptions.push({ id: randomUUID(), name: url.hostname, url: url.href, nodeCount: 0,
        lastUpdate: 0, autoUpdate: false, updateIntervalHours: 24, status: 'idle' });
    }
    if (subscriptions.length) return { format: 'singbox_config' as const, subscriptions,
      nodes: links.length ? UniversalSubscriptionParser.parse(links.join('\n')) : [] };
  }
  return decode(content);
}

const vpnKey = (p: VpnProfile) => JSON.stringify([p.protocol, p.gateway.host.toLowerCase(),
  p.gateway.port, p.username, p.authMethod, p.loginDomain]);

/** Additive plan. Existing rows are read-only. Resolve references only from
 * the file. A repair needs explicit consent and can only fill an empty link. */
export function planQuickImport(current: Existing, incoming: RawParsedBackupData, local: boolean) {
  const added: Existing = { nodes: [], subscriptions: [], rules: [], appRules: [], corporateVpn: [] };
  let duplicate = 0, skipped = incoming.unparseableCount || 0;
  const groups = new Map(current.subscriptions.map(s => [subscriptionUrl(s.url)?.href ?? s.url, s.id]));
  const groupIds = new Map<string, string>();
  for (const sub of array(incoming.subscriptions)) {
    const url = subscriptionUrl(sub?.url);
    if (!url || sub.credentialsUnavailable) { skipped++; continue; }
    let id = groups.get(url.href);
    if (id) duplicate++;
    else {
      id = randomUUID();
      groups.set(url.href, id);
      added.subscriptions.push({ name: visible(sub.name) ? sub.name : url.hostname, id, url: url.href,
        nodeCount: 0, autoUpdate: false, updateIntervalHours: 24, status: 'idle', lastUpdate: 0 });
    }
    if (sub.id) groupIds.set(sub.id, id);
  }

  const seen = new Map(current.nodes.map(n => [nodeKey(n), n.id]));
  const ids = new Map<string, string>(), pending = new Map<string, Set<string>>();
  const localIds = new Set(current.nodes.map(n => n.id));
  const repairs = new Map<string, ProxyNode>();
  const pairNotes: string[] = [];
  let linked = 0;
  const byId = new Map(current.nodes.map(n => [n.id, n]));
  for (const n of array(incoming.nodes)) {
    if (!validNode(n)) {
      if (visible(n?.id)) ids.set(n.id, '');
      skipped++; continue;
    }
    const key = nodeKey(n);
    let id = seen.get(key);
    if (id) duplicate++;
    else {
      id = randomUUID();
      seen.set(key, id);
      const next = { ...n, id, name: visible(n.name) ? n.name : n.server, groupId: groupIds.get(n.groupId) || 'default' };
      delete next.protocolFallbackId;
      added.nodes.push(next);
      byId.set(id, next);
    }
    if (visible(n.id)) ids.set(n.id, ids.has(n.id) && ids.get(n.id) !== id ? '' : id);
    if (visible(n.protocolFallbackId)) {
      const refs = pending.get(id) || new Set<string>();
      refs.add(n.protocolFallbackId);
      pending.set(id, refs);
    }
  }
  for (const [id, refs] of pending) {
    const node = byId.get(id)!;
    const candidates = new Set(Array.from(refs, ref => ids.get(ref)));
    const udp = byId.get(candidates.values().next().value || '');
    if (candidates.size !== 1 || !udp || !canPairUdp(node, udp)) {
      pairNotes.push(node.name + ' 的备用线路缺失、冲突或不兼容，已跳过配对。');
    } else if (!localIds.has(id)) {
      node.protocolFallbackId = udp.id;
      linked++;
    } else if (!node.protocolFallbackId) {
      repairs.set(id, udp);
    } else if (node.protocolFallbackId !== udp.id) {
      pairNotes.push(node.name + ' 已配对「' + (byId.get(node.protocolFallbackId)?.name || '待检查') +
        '」，将保留本机设置，跳过「' + udp.name + '」。');
    }
  }
  const totals = new Map<string, number>();
  for (const n of added.nodes) totals.set(n.groupId,(totals.get(n.groupId) || 0) + 1);
  for (const sub of added.subscriptions) sub.nodeCount = totals.get(sub.id) || 0;

  const names = new Set(current.rules.map(r => r.name));
  for (const rule of array(incoming.rules)) {
    const target = defaults.has(rule?.outbound) ? rule.outbound : ids.get(rule?.outbound);
    if (!target || !visible(rule?.name) || [rule.domains, rule.ip, rule.processName, rule.processPath]
        .some(list => list != null && (!Array.isArray(list) || !list.every(visible)))) { skipped++; continue; }
    if (names.has(rule.name)) { duplicate++; continue; }
    names.add(rule.name);
    added.rules.push({ ...rule, id: randomUUID(), enabled: local && rule.enabled === true, outbound: target,
      uploadFallbackId: rule.uploadFallbackId ? ids.get(rule.uploadFallbackId) || undefined : undefined });
  }
  const apps = new Set(current.appRules.map(r => r.exePath.toLowerCase()));
  for (const rule of array(incoming.appRules)) {
    if (!visible(rule?.exePath) || !defaults.has(rule.action)) { skipped++; continue; }
    const key = rule.exePath.toLowerCase();
    if (apps.has(key)) { duplicate++; continue; }
    apps.add(key);
    added.appRules.push({ id: randomUUID(), name: visible(rule.name) ? rule.name : rule.exePath,
      exePath: rule.exePath, action: rule.action, enabled: local && rule.enabled === true });
  }
  const vpns = new Set(current.corporateVpn.map(vpnKey));
  for (const p of array(incoming.corporateVpn)) {
    const key = vpnKey(p);
    if (vpns.has(key)) { duplicate++; continue; }
    vpns.add(key);
    added.corporateVpn.push({ ...p, id: randomUUID(), rememberPassword: false, rememberSession: false });
  }
  return { added, duplicate, skipped, repairs, pairNotes, linked };
}
