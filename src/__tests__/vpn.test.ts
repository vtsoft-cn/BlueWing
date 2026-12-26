import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { ConfigGenerator } from '../main/core/ConfigGenerator';
import { Database } from '../main/db/Database';
import {
  WindowsNetQuery,
  psEscape,
  parseJsonList,
} from '../main/system/vpn/WindowsNetQuery';
import { ProxyNode, DnsConfig, AppSettings, WireGuardProfile, WireGuardSplitConfig } from '../types';

const TEST_DB_DIR = path.resolve(__dirname, 'temp_db_vpn_test');

const defaultSettings: AppSettings = {
  theme: 'system',
  language: 'zh-CN',
  startOnBoot: false,
  startMinimized: false,
  autoConnectOnLaunch: false,
  closeToTray: true,
  mixedPort: 2080,
  allowLan: false,
  inboundAuth: false,
  systemProxyEnabled: false,
  systemProxyBypassLan: true,
  tunEnabled: false,
  tunMtu: 9000,
  tunStack: 'native',
  tunAutoRoute: true,
  tunStrictRoute: false,
  tunDnsHijack: true,
  tunIPv6: false,
  tunEndpointIndependentNat: true,
  dnsCache: true,
  routingMode: 'rule',
  logLevel: 'warn',
  clashApiEnabled: true,
  clashApiPort: 9090,
  testUrl: 'http://cp.cloudflare.com/generate_204',
  testTimeoutMs: 5000,
  testConcurrent: 10,
  webdav: { serverUrl: '', username: '', password: '', remotePath: 'x', autoSync: false },
};

const sampleNode: ProxyNode = {
  id: 'node-test',
  name: 'Test Node',
  type: 'socks',
  server: '1.2.3.4',
  port: 1080,
  groupId: 'default',
};

const sampleDns: DnsConfig = {
  mode: 'standard',
  remoteDns: 'https://1.1.1.1/dns-query',
  directDns: '223.5.5.5',
  fakeIpRange: '198.18.0.0/15',
  enableDnsRouting: true,
  servers: [],
};

const sampleVpn: WireGuardSplitConfig = {
  wireguard: {
    server: 'wg.example.com', port: 51820, privateKey: 'fixture-key', peerPublicKey: 'fixture-peer',
    localAddress: '10.1.2.1/32', presharedKey: 'fixture-psk', mtu: 1330,
  },
  routes: ['10.1.0.0/16', '172.16.8.0/24'],
  dnsServers: ['10.1.2.53'],
  domainSuffixes: ['corp.example.com', '.double.dot'],
};

function generateWithVpn(vpn?: WireGuardSplitConfig | null, tunEnabled = false) {
  const settings = { ...defaultSettings, tunEnabled, tunStrictRoute: true };
  return ConfigGenerator.generate('node-test', [sampleNode], [], [], sampleDns, settings, undefined, undefined, vpn);
}

