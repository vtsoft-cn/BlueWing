import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { SpeedTestRunner } from '../main/net/SpeedTestRunner';
import { TcpPing } from '../main/net/TcpPing';
import type { DownloadResult, LatencyResult, ProxyNode } from '../types';
import { measureNode, measureNodes, quickLatency, speedPatch, speedVerdict, supportsTcpPing, type NodeSample } from '../utils/nodeSpeed';

const tcp: ProxyNode = { id: 'tcp', type: 'vless', server: 'sample.invalid', port: 443, groupId: '', name: 'A' };
const udp: ProxyNode = { ...tcp, id: 'udp', type: 'hysteria2' };
function fixture(latency: LatencyResult = { latency: 93, via: 'proxy-probe' }, download: DownloadResult = 1000) {
  const calls: string[] = [];
  return {
    calls,
    nodes: {
      ping: async () => { calls.push('tcp'); return { time: 25 }; },
      batchPing: async (items: { id: string }[]) => new Map(items.map(({ id }) => {
        calls.push('ping:' + id);
        return [id, { time: 35 }];
      })),
    },
    speedTest: {
      testLatency: async () => { calls.push('http'); return latency; },
      testDownload: async () => { calls.push('download'); return download; },
      cancel: async (id: string) => { calls.push('cancel:' + id); },
    },
  };
}

describe('Node measurements describe only the selected test', () => {
  test('each stage sees an immutable point in the measurement, without future results', async () => {
    const seen: unknown[] = [];
    await measureNode(fixture(), tcp, 'full', new AbortController().signal,
      (stage, sample) => seen.push([stage, sample]));
    assert.deepEqual(seen, [['ping', {}], ['latency', { ping: 25 }], ['download', { ping: 25, httpLatency: 93 }]]);
    seen.length = 0;
    await measureNode(fixture(), udp, 'full', new AbortController().signal,
      (stage, sample) => seen.push([stage, sample]));
    assert.deepEqual(seen, [['latency', {}], ['download', { httpLatency: 93 }]]);
  });
  test('a listening TCP port cannot mask two failed proxy checks', async () => {
    const api = fixture({ latency: -1, via: 'proxy-probe', reason: 'TLS 握手失败' }, 0);
    const result = (await measureNode(api, tcp, 'full', new AbortController().signal))!;
    assert.equal(result.httpError, 'TLS 握手失败');
    assert.equal(speedVerdict('full', result).state, 'failed');
    assert.deepEqual(speedPatch(result, 10), { lastTested: 10, ping: 25, httpLatency: -1, downloadSpeed: -1 });
    assert.equal(speedVerdict('ping', result).text, 'TCP 可达');
    assert.equal(speedVerdict('latency', result).state, 'failed');
    assert.equal(speedVerdict('download', result).state, 'failed');
    assert.equal(speedVerdict('full', { ...result, httpLatency: 10 }).state, 'partial');
    assert.equal(speedVerdict('full', { ...result, downloadSpeed: 10 }).state, 'partial');
  });

  test('HTTP and download never depend on TCP or reuse old metrics', async () => {
    const api = fixture();
    api.nodes.ping = async () => ({ time: -1 });
    const signal = new AbortController().signal;
    const sample = (await measureNode(api, { ...tcp, ping: 33 }, 'full', signal))!;
    assert.equal(speedVerdict('full', sample).state, 'ok');
    assert.deepEqual(api.calls, ['http', 'download']);
    const latency = (await measureNode(api, tcp, 'latency', signal))!;
    assert.deepEqual(speedPatch(latency, 21), { httpLatency: 93, lastTested: 21 });
    const download = (await measureNode(api, tcp, 'download', signal))!;
    assert.deepEqual(speedPatch(download, 22), { downloadSpeed: 1000, lastTested: 22 });
  });

  test('TCP fallback and direct requests are never stored as HTTP samples', async () => {
    for (const via of ['direct', 'proxy-port', 'unavailable'] as const) {
      const sample = (await measureNode(fixture({ latency: 5, via }), tcp, 'latency', new AbortController().signal))!;
      assert.equal(speedVerdict('latency', sample).state, 'skip');
      assert.equal(speedPatch(sample), undefined);
    }
  });

  test('changed or not yet loaded settings cannot replace a known HTTP or download speed', async () => {
    const unavailable = '节点尚未载入';
    const api = fixture({ latency: -1, via: 'unavailable', reason: unavailable }, { unavailable });
    const sample = (await measureNode(api, udp, 'full', new AbortController().signal))!;
    assert.equal(sample.httpError, unavailable);
    assert.equal(sample.downloadSkipped, unavailable);
    assert.equal(speedVerdict('full', sample).state, 'skip');
    assert.equal(speedVerdict('download', sample).state, 'skip');
    assert.equal(speedPatch(sample), undefined);
  });

  test('UDP-only nodes skip TCP checks, still test the actual proxy', async () => {
    for (const type of ['tuic', 'hysteria2', 'hysteria', 'wireguard'] as const) {
      assert.equal(supportsTcpPing({ ...udp, type }), false);
    }
    const api = fixture();
    assert.equal(quickLatency({ ...udp, ping: 25, httpLatency: 93 }), 93);
    const sample = (await measureNode(api, udp, 'full', new AbortController().signal))!;
    assert.deepEqual(api.calls, ['http', 'download']);
    assert.equal(speedVerdict('full', sample).state, 'ok');
    assert.deepEqual(speedPatch(sample, 31), { lastTested: 31, httpLatency: 93, downloadSpeed: 1000 });
  });

  test('batch HTTP probes are bounded and stop leaves completed results alone', async () => {
    const api = fixture(), controller = new AbortController();
    const targets = Array.from({ length: 12 }, (_, n) => ({ ...tcp, id: String(n) }));
    const pending: (() => void)[] = [];
    const done: string[] = [];
    api.speedTest.testLatency = () => new Promise(resolve => pending.push(() =>
      resolve({ latency: 70, via: 'proxy-probe' })));
    const job = measureNodes(api, targets, 'latency', controller.signal, () => {}, rows => {
      done.push(...rows.map(r => r.node.id));
    });
    assert.equal(pending.length, 4);
    pending.shift()!();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(done, ['0']);
    assert.equal(pending.length, 4);
    controller.abort();
    pending.forEach(finish => finish());
    await job;
    assert.deepEqual(done, ['0']);
    assert.deepEqual(api.calls, ['cancel:1', 'cancel:2', 'cancel:3', 'cancel:4']);
    assert.equal(quickLatency({ ...tcp, ping: 25, httpLatency: -1 }), -1);
    assert.equal(quickLatency({ ...tcp, ping: 25, httpLatency: 81 }), 81);
    assert.equal(quickLatency({ ...tcp, ping: 25, httpLatency: 81 }, false), 25);
  });

  test('only completed targets are eligible for writes and stop cancels one node only', async () => {
    const api = fixture(), results: NodeSample[] = [];
    const controller = new AbortController();
    const collect = (rows: NodeSample[]) => results.push(...rows);
    await measureNodes(api, [udp, tcp], 'ping', controller.signal, () => {}, collect);
    assert.deepEqual(api.calls, ['ping:tcp']);
    assert.deepEqual(results.filter(row => speedPatch(row)).map(r => r.node.id), ['tcp']);
    results.length = 0;
    api.calls.length = 0;
    api.speedTest.testLatency = async () => {
      controller.abort();
      return { latency: 20, via: 'proxy-probe' };
    };
    await measureNodes(api, [tcp, udp], 'full', controller.signal, () => {}, collect);
    assert.deepEqual(api.calls, ['tcp', 'cancel:tcp']);
    assert.deepEqual(results, []);
  });
});

