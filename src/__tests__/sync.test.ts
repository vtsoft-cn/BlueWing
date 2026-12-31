import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import jsQR from 'jsqr';
import qr from 'qrcode-generator';
import type { ProxyNode, Subscription } from '../types';
import { FrameCollector, MAX_SYNC_DATA, QR_MEDIUM_BYTES, syncCode, type SyncPacket } from '../utils/syncCode';
import { Database } from '../main/db/Database';
import { BackupService } from '../main/db/backup/BackupService';
import { CredentialSecurity } from '../main/security/CredentialSecurity';
import { generateSync, readSync, type SyncSource } from '../main/net/SyncPacket';
import { prepareSync } from '../main/net/SyncPlan';
import { validSavedSync, webCode, webImport } from '../web/server/sync';
import { loadProfile, editProfile, routeFields } from '../web/server/profile';

const main:ProxyNode = {id:'desktop',name:'东京 · 01',type:'vless',server:'edge.invalid',port:443,tls:true,
  uuid:'deadbeef-1111-4111-9111-222222222222',groupId:'g',protocolFallbackId:'backup',ping:91,trafficDown:901};
const backup:ProxyNode = {id:'backup',type:'hysteria2',name:'东京 · UDP',server:'edge.invalid',port:443,
  password:'fake-password',groupId:'default'};
const group:Subscription = {id:'g',name:'日常线路',url:'https://feed.invalid/?key=fixture',autoUpdate:true,
  status:'success',lastUpdate:10,updateIntervalHours:8,nodeCount:1};
const source:SyncSource = { nodes:[main,backup],subscriptions:[group],selected:main.id };
const blank:SyncSource = {nodes:[],subscriptions:[],selected:''};
const packet = () => generateSync(source,'all').packet;
function scan(text:string) {
  const matrix = qr(0,text.length <= QR_MEDIUM_BYTES ? 'M' : 'L');
  matrix.addData(text,'Byte');
  matrix.make();
  const n = matrix.getModuleCount(), size=(n+8)*4;
  const bytes = new Uint8ClampedArray(size*size*4).fill(255);
  for (let y=0;y<n;y++) for(let x=0;x<n;x++) if (matrix.isDark(y,x))
    for (let v=0;v<4;v++) for (let u=0;u<4;u++){
      const pos = (((y+4)*4+v)*size+(x+4)*4+u)*4;
      bytes.fill(0,pos,pos+3);
    }
  return jsQR(bytes,size,size)?.data;
}
function checked(data:object) {
  const saved = gzipSync(JSON.stringify(data)).toString('base64url');
  const expires = Math.floor(Date.now()/1000)+300;
  const hash = createHash('sha256').update('BW1:'+expires+':'+saved).digest('hex').slice(0,24);
  return {data:saved,expires,hash};
}
function importWith(local:SyncSource, p:SyncPacket, mode:'merge'|'overwrite') {
  const pre = prepareSync(local,p);
  assert.equal(pre.next,undefined);
  return prepareSync(local,p,{mode,revision:pre.review.revision});
}

test('QR round trip from actual image pixels, scopes, short references and bounded lifetime',()=>{
  const display = generateSync(source,'all');
  const code = syncCode(display.packet);
  assert.ok(code.includes(':1:1:'));
  const scanned = new FrameCollector().accept(scan(code)!);
  assert.deepEqual(scanned.packet,display.packet);
  const data = readSync(scanned.packet!);
  assert.equal(data.nodes[0].protocolFallbackId,data.nodes[1].id);
  assert.equal(data.nodes[0].groupId,data.subscriptions[0].id);
  assert.equal(data.nodes[0].ping,undefined);
  assert.equal(data.nodes[0].trafficDown,undefined);
  assert.notEqual(data.nodes[0].id,main.id);
  assert.deepEqual(Object.keys(data.subscriptions[0]).sort(),['id','name','url']);
  assert.deepEqual([display.nodes,display.groups,display.pairs],[2,1,1]);
  const current = generateSync(source,'current'), groups = generateSync(source,'subscriptions');
  assert.deepEqual([current.nodes,current.groups,current.pairs],[2,0,1]);
  assert.deepEqual([groups.nodes,groups.groups,groups.pairs],[0,1,0]);
  assert.throws(()=>generateSync(blank,'current'),/选择/);
  assert.throws(()=>readSync(display.packet,display.packet.expires*1000),/过期/);
  assert.throws(()=>readSync(display.packet,(display.packet.expires-450)*1000),/时间/);
  assert.throws(()=>new FrameCollector().accept(code,display.packet.expires*1000),/过期/);
});

