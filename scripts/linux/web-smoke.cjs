// Runs the shipped program, its real routing core and loopback fixtures. No external services.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { websiteFixture } = require('../website-fixture.cjs');
const root = path.resolve(process.env.BLUEWING_WEB_ROOT || 'dist-web');
const app = path.join(root, 'bluewing-web');

async function fixture(server, t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections?.(); });
  return server.address().port;
}

async function unused(t) {
  const server = net.createServer();
  const port = await fixture(server, t);
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function client(t, secure = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-web-test-'));
  const env = { ...process.env, BLUEWING_WEB_HOME: dir };
  const cli = command => execFileSync(app, [command], { env, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim().split('\n').at(-1);
  const password = cli('init');
  assert.match(password, /^[\w-]{24}$/);
  assert.equal(fs.readFileSync(path.join(dir, 'auth'), 'utf8').includes(password), false);
  assert.equal(fs.statSync(path.join(dir, 'auth')).mode & 0o777, 0o600);
  assert.throws(() => cli('init'));
  const port = await unused(t);
  const origin = (secure ? 'https' : 'http') + '://127.0.0.1:' + port;
  let proc, output, token, revision, ca;
  async function stop() {
    if (!proc || proc.exitCode !== null || proc.signalCode) return;
    const exit = once(proc, 'exit');
    proc.kill('SIGTERM');
    await exit;
  }
  t.after(async () => { await stop(); fs.rmSync(dir, { force: true, recursive: true }); });
  async function launch() {
    output = '';
    proc = spawn(app, ['--port',String(port), ...(secure ? ['--public','127.0.0.1'] : [])], {env});
    for (const stream of [proc.stdout, proc.stderr]) stream.on('data', d => { output += d; });
    for (let i=0; i<140 && !output.includes('管理入口') && proc.exitCode === null; i++) await delay(50);
    assert.ok(output.includes(origin), 'Failed to start on expected address: ' + output);
    assert.ok(!output.includes(password));
    if (secure) ca = JSON.parse(fs.readFileSync(path.join(dir,'tls-127.0.0.1.json'),'utf8')).cert;
  }
  async function raw(url, data, overrides = {}) {
    return await new Promise((resolve,reject) => {
      const request = (secure ? https : http).request(origin + url, {
        method: data ? 'POST':'GET', agent:false, ca, timeout: 18000,
        // Verify the actual TLS peer even while testing a deliberately wrong HTTP Host header.
        ...(secure && { checkServerIdentity: (_, cert) => require('node:tls').checkServerIdentity('127.0.0.1', cert) }),
        headers: { ...(data && {Origin:origin,'Content-Type':'application/json'}), ...(token && {Authorization:'Bearer '+token}), ...overrides },
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const bytes = Buffer.concat(chunks);
          const body = res.headers['content-encoding'] === 'gzip' ? require('node:zlib').gunzipSync(bytes) : bytes;
          resolve({status:res.statusCode,body:body.toString(),headers:res.headers,bytes:bytes.length});
        });
      });
      request.on('error',reject);
      request.on('timeout', () => request.destroy(Error('timeout')));
      request.end(data ? JSON.stringify(data) : undefined);
    });
  }
  async function login(pass = password) {
    const result = await raw('/api/login',{password:pass});
    assert.equal(result.status,200);
    token = JSON.parse(result.body).token;
    return await state();
  }
  async function state() {
    const result = await raw('/api/state');
    assert.equal(result.status,200);
    const snapshot = JSON.parse(result.body);
    revision = snapshot.revision;
    return snapshot;
  }
  async function send(command,status=200) {
    const result = await raw('/api/command',{command,revision});
    assert.equal(result.status,status, command.op + ': ' + (result.status !== 200 ? result.body : result.status));
    const payload = JSON.parse(result.body);
    if (status === 200) revision = payload.revision;
    return payload;
  }
  await launch();
  return { raw, cli, login, password, state, send, dir, port, launch, stop, ca: () => ca };
}

require('./web-vpn-smoke.cjs')({client, fixture, unused, proxyGet, publicProxy});

test('HTTPS login, host + origin checks, logout, password rotation and rate limiting', {timeout:35000}, async t => {
  const c = await client(t,true);
  const page = await c.raw('/');
  assert.equal(page.status,200);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(page.headers['cache-control'], 'no-store');
  const asset = page.body.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(asset);
  const plain = await c.raw(asset);
  const packed = await c.raw(asset,undefined,{'Accept-Encoding':'br, gzip, deflate'});
  assert.match(plain.headers['cache-control'], /immutable/);
  assert.equal(plain.headers.vary,'Accept-Encoding');
  assert.equal(packed.headers['content-encoding'],'gzip');
  assert.equal(packed.body,plain.body);
  assert.ok(packed.bytes < plain.bytes);
  assert.equal((await c.raw(asset,undefined,{'Accept-Encoding':'gzip;q=0, *'})).headers['content-encoding'],undefined);
  assert.equal((await c.raw('/api/state',undefined,{'Accept-Encoding':'gzip'})).headers['content-encoding'],undefined);
  assert.equal((await c.raw('/api/traffic')).status,401);
  assert.equal((await c.raw('/api/state')).status,401);
  assert.equal((await c.raw('/api/command',{op:'start'})).status,401);
  assert.equal((await c.raw('/api/login',{password:c.password},{Host:'unrelated.example'})).status,403);
  assert.equal((await c.raw('/api/login',{password:c.password},{Origin:'https://unrelated.example'})).status,403);
  assert.equal((await c.raw('/api/login',{password:'wrong'})).status,401);
  assert.equal((await c.raw('/api/login',{password:'x'.repeat(2048)})).status,413);
  await c.login();
  assert.equal((await c.raw('/api/logout',{})).status,200);
  assert.equal((await c.raw('/api/state')).status,401);
  await c.login();
  const password = c.cli('reset-password');
  assert.notEqual(password,c.password);
  assert.equal((await c.raw('/api/state')).status,401);
  assert.equal((await c.raw('/api/login',{password:c.password})).status,401);
  await c.login(password);
  assert.equal((await c.raw('/assets/../server/server.cjs')).status,404);
  for (let i=1;i<=6;i++) assert.equal((await c.raw('/api/login',{password:'bad'})).status,i<=5?401:429);
  const before = c.ca();
  await c.stop(); await c.launch();
  assert.equal(c.ca(),before);
  await c.login(password);
});

async function proxyGet(port, target) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host:'127.0.0.1', port, path:target, agent:false, timeout:4500, headers:{Host:new URL(target).host} },res => {
      let result = '';
      res.on('data', v => { result += v; });
      res.on('end', () => resolve(result));
    });
    req.on('timeout',() => req.destroy(Error('timeout')));
    req.on('error',reject);
    req.end();
  });
}

