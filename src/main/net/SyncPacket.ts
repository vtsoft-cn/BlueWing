import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { ProxyNode, Subscription } from '../../types';
import { FRAME_SIZE, LIFE_SECONDS, MAX_FRAMES, validateTime, type SyncDisplay, type SyncPacket, type SyncScope } from '../../utils/syncCode';
import { PROFILE_TRANSFER_FORMAT } from '../../utils/backupFormat';
import { canPairUdp } from '../../utils/routingPools';
import { subscriptionUrl, visible } from './Profiles';
import { webNode } from './Transfer';

export type SyncSource = { nodes: ProxyNode[]; subscriptions: Subscription[]; selected: string };
export type PortableGroup = Pick<Subscription, 'id' | 'name' | 'url'>;
export type PortableProfiles = { nodes: ProxyNode[]; subscriptions: PortableGroup[]; skipped: number };
export class SyncError extends Error {}
const MAX_BYTES = 512 * 1024;
const tooLarge = '配置过大，请只同步当前节点或订阅，也可以改用跨设备文件。';
const damaged = '同步码不完整或已损坏，请重新扫描。';

function digest(expires: number, data: string) {
  return createHash('sha256').update('BW1:' + expires + ':' + data).digest('hex').slice(0,24);
}

function label(s: unknown): s is string {
  return visible(s) && s.length <= 100 && !/[\u202a-\u202e\u2066-\u2069]/.test(s);
}

function feed(row: any): PortableGroup | undefined {
  if (!row || row.credentialsUnavailable || !label(row.name) || typeof row.url !== 'string' ||
    row.url.length > 8192 || !subscriptionUrl(row.url)) return;
  return { id:row.id, name:row.name.trim(), url:row.url };
}

// Rebuild every row from a positive list in the trusted process. In particular,
// a scan can never carry raw core JSON, file names, scripts, VPN or routing data.
function portableNode(row: any) {
  if (!row || !label(row.name) || typeof row.type !== 'string' ||
    (row.groupId !== undefined && typeof row.groupId !== 'string') ||
    (row.protocolFallbackId !== undefined && !visible(row.protocolFallbackId))) return;
  const safe = webNode(row);
  if (!safe) return;
  safe.id = row.id;
  safe.groupId = row.groupId || 'default';
  if (row.protocolFallbackId) safe.protocolFallbackId = row.protocolFallbackId;
  return safe;
}

export function generateSync(source: SyncSource, scope: SyncScope, now = Date.now()): SyncDisplay {
  if (!['all','current','subscriptions'].includes(scope)) throw new SyncError('请选择同步范围。');
  const active = source.nodes.find(n => n.id === source.selected);
  if (scope === 'current' && !active) throw new SyncError('请先选择一个公网节点。');
  const groups = scope === 'current' ? [] : source.subscriptions;
  const selected = scope === 'subscriptions' ? [] : scope === 'all' ? source.nodes :
    source.nodes.filter(n => n.id === active!.id || n.id === active!.protocolFallbackId && canPairUdp(active!, n));
  const subscriptions = groups.flatMap(g => feed(g) || []);
  const nodes = selected.flatMap(n => portableNode(n) || []);
  if (!nodes.length && !subscriptions.length || scope === 'current' && !nodes.some(n => n.id === active!.id))
    throw new SyncError('没有可同步的兼容配置，请检查节点与订阅。');
  if (nodes.length > 5000 || subscriptions.length > 128) throw new SyncError(tooLarge);
  let skipped = selected.length + groups.length - nodes.length - subscriptions.length, pairs = 0;
  // Local identifiers are not portable. Short references also keep QR density low.
  const groupIds = new Map(subscriptions.map((s,i) => [s.id, 'g'+i]));
  const ids = new Map(nodes.map((n,i) => [n.id,'n'+i]));
  const byId = new Map(nodes.map(n => [n.id,n]));
  for (const node of nodes) {
    if (node.protocolFallbackId) {
      const backup = byId.get(node.protocolFallbackId);
      if (backup && canPairUdp(node,backup)) { node.protocolFallbackId = ids.get(backup.id); pairs++; }
      else { delete node.protocolFallbackId; skipped++; }
    }
    node.groupId = groupIds.get(node.groupId) || 'default';
  }
  for (const s of subscriptions) s.id = groupIds.get(s.id)!;
  for (const n of nodes) n.id = ids.get(n.id)!;
  const json = JSON.stringify({format:PROFILE_TRANSFER_FORMAT,nodes,subscriptions});
  if (Buffer.byteLength(json) > MAX_BYTES) throw new SyncError(tooLarge);
  const data = gzipSync(json).toString('base64url');
  if (data.length > FRAME_SIZE * MAX_FRAMES) throw new SyncError(tooLarge);
  const expires = Math.floor(now / 1000) + LIFE_SECONDS;
  return { packet:{expires,hash:digest(expires,data),data}, nodes:nodes.length, groups:subscriptions.length, pairs, skipped };
}

export function readSync(packet: SyncPacket, now = Date.now()): PortableProfiles {
  if (!packet || typeof packet.data !== 'string' || packet.data.length > FRAME_SIZE * MAX_FRAMES ||
      !/^[\w-]+$/.test(packet.data)) throw new SyncError(damaged);
  try { validateTime(packet.expires, now); }
  catch (error) { throw new SyncError((error as Error).message); }
  if (packet.hash !== digest(packet.expires,packet.data)) throw new SyncError(damaged);
  try {
    const bytes = gunzipSync(Buffer.from(packet.data,'base64url'), {maxOutputLength: MAX_BYTES});
    const file = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if (file.format !== PROFILE_TRANSFER_FORMAT || !Array.isArray(file.nodes) || file.nodes.length > 5000 ||
        !Array.isArray(file.subscriptions) || file.subscriptions.length > 128 ||
        Object.keys(file).some(k => !['format','nodes','subscriptions'].includes(k))) throw Error();
    const seen = new Set(['default']);
    for (const n of [...file.nodes,...file.subscriptions]) {
      if (!n || !visible(n.id) || n.id.length > 128 || seen.has(n.id)) throw Error();
      seen.add(n.id);
    }
    const nodes: ProxyNode[] = file.nodes.flatMap((row: unknown) => portableNode(row) || []);
    const subscriptions: PortableGroup[] = file.subscriptions.flatMap((row: unknown) => feed(row) || []);
    let skipped = file.nodes.length + file.subscriptions.length - nodes.length - subscriptions.length;
    const byId = new Map(nodes.map(n => [n.id,n]));
    for (const node of nodes) {
      if (!node.protocolFallbackId) continue;
      const backup = byId.get(node.protocolFallbackId);
      if (!backup || !canPairUdp(node, backup)) { delete node.protocolFallbackId; skipped++; }
    }
    if (!nodes.length && !subscriptions.length) throw new SyncError('没有可同步的兼容节点或订阅。');
    return { nodes,subscriptions,skipped };
  } catch (err) {
    if (err instanceof SyncError) throw err;
    throw new SyncError(damaged);
  }
}
