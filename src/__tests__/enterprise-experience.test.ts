import { test, type TestContext } from 'node:test';
import { mkdtempSync, renameSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VpnDiagnostics } from '../main/vpn/VpnDiagnostics';
import { coreCheckFailure, ProxyCore } from '../web/server/core';
import { compareAttempts } from '../renderer/vpn/attemptComparison';
import { displayProfiles, moveVisibleProfile } from '../renderer/vpn/profileOrder';
import assert from 'node:assert/strict';
import type { VpnProfile, VpnSnapshot, VpnTarget } from '../types/corporateVpn';
import { validateProfile } from '../main/vpn/ProfileRepository';
import { checkResource, filterResources, resourceOverlaps, resourceRows } from '../renderer/vpn/resourceCatalog';
import { parseDestination, vpnMatches, vpnPrediction } from '../renderer/overview/diagnosis';

test('VPN display order changes visible slots only, without changing the source used for routing', () => {
  const ids = ['office', 'eng-tunnel', 'lab', 'backup'];
  const input = ids.map(id => ({ id }));
  const move = moveVisibleProfile(ids, ['office', 'lab'], 1, 0);
  assert.deepEqual(move, ['lab', 'eng-tunnel', 'office', 'backup']);
  assert.deepEqual(moveVisibleProfile(move, move, 0, 3), ['eng-tunnel','office','backup','lab']);
  assert.equal(moveVisibleProfile(ids, ['office'], 0, 1), ids);
  const ordered = displayProfiles(input, [...move, 'lab', 'removed']);
  assert.equal(ordered[0], input[2]);
  assert.deepEqual(input.map(row=>row.id), ids);
  assert.deepEqual(displayProfiles([{id:'new'}, input[0], input[2]], move).map(p=>p.id),['lab','office','new']);
  assert.equal(displayProfiles(input, []), input);
});

test('Web VPN check preserves the actual native error in the response and logs, without echoing stdin', async t => {
  const native = 'FATAL[0000] initialize endpoint[0]: WireGuard is not included in this build, rebuild with -tags with_wireguard';
  const failure = Object.assign(new Error('command line'), { code: 1 });
  assert.equal(coreCheckFailure(failure, 'background info', '\x1b[31mFATAL\x1b[0m'+native.slice(5)+'\n'), native);
  assert.equal(coreCheckFailure(failure, 'line one\nline two', ''), 'line one\nline two');
  assert.equal(coreCheckFailure(failure, '', 'bad token=secret-123'), 'bad token=[REDACTED]');
  assert.match(coreCheckFailure(Object.assign(new Error(), { killed:true, signal:'SIGKILL' as const }), '', ''), /超时/);
  const dir = mkdtempSync(join(tmpdir(),'bw-core-check-'));
  t.after(()=>rmSync(dir,{recursive:true, force:true}));
  const errors:string[] = [];
  const core = new ProxyCore(join(dir,'missing'), dir, (msg,level)=>{if(level==='error')errors.push(msg);}, ()=>{});
  await assert.rejects(core.check('private-stdin'), {status:422,message:/ENOENT/});
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ENOENT/);
  assert.doesNotMatch(errors[0], /private-stdin/);
});

function profile(id: string, targets: VpnTarget[], overrides: Partial<VpnProfile> = {}): VpnProfile {
  return validateProfile({
    protocol: 'easyconnect', name: id, id, username: 'test', tls:{ trustMode:'strict' },
    gateway:{host:id+'.example.com', port:443}, targets, hosts:{}, ...overrides,
  });
}
function connected(...profiles: VpnProfile[]): VpnSnapshot {
  return {
    profiles, state:{state:'connected', generation:4}, encryptionAvailable:true,
    states:Object.fromEntries(profiles.map(p=>[p.id,{profileId:p.id, state:'connected', generation:4, trafficProtected:true}])),
  };
}

