import type { ProxyNode, Subscription, TransferTarget } from '../../types';
import { PROFILE_TRANSFER_FORMAT } from '../../utils/backupFormat';
import { canPairUdp } from '../../utils/routingPools';
import { validNode, visible, subscriptionUrl } from './Profiles';

export const webTransferLimit = 128 * 1024;

function androidNode(n: ProxyNode) {
  return n.type === 'vless' && !n.rawOutbound && !n.insecure && (n.tls || n.reality) &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(n.uuid || '') &&
    (!n.transport || n.transport === 'tcp' || (n.transport === 'ws' && !n.flow && !n.reality)) &&
    (!n.flow || n.flow === 'xtls-rprx-vision') &&
    (!n.reality || (visible(n.sni) && /^[a-zA-Z0-9_-]{43}$/.test(n.publicKey || '') &&
      /^(?:[a-f0-9]{2}){0,8}$/i.test(n.shortId || '')));
}

// A web manager must not accept arbitrary core objects, nested options, file
// paths, selectors, or references to another profile in a handoff.
const strings = ['uuid','username','password','method','network','flow','smuxMode','sni','publicKey',
  'shortId','fingerprint','transport','transportPath','transportHost','xhttpMode','obfs',
  'congestionControl','authStr','protocol'] as const;
const numeric = ['alterId','upMbps','downMbps'] as const;
const flags = ['tls','reality','insecure','starred'] as const;
export function webNode(n: ProxyNode): ProxyNode | undefined {
  if (!validNode(n) || n.rawOutbound || n.xhttpExtraHeaders || n.type === 'wireguard' ||
    n.type === 'snell' || n.type === 'shadowsocksr' || !visible(n.name) || n.name.length > 100 ||
    n.server.length > 255 || (n.transport && !['tcp','ws','grpc','http','xhttp'].includes(n.transport))) return;
  const safe: ProxyNode = { id:'', name:n.name.trim(), groupId:'default', type:n.type, server:n.server, port:n.port };
  for (const k of strings) if (n[k] != null) {
    if (typeof n[k] !== 'string' || n[k].length > 8192 || /[\x00-\x1f\x7f]/.test(n[k])) return;
    Object.assign(safe, { [k]: n[k] });
  }
  for (const k of numeric) if (n[k] != null) {
    if (!Number.isSafeInteger(n[k]) || n[k] < 0) return;
    safe[k] = n[k];
  }
  for (const k of flags) if (n[k] != null) {
    if (typeof n[k] !== 'boolean') return;
    safe[k] = n[k];
  }
  if (n.alpn != null) {
    if (!Array.isArray(n.alpn) || !n.alpn.every(v => visible(v) && v.length <= 255)) return;
    safe.alpn = n.alpn;
  }
  if (n.tlsCertificate != null) {
    if (n.type !== 'hysteria2' || typeof n.tlsCertificate !== 'string' ||
      !/^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*$/.test(n.tlsCertificate)) return;
    safe.tlsCertificate = n.tlsCertificate;
  }
  return safe;
}

export function prepareTransfer(target: TransferTarget, source: ProxyNode[], groups: Subscription[], apps: number) {
  if (!['desktop','web','android'].includes(target)) throw new Error('请选择目标设备。');
  const nodes: ProxyNode[] = [], unsupported: string[] = [];
  for (const n of source) {
    const eligible = validNode(n) && (target !== 'android' || androidNode(n));
    const row = eligible ? target === 'web' ? webNode(n) : { ...n } : undefined;
    if (!row) { unsupported.push(n.name + ' · ' + n.type.toUpperCase()); continue; }
    if (target === 'web') row.id = n.id;
    if (target === 'android') row.fingerprint ||= 'chrome';
    for (const field of ['ping','httpLatency','lastTested','downloadSpeed','trafficUp','trafficDown'] as const) delete row[field];
    if (target !== 'desktop') delete row.protocolFallbackId;
    nodes.push(row);
  }
  const subscribed = groups.filter(s => !s.credentialsUnavailable && target !== 'web' &&
    (target === 'android' ? subscriptionUrl(s.url)?.protocol === 'https:' && s.url.length <= 8192 : subscriptionUrl(s.url)));
  const subscriptions = subscribed.map(({ id, name, url }) => ({ id, name, url }));
  const byId = new Map(nodes.map(n => [n.id, n]));
  const pairs = nodes.filter(n => {
    const backup = byId.get(n.protocolFallbackId || '');
    return backup && canPairUdp(n, backup);
  }).length;
  const missing = source.filter(n => n.protocolFallbackId).length - pairs;
  const notes: string[] = [];
  if (missing) notes.push(missing + ' 组主备配对无法迁移' + (target === 'desktop' ? '，请检查备用节点。' : '，此端仅使用独立节点。'));
  if (groups.length > subscriptions.length) notes.push((groups.length - subscriptions.length) +
    ' 个订阅将跳过。' + (target === 'web' ? '网页端仅导入节点。' : target === 'android' ? 'Android 仅接收 HTTPS 订阅。' : '请检查订阅地址和凭据。'));
  if (apps) notes.push(apps + ' 条应用分流留在本机，请在目标设备重新选择应用。');
  const json = JSON.stringify({ format: PROFILE_TRANSFER_FORMAT, nodes, subscriptions });
  const problem = !nodes.length && !subscriptions.length ? '没有可导出的兼容节点或订阅。' :
    target === 'web' && (nodes.length > 200 || Buffer.byteLength(json) > webTransferLimit)
      ? '网页端单次最多接收 200 个节点、128 KiB，请分批导入分享链接。' :
    target === 'android' && (nodes.length > 5000 || subscriptions.length > 128 || Buffer.byteLength(json) > 12 * 1024 * 1024)
      ? 'Android 单次最多接收 5000 个节点、128 个订阅、12 MiB。' : '';
  return { json, review:{target, nodes:nodes.length, groups:subscriptions.length, pairs, unsupported, notes, problem} };
}