function manyNodes(count:number) {
  return {...source,nodes:[...source.nodes,...Array.from({length:count},(_,i)=>({
    ...main,id:'x'+i,name:'节点 '+i,uuid:randomUUID(),protocolFallbackId:undefined,
  }))]};
}

test('one scan carries the entire configuration, including data formerly split across many frames',()=>{
  const d=generateSync(manyNodes(36),'all');
  assert.ok(d.packet.data.length>460*2);
  const code=syncCode(d.packet);
  const result=new FrameCollector().accept(scan(code)!);
  assert.deepEqual(result,{scanned:1,count:1,packet:d.packet});
  assert.equal(readSync(result.packet!).nodes.length,38);
  assert.equal(syncCode(d.packet),code);
  const large=manyNodes(160);
  assert.throws(()=>generateSync(large,'all'),/一张二维码.*当前节点.*仅订阅.*文件/);
  assert.equal(generateSync(large,'subscriptions').groups,1);
  assert.equal(generateSync(large,'current').nodes,2);
});

test('single QR capacity is bounded by the actual byte-mode encoder without truncation',()=>{
  const p=packet();
  for(const length of [QR_MEDIUM_BYTES,QR_MEDIUM_BYTES+1,2953]){
    const data='x'.repeat(length-44);
    const code=syncCode({...p,data});
    assert.equal(code.length,length);
    assert.equal(new FrameCollector().accept(scan(code)!).packet!.data,data);
  }
  const oversized={...p,data:'x'.repeat(MAX_SYNC_DATA+1)};
  assert.throws(()=>syncCode(oversized),/过大/);
  assert.throws(()=>new FrameCollector().accept(syncCode({...p,data:'x'.repeat(MAX_SYNC_DATA)})+'x'),/BlueWing/);
});

test('receive-only legacy frames tolerate repeats and shuffling but reject mixed or damaged packets',()=>{
  const d=generateSync(manyNodes(36),'all');
  const {expires,hash,data}=d.packet;
  const chunks=data.match(/.{1,460}/g)!;
  const frames=chunks.map((chunk,i)=>['BW1',expires,hash,i+1,chunks.length,chunk].join(':')).reverse();
  assert.ok(frames.length>2);
  const c = new FrameCollector();
  assert.equal(c.accept(frames[0]).scanned,1);
  assert.deepEqual(c.accept(frames[0]),{scanned:1,count:frames.length,nextMissing:1});
  assert.equal(c.accept(frames.at(-1)!).nextMissing,2);
  assert.throws(()=>c.accept(syncCode(packet())),/另一组/);
  assert.throws(()=>c.accept('https://feed.invalid/'),/BlueWing/);
  assert.throws(()=>c.accept(frames[1].replace(/:[0-9]+:[0-9]+:/,':1:99:')),/BlueWing/);
  let result;
  for (const f of frames.slice(1)) result=c.accept(scan(f)!);
  assert.deepEqual(result?.packet,d.packet);
  assert.throws(()=>readSync({...d.packet,data:d.packet.data+'1'}),/损坏/);
  assert.throws(()=>readSync({...d.packet,expires:d.packet.expires+1}),/损坏/);
  assert.throws(()=>readSync(checked({bomb:'x'.repeat(550000)})),/损坏/);
  const last=['BW1',expires,hash,2,2,'X'.repeat(461)].join(':');
  assert.throws(()=>new FrameCollector().accept(last),/BlueWing/);
  assert.throws(()=>new FrameCollector().accept(['BW1',expires,hash,1,2,'short'].join(':')),/BlueWing/);
});

test('QR imports never assign source IDs, start subscriptions or duplicate identical profiles',()=>{
  const p = packet();
  const {next,review} = importWith(blank,p,'merge');
  assert.equal(review.state,'done');
  assert.ok(next);
  assert.equal(next.selected,next.nodes[0].id);
  assert.notEqual(next.selected,main.id);
  assert.equal(next.nodes[0].groupId,next.subscriptions[0].id);
  assert.equal(next.nodes[0].protocolFallbackId,next.nodes[1].id);
  assert.equal(next.subscriptions[0].autoUpdate,false);
  assert.equal(next.subscriptions[0].nodeCount,1);
  const repeat=importWith(next,p,'overwrite');
  assert.equal(repeat.review.duplicate,3);
  assert.equal(repeat.next,undefined);
  assert.equal(repeat.review.conflicts.length,0);
  assert.ok(!JSON.stringify(review).includes('fake-password'));
  assert.ok(!JSON.stringify(review).includes('key=fixture'));
});

