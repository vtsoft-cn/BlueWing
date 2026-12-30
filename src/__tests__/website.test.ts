import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { defaultDns, defaultRules, defaultSettings } from '../main/core/Defaults';
import { websitePlan, type WebsiteContext } from '../main/net/WebsitePlan';
import { WebsiteTests } from '../main/net/WebsiteTests';
import { CorporatePolicy } from '../main/vpn/CorporatePolicy';
import { ProfileRepository } from '../main/vpn/ProfileRepository';
import { websiteInput } from '../utils/website';
import { finding, nextWebsiteRetry, problem } from '../utils/websiteResult';
import { firstByte, runningWebsite, type WebsiteRun } from '../types/website';
import { websiteFixture } from '../../scripts/website-fixture.cjs';

const host = 'probe.example.org';
const target = { url: 'http://' + host + '/probe?token=do-not-send#private', seconds: 0 } as const;
const binary = path.resolve(process.platform === 'win32' ? 'bin/sing-box.exe' : 'work/linux-cores/sing-box');
const native = { skip: !fs.existsSync(binary), timeout: 30000 };

test('website countdown follows the next idle route without hiding a pending request', () => {
  const run: WebsiteRun = { ...target, seconds: 300, id: 'x', node: 'A', startedAt: 0,
    rule: { stage: 'idle', remaining: 57 }, global: { stage: 'response' } };
  assert.equal(nextWebsiteRetry(run), undefined);
  run.global = { stage: 'idle', remaining: 55 };
  assert.equal(nextWebsiteRetry(run), 55);
  run.global = { stage: 'idle', failure: 'closed', remaining: 54 };
  assert.equal(nextWebsiteRetry(run), 57);
  run.rule = { stage: 'idle', remaining: 0 };
  assert.equal(nextWebsiteRetry(run), 0);
  run.rule = { stage: 'reuse' };
  assert.equal(nextWebsiteRetry(run), undefined);
  run.rule = { stage: 'done' };
  assert.equal(nextWebsiteRetry(run), undefined);
});

function context(t: TestContext, port = 8080): WebsiteContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-site-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profiles = new ProfileRepository(dir), policy = new CorporatePolicy(dir);
  return { binary, selected: 'a', companies: { profiles, policy },
    nodes: [
      { id: 'a', type: 'socks', name: 'A', groupId: '', server: '127.0.0.1', port },
      { id: 'b', type: 'http', name: 'B', groupId: '', server: '127.0.0.1', port: 12345, password: 'unused-password' },
    ],
    routing: () => ({ rules: defaultRules(), settings: defaultSettings(),
      dns: { ...defaultDns(), remoteDns: '1.1.1.1', enableDnsRouting: false } }),
  };
}

function company(ctx: WebsiteContext) {
  ctx.companies.profiles.save({ id: 'office', name: 'Office', protocol: 'easyconnect',
    gateway: { host: 'vpn.example.org', port: 443 }, username: 'private-account',
    authMethod: 'auth/psw', loginDomain: '', tls: { trustMode: 'strict' }, hosts: {'git.example.org': ['10.0.0.1']},
    targets: [{ domains: ['internal.example.org'], cidrs: ['8.8.8.0/24'] }] });
}

async function until(poll: () => WebsiteRun, ok: (r: WebsiteRun) => boolean = r => !runningWebsite(r)) {
  for (let i = 0; i < 200; i++) {
    const result = poll();
    if (ok(result)) return result;
    if (!runningWebsite(result)) assert.fail('Early exit: ' + JSON.stringify(result));
    await delay(40);
  }
  return assert.fail('Stalled: ' + JSON.stringify(poll()));
}

test('website input keeps origin and path, strips credentials in parameters, rejects non-public targets', () => {
  assert.deepEqual(websiteInput(target), { url: 'http://probe.example.org/probe', seconds: 0 });
  assert.equal(websiteInput({url:'  GITHUB.com.:443/path?q=123  ', seconds:60}).url, 'https://github.com/path');
  assert.equal(websiteInput({url:'中文.com', seconds:300}).url, 'https://xn--fiq228c.com/');
  assert.equal(websiteInput({url:'github.com/?next=https://example.org',seconds:0}).url,'https://github.com/');
  for (const url of ['localhost', 'a.local', 'a.internal', 'gateway.lan', '10.0.0.1', '0x7f000001', '127.1', '2130706433',
    '[::1]', 'https://user:pw@example.org', 'user@example.org', 'https://@example.org', 'ftp://github.com',
    'javascript:alert(1)', 'https://example.org:80/', 'a.b:8080', 'https://a.com/\r\nx:y', '', 'x.y/'+'x'.repeat(4100)])
    assert.throws(() => websiteInput({ url, seconds: 0 }), undefined, url);
  assert.throws(() => websiteInput({ ...target, seconds: 10 as 0 }));
});

