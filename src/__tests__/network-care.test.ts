import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { settingsReload } from '../utils/networkSettings';
import { subscriptionUsage } from '../renderer/overview/subscriptionUsage';
import { connectionAge, reviewBookmark, reviewConnection } from '../utils/networkReview';
import { Database } from '../main/db/Database';
import { BackupPreview } from '../main/db/backup/BackupPreview';
import { BackupTransaction } from '../main/db/backup/BackupTransaction';
import { captureRestore, restoreNeedsReload } from '../main/db/backup/RestoreRuntime';
import { Operation } from '../main/log/Operation';
import { SessionLog } from '../main/log/SessionLog';
import { OriginalRecording } from '../main/log/OriginalRecording';
import { LOG_WINDOW, type ProxyNode, type Subscription, type RouteRule } from '../types';
import { affectsLiveExit, canReuseNode } from '../main/core/NodeRuntime';
import { NetworkCare } from '../main/core/NetworkCare';
import { ProtocolMonitor } from '../main/core/ProtocolMonitor';
import { atRisk, impact, readTasks, taskList, type Task } from '../main/core/TaskInspection';
import { coreApiHeaders } from '../main/security/CoreApiAuth';
import { inspectRemoval, removeReviewed } from '../main/net/NodeRemoval';
import { refreshedNodes } from '../main/net/Profiles';
import { planRefresh, SubscriptionRefresh } from '../main/net/SubscriptionRefresh';
import { UniversalSubscriptionParser as Parser } from '../main/net/UniversalSubscriptionParser';
import { checkWinInet } from '../main/system/ProxyCheck';
import { ProxyLifecycle } from '../main/system/ProxyLifecycle';
import { SystemProxy } from '../main/system/SystemProxy';
import { WinInetProxy } from '../main/system/WinInetProxy';
import { LogManager } from '../main/log/LogManager';
import type { ProxyCheck } from '../types/networkCare';

const tcp = 'vless://e9385443-bb9c-4f95-b886-d977424da089@fixture.invalid:443?security=tls&sni=fixture.invalid#One';
const udp = 'hysteria2://fixtureDemo@fixture.invalid:443?sni=fixture.invalid#backup';
const sub:Subscription = { name:'source', url:'https://example.org/s1', id:'s', autoUpdate:true, updateIntervalHours:1,
  lastUpdate:0, nodeCount:0, status:'idle' };
const parse = (...urls:string[])=>Parser.parse(urls.join('\n'));
const base = refreshedNodes([],parse(tcp,udp),'s');
const primary = base.find(n=>n.type==='vless')!, backup = base.find(n=>n.type==='hysteria2')!;
const custom:ProxyNode = { ...primary, protocolFallbackId:backup.id, smuxMode:'parallel', starred:true, ping:27,
  lastTested:1720000000, trafficUp:128, trafficDown:512 };

test('subscription balance needs both counters and never promotes a missing value to zero', () => {
  assert.equal(subscriptionUsage(undefined), undefined);
  assert.equal(subscriptionUsage({expire:0, total:0}), undefined);
  assert.equal(subscriptionUsage({expire:Number.MAX_SAFE_INTEGER}), undefined);
  for (const partial of [{total:100}, {total:100, download:95}, {total:100, upload:95}, {download:0, upload:20},
      {total:100, upload:-1, download:90}]) {
    const usage = subscriptionUsage(partial)!;
    assert.ok(usage.traffic);
    assert.equal(usage.fraction, undefined);
    assert.equal(usage.balance, '');
    assert.equal(usage.alert, '');
  }
  assert.equal(subscriptionUsage({total:100, upload:0, download:0})!.fraction, 0);
  assert.equal(subscriptionUsage({total:100, upload:15, download:74})!.alert, '');
  assert.equal(subscriptionUsage({total:100, upload:15, download:75})!.alert, '订阅流量剩 10.0 B');
  assert.equal(subscriptionUsage({total:100, upload:15, download:105})!.fraction, 1);
  assert.equal(subscriptionUsage({total:100, upload:15, download:85})!.alert, '订阅流量已用完');
});
test('subscription deadline is measured in seconds and is independent of usage', () => {
  const now = 1800000000000;
  const until = (seconds: number) => subscriptionUsage({expire:now / 1000 + seconds}, now)!;
  assert.equal(until(0).alert, '订阅已到期');
  assert.equal(until(0).traffic, '');
  assert.equal(until(3599).alert, '订阅不足 1 小时');
  assert.equal(until(7200).alert, '订阅剩 2 小时');
  assert.equal(until(259200).alert, '订阅剩 3 天');
  assert.equal(until(259201).alert, '');
  assert.equal(until(259201).time, '剩 4 天');
});

function database(t:TestContext) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bluewing-care-'));
  const db=Database.getInstance(dir);
  t.after(()=>{ Database.resetInstance(); fs.rmSync(dir,{recursive:true,force:true}); });
  return db;
}
function source(t:TestContext, initial:ProxyNode[]=[custom,backup]) {
  const db=database(t);
  db.saveSubscriptions([{...sub,nodeCount:initial.length}]);
  db.saveNodes(initial);
  const control = { content:tcp+'\n'+udp, running:false, applied:0, events:0, downloads:0 };
  const refresh=new SubscriptionRefresh({ db:()=>db, running:()=>control.running, changed:()=>control.events++,
    fetch:async()=>{control.downloads++;return {content:control.content,userInfo:{total:10000}};},
    applied:()=>control.applied++, trace:()=>new Operation('订阅') });
  const staged=()=>refresh.list()[0].review!;
  t.after(()=>refresh.reset());
  return { db, refresh, control, staged };
}