// This optional check runs in Xvfb in the preview workflow. The headless
// service and its API tests don't require Electron on the target host.
if (process.env.BLUEWING_TEST_BROWSER) test('Linux web UI on wide and compact screens', {timeout:60000}, async t => {
  const c = await client(t);
  const site = await websiteFixture(t);
  const initial = await c.login();
  await c.send({op:'save',prefs:{...initial.prefs,port:await unused(t),remoteDns:'1.1.1.1'}});
  await c.send({op:'import', links:[
    'socks5://127.0.0.1:' + site.port + '#Tokyo',
    'socks5://127.0.0.1:17806#Singapore',
    'socks5://127.0.0.1:17807#Hong-Kong-' + 'A'.repeat(90),
  ].join('\n')});
  const viewer = spawn(process.env.BLUEWING_TEST_BROWSER, [
    path.join(__dirname,'web-ui-smoke.cjs'), String(c.port)
  ], { env:{ ...process.env, XDG_CONFIG_HOME:path.join(c.dir,'browser') }, stdio:['pipe','inherit','inherit'] });
  t.after(() => { if (viewer.exitCode === null) viewer.kill(); });
  const closed = once(viewer, 'exit');
  viewer.stdin.on('error', () => {}).end(c.password);
  assert.equal((await closed)[0], 0);
  assert.equal(site.requests.length,4);
  assert.ok(site.requests.every(req => req.startsWith('HEAD /screen HTTP/1.1')));
});