test('both public probes use the effective rules without listeners, fake IP, app rules, unused nodes or VPN data', t => {
  const ctx = context(t);
  company(ctx);
  const routing = ctx.routing('rule');
  routing.settings.tunEnabled = true;
  routing.settings.adaptivePublicRouting = true;
  routing.dns.mode = 'fakeip';
  routing.rules.push({id:'app',name:'test',enabled:true,processName:['app.exe'],outbound:'b'});
  ctx.routing = () => routing;
  const original = structuredClone(routing);
  const plan = websitePlan(target, ctx);
  assert.deepEqual(routing,original);
  for (const data of [plan.rule,plan.global]) {
    const { config, excluded } = JSON.parse(data);
    assert.ok(excluded.includes('8.8.8.0/24'));
    assert.ok(excluded.includes('10.0.0.1/32'));
    assert.equal(config.route.final, 'proxy');
    assert.doesNotMatch(data, /do-not-send|private-account|unused-password|app\.exe|vpn\.example|fakeip|speedtest|experimental|inbounds|adaptive-public/);
  }
  assert.match(plan.rule, /"rule_set":\["geosite-cn"\]/);
  assert.doesNotMatch(plan.global, /"rule_set":\["geosite-cn"\]/);
  for (const url of ['vpn.example.org','admin.internal.example.org','git.example.org'])
    assert.throws(() => websitePlan({ ...target, url },ctx), /企业 VPN/);
  assert.throws(() => websitePlan(target,{...ctx,nodes:[]}), /公网节点/);
  assert.throws(() => websitePlan(target,{...ctx,nodes:[{...ctx.nodes[0],type:'wireguard'}]}), /WireGuard/);
});

test('website comparisons do not rank errors or jitter as better connectivity', () => {
  const base = {stage:'done', status:200, dns:30, connect:50, tls:50, wait:90} as const;
  const run: WebsiteRun = {...target, id:'x', node:'A', startedAt:0, rule:{...base}, global:{...base}};
  assert.equal(firstByte(base),220);
  assert.match(finding(run).title,/接近/);
  run.rule.dns = 630;
  assert.match(finding(run).title,/全局代理.*600 ms/);
  assert.equal(finding(run).link,'dns');
  run.global.status = 403;
  assert.match(finding(run).title,/非成功/);
  run.global.status = 302;
  assert.match(finding(run).title,/重定向/);
  run.global.failure = 'cancelled';
  assert.match(finding(run).title,/停止/);
  assert.match(problem({stage:'idle',failure:'closed',idleMs:5300})!,/5\.3 秒/);
  assert.equal(problem({stage:'tls',failure:'closed'}),'TLS 握手时连接中断');
  const lost = { ...base, stage:'idle', failure:'closed', idleMs:30_000 } as const;
  assert.match(finding({...run,rule:lost,global:lost}).title,/两种模式/);
});

test('public diagnostics account for independent rule pools and selected protocol failover', t => {
  const ctx = context(t);
  ctx.nodes = [
    {...ctx.nodes[0], type:'vless', server:'edge.example.org', uuid:'00000000-0000-4000-8000-000000000000',
      protocolFallbackId:'b', smuxMode:'parallel'},
    {...ctx.nodes[1], type:'hysteria2', server:'edge.example.org', tls:true},
  ];
  const data = ctx.routing('rule');
  data.settings.clashApiEnabled = true;
  data.rules.unshift({id:'pool',name:'Dedicated',enabled:true,domains:[host],outbound:'a',independentConnection:true});
  ctx.routing = () => data;
  ctx.health = [
    {ruleId:'@node-a', nodeId:'b', reason:'udp-active', path:'backup'},
    {ruleId:'pool', nodeId:'a', reason:'fresh', path:'fresh'},
  ];
  const plan = websitePlan(target,ctx);
  const out = JSON.parse(plan.rule).config.outbounds;
  assert.equal(out.find((o:any) => o.tag === 'node-a').default,'node-b');
  assert.equal(out.find((o:any) => o.tag === 'rule-path-1').default,'rule-fresh-1');
  assert.equal(plan.names.rule.get('rule-fresh-1'),'A · 独立连接');
  assert.equal(plan.names.rule.get('rule-pool-1'),'A · 独立连接');
  assert.equal(plan.names.rule.get('node-b'),'B');
});