test('Address check distinguishes a saved domain from a permitted TCP service and never adds a guard as an allow rule', () => {
  const office = profile('office',[
    {domains:['files.office.example'],cidrs:['10.70.1.0/24'],ports:['22','443','8400:8499'],network:'tcp'},
    {domains:['dns.office.example'],cidrs:[],ports:['53'],network:'udp'},
    {domains:['guard.example'],cidrs:[],guardOnly:true},
  ]);
  const snapshot = connected(office);
  const rows = resourceRows(office,snapshot);
  assert.equal(parseDestination('10.0.0.0/16'), undefined);
  assert.equal(parseDestination('https://10.0.0.1/16')?.host, '10.0.0.1');
  const check = (host:string)=>checkResource(rows,parseDestination(host)!);
  assert.ok(check('https://api.files.office.example:8443/token?query=x').covered);
  assert.ok(check('10.70.1.47:22').covered);
  assert.match(check('10.70.1.47:8500').other!, /未包含 TCP 8500/);
  assert.match(check('dns.office.example:53').other!,/UDP 53/);
  assert.match(check('guard.example').other!,/仅保护/);
  assert.deepEqual(check('notfiles.office.example'),{});
  assert.deepEqual(check('10.70.2.47'),{});
  assert.equal(filterResources(rows,'10.70.1.47').length,1);
  assert.equal(filterResources(rows,'10.70.1.47')[0].match,'10.70.1.0/24');
  assert.equal(filterResources(rows,'8499').length,1);
  assert.equal(filterResources(rows,'https://api.files.office.example/test').length,1);
  assert.equal(filterResources(rows,'tcp').length,1);
  assert.equal(filterResources(rows,'用户自定义').length,3);
});

test('A guard can prevent access but is never counted as a second line permitting the port', () => {
  const office = profile('office',[{domains:['docs.example'],cidrs:[],ports:['443']}]);
  const lab = profile('lab',[{domains:['docs.example'],cidrs:[],ports:['443','8443']}],{routingPriority:30});
  const snapshot = connected(office,lab);
  const predict = (port:number) => vpnPrediction(vpnMatches(parseDestination('docs.example:'+port)!,snapshot),true)!;
  assert.match(predict(8443).reason,/只有「lab」的规则包含此端口/);
  assert.match(predict(443).reason,/2 个.*优先使用「lab」/);
  office.routingPriority = 30;
  assert.match(predict(443).reason,/优先级相同，按原始配置顺序/);
  assert.equal(predict(8443).label,'地址保护 · office');
});

test('disconnected resources are labeled as past reports, not a new gateway response', () => {
  const office = profile('office',[]);
  const snapshot = connected(office);
  const state = snapshot.states.office;
  state.resources = {
    targets:[{domains:['files.example'],cidrs:[]}], dnsServers:[],
    hosts:{'db.example':['10.10.11.12']},
  };
  assert.deepEqual(resourceRows(office,snapshot).map(row=>row.source),['网关固定解析','网关下发']);
  state.state = 'failed';
  assert.deepEqual(resourceRows(office,snapshot).map(row=>row.source),['上次网关解析','上次网关下发']);
  state.state = 'idle';
  assert.equal(checkResource(resourceRows(office,snapshot),parseDestination('files.example')!).covered?.source,'上次网关下发');
});

