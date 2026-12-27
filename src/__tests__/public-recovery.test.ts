import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { setImmediate as next } from 'node:timers/promises';
import { PublicRecovery, probePublic, underlay, type PublicTarget } from '../main/net/PublicRecovery';
import type { RecoveryStatus,RecoveryStage } from '../types/recovery';

function setup(t:TestContext){
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  let now=100000;
  const status: RecoveryStatus[]=[];
  const target:PublicTarget={id:'a',type:'socks',server:'127.0.0.1',port:18080,listener:12080,protected:false};
  const state={available:true,key:'lan'};
  const activity={checked:0,restored:0,stage:'ready' as RecoveryStage,wait:undefined as undefined|Promise<void>};
  const gate=new PublicRecovery({target:()=>target,read:()=>({...state}),now:()=>now,publish:s=>{if(s)status.push(s);},
    probe:async()=>{activity.checked++;await activity.wait;return activity.stage;},
    restore:async current=>{if(!current())return false;activity.restored++;return true;}});
  gate.start();
  t.after(()=>gate.stop());
  return {gate,target,state,status,activity,step:async(ms:number)=>{now+=ms;t.mock.timers.tick(ms);await next();}};
}

test('network changes are debounced; a healthy listener and long transfers are never restarted',async t=>{
  const {state,gate,status,activity,step}=setup(t);
  state.key='wifi';gate.tick();await step(250);
  state.key='cell';gate.tick();await step(1299);
  assert.equal(activity.checked,0);
  await step(1);
  assert.equal(status.at(-1)?.stage,'ready');
  assert.equal(activity.checked,1);assert.equal(activity.restored,0);
  await step(25_000);await step(1500);
  assert.equal(status.at(-1)?.reason,'resume');assert.equal(activity.restored,0);
});
test('offline before sleep, then online, rechecks DNS and restores only a lost public core',async t=>{
  const {gate,state,activity,status,step}=setup(t);
  state.key='';state.available=false;gate.tick();gate.crashed();await step(1500);
  assert.equal(status.at(-1)?.stage,'offline');assert.equal(activity.checked,0);
  state.key='wifi';state.available=true;activity.stage='dns';gate.tick();
  await step(1500);
  assert.equal(status.at(-1)?.stage,'dns');assert.equal(activity.restored,0);
  activity.stage='ready';await step(3100);
  assert.equal(status.at(-1)?.stage,'restored');assert.equal(activity.restored,1);
  gate.crashed();await step(4000);
  assert.equal(activity.restored,1,'no automatic restart loop after another crash');
});
test('manual stop, profile change and company handoff invalidate an in-flight probe',async t=>{
  const {gate,state,activity,target,step}=setup(t);
  for(const end of ['stop','other','company']){
    target.id='a';target.protected=false;gate.start();
    let resolve!:()=>void;
    activity.wait=new Promise<void>(done=>{resolve=done;});
    state.key=end;gate.tick();gate.crashed();await step(1500);
    if(end==='stop')gate.stop();
    else if(end==='other')target.id='b';
    else target.protected=true;
    resolve();await next();await step(5000);
    assert.equal(activity.restored,0);
    assert.notEqual(gate.status?.stage,'checking');
  }
  gate.stop();assert.equal(gate.request('resume'),false);
});
test('a completed TCP probe cannot restart the proxy on a network that was lost during DNS',async t=>{
  const {gate,state,activity,step}=setup(t);
  let release!:()=>void;
  activity.wait=new Promise<void>(done=>{release=done;});
  state.key='hotspot';gate.tick();gate.crashed();await step(1400);
  assert.equal(activity.checked,1);
  state.key='offline';state.available=false;
  release();await next();await step(1400);
  assert.equal(gate.status?.stage,'offline');
  assert.equal(activity.restored,0);
  gate.stop();state.key='wired';state.available=true;
  gate.tick();await step(15000);
  assert.equal(activity.restored,0);
});
test('active companies suppress probes; failed checks have a finite retry budget',async t=>{
  const {gate,activity,target,status,step}=setup(t);
  target.protected=true;
  assert.equal(gate.request(),false);
  assert.equal(status.at(-1)?.stage,'protected');assert.equal(activity.checked,0);
  target.protected=false;activity.stage='node';
  gate.request();await step(1);await step(3001);await step(8001);await step(12000);
  assert.equal(activity.checked,3);
  assert.equal(status.at(-1)?.retry,false);
  assert.equal(activity.restored,0);
});
test('changes in the virtual adapter alone do not trigger recovery',()=>{
  const eth={address:'192.0.2.4',internal:false} as any;
  assert.equal(underlay({'BlueWing':[eth],lo:[{...eth,internal:true}]},[]).available,false);
  assert.deepEqual(underlay({'tun0':[eth],eth0:[eth]},['1.1.1.1']),underlay({eth0:[eth]},['1.1.1.1']));
  assert.notEqual(underlay({eth0:[eth]},['1.1.1.1']).key,underlay({eth0:[eth]},['8.8.8.8']).key);
});
test('real loopback readiness probes distinguish TCP, UDP, a stopped listener and a failed node',async t=>{
  const server=createServer(s=>s.end());
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{if(server.listening)server.close();});
  const port=(server.address() as AddressInfo).port;
  const target:PublicTarget={id:'x',server:'localhost',type:'http',port,listener:port,protected:false};
  const signal=new AbortController().signal;
  assert.equal(await probePublic(target,true,signal),'ready');
  assert.equal(await probePublic({...target,type:'hysteria2'},true,signal),'partial');
  server.close();await once(server,'close');
  assert.equal(await probePublic({...target,type:'hysteria2'},true,signal),'listener');
  assert.equal(await probePublic(target,true,signal),'node');
});
