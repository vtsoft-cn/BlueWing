import assert from 'node:assert/strict';
import test from 'node:test';
import { ConfigGenerator } from '../main/core/ConfigGenerator';
import { defaultDns, defaultRules, defaultSettings } from '../main/core/Defaults';
import { coreConfig, loadProfile } from '../web/server/profile';
import { editProfile, inspectTransfer, routePolicy } from '../web/server/profile';
import { prepareTransfer } from '../main/net/Transfer';
import { lookupRules } from '../main/net/LocalRules';
import { QualityTests, measure, parseMeasurement } from '../main/net/QualityTests';
import { qualityPayload, type WebsiteContext } from '../main/net/WebsitePlan';
import { PolicyHistory } from '../main/core/PolicyHistory';
import { inspectPolicy, inspectProcess, nearbyEvents, reportAppChoices } from '../renderer/overview/reportEvidence';
import { policyDelta, projectSite } from '../renderer/overview/routeProjection';
import { pinLimit, pinnedOrigins, targetChoices } from '../renderer/overview/targetPins';
import { recommend,score } from '../utils/quality';
import { websiteFixture } from '../../scripts/website-fixture.cjs';
import { existsSync } from 'node:fs';
import { setImmediate as next } from 'node:timers/promises';
import path from 'node:path';
import type { ProxyNode } from '../types';
import type { Candidate,Comparison,QualitySample } from '../types/quality';

const node = {id:'a',type:'socks',name:'样例',groupId:'',server:'127.0.0.1',port:10101} as const;
const binary=path.resolve(process.platform==='win32'?'bin/sing-box.exe':'work/linux-cores/sing-box');

test('diagnostic app options use stable names without changing the selected process key', () => {
  const names = ['chrome.exe','lark.exe','feishu.exe','msedge.exe','Codex.exe'];
  const rows = reportAppChoices(names, '');
  assert.deepEqual(rows, reportAppChoices([...names].reverse(), ''));
  assert.deepEqual(rows.filter(item => item.title === 'Google Chrome'), [{title:'Google Chrome',value:'chrome.exe'}]);
  assert.equal(rows.filter(item => item.title === 'Codex').length, 1);
  assert.equal(rows.filter(item => item.title.startsWith('飞书 · ')).length, 2);
  assert.ok(reportAppChoices(names,'chrome').some(item => item.value === 'chrome'));
  assert.ok(reportAppChoices([], 'gone.exe').some(item => item.value === 'gone.exe' && item.title === 'gone'));
});

test('pinned diagnostic targets contain unique valid origins, never authentication data or resource paths', () => {
  assert.deepEqual(pinnedOrigins({ domain:'example.org' }), []);
  assert.deepEqual(pinnedOrigins([
    'https://user:pw@example.org/a', 'ftp://example.org', null, true, 42, 'broken hostname',
    'HTTPS://DEV.EXAMPLE.ORG:443/path?token=value#part', 'https://dev.example.org/', 'http://dev.example.org',
    'https://192.168.50.10:8443/test', 'http://[fd00::1]:8080/',
  ]), ['https://dev.example.org', 'http://dev.example.org', 'https://192.168.50.10:8443','http://[fd00::1]:8080']);
  assert.equal(pinnedOrigins(Array.from({length:10},(_,i) => 'dev'+i+'.example.org')).length, pinLimit);
  const choices = targetChoices(['https://www.figma.com','http://dev.example.org:8443']);
  assert.equal(choices.filter(c => c.label === 'Figma').length, 1);
  assert.equal(choices[0].pinned, true);
  assert.equal(choices[1].host, 'http://dev.example.org:8443');
  for (const item of choices) assert.deepEqual(pinnedOrigins([item.host]), [item.origin]);
});

