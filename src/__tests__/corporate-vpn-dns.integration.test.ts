import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { waitForCore } from './helpers/core-readiness';
import { Resolver } from 'node:dns/promises';
import { ConfigGenerator } from '../main/core/ConfigGenerator';
import { Database } from '../main/db/Database';
import { spawn } from 'node:child_process';
import { CorporatePolicy } from '../main/vpn/CorporatePolicy';
import { ProfileRepository } from '../main/vpn/ProfileRepository';
import { applyCorporateConfig } from '../main/vpn/CorporateConfig';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Windows reserves different port ranges for TCP and UDP. Ask the OS for
// an available port using the same protocol as the loopback test inbound.
async function freePort(transport: 'udp' | 'tcp') {
  const listener = transport === 'udp' ? dgram.createSocket('udp4') : net.createServer();
  const ready = once(listener, 'listening');
  if (listener instanceof net.Server) listener.listen(0, '127.0.0.1');
  else listener.bind(0, '127.0.0.1');
  await ready;
  const port = (listener.address() as net.AddressInfo).port;
  const closed = once(listener, 'close');
  listener.close();
  await closed;
  return port;
}

const query = Buffer.from([0xb1, 0x01, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 9, 108, 111, 99, 97, 108, 104, 111, 115, 116, 0, 0, 1, 0, 1]);

test('Wildcard Hosts answer the original question over UDP and dial via the mixed proxy', { timeout: 16000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-hosts-'));
  const peers = new Set<net.Socket>();
  let closing = false;
  let serverError: Error | undefined;
  const fixture = net.createServer(socket => {
    peers.add(socket);
    socket.once('close', () => peers.delete(socket));
    socket.on('error', (error: NodeJS.ErrnoException) => {
      // On Windows the proxy can reset an idle peer after receiving the reply.
      // Keep early resets and all other server errors attached to this test.
      if (error.code === 'ECONNRESET' && (closing || socket.writableEnded)) return;
      serverError ??= error;
    });
    socket.once('data', () => socket.end('mapped-on-loopback'));
  });
  let child: ReturnType<typeof spawn> | undefined;
  let client: net.Socket | undefined;
  t.after(async () => {
    closing = true;
    const closed = fixture.listening ? once(fixture, 'close') : undefined;
    if (closed) fixture.close();
    client?.destroy();
    for (const peer of peers) peer.destroy();
    if (child?.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'close');
      child.kill();
      await exit;
    }
    await closed;
    Database.resetInstance();
    fs.rmSync(dir, {recursive:true, force:true});
    assert.ifError(serverError);
  });
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const dst = (fixture.address() as net.AddressInfo).port;
  const port = await freePort('udp'), mixed = await freePort('tcp');
  const db = Database.getInstance(dir);
  const hosts = [
    ['*.test', '127.0.0.2'], ['*.dev.test', '127.0.0.1'], ['*.dev.test', 'fd00::6'],
    ['api.dev.test', '127.0.0.3'],
  ].map(([domain, ip], i) => ({ id: String(i), domain, ip, enabled: true }));
  const generated = ConfigGenerator.generate('', [], [], [], { ...db.getDns(), hosts }, db.getSettings());
  const config = {
    log: { level: 'debug' },
    inbounds: [
      { type: 'direct', tag: 'dns-in', network: 'udp', listen: '127.0.0.1', listen_port: port,
        override_address:'127.0.0.1', override_port:53 },
      { type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: mixed },
    ],
    outbounds: [{ type: 'direct', tag: 'direct' }],
    route: { final: 'direct', rules: [
      { inbound: ['dns-in'], action: 'hijack-dns' },
      ...generated.route.rules.filter((r: any) => r.domain_suffix?.includes('dev.test')),
      { action: 'reject' },
    ] },
    dns: {
      strategy: generated.dns.strategy,
      // As in production, keep distinct resolver tags. With only one
      // transport the direct dialer pins it and skips the DNS rule pipeline.
      servers: generated.dns.servers.map(({tag}: {tag:string}) =>
        ({ type:'udp', tag, server:'127.0.0.1', server_port:9 })),
      rules: [...generated.dns.rules.filter((r: any) => r.action === 'predefined'), { action: 'predefined', rcode: 'NXDOMAIN' }],
    },
  };
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify(config));
  child = spawn(path.resolve('bin/sing-box.exe'), ['run', '-c', file], {
    windowsHide: true, stdio: ['ignore','pipe','pipe'],
    env: {...process.env, ENABLE_DEPRECATED_MISSING_DOMAIN_RESOLVER:'true'},
  });
  let logs = '';
  child.stdout!.on('data', b => logs += b);
  child.stderr!.on('data', b => logs += b);
  await waitForCore(child, () => logs);
  const resolver = new Resolver({timeout:1500, tries:1});
  resolver.setServers(['127.0.0.1:' + port]);
  assert.deepEqual(await resolver.resolve4('dev.test'), ['127.0.0.1']);
  assert.deepEqual(await resolver.resolve4('a.B.dev.test'), ['127.0.0.1']);
  assert.deepEqual(await resolver.resolve6('a.b.dev.test'), ['fd00::6']);
  assert.deepEqual(await resolver.resolve4('api.dev.test'), ['127.0.0.3']);
  assert.deepEqual(await resolver.resolve4('notdev.test'), ['127.0.0.2']);
  await assert.rejects(resolver.resolve4('notatest'), {code:'ENOTFOUND'});
  await assert.rejects(resolver.resolve6('api.dev.test'), {code:'ENODATA'});
  client = net.createConnection(mixed, '127.0.0.1');
  client.setTimeout(3000, () => client?.destroy());
  const address = 'files.dev.test:' + dst;
  client.write(`CONNECT ${address} HTTP/1.1\r\nHost: ${address}\r\n\r\n`);
  let response = '';
  client.on('data', chunk => {
    const tunnelOpen = response.includes('\r\n\r\n');
    response += chunk;
    if (!tunnelOpen && response.includes('\r\n\r\n')) client!.write('test');
  });
  await once(client, 'close');
  assert.match(response, /mapped-on-loopback/, logs);
});