describe('ConfigGenerator VPN 注入', () => {
  test('WireGuard 端点只允许指定内网网段，内网 DNS 通过同一端点解析', () => {
    const config = generateWithVpn(sampleVpn);
    const endpoints = config.endpoints.filter((item: any) => item.tag === 'vpn-wg');
    assert.equal(endpoints.length, 1);
    const [wg] = endpoints;
    assert.equal(wg.type, 'wireguard');
    assert.equal(wg.mtu, 1330);
    assert.equal(wg.peers[0].pre_shared_key, 'fixture-psk');
    assert.deepEqual(wg.peers[0].allowed_ips, sampleVpn.routes);
    const vpnDns = config.dns.servers.find((s: any) => s.tag === 'vpn-dns');
    assert.ok(vpnDns, 'vpn-dns server must exist');
    assert.equal(vpnDns.server, '10.1.2.53');
    assert.equal(vpnDns.detour, 'vpn-wg');
  });

  test('WireGuard 优先于私网直连，不向其他 VPN 进程开放直连规则', () => {
    const config = generateWithVpn(sampleVpn);
    const rules = config.route.rules;
    const vpnCidrIdx = rules.findIndex((r: any) => r.outbound === 'vpn-wg' && Array.isArray(r.ip_cidr));
    const vpnDomainIdx = rules.findIndex((r: any) => r.outbound === 'vpn-wg' && Array.isArray(r.domain_suffix));
    const privateIdx = rules.findIndex((r: any) => r.ip_is_private === true);
    assert.ok(vpnCidrIdx >= 0, 'ip_cidr vpn rule must exist');
    assert.ok(vpnDomainIdx >= 0, 'domain_suffix vpn rule must exist');
    assert.ok(privateIdx > vpnCidrIdx, 'vpn rule must precede private-IP bypass');
    assert.ok(privateIdx > vpnDomainIdx);
    assert.deepEqual(rules[vpnCidrIdx].ip_cidr, ['10.1.0.0/16', '172.16.8.0/24']);
    assert.deepEqual(rules[vpnDomainIdx].domain_suffix, ['corp.example.com', 'double.dot']);

    assert.ok(!rules.some((r: any) => Array.isArray(r.process_name)));
  });

  test('内网域名 DNS 规则先于 fakeip 接管规则', () => {
    const config = ConfigGenerator.generate(
      'node-test',
      [sampleNode],
      [],
      [],
      { ...sampleDns, mode: 'fakeip' },
      defaultSettings,
      undefined,
      undefined,
      sampleVpn
    );
    const dnsRules = config.dns.rules;
    const vpnIdx = dnsRules.findIndex((r: any) => r.server === 'vpn-dns');
    const fakeipIdx = dnsRules.findIndex((r: any) => r.server === 'fakeip-dns');
    assert.ok(vpnIdx >= 0);
    assert.ok(fakeipIdx > vpnIdx, 'vpn dns rule must precede fakeip catch-all');
  });

  test('企业固定映射和内网 DNS 都先于用户通配符，VPN 路由也优先', () => {
    const config = ConfigGenerator.generate('node-test', [sampleNode], [], [],
      {...sampleDns, hosts:[{id:'h',domain:'*.example.com',ip:'192.0.2.4',enabled:true}]},
      defaultSettings, undefined, undefined, {...sampleVpn, hosts:{'git.corp.example.com':['10.1.2.3']}});
    const [fixed, corp, local] = config.dns.rules;
    assert.deepEqual(fixed.domain, ['git.corp.example.com']);
    assert.equal(corp.server, 'vpn-dns');
    assert.deepEqual(local.domain_suffix, ['example.com']);
    const rules = config.route.rules;
    const vpn = rules.findIndex((r:any)=>r.outbound==='vpn-wg' && r.domain_suffix?.includes('corp.example.com'));
    const direct = rules.findIndex((r:any)=>r.outbound==='direct' && r.domain_suffix?.includes('example.com'));
    assert.ok(vpn>=0 && direct>vpn);
  });

  test('引擎 VPN 固定域名解析:predefined DNS 规则+域名路由先于全局 Hosts 直连', () => {
    const config = generateWithVpn({
      ...sampleVpn,
      hosts: { 'git.corp.example.com': ['10.1.2.30'], 'dual.corp.example.com': ['10.1.2.31', 'fd00::1'] },
    });
    // predefined DNS:域名 → 固定记录(同域 A/AAAA 合并一条)
    const pre = config.dns.rules.filter((r: any) => r.action === 'predefined');
    const git = pre.find((r: any) => r.domain?.includes('git.corp.example.com'));
    assert.ok(git, 'predefined rule for git host must exist');
    assert.deepEqual(git.answer, ['git.corp.example.com. 60 IN A 10.1.2.30']);
    const dual = pre.find((r: any) => r.domain?.includes('dual.corp.example.com'));
    assert.ok(dual, 'predefined rule for dual host must exist');
    assert.equal(dual.answer.length, 2, 'A+AAAA merged into one rule');
    // 路由:固定解析域名精确匹配走 VPN
    const hostRoute = config.route.rules.find(
      (r: any) => r.outbound === 'vpn-wg' && Array.isArray(r.domain),
    );
    assert.ok(hostRoute, 'host domain route must exist');
    assert.equal(hostRoute.domain.length, 2);
  });

  test('引擎 VPN 无 hosts 时不注入 predefined/域名路由', () => {
    const config = generateWithVpn(sampleVpn);
    assert.ok(!config.dns.rules.some((r: any) => r.action === 'predefined'));
    assert.ok(!config.route.rules.some((r: any) => r.outbound === 'vpn-wg' && Array.isArray(r.domain)));
  });

  test('WireGuard 启用和停用均保留 TUN 严格路由设置', () => {
    const config = generateWithVpn(sampleVpn, true);
    const tun = config.inbounds.find((i: any) => i.type === 'tun');
    assert.ok(tun, 'tun inbound must exist');
    assert.equal(tun.strict_route, true);
    // 无 VPN 时保留用户设置
    const noVpn = generateWithVpn(null, true);
    const tun2 = noVpn.inbounds.find((i: any) => i.type === 'tun');
    assert.equal(tun2.strict_route, true);
  });

  test('无 VPN 时不注入任何 vpn 元素', () => {
    const config = generateWithVpn(null);
    assert.ok(!config.outbounds.some((o: any) => o.tag === 'vpn-wg'));
    assert.ok(!config.dns.servers.some((s: any) => s.tag === 'vpn-dns'));
    assert.ok(!config.route.rules.some((r: any) => r.outbound === 'vpn-wg'));
  });

  test('Hosts 启用/VPN 分流时省略 default_domain_resolver(出站解析须经 dns.rules)', () => {
    // 无 hosts 无 vpn:保留字段(直连服务器解析,默认行为)
    const plain = ConfigGenerator.generate('node-test', [sampleNode], [], [], sampleDns, defaultSettings);
    assert.equal(plain.route.default_domain_resolver, 'direct-dns');

    // 启用 hosts 记录:省略字段 → 出站解析走规则管道,predefined 映射在系统代理模式才生效
    const withHosts = ConfigGenerator.generate(
      'node-test', [sampleNode], [], [],
      { ...sampleDns, hosts: [{ id: 'h', domain: 'a.test', ip: '1.2.3.4', enabled: true }] },
      defaultSettings
    );
    assert.equal(withHosts.route.default_domain_resolver, undefined);
    assert.ok(withHosts.dns.rules.some((r: any) => r.action === 'predefined'));

    // hosts 记录存在但全部停用:恢复字段
    const disabledHosts = ConfigGenerator.generate(
      'node-test', [sampleNode], [], [],
      { ...sampleDns, hosts: [{ id: 'h', domain: 'a.test', ip: '1.2.3.4', enabled: false }] },
      defaultSettings
    );
    assert.equal(disabledHosts.route.default_domain_resolver, 'direct-dns');

    // VPN 分流激活:同样省略(vpn-dns 规则需要对出站解析生效)
    const vpnCfg = generateWithVpn(sampleVpn);
    assert.equal(vpnCfg.route.default_domain_resolver, undefined);
  });

  test('Hosts 域名注入直连路由规则(带域名连接不先解析,兜底进代理会使映射落空)', () => {
    const withHosts = ConfigGenerator.generate(
      'node-test', [sampleNode], [], [],
      { ...sampleDns, hosts: [{ id: 'h1', domain: 'a.test', ip: '1.2.3.4', enabled: true }] },
      defaultSettings
    );
    const rules = withHosts.route.rules;
    const hostsIdx = rules.findIndex((r: any) => r.outbound === 'direct' && Array.isArray(r.domain) && r.domain.includes('a.test'));
    assert.ok(hostsIdx >= 0, 'hosts 直连规则必须存在');
    const privateIdx = rules.findIndex((r: any) => r.ip_is_private === true);
    assert.ok(privateIdx > hostsIdx, 'hosts 直连规则必须在私网直连之前(域名连接不触发 IP 规则解析)');
    // 非法/停用记录不生成规则
    const dirty = ConfigGenerator.generate(
      'node-test', [sampleNode], [], [],
      { ...sampleDns, hosts: [
        { id: 'x', domain: 'bad name', ip: '1.2.3.4', enabled: true },
        { id: 'y', domain: 'off.test', ip: '1.2.3.4', enabled: false },
      ] },
      defaultSettings
    );
    assert.ok(!dirty.route.rules.some((r: any) => r.outbound === 'direct' && Array.isArray(r.domain)));
    assert.equal(dirty.route.default_domain_resolver, 'direct-dns', '无有效 hosts 记录时恢复解析器字段');
  });
});

