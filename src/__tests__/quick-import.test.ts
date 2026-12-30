import { HttpArchive } from '../main/vpn/HttpArchive';
import { VpnDiagnostics } from '../main/vpn/VpnDiagnostics';
import { readFileSync } from 'node:fs';
import { refreshedNodes } from '../main/net/Profiles';
import { UniversalSubscriptionParser } from '../main/net/UniversalSubscriptionParser';
import { parseUsage, readSubscription, subscriptionFailure } from '../main/net/SubscriptionBody';
import { quickSubscriptionUrl } from '../utils/subscriptionLink';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from '../main/db/Database';
import { BackupService } from '../main/db/backup/BackupService';
import { ConfigGenerator } from '../main/core/ConfigGenerator';
import { protocolPairs } from '../main/core/ProtocolPair';
import { CredentialSecurity } from '../main/security/CredentialSecurity';
import type { QuickImportResult, ProxyNode } from '../types';
import { nodeShareText } from '../utils/nodeShare';
import { indexNodes } from '../utils/nodeSearch';

const link = 'vless://e9385443-bb9c-4f95-b886-d977424da089@fixture.invalid:443?security=tls&sni=fixture.invalid#One';
const sub = 'https://fixtures.invalid/sub?key=fixture-token';

test('shared node search handles region, group and protocol together without indexing credentials', () => {
  const nodes: ProxyNode[] = [
    {id:'n1', name:'东京 · 01', server:'a.example.org', port:443, type:'vless', starred:true, groupId:'g1'},
    {id:'n2', name:'东京 · 02', server:'b.example.org', port:443, type:'vless', groupId:'g2', uuid:'not-searchable'},
    {id:'n3', name:'新加坡', server:'c.example.org', port:443, type:'trojan', groupId:'g1', password:'not-searchable'},
  ];
  const index = indexNodes(nodes,[{id:'g1',name:'城市专线'}]);
  const find = (q:string, favorites=false)=>nodes.filter(index.match(q,favorites)).map(n=>n.id);
  assert.deepEqual(find(' 日本　vLesS  ４４３ '), ['n1','n2']);
  assert.deepEqual(find('jp 城市专线'), ['n1']);
  assert.deepEqual(find('东京',true), ['n1']);
  assert.deepEqual(find('not-searchable'), []);
  assert.equal(index.address(nodes[0]), 'a.example.org:443');
  const duplicate = {...nodes[0], id:'manual', groupId:'default', server:'2001:db8::8', name:'东京 · ０１'};
  const shared = indexNodes([...nodes,duplicate],[{id:'g1',name:'城市专线'}]);
  assert.equal(shared.address(nodes[0]), '城市专线 · a.example.org:443');
  assert.equal(shared.address(duplicate), '手动导入 · [2001:db8::8]:443');
  assert.equal(shared.match('手动导入 [2001:db8::8]:443')(duplicate),true);
});

test('shared links round-trip Unicode names, IPv6 and escaped login fields through the actual importer', () => {
  const base = {id:'n1', name:'东京 · 01 🇯🇵 #1', groupId:'g1', server:'2001:db8::1', port:8443};
  const password = '中@/#:?%=a%2F';
  const username = '用户:name';
  const uuid = 'e9385443-bb9c-4f95-b886-d977424da089';
  const samples: ProxyNode[] = [
    {...base,type:'vmess',uuid,transport:'ws',transportPath:'/ws?test',transportHost:'s.example.org'},
    {...base,type:'shadowsocks',method:'aes-256-gcm',password},
    {...base,type:'trojan',password,transport:'ws',transportPath:'/ws?test',transportHost:'media.example.org',alpn:['h2','http/1.1']},
    {...base,type:'tuic',uuid,password,congestionControl:'cubic'},
    {...base,type:'hysteria2',password,obfs:'a&b',alpn:['h3'],upMbps:22,downMbps:355},
    {...base,type:'naive',port:80,username,password},
    {...base,type:'socks',port:80,username,password},
  ];
  for (const sample of samples) {
    const shared = nodeShareText(sample);
    assert.ok(shared);
    const parsed = BackupService.parseRawContent(shared).nodes[0];
    for (const field of Object.keys(sample) as (keyof ProxyNode)[]) {
      if (field !== 'id' && field !== 'groupId') assert.deepEqual(parsed?.[field], sample[field],sample.type+'.'+field);
    }
  }
  assert.equal(nodeShareText({...samples[0],credentialsUnavailable:true}),undefined);
  assert.equal(nodeShareText({...samples[4],tlsCertificate:'LOCAL'}),undefined);
  assert.equal(nodeShareText({...samples[4],insecure:true}),undefined);
  assert.equal(nodeShareText({...samples[1],obfs:'plugin'}),undefined);
  assert.equal(nodeShareText({...base,type:'http'}),undefined);
  assert.equal(nodeShareText({...base,type:'shadowsocks',password}),undefined);
  assert.equal(nodeShareText({...base,type:'tuic',password}),undefined);
  const rawOutbound = {type:'trojan',server:base.server,server_port:443,password,
    tls:{enabled:true,server_name:'origin.example.org',alpn:['http/1.1']}};
  const literal = nodeShareText({...base,type:'trojan',rawOutbound});
  assert.ok(literal);
  assert.deepEqual(BackupService.parseRawContent(literal).nodes[0]?.rawOutbound,{...rawOutbound,tag:base.name});
});