test('TUN passes the original aTrust hostname to SOCKS without querying a DNS server', { timeout: 20000 }, async t => {
  const hostname = 'office.corp.example';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gateway-dns-'));
  const sockets = new Set<net.Socket>();
  const udp = dgram.createSocket('udp4');
  let child: ReturnType<typeof spawn> | undefined;
  let logs = '';
  let gotHost: (host: string) => void = () => {};
  const requestedHost = new Promise<string>(resolve => { gotHost = resolve; });
  const backend = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let data = Buffer.alloc(0), stage = 0;
    socket.on('data', incoming => {
      data = Buffer.concat([data, incoming]);
      if (stage === 0 && data.length >= 2 + data[1]) {
        data = data.subarray(2 + data[1]);
        socket.write(Buffer.from([5, 2]));
        stage = 1;
      }
      if (stage === 1 && data.length >= 3 + data[1]) {
        const length = 3 + data[1] + data[2 + data[1]];
        if (data.length < length) return;
        data = data.subarray(length);
        socket.write(Buffer.from([1, 0]));
        stage = 2;
      }
      if (stage === 2 && data.length >= 5 && data[3] === 3 && data.length >= 7 + data[4]) {
        gotHost(data.subarray(5, 5 + data[4]).toString());
        stage = 3;
        socket.end(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 1]));
      }
    });
  });
  t.after(async () => {
    udp.close();
    for (const socket of sockets) socket.destroy();
    if (child?.exitCode === null) { const done = new Promise(resolve => child!.once('exit', resolve)); child.kill(); await done; }
    await new Promise<void>(resolve => backend.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise<void>(resolve => backend.listen(0, '127.0.0.1', resolve));
  const dnsInbound = await freePort('udp'), mixedPort = await freePort('tcp');
  const repo = new ProfileRepository(dir);
  const profile = { ...repo.save({ id: 'office', name: 'office', protocol: 'atrust',
    gateway: { host: 'gateway.example', port: 443 }, username: 'fixture' }),
    socksPort: (backend.address() as net.AddressInfo).port };
  const policy = new CorporatePolicy(dir);
  policy.update(profile.id, { targets: [{ domains: [hostname], cidrs: [], network: 'tcp', ports: ['443'], gatewayResolves: true }], hosts: {}, dnsServers: [] }, [profile]);
  policy.setProbe(profile.id, 'fixture', [profile]);
  const empty = path.join(dir, 'empty.json');
  fs.writeFileSync(empty, JSON.stringify({ version: 3, rules: [] }));
  const config: any = {
    inbounds: [{ type: 'tun', tag: 'tun-in' }, { type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: mixedPort }],
    outbounds: [{ type: 'direct', tag: 'direct' }],
    route: { final: 'direct', default_domain_resolver: 'direct-dns', rules: [{ port: [53], action: 'hijack-dns' }],
      rule_set: ['geosite-cn', 'geoip-cn'].map(tag => ({ type: 'local', tag, format: 'source', path: empty.replace(/\\/g, '/') })) },
    dns: { servers: [{ type: 'udp', tag: 'direct-dns', server: '127.0.0.1', server_port: 9 }], rules: [] },
  };
  applyCorporateConfig(config, policy.runtime());
  // Exercise TUN's routing and DNS rules without installing an adapter in the fixture.
  config.inbounds[0] = { type: 'direct', tag: 'tun-in', listen: '127.0.0.1', listen_port: dnsInbound,
    network: 'udp', override_address: '127.0.0.1', override_port: 53 };
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify(config));
  child = spawn(path.resolve('bin/sing-box.exe'), ['run', '-c', file], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout!.on('data', data => logs += data);
  child.stderr!.on('data', data => logs += data);
  await waitForCore(child, () => logs);
  const question = Buffer.concat([query.subarray(0, 12), ...hostname.split('.').map(label => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])), Buffer.from([0, 0, 1, 0, 1])]);
  const lookup = new Promise<Buffer>(resolve => udp.once('message', resolve));
  udp.send(question, dnsInbound, '127.0.0.1');
  const answer = await Promise.race([lookup, sleep(2000).then(() => Buffer.alloc(0))]);
  assert.ok(answer.length > 16, logs);
  assert.equal(answer.readUInt16BE(6), 1, logs);
  const address = Array.from(answer.subarray(-4)).join('.');
  assert.match(address, /^198\.(18|19)\./);
  const socket = net.createConnection(mixedPort, '127.0.0.1');
  sockets.add(socket);
  socket.on('error', () => {});
  socket.once('connect', () => socket.write(`CONNECT ${address}:443 HTTP/1.1\r\nHost: ${address}:443\r\n\r\n`));
  assert.equal(await Promise.race([requestedHost, sleep(2000)]), hostname, logs);
});

