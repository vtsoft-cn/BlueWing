// Run after building the main process. No system proxy, node, or account needed.
const assert = require('node:assert/strict');
const net = require('node:net');
const { coreApiSecret } = require('../dist/main/security/CoreApiAuth.js');
const { NetworkCare } = require('../dist/main/core/NetworkCare.js');
const { readTasks } = require('../dist/main/core/TaskInspection.js');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { watchIndependentPools } = require('../dist/main/core/PoolRecovery.js');
const { SpeedTestRunner } = require('../dist/main/net/SpeedTestRunner.js');

const host = '127.0.0.1';
const target = '127.0.0.2';
async function freePort() {
  const server = net.createServer();
  server.listen(0, host);
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function until(condition, description, timeout = 5000) {
  const end = Date.now() + timeout;
  do {
    if (await condition()) return;
    await delay(100);
  } while (Date.now() < end);
  throw new Error('Timeout waiting for ' + description);
}

async function main() {
  const controller = await freePort();
  const inbound = await freePort();
  const testPort = await freePort();
  const secret = coreApiSecret();
  const config = {
    log: { level: 'error' },
    experimental: { clash_api: { external_controller: host + ':' + controller, secret } },
    inbounds: [{ type: 'mixed', tag: 'test-in', listen: host, listen_port: inbound }],
    outbounds: [1, 2].flatMap(n => [
      { type: 'direct', tag: 'rule-pool-' + n },
      { type: 'direct', tag: 'rule-fresh-' + n },
      { type: 'selector', tag: 'rule-path-' + n, interrupt_exist_connections: false,
        default: 'rule-pool-' + n, outbounds: ['rule-pool-' + n, 'rule-fresh-' + n] },
    ]),
    route: { find_process: true, final: 'rule-path-1' },
  };
  config.inbounds.push({ type: 'mixed', tag: 'speedtest-in', listen: host, listen_port: testPort });
  config.outbounds.push({ type: 'direct', tag: 'node-test' },
    { type: 'selector', tag: 'speedtest-selector', outbounds: ['node-test'] });
  config.outbounds.find(o => o.tag === 'rule-path-1').outbounds.push('node-test');
  const read = async endpoint => {
    const response = await fetch('http://' + host + ':' + controller + '/' + endpoint, {
      headers: { Authorization: 'Bearer ' + secret }, signal: AbortSignal.timeout(1500), redirect: 'error',
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const selected = async n => (await read('proxies/rule-path-' + n)).now;
  const sockets = [];
  const server = net.createServer(socket => {
    sockets.push(socket);
    socket.on('error', () => {});
    socket.on('data', bytes => { if (bytes.toString().endsWith('echo')) socket.write('ok'); });
  });
  const open = async () => {
    const socket = net.createConnection(inbound, host);
    sockets.push(socket);
    socket.setTimeout(75000, () => socket.destroy(new Error('Socket timed out')));
    socket.on('error', () => {});
    socket.write('CONNECT ' + target + ':443 HTTP/1.1\r\nHost: ' + target + ':443\r\n\r\n');
    const [head] = await once(socket, 'data', { signal: AbortSignal.timeout(4000) });
    assert.match(head.toString(), /^HTTP\/1\.[01] 200/);
    socket.write('hold');
    return socket;
  };
  const echo = async socket => {
    socket.write('echo');
    const [reply] = await once(socket, 'data', { signal: AbortSignal.timeout(2500) });
    assert.equal(reply.toString(), 'ok');
  };

  let child, stop, writer;
  const originalProbe = SpeedTestRunner.checkUpload;
  let checks = 0;
  SpeedTestRunner.checkUpload = async (id, port, test) => {
    if (id !== 'test' || port !== controller || test !== testPort) return 0;
    checks++;
    return 256 * 1024;
  };
  try {
    server.listen(443, target);
    await once(server, 'listening');
    child = spawn(path.join(__dirname, '../bin/sing-box.exe'), ['run', '-c', 'stdin'],
      { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
    child.stdin.end(JSON.stringify(config));
    await until(() => selected(1).then(x => x === 'rule-pool-1', () => false), 'test core');
    const details = [];
    const care = new NetworkCare({ now: Date.now, tasks:readTasks, proxy:async()=>{throw Error('unexpected Windows access');},
      publish() {}, detail:line=>details.push(line) });
    care.state('running');
    care.configured(config);
    const idle = await care.inspect();
    assert.ok(idle.available && idle.count === 0, 'idle core must not prompt for protection');
    const events = [];
    stop = watchIndependentPools(config, tag => events.push(tag));
    const first = await open();
    const second = await open();
    await until(async () => (await read('connections')).connections.filter(c =>
      c.chains.includes('rule-pool-1') && String(c.metadata.destinationPort) === '443' &&
      c.upload > 0 && c.download === 0).length === 2, 'two unanswered connections');
    const initialTasks = await readTasks(controller, new Map());
    assert.equal(initialTasks.length, 2);
    assert.ok(initialTasks.every(t => t.detail.includes('目标=' + target + ':443')));
    await care.recordingStarted();
    assert.equal(details.filter(line => line.startsWith('录制起点')).length, 2);
    console.log('PASS: idle controller and two active sockets before recording, application:', initialTasks[0].app);
    await until(() => events.length > 0, 'automatic switch', 14000);
    assert.deepEqual(events, ['rule-path-1']);
    assert.equal(await selected(1), 'rule-fresh-1');
    assert.equal(await selected(2), 'rule-pool-2');
    const third = await open();
    await until(async () => (await read('connections')).connections.some(c => c.chains.includes('rule-fresh-1')), 'new path');
    await Promise.all([first, second, third].map(echo));
    stop();
    stop = watchIndependentPools(config, tag => events.push(tag));
    await until(async () => await selected(1) === 'rule-pool-1', 'default after restart');
    await echo(third);
    console.log('PASS: local core switched only the stalled rule, kept old sockets alive and restored defaults');
    const slow = await open();
    await echo(slow);
    writer = setInterval(() => slow.write(Buffer.alloc(24 * 1024)), 1000);
    await until(async () => await selected(1) === 'node-test', 'measured upload fallback', 66000);
    clearInterval(writer);
    const observed = await care.inspect();
    assert.ok(observed.available && observed.count >= 1);
    assert.ok(details.some(line=>line.includes('规则=') && line.includes(target) && line.includes('rule-pool-1')));
    care.defer(['dns'],{when:'remind',ticket:observed.ticket});
    assert.equal(care.snapshot().pending.phase,'waiting');
    assert.equal(checks, 1);
    assert.equal(await selected(2), 'rule-pool-2');
    await echo(slow);
    const a = await open(), b = await open();
    await until(async () => await selected(1) === 'rule-fresh-1', 'unresponsive backup rollback', 15000);
    await Promise.all([slow, a, b].map(echo));
    assert.equal(checks, 1);
    await care.inspect();
    assert.equal(care.snapshot().pending.phase,'waiting');
    for (const sock of [first,second,third,slow]) sock.destroy();
    await until(async()=>{ await care.inspect(); return care.snapshot().pending.phase === 'ready'; }, 'original sockets to close');
    await Promise.all([a,b].map(echo));
    assert.ok(!care.snapshot().events.some(event=>event.kind==='applied'));
    console.log('PASS: live TCP protection tracked only original connections, left newer sockets and core alive');
    for (const sock of [a,b]) sock.destroy();
    await until(async () => (await readTasks(controller,new Map())).length === 0, 'all test sockets closed');
    const after = await care.inspect();
    assert.ok(after.available && after.count === 0);
    assert.equal(care.snapshot().pending.phase,'ready');
    console.log('PASS: slow upload switched only new connections, backup handshakes failed and primary recovered');
  } finally {
    clearInterval(writer);
    SpeedTestRunner.checkUpload = originalProbe;
    stop?.();
    for (const socket of sockets) socket.destroy();
    child?.kill();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
