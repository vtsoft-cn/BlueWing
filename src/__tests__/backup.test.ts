import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { BackupService } from '../main/db/backup/BackupService';
import { WindowsBackupCodec } from '../main/db/backup/WindowsBackupCodec';
import { BackupValidator } from '../main/db/backup/BackupValidator';
import { BackupPreview } from '../main/db/backup/BackupPreview';
import { BackupTransaction } from '../main/db/backup/BackupTransaction';
import { planNodeMerge } from '../main/db/backup/NodeImport';
import { protocolPairs } from '../main/core/ProtocolPair';
import { ConfigGenerator } from '../main/core/ConfigGenerator';
import { Database } from '../main/db/Database';
import { ProxyNode, RouteRule, AppSettings } from '../types';

// 隔离:全部用例运行在临时目录数据库上,避免读写用户真实数据
const TEST_DB_DIR = path.resolve(__dirname, 'temp_db_backup_test');
Database.resetInstance();
Database.getInstance(TEST_DB_DIR);
process.on('exit', () => {
  fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
});

test('Windows backups carry the current application version and only schema v3 can be restored', () => {
  const db = Database.getInstance();
  const json = WindowsBackupCodec.encode([], [], [], [], db.getDns(), db.getSettings());
  const decoded = WindowsBackupCodec.decode(json);
  assert.equal(decoded.app_version, require('../../package.json').version);
  assert.equal(decoded.schema_version, 3);
  assert.equal(BackupValidator.detectFormat(json).format, 'bluewing_windows');
  assert.equal(BackupService.parseRawContent(Buffer.from(json)).format, 'bluewing_windows');
  assert.equal(BackupService.parseRawContent('{"outbounds":[]}').format, 'singbox_config');
});

test('unsupported Windows versions cannot enter through preview, links or quick import', () => {
  const db = Database.getInstance();
  const before = db.getNodes();
  for (const schema_version of [undefined, 1, 2, '3', 4]) {
    const raw = JSON.stringify({ schema_version, nodes: [{ id: 'old', name: 'old', type:'socks', server:'invalid.example', port:80 }] });
    assert.equal(BackupValidator.detectFormat(raw).format, 'unknown');
    assert.throws(() => WindowsBackupCodec.decode(raw), /版本/);
    assert.throws(() => BackupService.parseRawContent(raw), /版本/);
    assert.equal(BackupService.quickImport(raw).state, 'error');
  }
  assert.deepEqual(db.getNodes(), before);
});

test('current Android and desktop transfer files import just nodes and subscriptions', () => {
  const nodes = [{ id: 'n', type:'vless', name:'办公', server:'proxy.example', port:443, groupId:'sub', tls:true, transport:'tcp' }];
  const subscriptions = [{id:'sub',name:'示例',url:'https://example.com/sub'}];
  const content = JSON.stringify({format:'bluewing-profiles-v1', nodes, subscriptions,
    corporateVpn: [{id:'private'}], settings: {allowLan:true}, routing: {rules:[{id:'unsafe'}]}});
  assert.deepEqual(BackupService.parseRawContent(content), {format:'bluewing_profiles', nodes, subscriptions});
  assert.equal(BackupValidator.detectFormat(Buffer.from(content)).format, 'bluewing_profiles');
});

test('a device-local Android file or an invalid transfer is never treated as a desktop backup', () => {
  for (const data of [
    {format:'bluewing-android-v1',content:'fixture'}, {format:'bluewing-profiles-v1',nodes:'not-an-array'},
    {format:'bluewing-profiles-v1',nodes:[],subscriptions:[]}, {version:1,profiles:['abcd'],groups:['efgh']},
    {schema_version:3,nodes:'wrong-type'}, {schema_version:3},
  ]) assert.throws(() => BackupService.parseRawContent(JSON.stringify(data)));
});

