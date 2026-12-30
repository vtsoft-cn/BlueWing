import { redactLogMessage } from '../main/security/DiagnosticRedaction';
import { troubleshooting } from '../utils/troubleshooting';
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { LogManager } from '../main/log/LogManager';
import { Database } from '../main/db/Database';
import { detectRegion } from '../utils/nodeRegion';
import { ProxyNode } from '../types';

const TEST_DB_DIR = path.resolve(__dirname, 'temp_db_ui_log_test');

// 先于 LogManager 初始化测试库:LogManager 的日志目录取自 Database,
// 若不先隔离,单例会回退到真实 %APPDATA%\BlueWingConnect 造成测试数据泄漏
Database.resetInstance();
Database.getInstance(TEST_DB_DIR);
process.on('exit', () => {
  Database.resetInstance();
  fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
});

function cleanTestDir(): void {
  Database.resetInstance();
  if (fs.existsSync(TEST_DB_DIR)) {
    fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
  }
  Database.getInstance(TEST_DB_DIR);
}

describe('LogManager System', () => {
  test('Records logs and strips ANSI escape codes', () => {
    const logger = LogManager.getInstance();
    const rawAnsi = '\u001b[32mINFO\u001b[0m[0000] router: rule matched [direct]';
    logger.addLog('info', rawAnsi, 'core');

    const logs = logger.getLogs();
    const last = logs[logs.length - 1];

    assert.ok(last, 'Log entry must exist');
    assert.equal(last.source, 'core');
    assert.equal(last.level, 'info');
    assert.equal(last.message, 'INFO[0000] router: rule matched [direct]');
    assert.ok(!last.message.includes('\u001b'), 'ANSI codes must be stripped');
  });

  test('Maintains log buffer and retrieves entries', () => {
    const logger = LogManager.getInstance();
    logger.addLog('warn', '测试警告信息', 'system');
    const logs = logger.getLogs();
    assert.ok(logs.some((l) => l.message === '测试警告信息' && l.source === 'system'));
  });
});

describe('Geographic Region Detection', () => {
  test('Accurately detects regions from node names and servers', () => {
    const hk = detectRegion('香港专线 01 | IPLC', 'hk.example.com');
    assert.equal(hk.id, 'hk');
    assert.equal(hk.flag, '🇭🇰');

    const jp = detectRegion('Japan Tokyo Premium', 'jp.example.com');
    assert.equal(jp.id, 'jp');
    assert.equal(jp.flag, '🇯🇵');

    const sg = detectRegion('新加坡 01 | 狮城', 'sg.example.com');
    assert.equal(sg.id, 'sg');
    assert.equal(sg.flag, '🇸🇬');

    const us = detectRegion('美国 硅谷 01 BGP', 'us.example.com');
    assert.equal(us.id, 'us');
    assert.equal(us.flag, '🇺🇸');

    const unknown = detectRegion('自定义节点', '192.168.1.1');
    assert.equal(unknown.id, 'other');
    assert.equal(detectRegion('Node 01', 'status.example.org').id, 'other');
    assert.equal(detectRegion('Australia 01').id, 'au');
    assert.equal(detectRegion('Russia').id, 'ru');
    assert.equal(detectRegion('东京', 'hk.example.org').id, 'jp');
    assert.equal(detectRegion('专线', 'de02.example.org').id, 'de');
  });
});

describe('ProxyNode Speed Metrics Persistence', () => {
  beforeEach(() => {
    cleanTestDir();
  });

  afterEach(() => {
    cleanTestDir();
  });

  test('Persists httpLatency and downloadSpeed fields in Database', () => {
    const db = Database.getInstance(TEST_DB_DIR);
    const testNode: ProxyNode = {
      id: 'node-speed-1',
      name: '高速节点 01',
      type: 'vless',
      server: 'speed.example.com',
      port: 443,
      groupId: 'default',
      ping: 45,
      httpLatency: 88,
      downloadSpeed: 100000000, // 100 Mbps = 12.5 MB/s
      lastTested: Date.now(),
    };

    db.saveNodes([testNode]);
    db.flush();

    const loadedNodes = db.getNodes();
    assert.equal(loadedNodes.length, 1);
    assert.equal(loadedNodes[0].ping, 45);
    assert.equal(loadedNodes[0].httpLatency, 88);
    assert.equal(loadedNodes[0].downloadSpeed, 100000000);
  });
});

