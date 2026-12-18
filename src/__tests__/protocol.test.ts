import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProtocolMonitor, TransportIO } from '../main/core/ProtocolMonitor';
import { attachProtocolPairs, protocolPairs } from '../main/core/ProtocolPair';
import { ProxyNode } from '../types';
import { canPairUdp } from '../utils/routingPools';

function fixture() {
  const controller = new AbortController();
  const pair = { primary:'tcp', backup:'udp', selectors:new Map([['main','tcp'],['website','dedicated']]) };
  const selected = new Map<string, string>();
  const events: string[] = [], samples: string[] = [];
  const rates = { tcp: 180, udp: 180 };
  const io: TransportIO = {
    alive: async () => true,
    upload: async tag => { samples.push(tag); return (tag === 'udp' ? rates.udp : rates.tcp) * 1024; },
    select: async (tag, dest) => { selected.set(tag, dest); },
    changed: (tag, udp) => { events.push(tag + (udp ? ' udp' : ' tcp')); },
  };
  const monitor = new ProtocolMonitor(pair, io, controller.signal);
  return { io, selected, samples, events, rates, controller, monitor,
    tick: (now: number) => monitor.tick([], true, now) };
}

test('two independent failures require a measured backup, then two successful recovery checks', async () => {
  const f = fixture();
  f.io.alive = async tag => tag === 'udp';
  await f.tick(0);
  await f.tick(4000);
  assert.deepEqual(f.samples, []);
  assert.equal(f.selected.get('main'),'tcp');
  await f.tick(8000);
  assert.deepEqual([...f.selected.values()],['udp','udp']);
  await f.tick(68000);
  assert.equal(f.selected.get('main'),'udp');
  f.rates.tcp=22;
  await f.tick(83000);
  assert.equal(f.selected.get('main'),'udp');
  f.rates.tcp=200;
  await f.tick(143000);
  assert.equal(f.selected.get('main'),'udp');
  await f.tick(158000);
  assert.deepEqual([...f.selected.values()],['tcp','dedicated']);
  assert.deepEqual(f.events,['main udp','website udp','main tcp','website tcp']);
});

test('transient slow uploads, small gains, and unavailable alternatives retain TCP', async () => {
  for (const [second,backup] of [[170,180],[58,100],[18,0],[12,45]]) {
    const f=fixture();
    f.rates.tcp=28;
    await f.tick(0);
    f.rates.tcp=second;f.rates.udp=backup;
    await f.tick(8000);
    assert.deepEqual(f.events,[]);
  }
});

test('sustained slow uploads switch new requests, UDP failure returns to verified TCP', async () => {
  const f=fixture();
  f.rates.tcp=24;
  await f.tick(0);
  await f.tick(8000);
  assert.deepEqual(f.samples,['tcp','tcp','udp']);
  assert.equal(f.selected.get('main'),'udp');
  f.io.alive=async () => false;
  f.rates.tcp=105;
  await f.tick(28000);
  await f.tick(36000);
  assert.equal(f.selected.get('main'),'tcp');
});

test('cancelled probes, controller errors, and inactive nodes cannot trigger changes', async () => {
  const f=fixture();
  await f.monitor.tick([],false,0);
  assert.equal(f.samples.length,0);
  f.io.alive=async()=>{ throw Error('API'); };
  await assert.rejects(f.tick(5000));
  f.io.alive=async()=>false;
  f.io.upload=async()=>{ f.controller.abort();return 500000; };
  await f.tick(6000);
  await assert.rejects(f.tick(14000));
  assert.equal(f.selected.get('main'),'tcp');
  assert.equal(f.events.length,0);
});

test('a partial controller failure repairs all selectors on the next tick', async () => {
  const f=fixture();
  f.rates.tcp=17;
  await f.tick(0);
  const original=f.io.select;
  f.io.select=async (tag,dest)=>{ if(tag==='website')throw Error('unavailable'); await original(tag,dest); };
  await assert.rejects(f.tick(8000));
  f.io.select=original;
  await f.tick(10000);
  assert.deepEqual([...f.selected.values()],['tcp','dedicated']);
  assert.deepEqual(f.events,[]);
});

test('only matching authenticated server pairs are eligible, corporate routing and overrides stay intact', () => {
  const tcp: ProxyNode={id:'a',name:'main',server:'example.org',type:'vless',port:443,protocolFallbackId:'b'};
  const udp: ProxyNode={...tcp,id:'b',type:'hysteria2',password:'test',protocolFallbackId:undefined};
  for (const bad of [{server:'other.example.org'},{insecure:true},{credentialsUnavailable:true},{password:''},{rawOutbound:{type:'direct'}}]) {
    assert.equal(canPairUdp(tcp,{...udp,...bad}),false);
  }
  const other={type:'socks',tag:'corp-private-out',server:'127.0.0.1'};
  const group={tag:'rule-path-1',default:'pool',outbounds:['pool','fresh','node-explicit']};
  const config={experimental:{clash_api:{}},outbounds:[{tag:'speedtest-selector',outbounds:['node-a','node-b']},
    {tag:'node-a',type:'vless'},{tag:'node-b',type:'hysteria2'},group,other],
    route:{rules:[{domain_suffix:['example.corp'],outbound:'corp-private-out'}]}};
  const baseline=JSON.stringify([config.route,group,other]);
  attachProtocolPairs(config,[tcp,udp],new Map([['rule-path-1',{nodeId:'a',ruleId:'site'}]]));
  assert.equal(protocolPairs(config)[0].selectors.size,1);
  assert.equal(JSON.stringify([config.route,group,other]),baseline);
  assert.deepEqual(config.outbounds.find(o=>o.tag==='node-a')?.outbounds,['transport-tcp-a','node-b']);
});
