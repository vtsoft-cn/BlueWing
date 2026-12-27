import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { ProxyNode, Subscription } from '../../types';
import { canPairUdp } from '../../utils/routingPools';
import type { SyncChoice, SyncPacket, SyncReview } from '../../utils/syncCode';
import { countMembers } from '../db/backup/NodeImport';
import { nodeKey, subscriptionUrl } from './Profiles';
import { readSync, type PortableGroup, type PortableProfiles, type SyncSource } from './SyncPacket';

const secret = randomBytes(32);
const nameKey = (name: string) => name.trim().normalize('NFC').toLowerCase();
const addressKey = (s: PortableGroup) => subscriptionUrl(s.url)?.href || s.url;
const group = (s:PortableGroup):Subscription => ({
  ...s, nodeCount:0, lastUpdate:0, status:'idle', autoUpdate:false, updateIntervalHours:24,
});

function appendName(base: string, used: Set<string>) {
  let name = base;
  for (let i=2; used.has(nameKey(name)); i++) {
    const suffix = ' ('+i+')';
    name = base.slice(0,100-suffix.length) + suffix;
  }
  used.add(nameKey(name));
  return name;
}

function names(rows: {name:string}[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = nameKey(row.name);
    counts.set(key,(counts.get(key) || 0)+1);
  }
  return counts;
}

/** Source IDs never select local rows. An exact credential/transport match wins.
 * For a name conflict, keep both under distinct names or replace the unique
 * local match in place so existing routing references do not get orphaned. */
function resolve<T extends ProxyNode | Subscription>(current:T[], incoming:T[], identity:(row:T)=>string,
  overwrite:boolean, kind:string, summary:SyncReview, check:(before:T,next:T)=>string) {
  const local = new Map(current.map(n => [nameKey(n.name),n]));
  const localNames = names(current), sourceNames = names(incoming), used = new Set(local.keys());
  const rows = new Map(current.map(n => [n.id,n]));
  const identities = new Map(current.map(n => [identity(n),n.id]));
  const requested = new Set(incoming.map(identity));
  const translated = new Map<string,string>();
  for (const row of incoming) {
    const key = identity(row), match = identities.get(key);
    if (match) {
      translated.set(row.id,match);
      summary.duplicate++;
      continue;
    }
    const label = nameKey(row.name), conflict = local.get(label);
    const replace = overwrite && conflict;
    if (conflict) {
      summary.conflicts.push({label:kind+' · '+conflict.name,detail:difference(conflict,row)});
      if (localNames.get(label) !== 1 || sourceNames.get(label) !== 1)
        summary.overwriteError = '存在多个同名项，无法确定覆盖对象，请合并保留两份。';
      if (requested.has(identity(conflict)))
        summary.overwriteError ||= '扫码内容还包含此项的原配置，请合并保留两份。';
      summary.overwriteError ||= check(conflict,row);
    } else summary.added.push({label:kind+' · '+row.name,detail:destination(row)});
    const id = replace ? conflict.id : randomUUID();
    const name = replace ? row.name : appendName(row.name,used);
    translated.set(row.id,id);
    identities.set(key,id);
    const next = { ...row, id, name };
    if (replace && 'groupId' in conflict && 'groupId' in next && next.groupId==='default')
      next.groupId = conflict.groupId;
    rows.set(id,next);
  }
  return { translated, rows, count:new Set(translated.values()).size };
}

// Never include subscription paths, query strings, passwords or UUIDs in a diff.
function destination(row:ProxyNode | Subscription) {
  if ('url' in row) return subscriptionUrl(row.url)?.host || '订阅地址';
  const host=row.server.includes(':') && !row.server.startsWith('[') ? '['+row.server+']' : row.server;
  return row.type.toUpperCase()+' · '+host+':'+row.port;
}

function difference(before:ProxyNode | Subscription,next:ProxyNode | Subscription) {
  const from=destination(before), to=destination(next);
  if (from!==to) return from+' → '+to;
  return to+('url' in next?' · 订阅地址不同':' · 凭据或连接参数不同');
}