test('A narrower address, matching port and priority are all required to show the right overlap example', () => {
  const a = profile('office',[
    {domains:['corp.example'],cidrs:['10.60.1.14/22'],ports:['8080:8443','443']},
    {domains:['example.net'],cidrs:[],network:'tcp',ports:['443']},
  ]);
  const b = profile('lab',[
    {domains:['docs.corp.example'],cidrs:['10.60.2.23/24'],ports:['8430:9000'],network:'tcp'},
    {domains:['notcorp.example'],cidrs:['10.60.4.0/24']},
    {domains:['example.net'],cidrs:[],ports:['80']},
  ],{routingPriority:20});
  const snapshot = connected(a,b);
  for (const selected of [a,b]) {
    const {examples,limited} = resourceOverlaps(snapshot,selected.id);
    assert.equal(limited,false);
    assert.deepEqual(examples.map(e=>e.target),['docs.corp.example','10.60.2.0/24']);
    for (const ex of examples) {
      assert.equal(ex.network,'tcp');
      assert.deepEqual(ex.ports,[8430,8443]);
      assert.equal(ex.first.id,'lab');
      assert.notEqual(ex.peer.id,selected.id);
    }
  }
  b.routingPriority = a.routingPriority ?? 100;
  assert.equal(resourceOverlaps(snapshot,b.id).examples[0].first.id,'office');
  assert.equal(vpnPrediction(vpnMatches(parseDestination('10.60.2.18:8433')!,snapshot),true)?.id,'office');
  assert.deepEqual(resourceOverlaps(connected(a),a.id),{examples:[],limited:false});
});

test('Fixed mappings replace gateway values; guarded, learned, and unsupported UDP resources do not become overlap warnings', () => {
  const a = profile('office',[{domains:['udp.example'],cidrs:[],network:'udp'}],{hosts:{'db.example':['10.3.3.4']}});
  const b = profile('lab',[{domains:['udp.example','old.example','auto.example','guard.example'],
    cidrs:['10.3.3.3/32','10.3.3.4/32']}],{protocol:'softether', loginDomain:'test'});
  const snapshot = connected(a,b);
  snapshot.states[a.id].resources = {
    targets:[{domains:['guard.example'],cidrs:[],guardOnly:true}], dnsServers:[],
    hosts:{'db.example':['10.3.3.3']},
  };
  snapshot.discoveredTargets = {office:[{domains:['auto.example'],cidrs:[],network:'tcp'}]};
  const rows = resourceRows(a,snapshot);
  assert.equal(rows.filter(r=>r.source==='网关固定解析').length,0);
  assert.equal(checkResource(rows,parseDestination('db.example')!).covered?.source,'用户固定解析');
  assert.deepEqual(checkResource(rows,parseDestination('auto.example')!),{});
  assert.deepEqual(resourceOverlaps(snapshot,a.id).examples.map(x=>x.target),['10.3.3.4']);
  a.protocol='softether';
  const udp = resourceOverlaps(snapshot,b.id).examples.find(r=>r.network==='udp');
  assert.equal(udp?.target,'udp.example');
  a.autoDiscoverPrivate=false;
  assert.ok(!resourceRows(a,snapshot).some(r=>r.learned));
});

test('Very large and repeated rule sets yield bounded examples and keep tail entries searchable', () => {
  const a = profile('office',[{domains:['corp.example'],cidrs:[]}]);
  const b = profile('lab',Array.from({length:250},(_,i)=>({domains:['r'+i+'.corp.example'],cidrs:[]})));
  const snapshot = connected(a,b);
  const overlaps = resourceOverlaps(snapshot,'lab');
  assert.equal(overlaps.limited,true);
  assert.equal(overlaps.examples.length,48);
  assert.equal(filterResources(resourceRows(b,snapshot),'r249.corp.example').length,1);
  b.targets = Array(900).fill(b.targets[0]);
  const duplicates = resourceOverlaps(snapshot,'office');
  assert.equal(duplicates.examples.length,1);
  assert.equal(duplicates.limited,true);
});