test('Company DNS uses the same priority, authorization and disconnect rules on real sing-box', { timeout: 90000 }, async t => {
  for (const scenario of [
    { name: 'UDP port restriction', transport: 'udp', allow: false, state: 'active', expected: '' },
    { name: 'UDP allowed owner', transport: 'udp', allow: true, state: 'active', expected: 'alpha' },
    { name: 'UDP failed owner retains guard', transport: 'udp', allow: false, state: 'failed', expected: '' },
    { name: 'UDP explicit disconnect releases owner', transport: 'udp', allow: false, state: 'stopped', expected: 'beta' },
    { name: 'UDP user block precedes company routing', transport: 'udp', allow: true, state: 'active', expected: '', blocked: true },
    { name: 'TCP port restriction', transport: 'tcp', allow: false, state: 'active', expected: '' },
    { name: 'TCP allowed owner', transport: 'tcp', allow: true, state: 'active', expected: 'alpha' },
    { name: 'TCP explicit disconnect releases owner', transport: 'tcp', allow: false, state: 'stopped', expected: 'beta' },
  ] as const) await t.test(scenario.name, async sub => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-dns-priority-'));
    const udp = { alpha: dgram.createSocket('udp4'), beta: dgram.createSocket('udp4') }, client = dgram.createSocket('udp4');
    const sockets = new Set<net.Socket>(), servers: net.Server[] = [];
    const packets: string[] = [], attempts: string[] = [];
    let child: ReturnType<typeof spawn> | undefined, logs = '';
    sub.after(async () => {
      if (child && child.exitCode === null) { const exited = new Promise(r => child!.once('exit', r)); child.kill(); await exited; }
      for (const socket of sockets) socket.destroy();
      for (const server of servers) await new Promise<void>(r => server.close(() => r()));
      udp.alpha.close(); udp.beta.close(); client.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const repo = new ProfileRepository(dir), policy = new CorporatePolicy(dir);
    const loopbackInterface = Object.entries(os.networkInterfaces()).find(([, a]) => a?.some(i => i.internal && i.family === 'IPv4'))?.[0];
    const ports: Record<string, number> = {};
    for (const id of ['alpha', 'beta'] as const) {
      await new Promise<void>(r => udp[id].bind(0, '127.0.0.1', r));
      udp[id].on('message', () => packets.push(id));
      const socks = net.createServer(socket => {
        sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
        let buffer = Buffer.alloc(0), stage = 0;
        socket.on('data', data => {
          buffer = Buffer.concat([buffer, data]);
          if (stage === 0 && buffer.length >= 2 + buffer[1]) { buffer = buffer.subarray(2 + buffer[1]); socket.write(Buffer.from([5, 2])); stage = 1; }
          if (stage === 1 && buffer.length >= 3 + buffer[1]) {
            const n = 3 + buffer[1] + buffer[2 + buffer[1]]; if (buffer.length < n) return;
            buffer = buffer.subarray(n); socket.write(Buffer.from([1, 0])); stage = 2;
          }
          if (stage === 2 && buffer.length >= 10) {
            assert.equal(buffer[3], 1);
            assert.equal([...buffer.subarray(4, 8)].join('.'), '10.99.0.53');
            assert.equal(buffer.readUInt16BE(8), 53);
            attempts.push(id); stage = 3;
            socket.end(Buffer.concat([Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 1]), Buffer.from(id)]));
          }
        });
      }); servers.push(socks);
      await new Promise<void>(r => socks.listen(0, '127.0.0.1', r));
      ports[id] = (socks.address() as net.AddressInfo).port;
      repo.save({ id, name: id, protocol: 'softether', gateway: { host: id + '.example.com', port: 5555 }, loginDomain: 'VPN', username: 'fixture', tls: { trustMode: 'strict' }, routingPriority: id === 'alpha' ? 100 : 200, hosts: {}, targets: [{ domains: [], cidrs: ['10.99.0.53/32'], ...(id === 'alpha' ? { network: scenario.allow ? scenario.transport : 'tcp', ports: [scenario.allow ? '53' : '22'] } : {}) }] });
    }
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'vpn-profiles.json'), 'utf8'));
    for (const p of stored.profiles) p.socksPort = ports[p.id];
    fs.writeFileSync(path.join(dir, 'vpn-profiles.json'), JSON.stringify(stored)); repo.reload();
    for (const id of ['alpha', 'beta'] as const) {
      policy.prepare(repo.list());
      policy.setPacketEndpoint(id, { port: (udp[id].address() as net.AddressInfo).port, publicKey: Buffer.alloc(32, 7).toString('base64'), loopbackInterface }, repo.list());
      policy.begin(id, repo.list()); policy.setProbe(id, 'fixture-probe', repo.list());
    }
    if (scenario.state !== 'active') policy.deactivate(repo.list(), scenario.state === 'failed', 'alpha');
    const port = await freePort(scenario.transport);
    const empty = path.join(dir, 'empty.json'); fs.writeFileSync(empty, JSON.stringify({ version: 3, rules: [] }));
    const config: any = {
      log: { level: 'info' },
      inbounds: [{ type: 'direct', tag: 'audit-in', listen: '127.0.0.1', listen_port: port, network: scenario.transport, override_address: '10.99.0.53', override_port: 53 }],
      outbounds: [{ type: 'direct', tag: 'direct' }],
      route: { final: 'direct', default_domain_resolver: 'direct-dns', rules: [{ network: ['tcp', 'udp'], port: [53], action: 'hijack-dns' }, ...('blocked' in scenario && scenario.blocked ? [{ ip_cidr: ['10.99.0.53/32'], action: 'reject' }] : [])], rule_set: ['geosite-cn', 'geoip-cn'].map(tag => ({ type: 'local', tag, format: 'source', path: empty.replace(/\\/g, '/') })) },
      dns: { servers: [{ type: 'udp', tag: 'direct-dns', server: '127.0.0.1', server_port: 9 }], rules: [] },
    };
    applyCorporateConfig(config, policy.runtime());
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
    child = spawn(path.resolve('bin/sing-box.exe'), ['run', '-c', path.join(dir, 'config.json')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.on('data', b => logs += b); child.stderr!.on('data', b => logs += b);
    await waitForCore(child, () => logs);
    assert.deepEqual(packets, [], 'No business packet should precede the test request');
    if (scenario.transport === 'udp') {
      client.send(query, port, '127.0.0.1'); await sleep(350);
      assert.deepEqual(packets, scenario.expected ? [scenario.expected] : [], logs);
      assert.deepEqual(attempts, []);
    } else {
      const socket = net.createConnection(port, '127.0.0.1'); sockets.add(socket); socket.on('error', () => {});
      let response = '';
      socket.on('data', b => response += b);
      socket.on('connect', () => { const size = Buffer.alloc(2); size.writeUInt16BE(query.length); socket.write(Buffer.concat([size, query])); });
      await Promise.race([new Promise(r => socket.once('close', r)), sleep(1500)]);
      socket.destroy();
      assert.deepEqual(attempts, scenario.expected ? [scenario.expected] : [], logs);
      assert.equal(response, scenario.expected, logs);
      assert.deepEqual(packets, []);
    }
  });
});