test('the delay probe distinguishes a failed outbound from an unreachable controller', async t => {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url!, 'http://127.0.0.1');
    seen.push(pathname);
    res.setHeader('Connection', 'close');
    if (pathname === '/proxies/node-a/delay') res.end(JSON.stringify({ delay: 42 }));
    else res.writeHead(503).end(JSON.stringify({ message: 'TLS handshake failed' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { if (server.listening) server.close(); });
  const { port } = server.address() as AddressInfo;
  const latency = (id: string) => SpeedTestRunner.testLatency('http://fixture.invalid', 1000, undefined, id, port);
  assert.deepEqual(await latency('a'), { latency: 42, via: 'proxy-probe' });
  const failed = await latency('b');
  assert.equal(failed.via, 'proxy-probe');
  assert.equal(failed.latency, -1);
  assert.match(failed.reason!, /TLS/);
  assert.deepEqual(seen, ['/proxies/node-a/delay', '/proxies/node-b/delay']);
  await new Promise<void>(resolve => server.close(() => resolve()));
  const offline = await latency('a');
  assert.equal(offline.via, 'unavailable');
  assert.equal(offline.latency, -1);
});

test('a local proxy error never retries the requested URL directly', async t => {
  let directHits = 0;
  const direct = http.createServer((_req, res) => { ++directHits; res.writeHead(204).end(); });
  const proxy = http.createServer((req, res) => {
    if (req.url?.endsWith('/reset')) req.socket.destroy();
    else res.writeHead(502).end('Unable to reach destination');
  });
  for (const server of [direct, proxy]) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
  }
  const base = 'http://127.0.0.1:' + (direct.address() as AddressInfo).port;
  for (const path of ['/error', '/reset']) {
    const result = await SpeedTestRunner.testLatency(base + path, 500, (proxy.address() as AddressInfo).port);
    assert.equal(result.via, 'proxy-port');
    assert.equal(result.latency, -1);
  }
  assert.equal(directHits, 0);
  const local = await SpeedTestRunner.testLatency(base, 500);
  assert.ok(local.latency >= 1 && local.via === 'direct');
  assert.equal(directHits, 1);
});

test('loopback downloads require real, complete test data or an intentional sampling cutoff', async t => {
  const data = Buffer.alloc(4096, 65);
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') return res.writeHead(302, { Location: '/200' }).end();
    if (req.url === '/interrupt') {
      res.writeHead(200, { 'Content-Length': data.length * 2 });
      res.write(data, () => res.destroy());
      return;
    }
    if (req.url === '/slow') {
      res.writeHead(200);
      res.write(data);
      return;
    }
    if (req.url === '/login') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(data);
    res.writeHead(Number(req.url!.slice(1)), { 'Content-Type': 'application/octet-stream' }).end(data);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as AddressInfo;
  const url = 'http://127.0.0.1:' + port + '/';
  const ping = await TcpPing.ping('127.0.0.1', port);
  assert.ok(ping.time >= 1);
  for (const path of ['200', 'redirect', 'slow']) assert.ok(await SpeedTestRunner.testDownload(url + path, .15) > 0, path);
  for (const path of ['403', '503', 'login', 'interrupt', '204']) {
    assert.equal(await SpeedTestRunner.testDownload(url + path, 1), 0, path);
  }
  assert.equal(await SpeedTestRunner.testDownload(url + '200', 1, undefined, 'missing-proxy'), 0);
});