test('real probes distinguish a site-specific node from the selected proxy',native,async t => {
  const primary = await websiteFixture(t), specific = await websiteFixture(t);
  const ctx = context(t, primary.port), owner = Symbol(), tests = new WebsiteTests();
  t.after(() => tests.dispose());
  ctx.nodes[1] = {...ctx.nodes[0],id:'b',name:'B',port:specific.port};
  const defaults = ctx.routing;
  ctx.routing = mode => {
    const data = defaults(mode);
    if (mode === 'rule') data.rules.unshift({id:'pinned',name:'Pinned',enabled:true,domains:[host],outbound:'b'});
    return data;
  };
  const {id} = tests.start(owner,target,ctx);
  const result = await until(() => tests.read(owner,id));
  assert.equal(result.rule.outlet,'B',JSON.stringify(result));
  assert.equal(result.global.outlet,'A');
  assert.equal(primary.requests.length,1);
  assert.equal(specific.requests.length,1);
  assert.equal(primary.dns.length >= 2,true);
});

test('real core resolves via SOCKS, pins the IP, sends only HEAD and respects mode-specific policy',native,async t => {
  const proxy = await websiteFixture(t), ctx = context(t, proxy.port);
  const owner = Symbol(), tests = new WebsiteTests();
  t.after(() => tests.dispose());
  const first = tests.start(owner, target, ctx);
  const result = await until(() => tests.read(owner,first.id));
  for (const sample of [result.rule,result.global]) {
    assert.equal(sample.status, 204, JSON.stringify(sample));
    assert.equal(sample.outlet,'A');
    assert.equal(sample.protocol,'SOCKS');
    assert.ok(firstByte(sample)! >= 0);
  }
  assert.deepEqual(proxy.targets, ['01080808080050','01080808080050']);
  assert.ok(proxy.dns.length >= 2 && proxy.dns.every((v: string) => v === host));
  assert.equal(proxy.requests.length,2);
  for (const request of proxy.requests) {
    assert.match(request, /^HEAD \/probe HTTP\/1.1\r\nHost: probe\.example\.org/);
    assert.doesNotMatch(request, /cookie|do-not-send|authorization|private/i);
  }
  const normal = ctx.routing;
  ctx.routing = mode => {
    const data = normal(mode);
    if (mode === 'rule') data.rules.unshift({id:'x',name:'blocked',enabled:true,domains:[host],outbound:'block'});
    return data;
  };
  const second = tests.start(owner, target, ctx);
  const compared = await until(() => tests.read(owner,second.id));
  assert.equal(compared.rule.failure,'blocked');
  assert.equal(compared.global.status,204);
  assert.equal(proxy.requests.length,3);
  assert.throws(() => tests.read(owner,first.id,true));
});

test('real workers refuse private DNS answers and reserved public corporate addresses before any TCP dial',native,async t => {
  const proxy = await websiteFixture(t), ctx = context(t,proxy.port), tests = new WebsiteTests(), owner = Symbol();
  t.after(() => tests.dispose());
  company(ctx);
  for (const ip of [[8,8,8,8],[127,0,0,1],[169,254,169,254]]) {
    proxy.ip = ip;
    const { id } = tests.start(owner, target, ctx);
    const result = await until(() => tests.read(owner,id));
    assert.equal(result.rule.failure,'private', JSON.stringify(result));
    assert.equal(result.global.failure,'private');
  }
  assert.equal(proxy.targets.length,0);
});

test('cancellation is session scoped and releases both idle connections without restarting either',native,async t => {
  const proxy = await websiteFixture(t), ctx = context(t,proxy.port), tests = new WebsiteTests(), owner = Symbol();
  t.after(() => tests.dispose());
  const {id} = tests.start(owner,{...target,seconds:300},ctx);
  const result = await until(() => tests.read(owner,id), r => r.global.stage === 'idle' && r.rule.stage === 'idle');
  assert.ok(result.global.remaining! > 0);
  assert.throws(() => tests.start(Symbol(), target, ctx), /正在进行/);
  assert.throws(() => tests.read(Symbol(),id,true));
  assert.throws(() => tests.read(owner,'wrong',true));
  assert.equal(tests.read(owner,id,true).rule.failure,'cancelled');
  for (let n = 0; n < 100 && proxy.sockets.size; n++) await delay(20);
  assert.equal(proxy.sockets.size,0);
  assert.equal(proxy.requests.length,2);
  proxy.close = true;
  const second = tests.start(owner,{...target,seconds:60},ctx);
  const declined = await until(() => tests.read(owner,second.id));
  assert.equal(declined.global.failure, 'serverClose');
  assert.equal(declined.rule.failure, 'serverClose');
  tests.clear(owner);
  assert.throws(() => tests.read(owner,second.id));
});