function context(port=10101):WebsiteContext{
  return {binary,selected:'a',nodes:[{...node,port},{...node,id:'b',name:'备用',port:port+1}],
    companies:{profiles:{list:()=>[]},policy:{}} as unknown as WebsiteContext['companies'],
    routing:()=>({rules:defaultRules(),settings:defaultSettings(),dns:{...defaultDns(),remoteDns:'1.1.1.1',enableDnsRouting:false}})};
}

test('the same local SRS and user ordering are used for a preview and a report',
    {skip:!existsSync(binary)},async()=>{
  const p=routePolicy(loadProfile('unused-probe-profile-73d16ccf',8787));
  const lookup=async(host:string)=>({hasProxy:true,names:{},matches:await lookupRules(binary,host)});
  const host='www.baidu.com';
  const domestic=await lookup(host),international=await lookup('chatgpt.com');
  assert.equal(domestic.matches['geosite-cn'],true);
  assert.equal(international.matches['geosite-cn'],false);
  assert.equal(inspectPolicy(p,host,'',domestic).label,'直连');
  assert.equal(inspectPolicy(p,'chatgpt.com','',international).label,'当前代理（默认）');
  assert.equal(inspectPolicy(p,'223.5.5.5','',await lookup('223.5.5.5')).label,'直连');
  assert.equal(inspectPolicy(p,'10.0.0.1','',await lookup('10.0.0.1')).label,'直连');
  assert.equal(inspectPolicy(p,host,'',{...domestic,matches:{}}).label,'待验证');
  p.mode='global';
  assert.equal(inspectPolicy(p,host,'',domestic).label,'当前代理（默认）');
  p.mode='rule';
  p.sites.unshift({id:'override',name:'公司外部网页',enabled:true,domains:[host],outbound:'block'});
  assert.equal(inspectPolicy(p,host,'',domestic).label,'拦截');
  await assert.rejects(lookupRules(binary,'file:///not-a-rule'));
});

test('public predictions consult tunnel scope first, including offline cached resources and the VPN gateway',async()=>{
  const p=routePolicy(loadProfile('unused-probe-profile-73d16ccf',8787));
  p.mode='global';
  const scope={companies:{profiles:{list:()=>[{id:'corp',gateway:{host:'my.company.example'}}]},
    policy:{isActive:()=>false,reservedTargets:()=>[
      {domains:['corp.example'],cidrs:['192.168.44.0/24','fd00:42::/48']},
    ]}} as unknown as WebsiteContext['companies']};
  for(const host of ['finance.corp.example','my.company.example','192.168.44.28','fd00:42::4']){
    const matches=await lookupRules('unused',host,scope);
    assert.deepEqual(matches,{managed:true});
    const ctx={matches,hasProxy:true,names:{}};
    assert.equal(projectSite(p,host,ctx).label,'专用隧道保护范围');
    assert.equal(inspectPolicy(p,host,'Codex',ctx).label,'专用隧道保护范围');
  }
  for(const host of ['corp.example.invalid','notcorp.example','192.168.45.28','fd00:43::4'])
    assert.equal((await lookupRules('unused',host,scope)).managed,undefined);
  assert.equal(projectSite(p,'www.example.org',{matches:null,hasProxy:true,names:{}}).label,'正在匹配');
});

test('an explicit Windows process block precedes company routing, unlike ordinary app defaults',()=>{
  const p=routePolicy(loadProfile('unused-probe-profile-73d16ccf',8787));
  p.apps=[{id:'web',name:'Browser',exePath:'C:\\Tools\\Browser.exe',enabled:true,action:'block'}];
  const company={label:'企业 VPN · 研发',reason:'匹配自定义规则'};
  const ctx={hasProxy:true,names:{}};
  const check=()=>inspectPolicy(p,'work.example.org','browser',ctx,company);
  assert.equal(check().label,'拦截');
  assert.match(check().reason,/应用拦截优先/);
  assert.equal(inspectPolicy(p,'work.example.org','editor',ctx,company).label,company.label);
  p.apps[0].enabled=false;
  assert.equal(check().label,company.label);
  p.apps[0].enabled=true;
  p.apps[0].action='direct';
  assert.equal(check().label,company.label);
});