test('Partial category export and unselected category protection', () => {
  const testNodes: ProxyNode[] = [
    { id: '1', name: 'N1', type: 'vless', server: '1.1.1.1', port: 443, groupId: 'default' },
  ];
  const testRules: RouteRule[] = [{ id: '1', name: 'R1', enabled: true, outbound: 'direct' }];
  const testSettings: AppSettings = Database.getInstance().getSettings();

  // Export only rules
  const rulesOnlyJson = WindowsBackupCodec.encode(testNodes, [], testRules, [], Database.getInstance().getDns(), testSettings, {
    profiles: false,
    rules: true,
    settings: false,
  });
  const parsed = JSON.parse(rulesOnlyJson);
  assert.strictEqual(parsed.nodes, undefined);
  assert.strictEqual(parsed.subscriptions, undefined);
  assert.ok(parsed.routing.rules.length === 1);
  assert.strictEqual(parsed.settings, undefined);
});

test('Dry run preview computes adds, updates, and unparseable counts correctly', () => {
  const current = {
    nodes: [{ id: '1', name: 'Node A', type: 'vless' as const, server: '1.1.1.1', port: 443, groupId: 'default' }],
    subscriptions: [],
    rules: [],
    appRules: [],
    settings: Database.getInstance().getSettings(),
  };

  const incoming = {
    format: 'bluewing_windows' as const,
    nodes: [
      { id: '2', name: 'Node A', type: 'vless' as const, server: '1.1.1.1', port: 443, groupId: 'default' }, // match -> update
      { id: '3', name: 'Node B', type: 'trojan' as const, server: '2.2.2.2', port: 443, groupId: 'default' }, // new -> add
    ],
    subscriptions: [],
    rules: [],
    appRules: [],
    unparseableCount: 1,
  };

  const preview = BackupPreview.generatePreview(incoming, current, { profiles: true });
  assert.strictEqual(preview.counts.nodes.total, 2);
  assert.strictEqual(preview.counts.nodes.update, 1);
  assert.strictEqual(preview.counts.nodes.add, 1);
  assert.strictEqual(preview.counts.unparseable, 1);
});

test('Anti-wipe protection: prevents emptying existing nodes on empty import', () => {
  const db = Database.getInstance();
  const originalNodes = [
    { id: 'keep-1', name: 'Must Keep Node', type: 'vless' as const, server: '1.2.3.4', port: 443, groupId: 'default' },
  ];
  db.saveNodes(originalNodes);

  // Attempt to import empty nodes
  BackupTransaction.execute(
    {
      nodes: [],
      subscriptions: [],
    },
    { profiles: true, rules: false, settings: false },
    'replace'
  );

  // Existing node must NOT be wiped
  const afterNodes = db.getNodes();
  assert.ok(afterNodes.length > 0);
  assert.strictEqual(afterNodes[0].name, 'Must Keep Node');
});