function historyFixture(t: TestContext) {
  const root=mkdtempSync(join(tmpdir(),'bw-attempt-pair-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const log=new VpnDiagnostics(root);
  const p=profile('office',[]);
  const start=(overrides:Partial<VpnProfile>={})=>{
    const next={...p,...overrides};
    log.begin(next,3);
    return log.info(next).attempt!;
  };
  const success=()=>log.write(p.id,{event:'connection-ready',resourceRules:2});
  const failure=()=>log.write(p.id,{event:'connection-error',message:'business error\n  code=9123',stage:'authCheck'});
  return {p,log,start,success,failure};
}

test('Last successful comparison matches only a complete previous login on this profile, gateway, port and protocol',async t=>{
  const {p,log,start,success,failure}=historyFixture(t);
  const first=start();success();
  const recent=start();success();
  log.write(p.id,{event:'disconnect'});
  start({gateway:{...p.gateway,port:8443}});success();
  start({protocol:'atrust'});success();
  start({gateway:{...p.gateway,host:'new.example.com'}});success();
  start();log.write(p.id,{event:'auth-accepted'});
  const lookup=log.begin(p,5,0,true);
  log.write(p.id,{event:'discovery-ready'});lookup();
  const id=start();failure();
  assert.equal((await log.read(p.id,id)).previousSuccess,recent);
  assert.equal((await log.read(p.id,first)).previousSuccess,undefined);
  assert.equal((await log.read('other',id)).steps.length,0);
  assert.equal((await log.read(p.id,log.info(p).discovery)).previousSuccess,undefined);
  const after=start();success();
  assert.equal((await log.read(p.id,id)).previousSuccess,recent);
  assert.equal((await log.read(p.id,after)).previousSuccess,undefined);
  log.clear(p.id);
  assert.deepEqual((await log.read(p.id,recent)).steps,[]);
  assert.equal((await log.read(p.id,id)).previousSuccess,undefined);
});

test('History scan follows a rotated log, ignores incomplete records and does not taint a later intact attempt',async t=>{
  const {p,log,start,success,failure}=historyFixture(t);
  const prior=start();
  log.write(p.id,{event:'http-summary',method:'GET',route:'/state',httpStatus:200});
  const file=log.file(p.id);
  renameSync(file,file+'.1');
  success();
  appendFileSync(file,'{"broken":\n');
  const current=start();failure();
  const report=await log.read(p.id,current);
  assert.equal(report.previousSuccess,prior);
  assert.equal(report.partial,false);
  assert.equal(report.steps.at(-1)?.message,'business error\n  code=9123');
  assert.equal(report.steps.filter(step=>step.event==='http-summary').length,0);
  rmSync(file+'.1');
  const expired=await log.read(p.id,current);
  assert.equal(expired.partial,false);
  assert.equal(expired.previousSuccess,undefined);
});

test('Comparison preserves HTTP order and distinguishes server errors from failures inside HTTP 200 responses',async t=>{
  const {p,log,start,success,failure}=historyFixture(t);
  const prior=start();
  const request=(event:string,route:string,status:number,record?:string)=>
    log.write(p.id,{event,route,method:'POST',httpStatus:status,record});
  request('http-summary','/check',200);
  log.write(p.id,{event:'auth-challenge',kind:'sms'});
  request('http-summary','/submit',200);
  request('http-exchange','/check',200,'old.bwhttp');
  log.write(p.id,{event:'auth-accepted'});success();
  request('http-summary','/after-ready',200);
  const current=start();
  request('http-error','/check',503);
  request('http-exchange','/check',200,'new.bwhttp');failure();
  const now=await log.read(p.id,current);
  assert.equal(now.previousSuccess,prior);
  const comparison=compareAttempts(now,await log.read(p.id,prior));
  const requests=comparison.filter(({current,previous})=>(current??previous)!.event==='http');
  assert.deepEqual(requests.map(({current,previous})=>[current?.result,previous?.result]),[
    ['HTTP 503','HTTP 200'],[undefined,'HTTP 200'],['HTTP 200','HTTP 200'],
  ]);
  assert.equal(requests[0].current?.failed,true);
  assert.equal(requests[1].previous?.label,'POST /submit');
  assert.equal(requests[2].current?.record,'new.bwhttp');
  assert.equal(requests[2].previous?.record,'old.bwhttp');
  assert.ok(comparison.some(row=>row.current?.event==='connection-error' && row.current.failed));
  assert.equal(comparison.some(row=>row.previous?.label==='POST /after-ready'),false);
});