test('policy review and undo use the applied snapshot without retaining a company or selected node',()=>{
  const base=routePolicy(loadProfile('unused-probe-profile-73d16ccf',8787));
  const next=structuredClone(base);
  next.mode='global';next.dns.directDns='1.0.0.1';
  next.apps.push({id:'app',name:'Codex',exePath:'Codex.exe',enabled:true,action:'block'});
  next.sites.splice(1,0,{id:'foo',name:'自定义',enabled:true,outbound:'direct',domains:['app.example.org']});
  const ctx={hasProxy:true,names:{}};
  const changes=policyDelta(base,next,ctx);
  for(const label of ['分流模式','国内域名','直连 DNS','Codex','app.example.org'])
    assert.ok(changes.some(c=>c.label===label),label);
  const history=new PolicyHistory<typeof next>();
  history.remember(base,next);
  const old=history.read(next)!;
  assert.deepEqual(old.before,base);
  old.before.mode='global';
  assert.equal(history.read(next)?.before.mode,'rule');
  assert.equal(history.read(base),undefined);
  history.remember(next,next);
  assert.equal(history.read(next)?.id,old.id);
  history.clear();assert.equal(history.read(next),undefined);
  assert.equal(inspectPolicy(next,'app.example.org','CodeX',ctx).label,'拦截');
  assert.equal(inspectPolicy(next,'app.example.org','Chrome',ctx).label,'直连');
  assert.equal(inspectPolicy(next,'other.example.org','Chrome',ctx).label,'当前代理（默认）');
  assert.equal(inspectProcess('codex',[]),undefined);
  assert.equal(nearbyEvents([{seq:1,kind:'hot-switch',at:99},{seq:2,kind:'hot-switch',at:300099}], '',300100).length,1);
});

const primary:ProxyNode={...node,type:'vless',uuid:'e9385443-bb9c-4f95-b886-d977424da089',tls:true,
  server:'edge.example.org',port:443,protocolFallbackId:'backup',trafficUp:77};
const backup:ProxyNode={...node,id:'backup',server:primary.server,type:'hysteria2',port:443,tls:true,password:'fixture-only'};
test('target checks only export usable nodes, surface broken pair references and report skipped apps',()=>{
  const groups=[{id:'sub',url:'https://sub.invalid/secret',name:'test'}] as any;
  const full=prepareTransfer('desktop',[primary,backup],groups,2);
  assert.equal(full.review.pairs,1);assert.ok(!full.json.includes('trafficUp'));
  assert.match(full.review.notes.join(''),/重新选择应用/);
  const mobile=prepareTransfer('android',[primary,backup],groups,0);
  assert.equal(mobile.review.nodes,1);assert.equal(mobile.review.unsupported.length,1);
  assert.ok(!mobile.json.includes('protocolFallbackId'));
  assert.match(mobile.review.notes.join(''),/主备配对/);
  const web=prepareTransfer('web',[primary,backup],groups,1);
  assert.equal(web.review.nodes,2);
  assert.ok(!web.json.includes(groups[0].url));
  const fresh=loadProfile('unused-probe-profile-73d16ccf',8787);
  const incoming=inspectTransfer(fresh,full.json);
  assert.equal(incoming.summary.pairs,1);assert.equal(incoming.summary.subscriptions,1);
  assert.equal(fresh.nodes.length,0);
  editProfile(fresh,{op:'import',links:web.json},8787);
  assert.equal(new Set(fresh.nodes.map(n=>n.id)).size,2);
  assert.ok(fresh.nodes.every(n=>n.id&&!n.protocolFallbackId));
  assert.equal(inspectTransfer(fresh,web.json).summary.duplicate,2);
  const value=JSON.parse(web.json);
  assert.deepEqual(value.nodes.map((n:ProxyNode)=>n.id),[primary.id,backup.id]);
  const uri='vless://'+primary.uuid+'@edge.example.org:443?security=tls&fp=chrome#Renamed';
  const other=loadProfile('unused-probe-profile-73d16ccf',8787);
  editProfile(other,{op:'import',links:uri},8787);
  assert.equal(inspectTransfer(other,mobile.json).summary.duplicate,1);
  assert.equal(inspectTransfer(other,web.json).summary.duplicate,1);
  value.nodes.push(null,{...primary,rawOutbound:{type:'vless'}},{...primary,tlsCertificate:'file:///bad'});
  assert.equal(inspectTransfer(fresh,JSON.stringify(value)).summary.unsupported,3);
});