test('correlates steps without exposing secrets to the UI or asynchronous files', async () => {
  const log = LogManager.getInstance();
  const trace = log.operation('导入');
  const p = trace.step('阶段一 https://fixtures.invalid/key-must-not-leak?secret=hidden-key');
  const q = trace.step('阶段二 username: sample-login otp=555666');
  const next = log.operation('导入').step('阶段三');
  assert.equal(p.attempt, q.attempt);
  assert.notEqual(p.attempt, next.attempt);
  assert.equal(q.step, 2);
  assert.ok(q.elapsedMs >= p.elapsedMs && q.deltaMs >= 0);
  log.addLog('error','<Auth><CSRF_RAND_CODE>xml-hidden</CSRF_RAND_CODE></Auth>', 'app');
  log.addLog('warn', 'Authorization: Bearer abc.fixture.secret', 'app');
  for (let i = 0; i < 180; i++) log.addLog('info', 'drain fixture ' + i, 'app');
  await log.drain();
  const text = fs.readFileSync(log.getLogFilePath(), 'utf8');
  for (const out of [text, JSON.stringify(log.getLogs())]) {
    assert.doesNotMatch(out, /key-must-not-leak|hidden-key|sample-login|555666|xml-hidden|abc\.fixture\.secret/);
    assert.match(out, /drain fixture 179/);
    assert.ok(out.includes(p.attempt));
  }
  for (let i = 0; i < 35; i++) log.addLog('debug', 'stale-line', 'net');
  await log.clearLogs();
  log.addLog('info', 'after-clear', 'system');
  await log.drain();
  const cleared = fs.readFileSync(log.getLogFilePath(), 'utf8');
  assert.match(cleared, /after-clear/);
  assert.doesNotMatch(cleared, /stale-line|drain fixture/);
  log.destroy();
});

test('gateway errors preserve original causes, status, destination and advice, omitting actual credentials', () => {
  const raw = 'Login failed: <?xml version="1.0"?><Auth><CSRF_RAND_CODE>12345678</CSRF_RAND_CODE><Message><![CDATA[Invalid username or password!]]></Message><ErrorCode>20004</ErrorCode><TwfID>session-hidden</TwfID></Auth>';
  const line = redactLogMessage(raw);
  assert.match(line,/ErrorCode=20004/);
  assert.match(line,/Invalid username or password!/);
  assert.doesNotMatch(line,/12345678|session-hidden/);
  assert.match(troubleshooting(line)!, /登录域/);
  const safe = redactLogMessage('connect https://agent:secret@vpn.example:44333/por/login_psw.csp?pwd=secret failed: x509: certificate signed by unknown authority');
  assert.match(safe,/vpn\.example:44333\/por\/login_psw\.csp/);
  assert.match(safe,/certificate signed by unknown authority/);
  assert.doesNotMatch(safe,/secret|agent:/);
  assert.match(troubleshooting(safe)!, /企业 CA/);
  assert.equal(troubleshooting('unknown service code 444555'),undefined);
});

test('tail reader batches bursts, handles expired positions, and isolates writes across a clear', async () => {
  const log = LogManager.getInstance();
  await log.clearLogs();
  const start = log.readAfter();
  assert.ok(start.reset);
  const cursor = start.entries.at(-1)!.id;
  assert.deepEqual(log.readAfter(cursor), { reset: false, entries: [] });
  for (let i=1; i<=220; i++) log.addLog('info', 'sample ' + i, 'core');
  const delta = log.readAfter(cursor);
  assert.equal(delta.reset, false);
  assert.equal(delta.entries.length, 220);
  assert.equal(delta.entries[0].message, 'sample 1');
  assert.equal(delta.entries.at(-1)?.message, 'sample 220');
  for (let i=221; i<=1220; i++) log.addLog('info', 'sample ' + i, 'core');
  const tail = log.readAfter(cursor);
  assert.equal(tail.reset, true);
  assert.equal(tail.entries.length, 1000);
  assert.equal(tail.entries[0].message, 'sample 221');
  const pausedIds = [delta.entries[0].id, delta.entries[219].id];
  assert.deepEqual(log.getLogs(pausedIds).map(e => e.message), ['sample 1', 'sample 220']);
  const emptying = log.clearLogs();
  assert.deepEqual(log.getLogs(pausedIds), []);
  log.addLog('info', 'during clear');
  await emptying;
  await log.drain();
  const recovered = log.readAfter(tail.entries.at(-1)?.id);
  assert.ok(recovered.reset);
  assert.equal(recovered.entries[0].message, 'during clear');
  const disk = await fs.promises.readFile(log.getLogFilePath(), 'utf8');
  assert.match(disk, /during clear/);
  assert.doesNotMatch(disk, /sample /);
});

test('rotation retains complete recent lines and does not race a clear', async () => {
  const log = LogManager.getInstance();
  await log.drain();
  const file = log.getLogFilePath();
  const prefix = 'discard-before-rotation\n' + 'last complete line\n'.repeat(560000);
  await fs.promises.writeFile(file, prefix);
  log.addLog('info', 'first after rollover');
  await log.drain();
  const saved = await fs.promises.readFile(file,'utf8');
  assert.match(saved,/^\[TRIMMED\].*\nlast complete line/);
  assert.match(saved,/first after rollover/);
  assert.doesNotMatch(saved,/discard-before-rotation/);
  assert.equal(fs.existsSync(file + '.rotating'), false);
  await fs.promises.writeFile(file, prefix);
  for(let i=0;i<30;i++) log.addLog('info','old data');
  await log.clearLogs();
  await log.drain();
  assert.doesNotMatch(await fs.promises.readFile(file,'utf8'),/old data|last complete line/);
});
