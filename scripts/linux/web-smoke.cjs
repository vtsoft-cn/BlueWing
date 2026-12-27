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
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ status:res.statusCode, body, headers:res.headers }));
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
  assert.match((await c.raw(asset)).headers['cache-control'], /immutable/);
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
  await c.login();
  await c.send({op:'import', links:[
    'http://127.0.0.1:17805#Tokyo',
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
