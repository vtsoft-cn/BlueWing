import { HttpArchive } from '../main/vpn/HttpArchive';
import { VpnDiagnostics } from '../main/vpn/VpnDiagnostics';
import { readFileSync } from 'node:fs';
import { refreshedNodes } from '../main/net/Profiles';
import { UniversalSubscriptionParser } from '../main/net/UniversalSubscriptionParser';
import { parseUsage, readSubscription } from '../main/net/SubscriptionBody';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from '../main/db/Database';
import { BackupService } from '../main/db/backup/BackupService';
import { CredentialSecurity } from '../main/security/CredentialSecurity';
import type { QuickImportResult, ProxyNode } from '../types';

const link = 'vless://e9385443-bb9c-4f95-b886-d977424da089@fixture.invalid:443?security=tls&sni=fixture.invalid#One';
const sub = 'https://fixtures.invalid/sub?key=fixture-token';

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