test('portable merge remaps subscription identities before node and rule IDs, including on the second import', t=>{
  const {db}=source(t,[primary]);
  const other={...sub,name:sub.name,id:'s',url:'https://other.invalid/s1'};
  const matched={...sub,id:'laptop',url:'https://EXAMPLE.org/s1'};
  const rules=[{id:'pin',name:'link',enabled:true,outbound:'foreign'}];
  const payload={format:'bluewing_profiles' as const,subscriptions:[other,matched],rules,
    nodes:[{...primary,id:'foreign',groupId:'laptop'},{...primary,id:'another',groupId:'s'}]};
  const categories={profiles:true,rules:true,settings:false};
  const preview=BackupPreview.generatePreview(payload,{nodes:db.getNodes(),subscriptions:db.getSubscriptions(),
    rules:db.getRules(),appRules:[],settings:db.getSettings()},categories);
  assert.equal(preview.counts.groups.update,1);
  assert.equal(preview.counts.groups.add,1);
  assert.equal(preview.counts.nodes.update,1);
  assert.equal(preview.counts.nodes.add,1);
  for(let pass=0; pass<2; pass++) {
    BackupTransaction.execute(payload,categories);
    db.reloadFromDisk();
    assert.equal(db.getNodes().length,2);
    assert.equal(db.getSubscriptions().length,2);
    const foreign=db.getSubscriptions().find(s=>s.url===other.url)!;
    assert.notEqual(foreign.id,sub.id);
    assert.equal(db.getNodes().find(n=>n.id===primary.id)?.groupId,sub.id);
    assert.equal(db.getNodes().find(n=>n.id==='another')?.groupId,foreign.id);
    assert.equal(db.getRules().find(r=>r.name==='link')?.outbound,primary.id);
    assert.ok(db.getSubscriptions().every(s=>s.nodeCount===1));
  }
});
test('merging a node while changes wait keeps the active config, other accounts and remaining undo', t=>{
  const {db}=source(t);
  db.saveRouting('logLevel','trace',true);
  db.saveRouting('dns',{...db.getDns(),remoteDns:'https://other.example/dns-query'},true);
  const prior=captureRestore(db);
  const alternate={...backup,id:'another',password:'other account'};
  const payload={nodes:[alternate],subscriptions:[sub]};
  BackupTransaction.execute(payload,{profiles:true,rules:false,settings:false});
  assert.deepEqual(db.reconcileRouting(prior.saved),[]);
  assert.deepEqual(db.pendingAreas,['logLevel','dns']);
  assert.equal(restoreNeedsReload(prior,db),false);
  assert.equal(db.getNodes().length,3);
  assert.equal(db.getNodes().find(n=>n.id===backup.id)?.password,backup.password);
  assert.equal(db.getNodes().find(n=>n.id==='another')?.password,'other account');
  db.saveDns({...db.getDns(),remoteDns:'https://replacement.example/dns-query'});
  assert.deepEqual(db.reconcileRouting(prior.saved),['dns']);
  assert.deepEqual(db.pendingAreas,['logLevel']);
  assert.equal(restoreNeedsReload(prior,db),true);
  db.releaseRouting(true);
  assert.equal(db.getDns().remoteDns,'https://replacement.example/dns-query');
});

test('node or source removal protects the running exit, live and pending rules and all external backups',t=>{
  const {db}=source(t);
  db.saveSettings({routingMode:'rule'});
  const group = {kind:'subscription',id:sub.id} as const;
  const node = {kind:'node',id:backup.id} as const;
  const all = inspectRemoval(db,false,group)!;
  assert.equal(all.binding, undefined, 'a pair within the same removal can be deleted together');
  assert.equal(inspectRemoval(db,true,group)?.active,custom.name);
  assert.equal(removeReviewed(db,true,all),'blocked');
  assert.equal(inspectRemoval(db,false,node)?.binding?.origin,'fallback');
  const rule:RouteRule = {id:'keep',name:'Keep',outbound:'proxy',uploadFallbackId:backup.id,enabled:true};
  db.saveRules([rule]);
  assert.equal(inspectRemoval(db,false,group)?.binding?.origin,'rule');
  db.saveRouting('sites',[],true);
  assert.equal(inspectRemoval(db,false,group)?.binding?.origin,'held');
  assert.equal(removeReviewed(db,false,all),'blocked');
  db.releaseRouting();
  db.addNode({...custom,id:'outside',groupId:'other'});
  assert.equal(inspectRemoval(db,false,group)?.binding?.origin,'fallback');
  assert.equal(removeReviewed(db,false,all),'blocked');
  assert.equal(db.getNodes().length,3);
  assert.ok(!JSON.stringify(all).includes('fixtureDemo'));
});
test('a refreshed source invalidates delete confirmation and single removals keep membership counts correct',t=>{
  const {db}=source(t,[primary,backup]);
  const group = {kind:'subscription',id:sub.id} as const;
  const all=inspectRemoval(db,false,group)!;
  const one=inspectRemoval(db,false,{kind:'node',id:backup.id})!;
  assert.equal(removeReviewed(db,false,one),'removed');
  assert.equal(db.getSubscriptions()[0].nodeCount,1);
  assert.equal(removeReviewed(db,false,all),'changed');
  assert.equal(db.getNodes().length,1);
  db.saveSettings({routingMode:'direct'});
  const updated=inspectRemoval(db,true,group)!;
  assert.equal(removeReviewed(db,true,updated),'removed');
  assert.equal(db.getSubscriptions().length,0);
  assert.equal(db.getActiveNodeId(),'');
  assert.equal(inspectRemoval(db,true,group),undefined);
});
test('failed removal rolls back nodes, source and remembered selection as a single mutation',t=>{
  const {db}=source(t,[primary,backup]);
  const original=db.getNodes(), subs=db.getSubscriptions();
  const fail = () => { throw Error('disk full'); };
  t.mock.method(db as any,'save',fail);
  for (const item of [{kind:'node',id:primary.id},{kind:'subscription',id:sub.id}] as const) {
    assert.throws(()=>removeReviewed(db,false,inspectRemoval(db,false,item)!),/disk full/);
    assert.deepEqual(db.getNodes(),original);
    assert.deepEqual(db.getSubscriptions(),subs);
    assert.equal(db.getActiveNodeId(),primary.id);
  }
  t.mock.restoreAll();
});