function reset(t: import('node:test').TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'bluewing-import-'));
  Database.resetInstance();
  CredentialSecurity.useProvider({ isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s),
    decryptString: (s: Buffer) => s.toString() });
  t.after(() => { Database.resetInstance(); rmSync(dir, { recursive: true, force: true }); });
  return Database.getInstance(dir);
}
function ok(result: QuickImportResult) {
  assert.equal(result.state, 'done', result.message);
  return result;
}

const pair: ProxyNode[] = [
  {id:'tcp',name:'主节点',type:'vless',server:'edge.invalid',port:443,tls:true,
    uuid:'d58a5332-7bbb-44d1-ad60-f4dd248d60b4',groupId:'default',protocolFallbackId:'udp'},
  {id:'udp',name:'备用',type:'hysteria2',server:'edge.invalid',port:443,tls:true,password:'dummy-secret',groupId:'default'},
];
const file = (nodes:ProxyNode[]) => JSON.stringify({format:'bluewing-profiles-v1',nodes});
const main = {...pair[0], id:'local', name:'我的线路', starred:true, protocolFallbackId:undefined};
function review(content:string) {
  const preview = BackupService.quickImport(content, undefined, 'review');
  assert.equal(preview.state, 'preview', preview.message);
  assert.doesNotMatch(JSON.stringify(preview), /dummy-secret|d58a5332/);
  return preview;
}

test('same VLESS account from URI and portable file can repair a pair without merging distinct TLS choices', t => {
  const db=reset(t);
  const uri='vless://'+main.uuid+'@edge.invalid:443?security=tls&allowInsecure=0#Local';
  ok(BackupService.quickImport(uri));
  const existing=db.getNodes()[0];
  const match=review(file(pair));
  assert.equal(match.counts.nodes,1);
  assert.equal(match.pairs[0].id,existing.id);
  for(const different of [{fingerprint:'firefox'},{sni:'different.invalid'},{insecure:true},
    {transport:'ws' as const},{uuid:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}]){
    const result=review(file([{...pair[0],...different},pair[1]]));
    assert.equal(result.counts.nodes,2);
    assert.equal(result.pairs.length,0);
  }
});

test('pair repair is previewed, selective, stale-safe and persists with no active node or VPN change', t => {
  const db = reset(t);
  db.saveNodes([main]); db.setActiveNodeId(main.id);
  const content = file(pair);
  const initial = review(content);
  assert.equal(initial.counts.nodes, 1);
  assert.deepEqual(initial.pairs,[{id:main.id,primary:main.name,backup:pair[1].name}]);
  assert.equal(db.getNodes().length, 1);
  const decision = {revision:initial.revision, pairIds:[main.id]};
  db.saveNodes([{...main,name:'改名'}]);
  assert.equal(BackupService.quickImport(content, undefined, decision).state, 'preview');
  assert.equal(db.getNodes().length, 1);
  ok(BackupService.quickImport(content, undefined, {revision:review(content).revision, pairIds:[]}));
  assert.equal(db.getNodes()[0].protocolFallbackId,undefined);
  const again = review(content);
  assert.equal(again.counts.nodes, 0);
  assert.equal(ok(BackupService.quickImport(content, undefined, {...decision,revision:again.revision})).repaired,1);
  db.flush(); db.reloadFromDisk();
  const nodes = db.getNodes();
  assert.equal(db.getActiveNodeId(),main.id);
  assert.equal(nodes[0].name,'改名');
  assert.equal(nodes[0].starred,true);
  assert.equal(nodes[0].protocolFallbackId,nodes[1].id);
  assert.notEqual(nodes[1].id,'udp');
  const config=ConfigGenerator.generate(main.id,nodes,db.getRules(),db.getAppRules(),db.getDns(),db.getSettings(),true);
  assert.equal(protocolPairs(config).length,1);
  assert.equal(review(content).pairs.length,0);
});