describe('ConfigGenerator 归一化助手', () => {
  test('normalizeDomainSuffixes 去句点/去重/过滤非法', () => {
    assert.deepEqual(
      ConfigGenerator.normalizeDomainSuffixes(['.corp.example.com', 'corp.example.com', 'a b', '', 'ok.cn']),
      ['corp.example.com', 'ok.cn']
    );
    assert.deepEqual(ConfigGenerator.normalizeDomainSuffixes(undefined), []);
  });

  test('normalizeCidrs 裸 IP 补齐前缀并过滤非法', () => {
    assert.deepEqual(ConfigGenerator.normalizeCidrs(['10.1.0.0/16', '8.8.8.8', 'bad/ip', '']), [
      '10.1.0.0/16',
      '8.8.8.8/32',
    ]);
  });
});

describe('WindowsNetQuery 纯逻辑', () => {
  test('psEscape 单引号翻倍', () => {
    assert.equal(psEscape("a'b"), "a''b");
    assert.equal(psEscape('plain'), 'plain');
  });

  test('parseJsonList 空串/单对象/数组归一化', () => {
    assert.deepEqual(parseJsonList(''), []);
    assert.deepEqual(parseJsonList('{"a":1}'), [{ a: 1 }]);
    assert.deepEqual(parseJsonList('[{"a":1},{"b":2}]').length, 2);
    assert.deepEqual(parseJsonList('not json'), []);
  });

  test('拒绝查询非 IP 目标', async () => {
    assert.equal(await WindowsNetQuery.bestRoute("x'; echo test"), undefined);
  });
});