test('node reuse compares actual TCP and UDP details, not names or measurement metadata',()=>{
  const loaded=new Map([[custom.id,custom],[backup.id,backup]]);
  const renamed={...custom,starred:false,ping:201,name:'renamed'};
  assert.equal(canReuseNode(loaded,renamed,[renamed,backup]),true);
  assert.equal(canReuseNode(loaded,custom,[custom,{...backup,password:'new account'}]),false);
  assert.equal(canReuseNode(loaded,{...custom,protocolFallbackId:undefined},[custom,backup]),false);
  assert.equal(canReuseNode(loaded,{...custom,uuid:'changed'},[custom,backup]),false);
  assert.equal(canReuseNode(loaded,{...custom,smuxMode:'reuse'},[custom,backup]),false);
  assert.equal(affectsLiveExit(backup.id,[custom,backup],custom.id,[]),true);
  const rule:RouteRule={id:'rule',name:'targets',enabled:true,outbound:custom.id};
  assert.equal(affectsLiveExit(backup.id,[custom,backup],'other',[rule]),true);
  assert.equal(affectsLiveExit(backup.id,[custom,backup],'other',[{...rule,enabled:false}]),false);
  assert.equal(affectsLiveExit(backup.id,[primary,backup],'other',[{...rule,uploadFallbackId:backup.id}]),true);
});

test('inactive settings and display preferences never require a routing core reload',t=>{
  const current=database(t).getSettings();
  const cold={...current,tunEnabled:false,clashApiEnabled:false,inboundAuth:false};
  assert.equal(settingsReload(cold,{tunMtu:1516,tunStack:'gvisor',tunIPv6:true,clashApiPort:2200,
    inboundUser:'edit',systemProxyEnabled:!cold.systemProxyEnabled,theme:'dark'}),undefined);
  assert.equal(settingsReload(cold,{tunEnabled:true}),'network');
  assert.equal(settingsReload({...cold,tunEnabled:true,systemProxyEnabled:false},{systemProxyEnabled:true}),'network');
  assert.equal(settingsReload({...cold,tunEnabled:true},{tunMtu:1516}),'network');
  assert.equal(settingsReload(cold,{mixedPort:4321}),'network');
  assert.equal(settingsReload({...cold,routingMode:'rule'},{routingMode:'global'}),'mode');
  assert.equal(settingsReload({...cold,routingMode:'global'},{adaptivePublicRouting:true}),undefined);
  assert.equal(settingsReload(cold,{logLevel:'trace'}),'logLevel');
  assert.equal(settingsReload(cold,{logLevel:cold.logLevel}),undefined);
});
test('held log level survives unrelated settings edits and undo only restores the held fields',t=>{
  const db=database(t);
  const initial=db.getSettings().logLevel;
  db.saveRouting('logLevel','debug',true);
  db.saveSettings({mixedPort:7070});
  assert.equal(db.getSettings().logLevel,'debug');
  assert.equal(db.liveRouting.logLevel,initial);
  db.saveRouting('logLevel','trace',true);
  db.saveRouting('sites',[],true);
  db.releaseRouting(true);
  assert.equal(db.getSettings().logLevel,initial);
  assert.equal(db.getSettings().mixedPort,7070);
  assert.deepEqual(db.pendingAreas,[]);
  db.saveRouting('logLevel','trace',true);
  db.releaseRouting();
  assert.equal(db.liveRouting.logLevel,'trace');
  db.saveRouting('logLevel','warn',true);
  db.resetSettings();
  assert.deepEqual(db.pendingAreas,[]);
  assert.equal(db.liveRouting.logLevel,'info');
});