function publicProxy(t, onConnect = () => {}) {
  const upstream = http.createServer();
  upstream.on('connect', (req,socket) => {
    onConnect(req.url);
    socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
    socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nrouted'));
  });
  return fixture(upstream,t);
}

test('website tests use isolated Linux workers, respect session ownership and preserve the live proxy', {timeout:35000}, async t => {
  const site = await websiteFixture(t), c = await client(t);
  const input = { url:'http://probe.example.org/page?secret=never-send', seconds:0 };
  const call = (op, args, headers) => c.raw('/api/website/' + op,args,headers);
  assert.equal((await call('start',input)).status,401);
  const initial = await c.login(), port = await unused(t);
  assert.equal((await call('start',input)).status,400);
  await c.send({op:'save',prefs:{...initial.prefs,port,remoteDns:'1.1.1.1'}});
  await c.send({op:'import',links:'socks5://127.0.0.1:' + site.port + '#Sample'});
  await c.send({op:'rule',pattern:'probe.example.org',action:'block'});
  const before = await c.send({op:'start'});
  const stored = fs.readFileSync(path.join(c.dir,'profile.json'),'utf8');
  const other = JSON.parse((await c.raw('/api/login',{password:c.password})).body).token;
  assert.equal((await call('start',{...input,url:'http://127.0.0.1'})).status,400);
  const start = await call('start', {...input,seconds:60});
  assert.equal(start.status,200,start.body);
  assert.ok(!start.body.includes('never-send'));
  const {id} = JSON.parse(start.body);
  for (const op of ['read','cancel']) assert.equal((await call(op,{id},{Authorization:'Bearer ' + other})).status,400);
  let run;
  for (let i=0; i<150; i++) {
    const response = await call('read',{id});
    assert.equal(response.status,200);
    assert.equal(response.headers['cache-control'],'no-store');
    run = JSON.parse(response.body);
    if (run.rule.failure && (run.global.status || run.global.failure)) break;
    await delay(40);
  }
  assert.equal(run.rule.failure,'blocked', JSON.stringify(run));
  assert.equal(run.global.failure,'blocked', JSON.stringify(run));
  assert.equal(site.requests.length,0,'global must respect an explicit block too');
  const second = await call('start',{...input,url:'http://other.example.org/page',seconds:60});
  assert.equal(second.status,200,second.body);
  const open = JSON.parse(second.body).id;
  for(let i=0;i<150;i++){
    run=JSON.parse((await call('read',{id:open})).body);
    if(run.rule.status&&run.global.status)break;
    await delay(40);
  }
  for(const key of ['rule','global']){
    assert.equal(run[key].status,204,JSON.stringify(run));
    assert.equal(run[key].stage,'idle');
  }
  assert.equal(site.requests.length,2);
  assert.match(site.requests[0], /^HEAD \/page HTTP/);
  assert.equal(JSON.parse((await call('cancel',{id:open})).body).global.failure,'cancelled');
  const after = await c.state();
  for (const key of ['startedAt','mode','selected','revision']) assert.equal(after[key],before[key]);
  assert.equal(fs.readFileSync(path.join(c.dir,'profile.json'),'utf8'),stored);
  assert.ok(!JSON.stringify(after).includes('never-send'));
  await c.send({op:'stop'});
  assert.equal((await call('start',{...input,seconds:300})).status,200);
  assert.equal((await c.raw('/api/logout',{})).status,200);
  await c.login();
  assert.equal((await call('start',input)).status,200);
});