function plan(source:SyncSource, file:PortableProfiles, revision:string, overwrite:boolean, web:boolean) {
  const review: SyncReview = {
    state:'review',revision,nodes:0,groups:0,pairs:0,duplicate:0,skipped:file.skipped,
    conflicts:[],added:[],mergeError:'',overwriteError:'',warning:'',
  };
  const groups = resolve(source.subscriptions,file.subscriptions.map(group),addressKey,overwrite,'订阅',review,
    s => s.status === 'updating' ? '有订阅正在更新，请等待完成后再覆盖。' : '');
  const existing = new Map(source.nodes.map(n=>[n.id,n]));
  const incoming = file.nodes.map(({protocolFallbackId,...n}) => ({
    ...n, groupId:groups.translated.get(n.groupId) || 'default',
  }));
  const mapped = resolve<ProxyNode>(source.nodes,incoming,nodeKey,overwrite,'节点',review,
    n => n.credentialsUnavailable ? '有本机节点尚未解锁，暂时只能合并。' : '');
  review.groups = groups.count;
  review.nodes = mapped.count;
  const {rows,translated} = mapped;
  // Carry local references into replacements. Verify the final pair, since
  // the scan can explicitly move the primary and supply its new standby.
  if (overwrite) for (const before of source.nodes) {
    const next = rows.get(before.id)!, oldId = before.protocolFallbackId;
    if (!oldId || !existing.has(oldId) || !canPairUdp(before,existing.get(oldId)!)) continue;
    if (next !== before) next.protocolFallbackId = oldId;
  }

  const paired = new Map<string,string>();
  for (const n of file.nodes) {
    if (!n.protocolFallbackId) continue;
    const primary = translated.get(n.id)!, backup = translated.get(n.protocolFallbackId)!;
    const node = rows.get(primary)!;
    if (!canPairUdp(node,rows.get(backup)!) || (paired.has(primary) && paired.get(primary) !== backup)) {
      review.skipped++;
      continue;
    }
    if (paired.has(primary)) continue;
    paired.set(primary,backup);
    review.pairs++;
    const old = existing.get(primary)?.protocolFallbackId;
    if (old === backup) continue;
    if (old) {
      const from=existing.get(old)?.name || '原备用',to=rows.get(backup)!.name;
      review.conflicts.push({label:'主备配对 · '+node.name,detail:from+' → '+to});
      review.warning = '主备冲突时，合并保留本机配对，覆盖改用扫码配对。';
      if (!overwrite) continue;
    } else review.added.push({label:'主备配对 · '+node.name,detail:'备用 · '+rows.get(backup)!.name});
    rows.set(primary,{ ...node, protocolFallbackId:backup });
  }
  if (overwrite) for (const before of source.nodes) {
    const old = before.protocolFallbackId && existing.get(before.protocolFallbackId);
    if (!old || !canPairUdp(before,old)) continue;
    const next=rows.get(before.id)!;
    const backup=next.protocolFallbackId && rows.get(next.protocolFallbackId);
    if (!backup || !canPairUdp(next,backup)) {
      review.overwriteError ||= '覆盖会破坏本机已有主备配对，请合并保留两份。';
      break;
    }
  }
  const nodes = [...rows.values()];
  const subscriptions = countMembers([...groups.rows.values()], nodes);
  if (web && (nodes.length > 200 || subscriptions.length > 128 ||
      Buffer.byteLength(JSON.stringify({nodes,subscriptions})) > 128*1024)) {
    const limit = '网页端最多保存 200 个节点、128 个订阅和 128 KiB 配置。';
    if (overwrite) review.overwriteError = limit;
    else review.mergeError = limit;
  }
  return { review, next:{ nodes,subscriptions,selected:source.selected || nodes[0]?.id || '' } };
}

export function prepareSync(source:SyncSource, packet:SyncPacket, choice?:SyncChoice, web=false) {
  const file = readSync(packet);
  const revision = createHmac('sha256',secret).update(JSON.stringify({
    hash:packet.hash, web, selected:source.selected,
    nodes:source.nodes.map(({ping,httpLatency,downloadSpeed,trafficUp,trafficDown,lastTested,...n}) => n),
    groups:source.subscriptions.map(({id,name,url,status,credentialsUnavailable}) => ({id,name,url,status,credentialsUnavailable})),
  })).digest('hex');
  const merge = plan(source,file,revision,false,web);
  const overwrite = merge.review.conflicts.length ? plan(source,file,revision,true,web) : merge;
  const review = merge.review;
  review.overwriteError ||= overwrite.review.overwriteError || (overwrite === merge ? review.mergeError : '');
  // Reusing a primary's ID can replace a pairing where a merge would add
  // another one. Preview the action the user has actually selected.
  if (overwrite!==merge && !review.overwriteError) {
    const {nodes,groups,pairs,added,conflicts,warning,skipped,duplicate}=overwrite.review;
    review.overwritePreview={nodes,groups,pairs,added,conflicts,warning,skipped,duplicate};
  }
  if (choice && (choice.revision !== revision || !['merge','overwrite'].includes(choice.mode))) review.changed = true;
  if (!choice || review.changed || !review.added.length && !review.conflicts.length ||
    (choice.mode === 'overwrite' ? review.overwriteError : review.mergeError)) return { review };
  const selected = choice.mode === 'overwrite' ? overwrite : merge;
  return { review:{...selected.review,state:'done' as const}, next:selected.next };
}