test('subscription identity keeps local pairing, multiplex, favorite and counters across renames and reordering',()=>{
  for(const inside of [true,false]) for(const pair of [true,false]) for(const mode of [true,false]) {
    const old={...custom,protocolFallbackId:pair?backup.id:undefined,smuxMode:mode?custom.smuxMode:undefined};
    const parsed=parse(...(inside?[udp]:[]),tcp.replace('#One','#Renamed'),tcp);
    const updated=refreshedNodes(inside?[old,backup]:[old],parsed,'s',inside?[]:[{...backup,groupId:'other'}]);
    const next=updated.find(n=>n.type==='vless')!;
    assert.deepEqual([next.id,next.name,next.protocolFallbackId,next.smuxMode,next.starred,next.ping,next.trafficDown],
      [old.id,'Renamed',old.protocolFallbackId,old.smuxMode,true,27,512]);
    assert.equal(updated.length,inside?2:1);
  }
});
test('subscription identity separates tenants and TLS; untrusted pairing cannot borrow a local ID',()=>{
  const parsed=parse(tcp.replace('e938','e939'),tcp.replace('sni=fixture','sni=other'));
  const changed=refreshedNodes([custom],parsed.map(n=>({...n,protocolFallbackId:backup.id})),'s',[backup]);
  const {review} = planRefresh('s',parsed,[custom],[],custom.id);
  assert.deepEqual(review.replacedIds,[custom.id]);
  assert.equal(review.changes.length,2);
  assert.ok(!JSON.stringify(review).includes('e938') && !JSON.stringify(review).includes('e939'));
  assert.equal(changed.length,2);
  assert.ok(changed.every(n=>n.id!==custom.id && !n.starred && !n.smuxMode && !n.protocolFallbackId));
  const insecure={...backup,insecure:true};
  assert.equal(refreshedNodes([custom],parse(tcp),'s',[insecure])[0].protocolFallbackId,undefined);
  const raw={...custom,rawOutbound:{type:'vless',server:custom.server,server_port:443,uuid:custom.uuid}};
  assert.notEqual(refreshedNodes([raw],[{...raw,rawOutbound:{...raw.rawOutbound,flow:'changed'}}],'s')[0].id,raw.id);
});
test('review is main-only, bindings cover upload backup, external and internal pair, and the live selected exit',()=>{
  const rule = { outbound:'proxy',uploadFallbackId:backup.id } as RouteRule;
  const outside = {...custom,id:'external',groupId:'other'};
  for (const [nodes,rules] of [[[primary,backup],[rule]],[[custom,backup],[]],[[primary,backup,outside],[]]] as [ProxyNode[],RouteRule[]][]) {
    const {review}=planRefresh('s',parse(tcp),nodes,rules,backup.id);
    assert.deepEqual(review.blockedIds,[backup.id]); assert.equal(review.activeRemoved,true);
    assert.equal(review.binding?.node,backup.id);
    assert.equal(review.binding?.origin,rules.length?'rule':'fallback');
    assert.ok(!JSON.stringify(review).includes('fixtureDemo'));
  }
});
test('automated refresh keeps valid local settings and never silently removes a node',async t=>{
  const {db,refresh,control,staged}=source(t);
  control.running=true;
  control.content=udp+'\n'+tcp.replace('#One','#New');
  assert.equal(await refresh.update('s',false),true);
  assert.equal(db.getActiveNodeId(),custom.id);
  assert.equal(db.getNodes().find(n=>n.id===custom.id)?.protocolFallbackId,backup.id);
  control.content=tcp;
  assert.equal(await refresh.update('s',false),'review');
  assert.equal(refresh.resolve('s',staged().token,'keep'),'bound');
  assert.equal(refresh.resolve('s',staged().token,'cancel'),'cancelled');
  assert.equal(db.getNodes().length,2);assert.equal(control.applied,1);
  assert.deepEqual(db.getSubscriptions()[0].userInfo,{total:10000});
  assert.equal(staged(),undefined);
});
test('one-click refresh applies harmless renames while explicit preview joins the same request before commit',async t=>{
  const {db,refresh,control,staged}=source(t);
  control.content=tcp.replace('#One','#New')+'\n'+udp;
  assert.equal(await refresh.update('s'),true);
  assert.equal(staged(),undefined);
  assert.equal(db.getNodes()[0].name,'New');
  assert.equal(db.getNodes()[0].protocolFallbackId,backup.id);
  control.content=tcp+'\n'+udp;
  const started=refresh.update('s');
  assert.equal(refresh.update('s',true),started);
  assert.equal(await started,'review');
  assert.equal(staged().renamed,1);
  assert.equal(db.getNodes()[0].name,'New');
  assert.equal(control.downloads,2);
});
test('refresh refuses a stale decision and merges the latest test counters on acceptance',async t=>{
  const {db,refresh,control,staged}=source(t);
  assert.equal(await refresh.update('s',true),'review');
  const token=staged().token;
  assert.equal(staged().favorites,1);
  assert.equal(refresh.resolve('s','wrong','keep'),'expired');
  assert.equal(await refresh.update('s',false),'review');
  assert.equal(control.downloads,1);
  db.saveNodes([{...custom,starred:false},backup]);
  assert.equal(refresh.resolve('s',token,'keep'),'changed');
  assert.notEqual(staged().token,token);
  db.saveNodes([{...custom,starred:false,ping:42},backup]);
  assert.equal(refresh.resolve('s',staged().token,'keep'),'applied');
  assert.equal(db.getNodes()[0].ping,42);assert.equal(db.getNodes()[0].starred,false);
  assert.equal(refresh.resolve('s',token,'keep'),'expired');
});
test('reset is explicit and cannot remove a live transport; active removals require a different exit',async t=>{
  const {db,refresh,control,staged}=source(t);
  control.running=true;
  await refresh.update('s',true);
  assert.equal(refresh.resolve('s',staged().token,'reset'),'running');
  control.running=false;
  assert.equal(refresh.resolve('s',staged().token,'reset'),'applied');
  const kept = db.getNodes().find(n=>n.id===custom.id)!;
  assert.equal(kept.protocolFallbackId,undefined);assert.equal(kept.smuxMode,undefined);assert.equal(kept.starred,undefined);
  control.content=udp;
  control.running=true;
  await refresh.update('s');
  assert.equal(refresh.resolve('s',staged().token,'keep'),'running');
  db.setActiveNodeId(backup.id);
  assert.equal(refresh.resolve('s',staged().token,'keep'),'changed');
  assert.equal(refresh.resolve('s',staged().token,'keep'),'applied');
  assert.equal(db.getNodes().length,1);
});
test('held website rules still protect a node until the running path is released',async t=>{
  const {db,refresh,control,staged}=source(t,[primary,backup]);
  db.saveRules([{id:'bound',outbound:backup.id} as RouteRule]);
  db.saveRouting('sites',[],true);
  control.content=tcp;
  await refresh.update('s');
  assert.equal(refresh.resolve('s',staged().token,'keep'),'bound');
  assert.equal(staged().binding?.origin,'held');
  const oldToken = staged().token;
  db.releaseRouting();
  assert.equal(await refresh.update('s'),'review');
  assert.equal(control.downloads,1);
  assert.notEqual(staged().token,oldToken);
  assert.deepEqual(staged().blockedIds,[]);
  assert.equal(refresh.resolve('s',oldToken,'keep'),'expired');
  assert.equal(refresh.resolve('s',staged().token,'keep'),'applied');
});
test('a running direct-only VPN session never needs to stop to remove its remembered public exit',async t=>{
  const {db,refresh,control,staged}=source(t,[primary,backup]);
  db.saveSettings({routingMode:'direct'});
  control.running=true;
  control.content=udp;
  await refresh.update('s');
  assert.equal(staged().activeRemoved,false);
  assert.equal(refresh.resolve('s',staged().token,'keep'),'applied');
  assert.equal(db.getSettings().routingMode,'direct');
});
test('failed parsing, stale downloads and URL replacement never replace good nodes',async t=>{
  const {db,refresh,control}=source(t);
  control.content='not a subscription';
  assert.equal(await refresh.update('s'),false);
  assert.equal(db.getSubscriptions()[0].status,'error');
  assert.match(refresh.list()[0].failureAttempt!,/^[a-f0-9]{12}$/);
  assert.equal('failureAttempt' in db.getSubscriptions()[0],false);
  control.content=tcp;
  const download=refresh.update('s');
  assert.equal(refresh.list()[0].failureAttempt,undefined);
  assert.equal(refresh.update('s'),download);
  db.saveSubscriptions([{...sub,url:'https://other.example/'}]);
  assert.equal(await download,false);
  assert.equal(refresh.list()[0].status,'idle');
  const deleted=refresh.update('s');
  refresh.invalidate('s');
  assert.equal(await deleted,false);assert.equal(control.applied,0);
  assert.deepEqual(db.getNodes(),[custom,backup]);
});
test('subscription commit rollback and routing undo restore original values if writing fails',t=>{
  const db=database(t);
  db.saveSubscriptions([sub]); db.saveNodes([custom,backup]);
  const old=db.liveRouting;
  db.saveRouting('sites',[],true);
  const injected=t.mock.method(db,'save',()=>{throw Error('test disk full');});
  assert.throws(()=>db.commitSubscription({...sub,nodeCount:1},[backup]),/test disk full/);
  assert.equal(db.getActiveNodeId(),custom.id);assert.equal(db.getNodes().length,2);
  assert.equal(db.getSubscriptions()[0].nodeCount,0);
  assert.throws(()=>db.releaseRouting(true),/test disk full/);
  assert.deepEqual(db.pendingAreas,['sites']);
  assert.deepEqual(db.getRules(),[]);
  injected.mock.restore();
  db.releaseRouting(true);
  assert.deepEqual(db.liveRouting,old);
});
test('returning to the active value drops only this change and clears the hold once all changes are undone',t=>{
  const db=database(t);
  const current=structuredClone(db.liveRouting);
  db.saveRouting('dns',{...current.dns,remoteDns:'https://test.example/dns-query'},true);
  db.saveRouting('apps',[{id:'app',name:'App',exePath:'App.exe',enabled:true,action:'proxy'}],true);
  db.saveRouting('dns',current.dns,true);
  assert.deepEqual(db.pendingAreas,['apps']);
  db.saveRouting('apps',current.apps,true);
  assert.deepEqual(db.pendingAreas,[]);
  assert.deepEqual(db.liveRouting,current);
});
test('successive deferred edits use a stable runtime for all builders, undo and next process',t=>{
  const db=database(t);
  const initial=structuredClone(db.liveRouting);
  const routes=[{id:'one',name:'One',domains:['site.example'],outbound:'direct',enabled:true}];
  db.saveRouting('sites',[],true); db.saveRouting('sites',routes,true);
  db.saveRouting('apps',[{id:'app',name:'App',exePath:'App.exe',enabled:true,action:'proxy'}],true);
  db.saveRouting('dns',{...db.getDns(),remoteDns:'https://test.example/dns-query'},true);
  assert.deepEqual(db.liveRouting,initial);
  assert.deepEqual(db.pendingAreas,['sites','apps','dns']);
  assert.equal(db.getRules()[0].id,'one'); assert.equal(db.getAppRules()[0].id,'app');
  db.releaseRouting(true);
  assert.deepEqual(db.getRules(),initial.sites); assert.deepEqual(db.getAppRules(),initial.apps);
  assert.deepEqual(db.getDns(),initial.dns);
  db.saveRouting('sites',routes,true);
  const dir=db.getDataDir();
  Database.resetInstance();
  const restarted=Database.getInstance(dir);
  assert.deepEqual(restarted.getRules(),routes);assert.deepEqual(restarted.pendingAreas,[]);
  assert.deepEqual(restarted.liveRouting.sites,routes);
});