describe('WireGuard 分流', () => {
  test('WireGuard 型 VPN:注入 vpn-wg endpoint,内网 CIDR 路由到隧道且先于私网直连', () => {
    const wgVpn: WireGuardSplitConfig = {
      routes: ['10.7.0.0/16'],
      dnsServers: ['10.7.0.1'],
      domainSuffixes: ['corp.wg'],
      wireguard: {
        server: '1.2.3.4', port: 51820, privateKey: 'KEY1', peerPublicKey: 'KEY2',
        localAddress: '10.7.0.2/32',
      },
    };
    const config = generateWithVpn(wgVpn);
    // endpoint 存在,allowed_ips 收敛为内网段(而非 0/0)
    const ep = config.endpoints?.find((e: any) => e.tag === 'vpn-wg');
    assert.ok(ep, 'vpn-wg endpoint must exist');
    assert.equal(ep.peers[0].allowed_ips[0], '10.7.0.0/16');
    // 只有内置端点，不需要额外出站或外部进程。
    assert.ok(!config.outbounds.some((o: any) => o.tag === 'vpn-wg'));
    assert.ok(!config.route.rules.some((r: any) => Array.isArray(r.process_name)));
    // 分流规则指向 vpn-wg 且先于 ip_is_private
    const rules = config.route.rules;
    const cidrIdx = rules.findIndex((r: any) => r.outbound === 'vpn-wg' && Array.isArray(r.ip_cidr));
    const domIdx = rules.findIndex((r: any) => r.outbound === 'vpn-wg' && Array.isArray(r.domain_suffix));
    const privateIdx = rules.findIndex((r: any) => r.ip_is_private === true);
    assert.ok(cidrIdx >= 0 && privateIdx > cidrIdx, 'WG cidr 规则须先于私网直连');
    assert.ok(domIdx >= 0);
    // 企业 DNS 经隧道查询
    const vpnDns = config.dns.servers.find((s: any) => s.tag === 'vpn-dns');
    assert.ok(vpnDns);
    assert.equal(vpnDns.detour, 'vpn-wg');
    // 解析器省略(vpn-dns 规则需对出站解析生效)
    assert.equal(config.route.default_domain_resolver, undefined);
  });
});