test('QR sync reauthenticates export, checks revisions and preserves live routing and private data',async t=>{
  const c=await client(t);
  const file={format:'bluewing-profiles-v1',nodes:[
    {id:'n0',type:'vless',name:'QR',groupId:'g0',server:'qr.example.invalid',port:443,
      uuid:'deadbeef-1111-4111-9111-222222222222',tls:true,protocolFallbackId:'n1'},
    {id:'n1',type:'hysteria2',name:'备用',server:'qr.example.invalid',port:443,password:'qr-fixture-only'}
  ],subscriptions:[{id:'g0',name:'Daily',url:'https://feed.example.invalid/private-feed'}]};
  const data=require('node:zlib').gzipSync(JSON.stringify(file)).toString('base64url');
  const expires=Math.floor(Date.now()/1000)+300;
  const hash=require('node:crypto').createHash('sha256').update('BW1:'+expires+':'+data).digest('hex').slice(0,24);
  const packet={expires,data,hash};
  const scan=choice=>c.raw('/api/sync/receive',{packet,choice});
  const generate=password=>c.raw('/api/sync/generate',{scope:'all',password});
  assert.equal((await scan()).status,401);
  assert.equal((await generate(c.password)).status,401);
  const initial=await c.login();
  assert.equal((await generate('wrong')).status,401);
  assert.equal((await c.raw('/api/sync/receive',{packet:{...packet,hash:'broken'}})).status,400);
  const first=await scan();
  assert.equal(first.status,200,first.body);
  const stale=JSON.parse(first.body);
  assert.equal(stale.pairs,1);
  assert.equal(stale.groups,1);
  assert.equal(stale.nodes,2);
  assert.equal((await c.state()).nodes.length,0);
  await c.send({op:'save',prefs:{...initial.prefs,port:await unused(t)}});
  await c.send({op:'mode',mode:'global'});
  await c.send({op:'import',links:'socks5://127.0.0.1:17805#QR'});
  const before=await c.send({op:'start'});
  const revised=JSON.parse((await scan({revision:stale.revision,mode:'overwrite'})).body);
  assert.ok(revised.changed);
  assert.equal(revised.conflicts.length,1);
  assert.equal((await c.state()).nodes.length,1);
  const imported=await scan({revision:revised.revision,mode:'merge'});
  assert.equal(imported.status,200,imported.body);
  assert.equal(JSON.parse(imported.body).state,'done');
  const after=await c.state();
  assert.equal(after.nodes.length,3);
  assert.deepEqual(after.savedSync,{groups:1,pairs:1});
  for(const k of ['mode','rules','prefs','selected','startedAt','companies'])assert.deepEqual(after[k],before[k]);
  assert.doesNotMatch(JSON.stringify([after,revised,imported]),/qr-fixture-only|private-feed|deadbeef/);
  const send=await generate(c.password);
  assert.equal(send.status,200);
  assert.match(send.headers['cache-control'],/no-store/);
  const exported=JSON.parse(send.body);
  assert.equal(exported.nodes,3);
  assert.equal(exported.groups,1);
  assert.equal(exported.pairs,1);
  const out=JSON.parse(require('node:zlib').gunzipSync(Buffer.from(exported.packet.data,'base64url')));
  assert.equal(out.subscriptions[0].url,file.subscriptions[0].url);
  assert.equal(out.nodes.find(n=>n.type==='hysteria2').password,'qr-fixture-only');
  await c.send({op:'stop'});
  await c.stop();await c.launch();await c.login();
  assert.deepEqual((await c.state()).savedSync,after.savedSync);
  const cleared=await c.send({op:'forgetSync'});
  assert.equal(cleared.savedSync,undefined);
  assert.equal(cleared.nodes.length,3);
  assert.doesNotMatch(fs.readFileSync(path.join(c.dir,'profile.json'),'utf8'),/private-feed/);
});