test('QR conflict merge keeps both, overwrite keeps IDs, unrelated entries and current choice',()=>{
  const p=packet();
  const local:SyncSource={nodes:[{...main,protocolFallbackId:undefined,uuid:randomUUID(),id:'keep'},
    {...backup,id:'unrelated',password:'other',name:'其他'}],
    subscriptions:[{...group,id:'local-feed',url:'https://other.invalid/feed'}],selected:'unrelated'};
  const before = structuredClone(local);
  const merged = importWith(local,p,'merge');
  assert.equal(merged.review.conflicts.length,2);
  assert.match(merged.review.conflicts[0].detail,/other.invalid/);
  assert.doesNotMatch(JSON.stringify(merged.review),/fake-password|deadbeef|\/feed/);
  assert.equal(merged.next!.nodes.length,4);
  assert.equal(merged.next!.subscriptions.length,2);
  assert.equal(merged.next!.nodes[2].name,'东京 · 01 (2)');
  assert.equal(merged.next!.nodes[2].protocolFallbackId,merged.next!.nodes[3].id);
  assert.equal(merged.next!.subscriptions[1].name,'日常线路 (2)');
  assert.equal(importWith(merged.next!,p,'merge').next,undefined);
  const replaced = importWith(local,p,'overwrite').next!;
  assert.equal(replaced.nodes.length,3);
  assert.equal(replaced.selected,'unrelated');
  assert.equal(replaced.nodes[0].id,'keep');
  assert.equal(replaced.nodes[0].uuid,main.uuid);
  assert.equal(replaced.nodes[0].groupId,'local-feed');
  assert.equal(replaced.subscriptions[0].url,group.url);
  assert.equal(replaced.subscriptions[0].autoUpdate,false);
  assert.deepEqual(replaced.nodes[1],before.nodes[1]);
  assert.deepEqual(local,before);
});

test('QR avoids overwriting a credential still referenced by a different name and preserves local group for node-only sync',()=>{
  const local={...source,nodes:[{...main,uuid:randomUUID(),protocolFallbackId:undefined}]};
  const both={...source,nodes:[main,backup,{...local.nodes[0],id:'copy',name:'异地名称'}]};
  const result=importWith(local,generateSync(both,'all').packet,'overwrite');
  assert.match(result.review.overwriteError,/原配置/);
  assert.equal(result.next,undefined);
  const single=importWith(local,generateSync(source,'current').packet,'overwrite');
  assert.equal(single.next!.nodes[0].groupId,group.id);
  assert.deepEqual(single.next!.subscriptions.map(s=>s.url),[group.url]);
});

test('QR preserves local fallback on merge, only replaces on explicit choice, blocks ambiguous collisions',()=>{
  const local:SyncSource={...source,nodes:[main,{...backup,password:'different',name:'原备用'}]};
  const p=packet();
  const merged=importWith(local,p,'merge'),replaced=importWith(local,p,'overwrite');
  assert.ok(merged.review.conflicts[0].label.includes('配对'));
  assert.match(merged.review.conflicts[0].detail,/原备用 → 东京/);
  assert.equal(merged.next!.nodes[0].protocolFallbackId,backup.id);
  assert.equal(replaced.next!.nodes[0].protocolFallbackId,replaced.next!.nodes[2].id);
  const ambiguous=importWith({...source,nodes:[{...main,id:'x',uuid:randomUUID()},{...main,id:'y',uuid:randomUUID()}]},p,'overwrite');
  assert.match(ambiguous.review.overwriteError,/多个同名/);
  assert.equal(ambiguous.next,undefined);
  const mismatch=generateSync({...blank,nodes:[{...backup,server:'different.invalid'}]},'all').packet;
  assert.match(importWith(source,mismatch,'overwrite').review.overwriteError,/破坏/);
  assert.equal(importWith(source,mismatch,'overwrite').next,undefined);
});

test('QR can replace a whole pair at a new address without breaking another local pairing',()=>{
  const local:SyncSource={...source,nodes:[main,backup,{...main,id:'other',uuid:randomUUID(),name:'保留的主节点'}]};
  const moved=[{...main,server:'new.invalid'},{...backup,server:'new.invalid',name:'新备用'}];
  const p=generateSync({...source,nodes:moved},'all').packet;
  const review=prepareSync(local,p).review;
  assert.equal(review.overwriteError,'');
  assert.ok(review.overwritePreview?.conflicts.some(change=>change.label.includes('配对')));
  const rows=importWith(local,p,'overwrite').next!.nodes;
  assert.equal(rows[0].protocolFallbackId,rows[3].id);
  assert.equal(rows[2].protocolFallbackId,backup.id);
  assert.equal(rows[1].server,backup.server);
  const unsafe=generateSync({...source,nodes:[moved[0],{...moved[1],name:backup.name}]},'all').packet;
  assert.match(prepareSync(local,unsafe).review.overwriteError,/破坏/);
});