describe('Database VPN 档案存取', () => {
  beforeEach(() => {
    Database.resetInstance();
    if (fs.existsSync(TEST_DB_DIR)) fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
  });
  afterEach(() => {
    Database.resetInstance();
    if (fs.existsSync(TEST_DB_DIR)) fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
  });

  test('拒绝保存已下线的档案，只从磁盘加载和备份当前字段', () => {
    const db = Database.getInstance(TEST_DB_DIR);
    const current = { id: 'vpn-wg', name: 'WireGuard', type: 'wireguard' as const, server: 'wg.example', createdAt: 1 };
    const retired = ['ikev2','l2tp','sstp','openvpn','softether','anyconnect','fortinet','globalprotect','pulse','nc','f5','array']
      .map(type => ({ ...current, id: type, type, password: 'stale-password' }));
    for (const record of retired) assert.equal(db.upsertVpnProfile(record as any), false);
    assert.equal(db.upsertVpnProfile(current), true);
    const file = path.join(TEST_DB_DIR, 'bluewing.json');
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    disk.vpnProfiles = [...retired, { ...current, configText: 'stale-config', username: 'stale-account' }];
    fs.writeFileSync(file, JSON.stringify(disk));
    Database.resetInstance();
    const fresh = Database.getInstance(TEST_DB_DIR);
    assert.deepEqual(fresh.getVpnProfiles().map(p => p.id), [current.id]);
    assert.equal(fresh.upsertVpnProfile(current), true);
    for (const item of [file, file + '.bak']) {
      const profiles = JSON.parse(fs.readFileSync(item, 'utf8')).vpnProfiles;
      assert.deepEqual(profiles, [current]);
    }
  });

  test('新增、更新和删除 WireGuard 档案，密钥加密落盘后可正常读取', () => {
    const db = Database.getInstance(TEST_DB_DIR);
    const profile: WireGuardProfile = {
      id: 'vpn-1',
      name: '公司 VPN',
      type: 'wireguard',
      server: 'vpn.corp.example.com',
      privateKey: 's3cret"quoted',
      presharedKey: 'test-shared-key',
      createdAt: Date.now(),
    };
    db.upsertVpnProfile(profile);
    assert.equal(db.getVpnProfiles().length, 1);
    assert.equal(db.getVpnProfiles()[0].privateKey, 's3cret"quoted');

    // 两种密钥都必须经过系统加密。
    const raw = JSON.parse(fs.readFileSync(path.join(TEST_DB_DIR, 'bluewing.json'), 'utf8'));
    assert.match(raw.vpnProfiles[0].privateKey, /^enc:dpapi:/);
    assert.match(raw.vpnProfiles[0].presharedKey, /^enc:dpapi:/);

    // 更新
    db.upsertVpnProfile({ ...profile, name: '公司 VPN 2' });
    assert.equal(db.getVpnProfiles()[0].name, '公司 VPN 2');

    // 重新加载实例时解密密钥。
    Database.resetInstance();
    const db2 = Database.getInstance(TEST_DB_DIR);
    assert.equal(db2.getVpnProfiles().length, 1);
    assert.equal(db2.getVpnProfiles()[0].privateKey, 's3cret"quoted');

    // 删除
    assert.equal(db2.deleteVpnProfile('vpn-1'), true);
    assert.equal(db2.getVpnProfiles().length, 0);
    assert.equal(db2.deleteVpnProfile('vpn-1'), false);
  });
});