test('fresh pairs resolve file-local references, conflicts, missing and ambiguous IDs never bind to a local node', t => {
  const db=reset(t);
  ok(BackupService.quickImport(file(pair)));
  assert.equal(db.getNodes()[0].protocolFallbackId,db.getNodes()[1].id);
  const other = {...pair[1],password:'alternative',name:'另一条'};
  assert.match(review(file([pair[0],other])).notes.join(''),/保留本机/);
  db.saveNodes([main,pair[1]]);
  for(const nodes of [[pair[0]], [...pair,other], [pair[0],{...other,insecure:true}]]) {
    const p=review(file(nodes));
    assert.equal(p.pairs.length,0);
    assert.match(p.notes.join(''),/跳过配对/);
  }
  assert.equal(db.getNodes()[0].protocolFallbackId,undefined);
});

test('paste, text, base64 and new cross-device files add once, with separate accounts at one address', t => {
  const db = reset(t);
  const result = ok(BackupService.quickImport([link, link.replace('#One','#Renamed'), sub, sub].join('\n')));
  assert.equal(result.counts.nodes, 1);
  assert.equal(result.counts.groups, 1);
  assert.equal(result.duplicate, 2);
  const id = db.getActiveNodeId();
  assert.equal(db.getSubscriptions()[0].autoUpdate, false);
  assert.equal(ok(BackupService.quickImport(Buffer.from(link).toString('base64'))).duplicate,1);
  const paired = link.replace('e93854','e93856');
  assert.equal(ok(BackupService.quickImport(paired)).counts.nodes, 1);
  assert.equal(db.getActiveNodeId(), id);
  const handoff = BackupService.transferFile();
  assert.equal(JSON.parse(handoff).format, 'bluewing-profiles-v1');
  assert.equal(JSON.parse(handoff).settings, undefined);
  assert.equal(ok(BackupService.quickImport(handoff)).duplicate, 3);
  db.reloadFromDisk();
  assert.equal(db.getNodes().length, 2);
  assert.equal(db.getSubscriptions().length, 1);
});

test('local files unlock without prompts and never apply settings or overwrite the current node', async t => {
  const db = reset(t);
  ok(BackupService.quickImport(link));
  const old = db.getNodes()[0];
  const before = await BackupService.exportWindowsBackup(undefined, {local:true});
  assert.equal(JSON.parse(before).format, 'bluewing-local-v1');
  assert.ok(!before.includes('fixture.invalid'));
  const edited = { ...old, name:'Changed', uuid:'different' } as ProxyNode;
  db.saveNodes([edited]);
  const result = ok(BackupService.quickImport(before));
  assert.equal(result.counts.nodes,1);
  assert.equal(db.getNodes()[0].uuid,'different');
  assert.equal(db.getNodes()[0].name,'Changed');
  assert.equal(db.getActiveNodeId(),old.id);
  assert.equal(result.counts.settings,0);
  assert.equal(ok(BackupService.quickImport(before)).counts.nodes,0);
  const count = db.getNodes().length;
  for (const bad of ['{invalid}', '  ', '{"nodes":[{"type":"vless","server":"example.invalid","port":443}]}',
    '{"format":"bluewing-local-v1","ciphertext":"non-credential"}', '{"settings":{"autoConnect":true}}']) {
    assert.equal(BackupService.quickImport(bad).state, 'error');
    assert.equal(db.getNodes().length,count);
    assert.equal(db.getActiveNodeId(),old.id);
  }
});

test('Windows backup remaps source IDs, does not adopt imported IDs as references to local nodes', t => {
  const db = reset(t);
  ok(BackupService.quickImport(link));
  const local = db.getNodes()[0];
  const content = JSON.stringify({
    schema_version:3,
    subscriptions:[{id:'s1',name:'Demo',url:sub}],
    nodes:[{...local,groupId:'s1',uuid:'other'}],
    routing:{rules:[{id:'r',name:'Fixture',domains:['host.invalid'],outbound:local.id,enabled:true}]},
    settings:{systemProxyEnabled:!db.getSettings().systemProxyEnabled},
  });
  const settings = db.getSettings();
  const res = ok(BackupService.quickImport(content));
  assert.equal(res.counts.rules,1);
  assert.equal(db.getNodes()[1].groupId,db.getSubscriptions()[0].id);
  assert.notEqual(db.getNodes()[1].id,local.id);
  const rule = db.getRules().find(r=>r.name==='Fixture')!;
  assert.equal(rule.enabled,false);
  assert.equal(rule.outbound,db.getNodes()[1].id);
  assert.deepEqual(db.getSettings(),settings);
});

test('single feed detection never treats proxy credentials or several inputs as a download request',()=>{
  assert.equal(quickSubscriptionUrl('  https://provider.test/feed?token=abcdef  ')?.hostname,'provider.test');
  for (const text of ['https://a.test/\nhttps://b.test/','http://user:password@proxy.test:8888/',
    'http://proxy.test:8080', 'socks://proxy.test:8888', '{"url":"https://provider.test"}']) {
    assert.equal(quickSubscriptionUrl(text),undefined);
  }
});