const good=(ms:number,bytes=1):QualitySample=>({stage:'done',ms,bytes,status:200});
const row=(id:string,...samples:QualitySample[]):Candidate=>({id,name:id,samples,running:false});
test('ranking uses the slower result; ties, partial, single, interrupted, or cancelled runs do not recommend',()=>{
  const run:Comparison={id:'x',kind:'long',startedAt:12,endedAt:72,rows:[
    row('a',good(2),good(80)),row('b',good(55),good(56))]};
  assert.equal(recommend(run)?.id,'b');
  run.kind='upload';assert.ok(score(run.kind,run.rows[0])!<score(run.kind,run.rows[1])!);
  assert.equal(recommend(run)?.id,'b');
  for(const r of [row('b',good(2)),row('b',good(1),good(80)),row('b',good(1),{stage:'upload',failure:'closed'})])
    assert.equal(recommend({...run,rows:[run.rows[0],r]}),undefined);
  assert.equal(recommend({...run,cancelled:true}),undefined);
  assert.throws(()=>parseMeasurement(JSON.stringify(good(80)),'download'));
  assert.throws(()=>parseMeasurement('{"stage":"done","ms":-2,"bytes":1,"status":200}','long'));
});
test('user-initiated jobs interleave transfers, isolate owner, validate input and honour cancellation',async()=>{
  const ctx=context(),owner=Symbol(),sequence:number[]=[];
  const tests=new QualityTests(async(_,body,kind)=>{
    const plan=JSON.parse(body),candidate=plan.config.outbounds.find((n:any)=>n.type==='socks');
    assert.equal(plan.config.inbounds,undefined);assert.equal(plan.config.experimental,undefined);
    sequence.push(candidate.server_port);
    return good(candidate.server_port===10101?120:100,kind==='upload'?524288:1048576);
  });
  for(const bad of [null,{kind:['upload'],ids:['a']},{kind:'check',ids:['a']},{kind:'long',ids:['a','a']},{kind:'upload',ids:['unknown']}])
    assert.throws(()=>tests.start(owner,bad as any,ctx));
  const id=tests.start(owner,{ids:['a','b'],kind:'upload'},ctx).id;
  await next();
  assert.deepEqual(sequence,[10101,10102,10101,10102]);
  assert.equal(tests.read(owner,id).rows[0].samples.length,2);
  assert.ok(tests.accepts(owner,id,'b',ctx.nodes));
  assert.equal(tests.accepts(owner,id,'a',ctx.nodes),false);
  assert.equal(tests.accepts(Symbol(),id,'b',ctx.nodes),false);
  assert.equal(tests.accepts(owner,id,'b',ctx.nodes.map(n=>n.id==='a'?{...n,port:8888}:n)),false);
  assert.equal(tests.accepts(owner,id,'b',ctx.nodes.map(n=>n.id==='b'?{...n,password:'new'}:n)),false);
  assert.ok(tests.accepts(owner,id,'b',ctx.nodes.map(n=>({...n,ping:30,starred:true}))));
  assert.throws(()=>tests.read(Symbol(),id));
  assert.equal(ctx.selected,'a');
  let resolve!:()=>void;
  let closed=0;
  const wait=new Promise<void>(ok=>{resolve=ok;});
  const long=new QualityTests(async(_,body,kind,signal)=>{
    await wait;if(signal.aborted)closed++;return good(25);
  });
  const pending=long.start(owner,{kind:'long',ids:['a','b']},ctx);
  assert.throws(()=>long.start(Symbol(),{kind:'long',ids:['a']},ctx));
  assert.equal(long.read(owner,pending.id,true).cancelled,true);
  resolve();await next();
  assert.equal(closed,4);assert.equal(long.read(owner,pending.id).rows[0].samples.length,0);
  tests.dispose();long.dispose();
});
test('a changed network invalidates both a running comparison and an unconfirmed recommendation',async()=>{
  const ctx=context(),owner=Symbol();
  let link='wifi',calls=0;
  const tests=new QualityTests(async()=>{
    if(++calls===2)link='cellular';
    return good(calls%2===1?60:140,1048576);
  },()=>link);
  const start=()=>tests.start(owner,{ids:['a','b'],kind:'download'},ctx).id;
  const first=start();
  await next();
  assert.equal(calls,2);
  const changed=tests.read(owner,first);
  assert.ok(changed.networkChanged && changed.cancelled);
  assert.deepEqual(changed.rows.map(r=>r.samples.length),[1,0]);
  assert.ok(changed.rows.every(r=>!r.running));
  const second=start();
  await next();
  assert.ok(tests.accepts(owner,second,'a',ctx.nodes));
  link='wifi';
  assert.equal(tests.accepts(owner,second,'a',ctx.nodes),false);
  assert.equal(recommend(tests.read(owner,second)),undefined);
  tests.dispose();
});
test('actual quality worker uses the candidate for DNS and rejects protected answers and failed TLS', {skip:!existsSync(binary),timeout:30000},async t=>{
  const fixture=await websiteFixture(t);
  const ctx=context(fixture.port);
  const payload=qualityPayload(ctx,'a','download');
  const signal=new AbortController().signal;
  fixture.ip=[10,10,0,1];
  const internal=await measure(binary,payload,'download',signal);
  assert.equal(internal.failure,'private',JSON.stringify(internal));
  assert.equal(fixture.targets.length,0);
  fixture.ip=[8,8,8,8];
  const tls=await measure(binary,payload,'download',signal);
  assert.equal(tls.stage,'tls',JSON.stringify(tls));
  assert.ok(tls.failure);
  assert.ok(fixture.dns.includes('speed.cloudflare.com'));
  assert.ok(fixture.targets.length>0);assert.equal(fixture.requests.length,0);
  assert.throws(()=>qualityPayload({...ctx,wireguard:{domainSuffixes:['cloudflare.com'],routes:[]} as any},'a','upload'),/企业 VPN/);
});
test('Linux web and desktop generate the same exceptions in each public mode', () => {
  const profile=loadProfile('unused-probe-profile-73d16ccf',8787);
  for(const mode of ['rule','global','direct'] as const) {
    for(const action of ['direct','block','proxy'] as const) {
      const pattern = 'media.example.org';
      const rules=defaultRules();
      rules.splice(1,0,{id:'exception',name:pattern,domains:[pattern],enabled:true,outbound:action});
      const desktop=ConfigGenerator.generate('a',[node],rules,[],defaultDns(),{...defaultSettings(),routingMode:mode},true);
      const web=JSON.parse(coreConfig({...profile,selected:'a',mode,nodes:[node],rules:[{id:'exception',action,pattern}]}));
      const pick=(cfg:any)=>cfg.route.rules.find((r:any)=>r.domain?.includes(pattern));
      assert.ok(pick(web));
      assert.deepEqual(pick(web),pick(desktop));
      assert.equal((pick(web).action || pick(web).outbound).replace(/^site-/,''),action==='block'?'reject':mode==='direct'?'direct':action);
    }
  }
});