test('handoff, previews and undo are revision-bound and preserve unrelated state',async t=>{
  const c=await client(t);
  const node={id:'portable',type:'socks',name:'Demo',server:'127.0.0.1',port:17805};
  const links=JSON.stringify({format:'bluewing-profiles-v1',nodes:[
    {...node,protocolFallbackId:'gone'},node,{...node,type:'unknown'}
  ],subscriptions:[{url:'https://private.invalid/feed'}]});
  const mode={op:'mode',mode:'global'};
  const examine=()=>c.raw('/api/transfer',{text:links});
  const preview=(revision,command=mode)=>c.raw('/api/preview',{command,revision});
  for(const result of [await examine(),await preview(''),await c.raw('/api/quality/start',{}),await c.raw('/api/lookup',{host:'www.baidu.com'})])
    assert.equal(result.status,401);
  const original=await c.login();
  const local=await c.raw('/api/lookup',{host:'www.baidu.com'});
  assert.equal(local.status,200,local.body);
  assert.equal(JSON.parse(local.body)['geosite-cn'],true);
  assert.equal((await c.raw('/api/lookup',{host:'https://test.example.org/private'})).status,400);
  const review=await examine();
  assert.equal(review.status,200,review.body);
  assert.deepEqual(JSON.parse(review.body),{revision:original.revision,added:1,duplicate:1,unsupported:1,subscriptions:1,pairs:1});
  assert.deepEqual((await c.state()).nodes,[]);
  const imported=await c.send({op:'import',links});
  assert.equal(imported.nodes.length,1);
  assert.equal(JSON.parse((await examine()).body).added,0);
  assert.equal((await preview(original.revision)).status,409);
  const view=await preview(imported.revision);
  assert.equal(view.status,200,view.body);
  const {before,after}=JSON.parse(view.body);
  assert.equal(before.mode,'rule');
  assert.equal(after.mode,'global');
  assert.deepEqual((await c.state()).publicPolicy,before);
  const applied=await c.send(mode);
  assert.ok(applied.undoId);
  const updated=await c.send({op:'rename',id:imported.selected,name:'Test B'});
  assert.equal(updated.undoId,applied.undoId);
  const undo={op:'undo',id:applied.undoId};
  assert.deepEqual(JSON.parse((await preview(updated.revision,undo)).body).after,before);
  const restored=await c.send(undo);
  assert.equal(restored.nodes[0].name,'Test B');
  assert.equal(restored.selected,imported.selected);
  assert.equal(restored.undoId,undefined);
  assert.equal(restored.mode,'rule');
  await c.send(undo,409);
  assert.ok(!fs.readFileSync(path.join(c.dir,'profile.json'),'utf8').includes('private.invalid'));
});

test('quality samples cannot change the live exit or cross a web session', {timeout:20000},async t=>{
  const c=await client(t),site=await websiteFixture(t);
  const original=await c.login();
  await c.send({op:'save',prefs:{...original.prefs,port:await unused(t),remoteDns:'1.1.1.1'}});
  await c.send({op:'import',links:'socks5://127.0.0.1:'+site.port+'#Quality'});
  const live=await c.send({op:'start'});
  const call=(op,input,headers)=>c.raw('/api/quality/'+op,input,headers);
  const other=JSON.parse((await c.raw('/api/login',{password:c.password})).body).token;
  const args={ids:[live.selected],kind:'download'};
  assert.equal((await call('start',{...args,kind:'invalid'})).status,400);
  const result=await call('start',args);
  assert.equal(result.status,200,result.body);
  const {id}=JSON.parse(result.body);
  for(const action of ['cancel','read'])
    assert.equal((await call(action,{id},{Authorization:'Bearer '+other})).status,400);
  let status;
  for(let i=0;i<120;i++){
    status=JSON.parse((await call('read',{id})).body);
    if(status.endedAt)break;
    await delay(50);
  }
  assert.ok(status.endedAt,JSON.stringify(status));
  assert.equal(status.rows[0].samples.length,2);
  assert.ok(status.rows[0].samples.every(s=>s.failure),'the fixture never terminates TLS');
  assert.ok(site.dns.includes('speed.cloudflare.com'));
  const after=await c.state();
  for(const key of ['startedAt','mode','selected','revision'])assert.equal(after[key],live[key]);
  assert.equal((await c.raw('/api/logout',{})).status,200);
  await c.login();
  assert.equal((await call('read',{id})).status,400);
  await c.send({op:'stop'});
});