test('subscription errors retain Chromium and HTTP details but never echo private links',()=>{
  assert.equal(subscriptionFailure(new Error('net::ERR_NAME_NOT_RESOLVED'),false),'net::ERR_NAME_NOT_RESOLVED');
  assert.equal(subscriptionFailure(new Error('HTTP 403'),false),'HTTP 403');
  const message=subscriptionFailure(new Error('net::ERR_CERT_INVALID https://sub.test/sub/keyabc?token=ab123'),false);
  assert.match(message,/net::ERR_CERT_INVALID/);
  assert.doesNotMatch(message,/keyabc|ab123/);
  assert.match(subscriptionFailure(new Error('ERR_ABORTED'),true),/下载超时.*ERR_ABORTED/);
});

test('subscription refresh preserves exact node IDs across rename/order, never transfers stats across accounts', () => {
  const other = link.replace('e9385443','e9385444');
  const a = refreshedNodes([], UniversalSubscriptionParser.parse(link + '\n' + other), 's');
  a[0].starred = true; a[0].ping = 55;
  const b = refreshedNodes(a, UniversalSubscriptionParser.parse([other,link.replace('One','Rename'),other].join('\n')), 's');
  assert.equal(b.length,2);
  assert.equal(b[1].id,a[0].id);
  assert.equal(b[1].name,'Rename');
  assert.equal(b[1].starred,true);
  assert.equal(b[0].ping,undefined);
  assert.equal(b[1].ping,55);
  assert.deepEqual(refreshedNodes(b, [{...b[0],uuid:''}], 's'), []);
});

test('usage metadata and response boundaries are authoritative even for a 200 sign-in page', async () => {
  assert.deepEqual(parseUsage(' Upload = 1; download=2; expired=0; total=3; expire=12345'),{upload:1,download:2,total:3,expire:12345});
  assert.equal(parseUsage('upload=-1;download=NaN;expire=Infinity'),undefined);
  assert.equal(await readSubscription(new Response(link + '\n')),link);
  for(const res of [new Response(''), new Response('<!doctype html>'),new Response('denied',{status:403}),
    new Response(link,{headers:{'content-length':'20000000'}}), new Response(new Uint8Array(10*1024*1024+1))])
    await assert.rejects(() => readSubscription(res));
});

test('large reports cross multiple frames, remain separate from logs and clear with their own profile', async t => {
  const db=reset(t);
  const dir=db.getDataDir(), diagnostics=new VpnDiagnostics(dir);
  const profile={id:'fixture',gateway:{host:'gateway.invalid',port:8443},protocol:'atrust',diagnosticMode:'full'} as const;
  diagnostics.begin(profile as any,7);
  const req={startedAt:'2026-01-01T12:00:00.000Z',method:'POST',url:'https://gateway.invalid:8443/api/test?lang=zh',
    requestHeaders:{'X-Test':['a','b']},requestBody:'original request',
    responseBody:'received-message\n' + '中'.repeat(1500000),responseBytes:4500017,status:403,durationMs:1200};
  const buffer=Buffer.from(JSON.stringify(req));
  const each=256*1024;
  const frame=(offset:number)=>({exchangeId:'b'.repeat(32),length:buffer.length,offset,
    chunk:buffer.subarray(offset,offset+each).toString('base64')});
  for(let i=0;i<buffer.length;i+=each) diagnostics.trace('fixture',frame(i),7);
  const archive=diagnostics.archive('fixture');
  const list=await archive.list();
  assert.equal(list.length,1);
  assert.equal(list[0].generation,7);
  assert.deepEqual(await archive.read(list[0].name),req);
  assert.doesNotMatch(readFileSync(diagnostics.file('fixture'),'utf8'),/received-message|original request|chunk/);
  const path=join(dir,'logs','vpn','fixture.http',list[0].name);
  assert.match(readFileSync(path,'utf8'),/enc:dpapi:/);
  assert.doesNotMatch(readFileSync(path,'utf8'),/received-message/);
  assert.throws(()=>new HttpArchive(dir).accept(frame(each),'test',2),/分片/);
  await assert.rejects(archive.read('../fixture.log'),/编号/);
  diagnostics.clear('fixture');
  assert.deepEqual(await archive.list(),[]);
  diagnostics.begin({...profile,diagnosticMode:'detail'} as any,8);
  diagnostics.trace('fixture',frame(0),8);
  assert.doesNotMatch(readFileSync(diagnostics.file('fixture'),'utf8'),/chunk/);
});