test('QR preview is bound to the packet and stable local state, not live traffic',()=>{
  const p=packet(), revision=prepareSync(blank,p).review.revision;
  assert.equal(prepareSync(blank,generateSync(source,'current').packet,{mode:'merge',revision}).review.changed,true);
  assert.equal(prepareSync(source,p,{mode:'overwrite',revision}).review.changed,true);
  assert.equal(prepareSync(blank,p,{mode:'replace' as any,revision}).next,undefined);
  assert.equal(prepareSync(source,p).review.revision,prepareSync({...source,nodes:[{...main,ping:100},backup]},p).review.revision);
});

test('when replacing a primary the review describes only actual pairing changes',()=>{
  const local:SyncSource={...source,nodes:[{...main,uuid:randomUUID()},backup]};
  const p=packet(), review=prepareSync(local,p).review;
  assert.equal(review.added.length,1);
  assert.equal(review.overwritePreview?.added.length,0);
  const applied=prepareSync(local,p,{revision:review.revision,mode:'overwrite'});
  assert.equal(applied.review.added.length,0);
  assert.equal(applied.next?.nodes[0].protocolFallbackId,backup.id);
});

test('QR rejects backups, damaged IDs and arbitrary outbound objects even with a recomputed checksum',()=>{
  const data=readSync(packet());
  const valid={format:'bluewing-profiles-v1',nodes:data.nodes,subscriptions:data.subscriptions};
  assert.throws(()=>readSync(checked({...valid,corporateVpn:[]})),/损坏/);
  assert.throws(()=>readSync(checked({...valid,rules:[]})),/损坏/);
  assert.throws(()=>readSync(checked({...valid,nodes:[main,main]})),/损坏/);
  const safe=readSync(checked({...valid,nodes:[{...main,arbitrary:'field',outbound:'file'}, {...backup,rawOutbound:{type:'hysteria2'}}]}));
  assert.equal(safe.skipped,2);
  assert.equal(safe.nodes[0].protocolFallbackId,undefined);
  assert.ok(!('arbitrary' in safe.nodes[0]));
  assert.equal(readSync(checked({...valid,nodes:[{...backup,tlsCertificate:'C:/file'}]})).nodes.length,0);
});

test('desktop QR commit persists across restart and leaves existing policies, accounts and selection alone',t=>{
  const dir=mkdtempSync(join(tmpdir(),'bw-code-'));
  Database.resetInstance();
  CredentialSecurity.useProvider({isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()});
  t.after(()=>{Database.resetInstance();rmSync(dir,{recursive:true,force:true});});
  const db=Database.getInstance(dir);
  db.saveNodes([{...main,uuid:randomUUID(),protocolFallbackId:undefined}]);
  db.flushPending();
  const before=structuredClone([db.getActiveNodeId(),db.getSettings(),db.getDns(),db.getRules(),db.getAppRules()]);
  const p=packet(), check=BackupService.receiveCode(p);
  assert.equal(db.getNodes().length,1);
  assert.equal(BackupService.receiveCode(p,{revision:check.revision,mode:'overwrite'}).state,'done');
  assert.equal(BackupService.generateCode('all').pairs,1);
  Database.resetInstance();
  const reopened=Database.getInstance(dir);
  assert.equal(reopened.getNodes()[0].uuid,main.uuid);
  assert.equal(reopened.getNodes()[0].protocolFallbackId,reopened.getNodes()[1].id);
  assert.deepEqual([reopened.getActiveNodeId(),reopened.getSettings(),reopened.getDns(),reopened.getRules(),reopened.getAppRules()],before);
});

test('Linux management preserves portable associations separately, never enables a fetch or runtime fallback',()=>{
  const base=loadProfile('',8787);
  const p=packet(), first=webImport(base,p);
  const next=webImport(base,p,{revision:first.review.revision,mode:'merge'}).next!;
  assert.equal(next.nodes[0].protocolFallbackId,undefined);
  assert.deepEqual(routeFields(next),routeFields(base));
  assert.ok(next.savedSync);
  assert.equal(validSavedSync(next), true);
  assert.equal(validSavedSync({...next,savedSync:{groups:[],pairs:[['gone','gone']]}}),false);
  assert.equal(validSavedSync({...next,savedSync:{groups:[{id:'g',name:'missing',url:'file:///bad'}],pairs:[]}}),false);
  assert.equal(next.savedSync.groups.length,1);
  assert.equal(next.savedSync.pairs.length,1);
  assert.equal(webCode(next,'all').pairs,1);
  assert.equal(webCode(next,'all').groups,1);
  editProfile(next,{op:'forgetSync'},8787);
  assert.equal(webCode(next,'all').pairs,0);
  assert.equal(webCode(next,'all').groups,0);
  assert.equal(next.nodes.length,2);
});