test('Windows encrypted migration keeps local IDs and restores the same transport pair after a restart', () => {
  const db = Database.getInstance();
  const tcp: ProxyNode = { id: 'tcp', type: 'vless', server: 'gateway.example', groupId: 'default',
    port: 443, name: 'primary', uuid: 'd58a5332-7bbb-44d1-ad60-f4dd248d60b4', tls: true, protocolFallbackId: 'udp' };
  const udp: ProxyNode = { id: 'udp', type: 'hysteria2', server: tcp.server, groupId: 'default',
    port: 443, name: 'fallback', password: 'example-password', tls: true };
  const categories = { profiles: true, rules: true, settings: false };
  const passphrase = 'fixture-import-passphrase';
  const file = WindowsBackupCodec.encode([tcp, udp], [], [
    { id: 'rule-import', name: 'import', enabled: true, outbound: tcp.id, uploadFallbackId: udp.id },
  ], [], db.getDns(), db.getSettings(), categories, undefined, { passphrase });
  assert.ok(!file.includes(udp.password!));
  const decoded = WindowsBackupCodec.decode(file, passphrase);
  const localTcp = { ...tcp, id: 'here-tcp', protocolFallbackId: undefined };
  const localUdp = { ...udp, id: 'here-udp', insecure: true, rawOutbound: { type: 'hysteria2' } };
  db.saveNodes([localTcp, localUdp]);
  const payload = { nodes: decoded.nodes, rules: decoded.routing!.rules };
  const preview = BackupPreview.generatePreview({ ...payload, format: 'bluewing_windows' },
    { nodes: db.getNodes(), subscriptions: [], rules: [], appRules: [], settings: db.getSettings() }, categories);
  assert.equal(preview.counts.nodes.update, 2);
  BackupTransaction.execute(payload, categories);
  BackupTransaction.execute(payload, categories);
  db.reloadFromDisk();
  assert.equal(db.getActiveNodeId(), localTcp.id);
  assert.equal(db.getNodes().length, 2);
  assert.equal(db.getNodes()[0].protocolFallbackId, localUdp.id);
  assert.equal(db.getNodes()[1].rawOutbound, undefined);
  assert.ok(!db.getNodes()[1].insecure);
  assert.equal(db.getRules().find(r => r.id === 'rule-import')?.outbound, localTcp.id);
  assert.equal(db.getRules().find(r => r.id === 'rule-import')?.uploadFallbackId, localUdp.id);
  const config = ConfigGenerator.generate(localTcp.id, db.getNodes(), [], [], db.getDns(),
    { ...db.getSettings(), routingMode: 'rule', clashApiEnabled: true });
  assert.equal(protocolPairs(config)[0]?.backup, 'node-' + localUdp.id);
});

test('Import does not collapse unrelated nodes or bind to coincident local IDs', () => {
  const udp: ProxyNode = { id: 'udp', groupId: 'default', name: 'fallback', server: 'gateway.example',
    port: 443, type: 'hysteria2', password: 'sample' };
  const tcp: ProxyNode = { ...udp, id: 'tcp', type: 'vless', name: 'primary', uuid: 'fixture', protocolFallbackId: 'udp' };
  const other = { ...udp, server: 'other.example' };
  const current = [other, { ...other, id: 'also-local' }];
  const restored = planNodeMerge(current, [udp, tcp]);
  assert.equal(restored.nodes.length, 4);
  assert.deepEqual(restored.nodes.slice(0, 2), current);
  assert.notEqual(restored.nodes[3].protocolFallbackId, other.id);
  assert.equal(restored.nodes[3].protocolFallbackId, restored.nodes[2].id);
  assert.equal(planNodeMerge(current, [tcp]).nodes[2].protocolFallbackId, undefined);
  assert.throws(() => planNodeMerge(current, [tcp, tcp]), /重复/);
});

test('Multi-protocol support: Shadowsocks, WireGuard, Hysteria2', () => {
  const nodes: ProxyNode[] = [
    {
      id: 'ss-1',
      name: 'SS-Node',
      type: 'shadowsocks',
      server: 'ss.example.com',
      port: 8388,
      password: 'sspassword',
      method: 'aes-256-gcm',
      groupId: 'default',
    },
    {
      id: 'hy2-1',
      name: 'Hy2-Node',
      type: 'hysteria2',
      server: 'hy2.example.com',
      port: 443,
      password: 'hy2password',
      groupId: 'default',
    },
    {
      id: 'wg-1',
      name: 'WG-Node',
      type: 'wireguard',
      server: 'wg.example.com',
      port: 51820,
      privateKey: 'privkey',
      peerPublicKey: 'pubkey',
      groupId: 'default',
    },
  ];

  const db = Database.getInstance();
  const encoded = WindowsBackupCodec.encode(nodes, [], [], [], db.getDns(), db.getSettings(), {
    profiles: true, rules: false, settings: false,
  }, undefined, { local: true });
  const decoded = BackupService.parseRawContent(encoded);
  assert.deepEqual(decoded.nodes, nodes);
  assert.equal(decoded.settings?.webdav, undefined);
});