test('real Linux core, route changes, persistence, collision recovery and stop', {timeout:55000}, async t => {
  const upstreamPort = await publicProxy(t);
  const occupied = await fixture(http.createServer((req,res) => res.end('local')),t);
  const c = await client(t);
  const initial = await c.login();
  const port = await unused(t);
  const prefs = {...initial.prefs, port};
  await c.send({op:'start'},400);
  await c.send({op:'save',prefs:{...prefs,port:c.port}},400);
  await c.send({op:'save',prefs});
  await c.send({op:'import',links:'not-a-node'},400);
  const links = 'http://test:example-secret@127.0.0.1:' + upstreamPort + '#Example';
  const data = await c.send({op:'import',links});
  assert.equal(data.nodes.length,1);
  assert.equal(data.nodes[0].id,data.selected);
  assert.equal(JSON.stringify(data).includes('example-secret'),false);
  assert.equal(fs.statSync(path.join(c.dir,'profile.json')).mode & 0o777,0o600);
  await c.send({op:'import',links},400);
  assert.equal((await c.raw('/api/command',{command:{op:'stop'},revision: initial.revision})).status,409);
  const active = await c.send({op:'start'});
  assert.ok(active.startedAt);
  assert.ok(active.serverTime >= active.startedAt);
  const local = 'http://127.0.0.1:' + occupied + '/status';
  const target = 'http://fixture.invalid/';
  assert.equal(await proxyGet(port,local),'local');
  assert.equal(await proxyGet(port,target),'routed');
  const readTraffic = async (suffix = '') => {
    const result = await c.raw('/api/traffic' + suffix);
    assert.equal(result.status,200);
    assert.equal(result.headers['cache-control'], 'no-store');
    return JSON.parse(result.body);
  };
  let traffic = await readTraffic();
  for (let i=0; i<40 && !traffic.samples.at(-1)?.[2]; i++) {
    await delay(100);
    traffic = await readTraffic();
  }
  assert.equal(traffic.startedAt, active.startedAt);
  assert.ok(traffic.samples.length >= 2, 'Missing core samples');
  assert.ok(traffic.samples.every(sample => sample.length === 3 && sample.every(Number.isSafeInteger)));
  const [last, up, down] = traffic.samples.at(-1);
  assert.ok(up > 0 && down >= 11, 'Should include short transfers between polls');
  assert.ok((await readTraffic('?since=' + last)).samples.every(([time]) => time > last));
  assert.equal((await c.raw('/api/traffic?since=invalid')).status,404);
  await c.send({op:'remove',id:data.selected},400);
  await c.send({op:'rule',pattern:'*.example.org',action:'proxy'});
  const rules = await c.send({op:'rule',pattern:'fixture.invalid',action:'block'});
  assert.notEqual(await proxyGet(port,target).catch(() => 'blocked'),'routed');
  await c.send({op:'deleteRule',id:rules.rules[0].id});
  assert.equal(await proxyGet(port,target),'routed');
  await c.send({op:'mode',mode:'direct'});
  await c.send({op:'save',prefs:{...prefs,port:occupied}},409);
  const restored = await c.state();
  assert.equal(restored.prefs.port,port);
  assert.ok(restored.startedAt);
  assert.equal(await proxyGet(port,local),'local');
  assert.equal((await c.raw('/api/logs')).body.includes('example-secret'),false);
  await c.send({op:'save',prefs:{...prefs,autoStart:true}});
  await c.stop();
  await assert.rejects(proxyGet(port,local));
  await c.launch();
  assert.equal((await c.raw('/api/state')).status,401);
  await c.login();
  for (let i=0;i<60 && !(await c.state()).startedAt;i++) await delay(100);
  assert.equal(await proxyGet(port,local),'local');
  await c.send({op:'stop'});
  assert.deepEqual(await readTraffic(),{startedAt:null,samples:[]});
  await assert.rejects(proxyGet(port,local));
});