const now=1761111111111;
const host='service.example.org';
const sample=(id:string, age=30_000)=>({
  id,upload:5121,download:1024,start:new Date(now-age).toISOString(),chains:['transport-tcp-1','proxy'],
  rule:'domain_suffix='+host,metadata:{processPath:'C:\\Company\\Codex.exe (test)',network:'tcp',host,dnsMode:'normal',
    sourceIP:'127.0.0.1',sourcePort:'50321',destinationIP:'192.0.2.3',destinationPort:'443',type:'mixed'},
});
const map=new Map<string,Task['outlet']>([['transport-tcp-1','tcp'],['backup','udp']]);
const apiConfig={experimental:{clash_api:{external_controller:'127.0.0.1:9090',secret:'local-only'}}};
test('only real TCP transfers qualify; grouped impact is concise while the local raw line contains actual path and rule',()=>{
  const x=sample('x');
  const tasks=taskList([x,sample('short',29_999),{...sample('download',10),download:262144,chains:['backup']},
    {...sample('office'),chains:['corp-profile','proxy']},{...x,metadata:{...x.metadata,network:'udp'}},
    {...x,chains:['speedtest-selector']}],map);
  assert.deepEqual(tasks.map(t=>t.outlet),['tcp','tcp','udp','company']);
  assert.equal(atRisk(tasks,now).length,3);
  const report=impact(atRisk(tasks,now),[],now);
  assert.deepEqual(report.apps,[{name:'Codex.exe',count:3,oldest:30}]);
  assert.ok(!JSON.stringify(report).includes(host));
  for(const s of [host,'C:\\Company\\Codex.exe','192.0.2.3:443','127.0.0.1:50321','domain_suffix','transport-tcp-1','上传=5121','下载=1024']) {
    assert.ok(tasks[0].detail.includes(s),s);
  }
  assert.throws(()=>taskList([{...x,start:'bad'}],map));
  assert.throws(()=>taskList(null,map));
});
test('real loopback connection sampling sends controller authorization and rejects failed replies',async t=>{
  let calls=0;
  const server=http.createServer((req,res)=>{
    calls++; assert.equal(req.headers.authorization,coreApiHeaders().Authorization);
    assert.equal(req.url,'/connections');
    if(calls===2) res.writeHead(503);
    res.end(JSON.stringify({connections:calls===3?null:[sample('a')]}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{ server.closeAllConnections();server.close(); });
  const address=server.address();assert.ok(address && typeof address==='object');
  assert.equal((await readTasks(address.port,map))[0].app,'Codex.exe');
  await assert.rejects(readTasks(address.port,map));
  await assert.rejects(readTasks(address.port,map));
});
function fixture() {
  const fixture={now, tasks:taskList([sample('a'),sample('b')],map), fail:false, reads:0, checks:0,
    proxy:{condition:'ok'} as ProxyCheck,raw:[] as string[]};
  const care=new NetworkCare({
    now:()=>fixture.now, detail:line=>{fixture.raw.push(line); return String(fixture.raw.length);}, publish:()=>{},
    proxy:async()=>{fixture.checks++;return fixture.proxy;},
    tasks:async()=>{fixture.reads++; if(fixture.fail)throw Error('ECONNRESET demo'); return fixture.tasks;},
  });
  care.state('running');care.configured(apiConfig);
  return {care,fixture};
}
test('bookmarks use only fresh local samples, do not consume edit tickets, and collapse accidental double clicks',async()=>{
  const {care,fixture:f}=fixture();
  care.expectProxy(2080);
  f.proxy={condition:'other',localPort:7890};
  await care.checkProxy();
  const ticket=await care.inspect();
  const reads=f.reads,checks=f.checks;
  f.now+=500;
  care.mark();
  care.mark();
  let state=care.snapshot();
  const first=state.events.at(-1)!;
  assert.equal(state.events.filter(e=>e.kind==='bookmark').length,1);
  assert.equal(first.count,2);
  assert.equal(first.sampledAt,f.now-500);
  assert.equal(first.proxy,'other');
  assert.equal(first.localPort,7890);
  assert.match(f.raw[Number(first.logId)-1],/手动标记卡顿.*端口=7890.*长连接=2/);
  assert.equal(f.reads,reads);
  assert.equal(f.checks,checks);
  care.defer(['sites'],{when:'remind',ticket:ticket.ticket});
  assert.equal(care.snapshot().pending?.remaining,2);
  f.now+=32000;
  care.mark();
  state=care.snapshot();
  assert.equal(state.events.at(-1)?.count,undefined);
  assert.equal(state.events.at(-1)?.proxy,undefined);
  assert.equal(state.pending?.remaining,2);
  care.clear();
  care.mark();
  assert.equal(care.snapshot().events.length,1);
});
test('bookmark context follows the 30s log window and does not mistake other apps or manual marks for failures',()=>{
  const {care,fixture:f}=fixture();
  care.mark();
  const event=care.snapshot().events.at(-1)!;
  const hint=(app='')=>reviewBookmark(care.snapshot().events,event,app);
  assert.match(hint(),/暂未/);
  f.now+=30000;
  care.record('task-ended',{app:'git.exe'});
  care.record('handover');
  f.now++;
  care.record('crashed');
  assert.match(hint(),/git\.exe/);
  assert.match(hint('Codex.exe'),/公网自检/);
  assert.doesNotMatch(hint('Codex.exe'),/git\.exe|意外退出|手动标记/);
});
test('bookmark cannot reuse a stale sample after controller failure or restart',async()=>{
  const {care,fixture:f}=fixture();
  await care.inspect();
  f.fail=true;
  await care.inspect();
  care.mark();
  assert.equal(care.snapshot().events.at(-1)?.sampledAt,undefined);
  f.now+=5000;
  care.state('stopping');
  care.state('running');
  care.configured(apiConfig);
  care.mark();
  assert.equal(care.snapshot().events.at(-1)?.sampledAt,undefined);
});
test('long-lived sockets get periodic byte counts, a recording baseline and the last sample on a crash',async()=>{
  const {care,fixture:f}=fixture();
  const initial=await care.inspect();
  await care.recordingStarted();
  assert.equal(f.raw.filter(x=>x.startsWith('录制起点')).length,2);
  f.now+=59999;
  await care.inspect(false);
  assert.equal(f.raw.some(x=>x.startsWith('长连接采样')),false);
  f.now+=1;
  f.tasks=taskList([{...sample('a'),upload:15429},sample('b')],map);
  await care.inspect(false);
  assert.ok(f.raw.some(x=>x.startsWith('长连接采样')&&x.includes('上传=15429 B')&&x.includes('已持续 90000 ms')));
  care.defer(['sites'],{when:'remind',ticket:initial.ticket});
  assert.equal(care.snapshot().pending?.remaining,2);
  f.now+=7000;
  care.state('crashed');care.state('stopped');
  const incidents=care.snapshot().events.filter(e=>e.kind==='task-at-stop');
  assert.equal(incidents.length,1);
  assert.equal(incidents[0].elapsed,90000);
  assert.equal(incidents[0].count,2);
  assert.match(f.raw[Number(incidents[0].logId)-1],/末次采样=.*id=a.*上传=15429 B/);
});
test('a stale sample cannot assert there were open sockets when stopping',async()=>{
  const {care,fixture:f}=fixture();
  await care.inspect(); f.now+=16000;
  care.state('stopping');
  assert.equal(care.snapshot().events.some(e=>e.kind==='task-at-stop'),false);
});
test('review uses the selected app and nearby events without equating unrelated or stale changes to outages',()=>{
  const app='Codex.exe';
  const list=[
    {seq:1,at:now-31000,kind:'crashed' as const},
    {seq:2,at:now,kind:'task-ended' as const,app},
    {seq:3,at:now+29999,kind:'proxy-conflict' as const},
    {seq:4,at:now+60000,kind:'task-at-stop' as const,app:'git.exe'},
  ];
  const one=reviewConnection(list,app)!;
  assert.equal(one.event.seq,2);
  assert.ok(one.hint.includes('系统代理设置')&&!one.hint.includes('意外退出'));
  assert.equal(reviewConnection(list,'git.exe')?.event.seq,4);
  assert.equal(reviewConnection(list,'Other.exe'),undefined);
  assert.equal(connectionAge(3850000),'1 小时 4 分钟');
  assert.equal(connectionAge(30000),'30 秒');
});
test('pending reminder ignores replacement connections, recovers from missing samples and never applies automatically',async()=>{
  const {care,fixture:f}=fixture();
  const initial=await care.inspect();
  care.defer(['sites'],{when:'remind',ticket:initial.ticket});
  assert.equal(care.snapshot().pending?.remaining,2);
  care.defer(['sites','dns'],{when:'continue'});
  assert.deepEqual(care.snapshot().pending,{areas:['sites','dns'],phase:'waiting',remaining:2});
  assert.equal(care.snapshot().events.filter(e=>e.kind==='deferred').length,1);
  f.fail=true;
  await care.inspect(); await care.inspect();
  assert.equal(care.snapshot().pending?.phase,'unknown');
  assert.equal(care.snapshot().events.filter(e=>e.kind==='control-offline').length,1);
  assert.ok(f.raw.some(m=>m.includes('ECONNRESET demo')));
  f.fail=false;f.tasks=taskList([sample('a'),sample('reopened')],map);
  await care.inspect();
  assert.equal(care.snapshot().pending?.remaining,1);
  assert.equal(care.snapshot().pending?.phase,'waiting');
  f.tasks=taskList([sample('reopened')],map);
  await care.inspect(); await care.inspect();
  assert.equal(care.snapshot().pending?.phase,'ready');
  assert.equal(care.snapshot().events.filter(e=>e.kind==='ready').length,1);
  assert.equal(care.snapshot().events.some(e=>e.kind==='applied'),false);
  care.clear();assert.equal(care.snapshot().events.length,0);assert.equal(care.snapshot().pending?.phase,'ready');
  care.finish('discarded'); assert.equal(care.snapshot().pending,undefined);
});
test('disabled, public or unauthenticated control API produces no fabricated empty success or outbound calls',async()=>{
  const {care,fixture:f}=fixture();
  for(const external_controller of ['0.0.0.0:9000','127.0.0.1:9000','evil.example.org:443']){
    care.configured({experimental:{clash_api:{external_controller,secret:external_controller.startsWith('127.')?'':'value'}}});
    const report=await care.inspect();
    assert.equal(report.available,false);
    care.defer(['dns'],{when:'remind',ticket:report.ticket});
    assert.equal(care.snapshot().pending?.phase,'next');
  }
  assert.equal(f.reads,0);
});
test('late proxy check and sample after a stop cannot revive an old session',async()=>{
  const {care}=fixture();
  care.expectProxy(2080);
  const inspecting=care.inspect(),checking=care.checkProxy();
  care.state('stopping');care.state('stopped');
  assert.equal((await inspecting).available,false);
  await checking;
  assert.equal(care.snapshot().proxy.condition,'inactive');
  assert.ok(!care.snapshot().events.some(e=>e.app));
});
test('connection sampling is coalesced, backoff is bounded and event retention is both time and count limited',async()=>{
  const {care,fixture:f}=fixture();
  care.expectProxy(2080);
  care.tick();care.tick();await Promise.all([care.inspect(),care.checkProxy()]);
  assert.deepEqual([f.reads,f.checks],[1,1]);
  f.now+=9000;care.tick();assert.equal(f.reads,1);
  f.now+=11000;care.tick();await Promise.all([care.inspect(),care.checkProxy()]);
  assert.deepEqual([f.reads,f.checks],[2,2]);
  care.routes([{ruleId:'one',nodeId:'n',path:'backup',reason:'udp-active'}]);
  care.routes([{ruleId:'one',nodeId:'n',path:'backup',reason:'udp-active'}]);
  assert.equal(care.snapshot().events.filter(e=>e.kind==='udp-active').length,1);
  for(let i=0;i<250;i++)care.record('hot-switch');
  assert.equal(care.snapshot().events.length,240);
  f.now+=2*3600000+1;care.tick();assert.equal(care.snapshot().events.length,0);
});
test('protocol probe history explains the two failed checks and the measured upload threshold before changing selectors',async()=>{
  const messages:string[]=[], targets:string[]=[];
  const monitor=new ProtocolMonitor({primary:'tcp',backup:'udp',selectors:new Map([['proxy','tcp']])},{
    changed:()=>{},alive:async()=>false,select:async(_,v)=>{targets.push(v);},
    upload:async()=>200000,trace:m=>messages.push(m),
  },new AbortController().signal);
  await monitor.tick([],true,100);
  assert.deepEqual(targets,['tcp']);
  await monitor.tick([],true,8200);
  assert.deepEqual(targets,['tcp','udp']);
  assert.ok(messages.some(s=>s.includes('连续失败 2')));
  assert.ok(messages.some(s=>s.includes('200000 B/s')&&s.includes('65536 B/s')));
});

const lan={name:'',flags:3,server:'127.0.0.1:2080',bypass:'localhost',pac:''};
test('proxy detection distinguishes LAN, changed port, PAC, automatic configuration and partial takeover',()=>{
  const inspect=(patch:Partial<typeof lan>)=>checkWinInet([{...lan,...patch}],2080);
  assert.equal(checkWinInet([],2080).condition,'unknown');
  assert.equal(inspect({}).condition,'ok');
  assert.equal(inspect({flags:1}).condition,'disabled');
  for(const flags of [5,9,15])assert.equal(inspect({flags}).condition,'automatic');
  assert.equal(inspect({server:'localhost:7890'}).localPort,7890);
  assert.equal(inspect({server:'vpn.example.org:3128'}).localPort,undefined);
  assert.equal(checkWinInet([lan,{...lan,name:'office',flags:1}],2080).condition,'partial');
});
test('proxy changes emit one incident per transition and one recovery, without writes',async()=>{
  const {care,fixture:f}=fixture();
  care.expectProxy(2080);
  f.proxy={condition:'other',localPort:7890};
  await care.checkProxy();await care.checkProxy();
  f.proxy={condition:'ok'};await care.checkProxy();await care.checkProxy();
  assert.deepEqual(care.snapshot().events.map(e=>e.kind),['running','proxy-conflict','proxy-restored']);
  care.expectProxy();await care.checkProxy();
  assert.equal(f.checks,4);
});
test('background reload never overwrites external proxy; explicit reclaim restores the newly observed configuration',async t=>{
  const external={...lan,server:'127.0.0.1:7890'};
  let owner:any={managedByBlueWing:true,managedServer:lan.server,ownerPid:process.pid,
    originalSnapshot:{enabled:false,connections:[{...lan,flags:1,server:''}]}};
  const requests:any[]=[], details:string[]=[];
  t.mock.method(SystemProxy,'initializeRecovery',async()=>true);
  t.mock.method(SystemProxy as any,'loadOwnership',()=>structuredClone(owner));
  t.mock.method(SystemProxy as any,'saveOwnership',(v:any)=>{owner=structuredClone(v);return true;});
  t.mock.method(LogManager,'getInstance',()=>({addLog(){},detail:(line:string)=>details.push(line)}));
  t.mock.method(WinInetProxy,'available',()=>true);
  t.mock.method(WinInetProxy,'run',async (request:any)=>{requests.push(request);return [external];});
  const lifecycle=new ProxyLifecycle({running:()=>true,pid:()=>1},()=>({
    systemProxyEnabled:true,mixedPort:2080,systemProxyBypassLan:true,
  }));
  assert.equal((await SystemProxy.inspect(2080)).condition,'other');
  assert.ok(details[0].includes(external.server));
  assert.equal(await lifecycle.configured({}),false);
  assert.deepEqual(requests.map(r=>r.action),['query','query']);
  assert.equal(await lifecycle.configured({},true),true);
  assert.equal(requests.at(-1).action,'enable');
  assert.equal(owner.originalSnapshot.server,external.server);
  await lifecycle.stop();
  assert.equal(requests.at(-1).action,'restore');
  assert.equal(requests.at(-1).connections[0].server,external.server);
});
const entry=(id:number,message='original')=>({id:String(id),timestamp:new Date(now+id).toISOString(),message,source:'net' as const,level:'debug' as const});
test('raw lines keep literal text, paused IDs and inclusive 30s incident window, with bounded retention',()=>{
  const raw=new SessionLog();
  const line='Codex.exe C:\\Demo\\Codex.exe api.example.org:443\nsocket ECONNRESET ?token=fixture-only';
  for(const id of [-30001,-30000,0,30000,30001])raw.add(entry(id,line));
  assert.deepEqual(raw.read(undefined,now).entries.map(e=>e.id),['-30000','0','30000']);
  assert.deepEqual(raw.read('30000',now).entries,[]);
  assert.equal(raw.select(['0'])[0].message,line);
  for(let i=1;i<=10001;i++)raw.add(entry(i));
  assert.equal(raw.select().length,10000);
  assert.equal(raw.read().entries.length,LOG_WINDOW);
  assert.equal(raw.select(['0'])[0].message,line);
  const incident=raw.read(undefined,now+1000);
  assert.equal(incident.entries[LOG_WINDOW/2].id,'1000');
  raw.clear();assert.deepEqual(raw.select(['0']),[]);assert.deepEqual(raw.select(),[]);
  raw.add(entry(1,'a'.repeat(9*1024*1024))); raw.add(entry(2,'b'.repeat(9*1024*1024)));
  assert.deepEqual(raw.select().map(e=>e.id),['2']);
});
test('incident exports include every matching line across the display limit and freeze at save time',()=>{
  const log=new SessionLog();
  const query={term:'task-raw',attempt:'',level:'all',mode:'all' as const};
  for (const id of [-30_001,-30_000,30_000,30_001]) log.add(entry(id,'task-raw'));
  for (let id=0;id<1800;id++) log.add(entry(id,id%6?'task-raw '+id:'other'));
  assert.equal(log.read(undefined,now,query).entries.length,LOG_WINDOW);
  const selected=log.snapshot({at:now,query});
  assert.equal(selected.length,1502);
  assert.equal(log.snapshot({query}).length,1504);
  assert.deepEqual(log.snapshot({at:NaN}),[]);
  assert.deepEqual(log.snapshot({}),[]);
  assert.deepEqual(log.snapshot({at:now+70_000}),[]);
  log.add(entry(1800,'task-raw 1800'));
  assert.equal(selected.at(-1)?.message,'task-raw 1799');
  assert.equal(log.snapshot({at:now}).length,1803);
});
test('session searches precede the display limit and jump to exact IDs even when timestamps overlap',()=>{
  const log=new SessionLog();
  const q={mode:'all' as const,level:'all',term:'codex.EXE example.org 23:59 网络',attempt:''};
  const original = {...entry(0,'Codex.exe demo.example.org'),timeFormatted:'23:59:12.012',level:'warn' as const};
  log.add(original);
  for(let i=1;i<=3100;i++)log.add({...entry(i),timestamp:original.timestamp});
  assert.equal(log.read().entries[0].id,'2101');
  assert.deepEqual(log.read(undefined,undefined,q).entries,[original]);
  assert.deepEqual(log.read('0',undefined,q).entries,[]);
  log.add({...original,id:'new'});
  assert.equal(log.read('0',undefined,q).entries[0].id,'new');
  assert.deepEqual(log.read(undefined,undefined,{...q,term:'',mode:'issues'}).entries.map(e=>e.id),['0','new']);
  assert.equal(log.read(undefined,now,undefined,'1570').entries[500].id,'1570');
  assert.deepEqual(log.read(undefined,now+60_000,q).entries,[]);
  log.add(entry(5555,'[启动 #0123456789ab · 1 · +4ms / 4ms] first'));
  assert.equal(log.read(undefined,undefined,{...q,term:'',mode:'operations',attempt:'0123456789ab'}).entries[0].id,'5555');
});
test('automatic history never gets the local original detail, and clearing empties both sources',async t=>{
  database(t);
  const logger=LogManager.getInstance();
  const line='C:\\Demo\\Codex.exe socket 192.0.2.1:443 demo.example.com PID=9988 ECONNRESET';
  logger.detail(line,'warn');
  logger.addLog('error','failed to reach 192.0.2.1:443 password=never-a-real-password','core');
  await logger.drain();
  const text=fs.readFileSync(logger.getLogFilePath(),'utf8');
  assert.ok(!text.includes(line));assert.ok(!text.includes('never-a-real-password'));
  assert.equal(logger.originals.select().at(-2)?.message,line);
  assert.ok(logger.originals.select().at(-1)?.message.includes('never-a-real-password'));
  await logger.clearLogs();await logger.drain();
  assert.ok(!logger.originals.select().some(r=>r.message.includes('demo.example.com')));
  logger.destroy();
});

test('recording is opt-in, preserves original lines, drains on stop and never overwrites an earlier recording',async t=>{
  const db=database(t);
  const statuses:string[]=[];
  const capture=new OriginalRecording(s=>statuses.push(s.status));
  const line='SOCKET CLOSED\nC:\\Tools\\App.exe 192.0.2.42:443 ?token=fixture';
  capture.write(entry(0,'before start'));
  assert.equal(capture.snapshot().status,'idle');
  const one=await capture.start(db.getDataDir());
  assert.equal(one.status,'recording');
  assert.equal((await capture.start(db.getDataDir())).file,one.file);
  capture.write(entry(1,line));
  await capture.stop();
  capture.write(entry(2,'after stop'));
  const output=fs.readFileSync(one.file!,'utf8');
  assert.ok(output.includes(line));assert.ok(!output.includes('before start')&&!output.includes('after stop'));
  const two=await capture.start(db.getDataDir());
  assert.notEqual(two.file,one.file);
  await capture.stop();
  assert.equal(fs.readFileSync(one.file!,'utf8'),output);
  assert.deepEqual(statuses,['recording','stopped','recording','stopped']);
});
test('recording handles an invalid folder and a size limit without interfering with subsequent work',async t=>{
  const db=database(t);
  const capture=new OriginalRecording(()=>{},100);
  assert.equal((await capture.start(path.join(db.getDataDir(),'missing-folder'))).status,'failed');
  const state=await capture.start(db.getDataDir()); assert.equal(state.status,'recording');
  capture.write(entry(0,'first')); capture.write(entry(1,'x'.repeat(250)));
  await capture.stop();
  assert.equal(capture.snapshot().status,'limit');
  assert.ok(fs.statSync(state.file!).size<=100);
  assert.match(fs.readFileSync(state.file!,'utf8'),/first/);
});
