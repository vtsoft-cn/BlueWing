import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { cachedRuleFile, localRuleFile, ruleUrls, STATIC_RULES } from '../main/core/RuleSources';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ConfigGenerator } from '../main/core/ConfigGenerator';
import { PoolStalls, watchIndependentPools } from '../main/core/PoolRecovery';
import { UploadHealth, fasterUpload } from '../main/core/UploadHealth';
import { UniversalSubscriptionParser } from '../main/net/UniversalSubscriptionParser';
import { SpeedTestRunner } from '../main/net/SpeedTestRunner';
import { addressPattern, matchesSite, parseRuleDomains, parseSites, sitePattern, validSiteRule, windowsBypass, windowsExclusions } from '../utils/sitePatterns';
import { companyTraffic } from '../renderer/overview/outlets';
import { configuredMatches, containsAddress, matchesVpnTarget, parseDestination, vpnMatches, vpnPrediction, vpnServiceTarget } from '../renderer/overview/diagnosis';
import { appName } from '../utils/appNames';
import { identify, ProcessScanner, windowsAppId } from '../main/system/ProcessScanner';
import { groupApplicationTraffic } from '../renderer/overview/applicationTraffic';
import { appendSample, topApps } from '../renderer/overview/history';
import { ProxyNode, RouteRule, AppRule, DnsConfig, AppSettings } from '../types';
import { VpnProfile, VpnRuntime, VpnSnapshot } from '../types/corporateVpn';

const execFileAsync = promisify(execFile);

test('CN domains use v2fly without consuming legacy caches or hiding other rule updates', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-rule-source-'));
  try {
    const legacy = path.join(data, 'rules', 'geosite-cn.srs');
    fs.mkdirSync(path.dirname(legacy));
    fs.writeFileSync(legacy, 'old');
    const ips = cachedRuleFile(data, 'geoip-cn');
    fs.writeFileSync(ips, 'ips');
    assert.equal(localRuleFile('geoip-cn', data), ips);
    assert.notEqual(localRuleFile('geosite-cn', data), legacy);
    assert.ok(localRuleFile('geosite-cn', data)?.endsWith(path.join('bin', 'rules', 'geosite-cn.srs')));
    const next = cachedRuleFile(data, 'geosite-cn');
    assert.equal(next, path.join(data, 'rules', 'v2fly', 'geosite-cn.srs'));
    fs.mkdirSync(path.dirname(next));
    fs.writeFileSync(next, 'new');
    assert.equal(localRuleFile('geosite-cn', data), next);
    assert.equal(fs.readFileSync(legacy, 'utf8'), 'old');
    assert.ok(ruleUrls('geosite-cn').every(url => url.includes('vtsoft-cn/BlueWing') && url.endsWith('/bin/rules/geosite-cn.srs')));
    for (const tag of STATIC_RULES.filter(tag => tag !== 'geosite-cn')) {
      assert.ok(ruleUrls(tag).every(url => url.includes('MetaCubeX/meta-rules-dat@sing/geo/')));
    }
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});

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
  tunStack: 'system',
  tunDevice: 'BlueWingTun',
  tunMtu: 9000,
  tunStrictRoute: false,
  tunEndpointIndependentNat: true,
  tunIPv6: false,
  tunAutoRoute: true,
  logLevel: 'warn',
  dnsCache: true,
};

const sampleNode: ProxyNode = {
  id: 'node-test',
  name: 'Test Node',
  type: 'socks',
  server: '1.2.3.4',
  port: 1080,
  groupId: 'default',
};

describe('ProcessScanner', () => {
  test('recognises the packaged UI, its own tools and unrelated executables separately', () => {
    const ui = windowsAppId('C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.2.3_x64__vendor\\app\\ChatGPT.exe');
    const cli = windowsAppId('D:\\Local\\OpenAI\\Codex\\bin\\123abc\\codex.exe');
    assert.equal(ui, 'openai.codex');
    assert.equal(cli, ui);
    assert.notEqual(windowsAppId('C:\\Program Files\\WindowsApps\\OpenAI.ChatGPT_1.2.3_x64__vendor\\app\\ChatGPT.exe'), ui);
    assert.notEqual(windowsAppId('C:\\Other\\codex.exe'), ui);
    assert.equal(windowsAppId('D:\\Sangfor\\SSL\\ECAgent\\ECAgent.exe'), 'sangfor.easyconnect');
    assert.notEqual(windowsAppId('D:\\Another\\ECAgent\\ECAgent.exe'), 'sangfor.easyconnect');
    const mixed = identify('codex.exe', [
      {name:'Codex',exePath:'C:\\Local\\OpenAI\\Codex\\bin\\123abc\\codex.exe',applicationId:cli},
      {name:'Codex',exePath:'D:\\Other\\codex.exe'},
    ]);
    assert.equal(mixed.applicationId, undefined, 'an ambiguous process cannot claim a single owner');
    assert.equal(mixed.paths.length, 2);
  });
  test('application ranking counts each process once and merges matching routes without mutating samples', () => {
    const row = (name:string, speed:number, tag:string, matched:boolean) => {
      const bytes = {downloadSpeed:speed,uploadSpeed:speed*2,totalDownload:speed*10,totalUpload:speed*20};
      return {name,...bytes,recentDownload:speed*3,recentUpload:speed*4,
        paths:[{tag,...bytes,matched,final:!matched,active:1}]};
    };
    const apps = [row('chatgpt.exe',10,'node-line',false),row('codex.exe',12,'node-line',true),
      row('codex-tools.exe',8,'corp-out-office',false),row('independent.exe',60,'node-line',true)];
    const input = structuredClone(apps);
    const info = (name:string) => ({label:'Codex',applicationId:name==='independent.exe'?undefined:'openai.codex'});
    const {applications,members,resolve} = groupApplicationTraffic(apps, info);
    assert.equal(applications.length,2,'matching display text alone must not combine unrelated applications');
    assert.equal(resolve('chatgpt.exe'),'codex.exe');
    assert.equal(members.get('codex.exe')!.length,3);
    const combined=applications[0];
    assert.equal(combined.name,'codex.exe');
    assert.deepEqual([combined.downloadSpeed,combined.uploadSpeed,combined.totalDownload,combined.totalUpload,
      combined.recentDownload,combined.recentUpload],[30,60,300,600,90,120]);
    assert.deepEqual(combined.paths?.find(p=>p.tag==='node-line'),{tag:'node-line',active:2,matched:true,final:true,
      downloadSpeed:22,uploadSpeed:44,totalDownload:220,totalUpload:440});
    assert.equal(companyTraffic(applications)[0].downloadSpeed,8);
    assert.equal(groupApplicationTraffic(apps.slice().reverse(),info).resolve('chatgpt.exe'),'codex.exe');
    const fewer=groupApplicationTraffic([apps[0],apps[3]],info);
    assert.equal(fewer.resolve('codex.exe'),'chatgpt.exe','keep the same app open when the primary process exits');
    assert.equal(fewer.resolve('independent.exe'),'independent.exe');
    const otherApps = Array.from({length:5},(_,i)=>row('other'+i+'.exe',24-i,'other',true));
    const [point] = appendSample([], {applications:[...apps.slice(0,3),...otherApps],
      downloadSpeed:140,uploadSpeed:280,totalDownload:1400,totalUpload:2800,uptime:5,latency:13}, 5000,
      name => name.startsWith('other') ? {label:name} : info(name));
    const best = topApps(point.stats,'download');
    assert.equal(best.length,5);
    assert.equal(best[0].name,'codex.exe','combine before dropping lower-ranked processes');
    assert.equal(best[0].downloadSpeed,30);
    assert.equal(JSON.stringify(point).includes('openai.codex'),false);
    assert.deepEqual(apps,input,'rate samples and process-specific rules must stay independent');
  });
  test('uses desktop names without changing the traffic process key', () => {
    assert.equal(appName('CHROME.EXE'), 'Google Chrome');
    assert.equal(appName('msedge.exe'), 'Microsoft Edge');
    assert.equal(appName('code.exe','Code.exe'), 'Visual Studio Code');
    assert.equal(appName('xftp.exe','Xftp: Secure file transfer software for MS Windows Platform.'), 'Xftp');
    assert.equal(appName('Task.Runner.EXE'), 'Task.Runner');
    assert.equal(appName('internal.exe', '项目协作平台'), '项目协作平台');
    assert.equal(appName(''), '未识别应用');
    const rows = [{exePath: 'C:\\One\\Code.exe',name: 'Visual Studio Code'},
      {exePath: 'D:\\Two\\Code.exe',name: 'Code Test'},
      {exePath: 'D:\\Other\\MyCode.exe',name: 'Editor'}];
    const hit = identify('code.exe', rows);
    assert.equal(hit.process, 'code.exe');
    assert.equal(hit.label, 'Visual Studio Code');
    assert.deepEqual(hit.paths, rows.slice(0,2).map(a => a.exePath));
  });
  test('renderer input cannot name arbitrary executable paths to read icons', async () => {
    const read = async () => { throw new Error('should not be called'); };
    assert.deepEqual(await ProcessScanner.describe(['C:\\Windows\\notepad.exe','../x.exe','\\\\server\\x.exe',null], read), []);
  });

  test('Returns list containing preset applications', async () => {
    const apps = await ProcessScanner.getRunningProcesses();
    assert.ok(Array.isArray(apps), 'Result must be an array');
    assert.ok(apps.length >= ProcessScanner.PRESET_APPS.length, 'Must contain at least preset apps');

    const chrome = apps.find((a) => a.exePath.toLowerCase().includes('chrome.exe'));
    assert.ok(chrome, 'Chrome must be in scanned / preset apps');

    const telegram = apps.find((a) => a.exePath.toLowerCase().includes('telegram.exe'));
    assert.ok(telegram, 'Telegram must be in scanned / preset apps');
  });
});

describe('Routing and App Rules in ConfigGenerator', () => {
  test('Imported nodes with a local resolver cannot prevent an unrelated active node from starting', async () => {
    const dns: DnsConfig = {
      mode: 'standard', remoteDns: 'https://1.1.1.1/dns-query', directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15', enableDnsRouting: true, servers: [],
    };
    const imported = UniversalSubscriptionParser.parse(JSON.stringify({
      dns: { servers: [{ tag: 'local', type: 'local' }] },
      outbounds: ['local', { server: 'local', strategy: 'prefer_ipv4' }].map((resolver, i) => ({
        type: 'anytls', tag: `imported-${i}`, server: 'proxy.example.com', server_port: 443,
        password: 'fixture-password', domain_resolver: resolver,
        tls: { enabled: true, server_name: 'proxy.example.com' },
      })),
    }));
    assert.equal(imported.length, 2);
    const before = JSON.stringify(imported);
    const config = ConfigGenerator.generate(sampleNode.id, [sampleNode, ...imported], [], [], dns, defaultSettings);
    assert.equal(config.outbounds.find((o: any) => o.tag === 'proxy').default, `node-${sampleNode.id}`);
    assert.deepEqual(config.dns.servers.find((s: any) => s.tag === 'local'), { tag: 'local', type: 'local' });
    assert.equal(JSON.stringify(imported), before, 'Generating a config must not mutate saved subscription nodes');

    const customDns = { ...dns, servers: [{ id: 'custom-local', tag: 'local', address: '223.5.5.5' }] };
    const custom = ConfigGenerator.generate(sampleNode.id, [sampleNode, ...imported], [], [], customDns, defaultSettings);
    assert.equal(custom.dns.servers.filter((s: any) => s.tag === 'local').length, 1);
    assert.equal(custom.dns.servers.find((s: any) => s.tag === 'local').type, 'udp');
    const plain = ConfigGenerator.generate(sampleNode.id, [sampleNode], [], [], dns, defaultSettings);
    assert.ok(!plain.dns.servers.some((s: any) => s.tag === 'local'), 'No alias is needed without imported references');

    const tempDir = fs.mkdtempSync(path.join(process.env.TEMP || '.', 'bluewing-imported-resolver-'));
    const file = path.join(tempDir, 'config.json');
    try {
      const binary = path.resolve(__dirname, '../../bin/sing-box.exe');
      const options = { env: { ...process.env, ENABLE_DEPRECATED_MISSING_DOMAIN_RESOLVER: 'true' } };
      const broken = { ...config, dns: { ...config.dns, servers: config.dns.servers.filter((s: any) => s.tag !== 'local') } };
      fs.writeFileSync(file, JSON.stringify(broken));
      await assert.rejects(execFileAsync(binary, ['check', '-c', file], options), /domain resolver not found: local/);
      for (const valid of [config, custom]) {
        fs.writeFileSync(file, JSON.stringify(valid));
        await execFileAsync(binary, ['check', '-c', file], options);
      }
    } finally {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      fs.rmdirSync(tempDir);
    }
  });

  test('Correctly formats app process routing rules (proxy, direct, reject)', () => {
    const appRules: AppRule[] = [
      { id: '1', name: 'Google Chrome', exePath: '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"', action: 'proxy', enabled: true },
      { id: '2', name: 'Steam Client', exePath: 'D:\\Games\\Steam\\steam.exe', action: 'direct', enabled: true },
      { id: '3', name: 'Blocked App', exePath: 'malware.exe', action: 'block', enabled: true },
      { id: '4', name: 'Disabled App', exePath: 'disabled.exe', action: 'proxy', enabled: false },
    ];

    const dns: DnsConfig = {
      mode: 'standard',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      servers: [],
    };

    const config = ConfigGenerator.generate('node-test', [sampleNode], [], appRules, dns, defaultSettings);
    const rules = config.route.rules;

    // 1. Chrome proxy rule
    const chromeRule = rules.find((r: any) => r.process_name && r.process_name.includes('chrome.exe'));
    assert.ok(chromeRule, 'Chrome rule must exist');
    assert.equal(chromeRule.outbound, 'proxy');

    // 2. Steam direct rule
    const steamRule = rules.find((r: any) => r.process_name && r.process_name.includes('steam.exe'));
    assert.ok(steamRule, 'Steam rule must exist');
    assert.equal(steamRule.outbound, 'direct');

    // 3. Blocked app reject rule
    const blockedRule = rules.find((r: any) => r.process_name && r.process_name.includes('malware.exe'));
    assert.ok(blockedRule, 'Blocked app rule must exist');
    assert.equal(blockedRule.action, 'reject');

    // 4. Disabled rule should not be included
    const disabledRule = rules.find((r: any) => r.process_name && r.process_name.includes('disabled.exe'));
    assert.equal(disabledRule, undefined, 'Disabled app rule must not be included');
  });

  test('ws transport falls back to SNI as Host when transport host is missing (CDN IP nodes)', () => {
    // 复现线上问题:旧版导入的 CF 优选 IP 节点无 transportHost,ws 升级以裸 IP 作 Host
    // 被 Cloudflare 以 403 (Direct IP access not allowed) 拒绝,必须回退 SNI
    const cdnNode: ProxyNode = {
      id: 'node-cdn',
      name: 'CF IP node',
      type: 'vless',
      server: '192.0.2.42',
      port: 2087,
      groupId: 'default',
      uuid: '00000000-0000-4000-8000-000000000001',
      tls: true,
      sni: 'cdn.example.com',
      transport: 'ws',
    };

    const dns: DnsConfig = {
      mode: 'standard',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      servers: [],
    };

    const config = ConfigGenerator.generate('node-cdn', [cdnNode], [], [], dns, defaultSettings);
    const outbound = config.outbounds.find((o: any) => o.tag === 'node-node-cdn');
    assert.ok(outbound, 'vless outbound must exist');
    assert.equal(outbound.transport.type, 'ws');
    assert.equal(outbound.transport.headers?.Host, 'cdn.example.com', 'ws Host must fall back to SNI');
  });

  test('CN direct rules precede app proxy rules; app block rules stay ahead of everything', () => {
    const appRules: AppRule[] = [
      { id: '1', name: 'Microsoft Edge', exePath: 'msedge.exe', action: 'proxy', enabled: true },
      { id: '2', name: 'Blocked App', exePath: 'malware.exe', action: 'block', enabled: true },
    ];

    const dns: DnsConfig = {
      mode: 'standard',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      servers: [],
    };

    const config = ConfigGenerator.generate('node-test', [sampleNode], [], appRules, dns, {
      ...defaultSettings,
      routingMode: 'rule',
    });
    const rules: any[] = config.route.rules;

    const cnIdx = rules.findIndex((r: any) => r.rule_set?.includes('geosite-cn') && r.outbound === 'direct');
    const edgeIdx = rules.findIndex((r: any) => r.process_name?.includes('msedge.exe'));
    const blockIdx = rules.findIndex((r: any) => r.process_name?.includes('malware.exe'));

    assert.ok(cnIdx >= 0, 'geosite-cn direct rule must exist');
    assert.ok(edgeIdx >= 0, 'msedge proxy rule must exist');
    assert.ok(blockIdx >= 0, 'malware block rule must exist');
    assert.ok(cnIdx < edgeIdx, 'CN direct must be evaluated before app proxy rules');
    assert.ok(blockIdx < cnIdx, 'app block rule must stay ahead of all domain rules');
  });

  test('Company rules can take priority while both CN direct rules remain enabled', () => {
    const companyNode: ProxyNode = {
      id: 'company-vpn', name: 'Company VPN', type: 'socks',
      server: '127.0.0.1', port: 11080, groupId: 'default',
    };
    const customRules: RouteRule[] = [
      {
        id: 'company-domains', name: 'Company domains', enabled: true,
        domains: ['dev.corp.example', 'uat.corp.example', 'prod.corp.example'],
        outbound: companyNode.id,
      },
      {
        id: 'company-networks', name: 'Company networks', enabled: true,
        ip: ['10.20.30.0/24', '10.20.40.0/24', '10.20.50.0/24'],
        outbound: companyNode.id,
      },
      { id: 'rule-cn-domains', name: 'CN domains', enabled: true, domains: ['geosite:cn'], outbound: 'direct' },
      { id: 'rule-cn-ips', name: 'CN IPs', enabled: true, ip: ['geoip:cn'], outbound: 'direct' },
    ];
    const dns: DnsConfig = {
      mode: 'standard', remoteDns: 'https://1.1.1.1/dns-query', directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15', enableDnsRouting: true, servers: [],
    };
    const config = ConfigGenerator.generate(sampleNode.id, [sampleNode, companyNode], customRules, [], dns, {
      ...defaultSettings, routingMode: 'rule', systemProxyBypassLan: false,
    });
    const generated: any[] = config.route.rules;
    const companyDomainIndex = generated.findIndex(r => r.domain?.includes('dev.corp.example'));
    const companyIpIndex = generated.findIndex(r => r.ip_cidr?.includes('10.20.30.0/24'));
    const cnDomainIndex = generated.findIndex(r => r.rule_set?.includes('geosite-cn') && r.outbound === 'direct');
    const cnIpIndex = generated.findIndex(r => r.rule_set?.includes('geoip-cn') && r.outbound === 'direct');

    assert.ok(companyDomainIndex >= 0 && companyIpIndex > companyDomainIndex);
    assert.ok(cnDomainIndex > companyIpIndex, 'Company destinations must precede CN domain bypass');
    assert.ok(cnIpIndex > companyIpIndex, 'Company destinations must precede CN IP bypass');
    assert.equal(generated[companyDomainIndex].outbound, 'node-company-vpn');
    assert.equal(generated[companyIpIndex].outbound, 'node-company-vpn');
    assert.equal(config.route.final, 'proxy', 'Other traffic must keep the public proxy fallback');
    assert.equal(config.outbounds.find((o: any) => o.tag === 'proxy').default, 'node-node-test');
  });

  test('Rule mode emits each domestic default once and respects disabled built-ins', () => {
    const dns: DnsConfig = {
      mode: 'standard', remoteDns: 'https://1.1.1.1/dns-query', directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15', enableDnsRouting: true, servers: [],
    };
    const domains: RouteRule = {
      id: 'rule-cn-domains', name: 'CN domains', enabled: true, domains: ['geosite:cn'], outbound: 'direct',
    };
    const ips: RouteRule = {
      id: 'rule-cn-ips', name: 'CN IPs', enabled: true, ip: ['geoip:cn'], outbound: 'direct',
    };
    const domestic = (rules: RouteRule[]) => ConfigGenerator.generate(
      sampleNode.id, [sampleNode], rules, [], dns, { ...defaultSettings, routingMode: 'rule' },
    ).route.rules.filter((r: any) => r.outbound === 'direct')
      .flatMap((r: any) => r.rule_set || []).filter((tag: string) => ['geosite-cn', 'geoip-cn'].includes(tag));

    assert.deepEqual(domestic([ips, domains]), ['geoip-cn', 'geosite-cn']);
    assert.deepEqual(domestic([{ ...domains, enabled: false }, ips]), ['geoip-cn']);
    assert.deepEqual(domestic([domains, { ...ips, enabled: false }]), ['geosite-cn']);
    assert.deepEqual(domestic([]), ['geosite-cn', 'geoip-cn'], 'legacy configs without built-ins retain split routing');
  });

  test('A priority domain follows the active proxy and preserves its imported SMUX limits', () => {
    const dns: DnsConfig = {
      mode: 'standard', remoteDns: 'https://1.1.1.1/dns-query', directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15', enableDnsRouting: true, servers: [],
    };
    const multiplex = { enabled: true, protocol: 'smux', max_connections: 4, min_streams: 1 };
    const [imported] = UniversalSubscriptionParser.parse(JSON.stringify({ outbounds: [{
      tag: 'parallel', type: 'vless', server: 'proxy.example.com', server_port: 443,
      uuid: 'aaaaaaaa-1111-4444-8888-aaaaaaaaaaaa', multiplex,
    }] }));
    const rules: RouteRule[] = [
      { id: 'work', name: 'Work', enabled: true, domains: ['*.work.example.com'], outbound: 'proxy' },
      { id: 'rule-cn-domains', name: 'CN domains', enabled: true, domains: ['geosite:cn'], outbound: 'direct' },
    ];
    for (const selected of [imported, sampleNode]) {
      const config = ConfigGenerator.generate(selected.id, [sampleNode, imported], rules, [], dns,
        { ...defaultSettings, routingMode: 'rule' });
      const priority = config.route.rules.findIndex((r: any) => r.domain_suffix?.includes('work.example.com'));
      const domestic = config.route.rules.findIndex((r: any) => r.rule_set?.includes('geosite-cn'));
      assert.ok(priority >= 0 && priority < domestic);
      assert.equal(config.route.rules[priority].outbound, 'proxy');
      const outbound = (tag: string) => config.outbounds.find((o: any) => o.tag === tag);
      assert.equal(outbound('proxy').default, `node-${selected.id}`);
      assert.deepEqual(outbound(`node-${imported.id}`).multiplex, multiplex);
      assert.equal(outbound(`node-${imported.id}`).tcp_keep_alive, undefined);
      assert.equal(outbound(`node-${imported.id}`).tcp_keep_alive_interval, undefined);
      assert.equal(outbound(`node-${sampleNode.id}`).multiplex, undefined);
    }
  });

  test('Dedicated site and app rules use separate connections without adding selectable nodes', () => {
    const node: ProxyNode = {
      ...sampleNode, type: 'vless', id: 'shared', smuxMode: 'parallel',
      server: 'gateway.example.org', port: 443, uuid: 'aaaaaaaa-1111-4444-8888-aaaaaaaaaaaa',
    };
    const rules: RouteRule[] = [
      { id: 'site', name: 'Site', enabled: true, domains: ['*.media.example.org'], outbound: node.id, independentConnection: true },
      { id: 'app', name: 'App', enabled: true, processName: ['Editor.exe'], outbound: node.id, independentConnection: true },
      { id: 'disabled', name: 'Disabled', enabled: false, domains: ['off.example.org'], outbound: node.id, independentConnection: true },
      { id: 'ordinary', name: 'Ordinary', enabled: true, domains: ['ordinary.example.org'], outbound: 'proxy' },
    ];
    const dns: DnsConfig = {
      mode: 'standard', remoteDns: 'https://1.1.1.1/dns-query', directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15', enableDnsRouting: true, servers: [],
    };
    const build = (target: ProxyNode | undefined, mode: AppSettings['routingMode'] = 'rule') =>
      ConfigGenerator.generate(sampleNode.id, target ? [sampleNode, target] : [sampleNode], rules, [], dns,
        { ...defaultSettings, routingMode: mode });
    const generated = build(node);
    const pools = (c: any) => c.outbounds.filter((o: any) => o.tag.startsWith('rule-pool-'));
    const app = (c: any) => c.route.rules.find((r: any) => r.process_name?.includes('Editor.exe'));
    const site = generated.route.rules.find((r: any) => r.domain_suffix?.includes('media.example.org'));
    const main = generated.outbounds.find((o: any) => o.tag === 'node-shared');
    assert.equal(pools(generated).length, 2);
    const outbound = (tag: string) => generated.outbounds.find((o: any) => o.tag === tag);
    assert.deepEqual(pools(generated).map((o: any) => o.tag), [outbound(site.outbound).default, outbound(app(generated).outbound).default]);
    assert.notEqual(site.outbound, app(generated).outbound);
    for (const pool of pools(generated)) assert.deepEqual({ ...pool, tag: main.tag }, main);
    assert.deepEqual(main.multiplex, { enabled: true, protocol: 'smux', max_connections: 4, min_streams: 1 });
    assert.equal(main.tcp_keep_alive, '20s');
    assert.equal(main.tcp_keep_alive_interval, '5s');
    const plain = build({ ...node, smuxMode: undefined }).outbounds.find((o: any) => o.tag === main.tag);
    assert.equal(plain.tcp_keep_alive, undefined);
    assert.equal(plain.tcp_keep_alive_interval, undefined);
    for (const selector of generated.outbounds.filter((o: any) => o.type === 'selector')) {
      if (selector.tag.startsWith('rule-path-')) {
        assert.equal(selector.interrupt_exist_connections, false);
        assert.equal(selector.outbounds[0], selector.default);
        const fresh = outbound(selector.outbounds[1]);
        const expected = { ...main, tag: fresh.tag };
        delete expected.multiplex;
        assert.deepEqual(fresh, expected);
      } else {
        assert.ok(!selector.outbounds.some((tag: string) => tag.startsWith('rule-')));
      }
    }
    assert.equal(app(build({ ...node, smuxMode: undefined })).outbound, 'node-shared');
    assert.equal(app(build(undefined)).action, 'reject');
    assert.equal(pools(build(node, 'direct')).length, 0);
    assert.equal(app(build(node, 'direct')).outbound, 'direct');
    assert.equal(pools(build({ ...node, smuxMode: 'reuse' }))[0].multiplex.min_streams, 4);
    const unmanaged = build({ ...node, rawOutbound: main });
    assert.equal(app(unmanaged).outbound, 'rule-pool-2');
    assert.equal(watchIndependentPools(unmanaged, assert.fail), undefined);
    const disabled = ConfigGenerator.generate(node.id, [node], rules, [], dns, { ...defaultSettings, clashApiEnabled: false });
    assert.equal(app(disabled).outbound, 'rule-pool-2');
    assert.equal(watchIndependentPools(disabled, assert.fail), undefined);
    const choices = (cfg: any) => cfg.outbounds.find((o: any) => o.tag === app(cfg).outbound)?.outbounds ?? [];
    assert.equal(choices(generated).length, 2);
    assert.equal(ConfigGenerator.rulePaths.get(generated)?.get(app(generated).outbound)?.ruleId, 'app');
    for (const id of ['missing', 'direct', node.id]) {
      rules[1].uploadFallbackId = id;
      assert.equal(choices(build(node)).length, 2);
    }
    rules[1].uploadFallbackId = sampleNode.id;
    assert.deepEqual(choices(build(node)), ['rule-pool-2', 'rule-fresh-2', 'node-' + sampleNode.id]);
    assert.deepEqual(choices(build(node, 'direct')), []);
    const bypass = { ...sampleNode, rawOutbound: { type: 'direct', server: 'ignored.invalid' } };
    assert.equal(choices(ConfigGenerator.generate(node.id, [node, bypass], rules, [], dns, defaultSettings)).length, 2);
    rules[1].independentMode = 'fresh';
    rules[0].independentMode = 'reuse';
    const manual = build(node);
    assert.equal(app(manual).outbound, 'rule-fresh-2');
    assert.equal(pools(manual).length, 1);
    assert.equal(watchIndependentPools(manual, assert.fail), undefined);
  });

  test('Sustained slow upload is scoped to one current transport, including after a completed TLS handshake', () => {
    const health = new UploadHealth();
    const paths = new Set(['a','b']);
    const sample = (id: string, tag: string, upload: number, download = 2989) => ({
      id, chains: [tag], upload, download, metadata: { network: 'tcp', destinationPort: 443 }, start: '',
    });
    for (let i = 0; i <= 15; i++) {
      const step = 48 * 1024 * i;
      const rates = health.observe([
        sample('ok', 'a', step), sample('fast', 'b', 4 * step), sample('idle', 'b', 3_000_000),
        sample('duplex', 'b', step, i * 1000), sample('other', 'proxy', step),
        sample('bursts', 'b', Math.floor(i / 3) * 144 * 1024),
        { ...sample('udp', 'b', step), metadata: { network: 'udp', destinationPort: 443 } },
      ], paths, i * 2000);
      assert.deepEqual([...rates], i === 15 ? [['a', 24 * 1024]] : []);
    }
    assert.ok(fasterUpload(24 * 1024, 100 * 1024));
    for (const speed of [0, 48 * 1024, Infinity, NaN]) assert.ok(!fasterUpload(24 * 1024, speed));
    assert.ok(!fasterUpload(55 * 1024, 90 * 1024));
    assert.ok(!fasterUpload(100 * 1024, 500 * 1024));
  });

  test('Connection replacement, sleep, path changes and counter resets start a new observation', () => {
    const health = new UploadHealth();
    for (let i = 0; i <= 16; i++) {
      const row = { chains: ['a'], upload: 48000 * i, download: 1024,
        metadata: {network: 'tcp', destinationPort: '443'}, start: '' };
      const result = health.observe([
        { ...row, id: 'socket' + (i < 10 ? 1 : 2) },
        { ...row, id: 'reset', upload: (i % 10) * 48000 },
        { ...row, id: 'move', chains: i < 10 ? ['a'] : ['b'] },
        ...(i === 10 ? [] : [{ ...row, id: 'gone' }]),
      ], new Set(['a', 'b']), i * 2000);
      assert.equal(result.size, 0);
    }
    assert.equal(health.observe([{id:'move', chains:['b'], upload:900000, download:1024, start:'',
      metadata:{network:'tcp', destinationPort:443}}], new Set(['b']), 92000).size, 0);
  });

  test('Only two distinct unanswered TCP handshakes in a minute affect a single managed rule', () => {
    const t = Date.now();
    const pools = new Set(['a', 'b']);
    const stalls = new PoolStalls();
    const one = { id: '1', start: new Date(t - 7100).toISOString(), chains: ['a', 'selector'], upload: 167, download: 0,
      metadata: { network: 'tcp', destinationPort: '443' } };
    const two = { ...one, id: '2' };
    assert.equal(stalls.observe([one], pools, t).size, 0);
    for (const patch of [{ id: '1' }, { start: new Date(t).toISOString() }, { start: 'unknown' },
      { metadata: { network: 'udp', destinationPort: '443' } }, { metadata: { network: 'tcp', destinationPort: '22' } },
      { download: 1 }, { upload: 0 }, { upload: 123456 }, { chains: ['b'] }, { chains: ['proxy'] }]) {
      assert.equal(stalls.observe([{ ...two, ...patch }], pools, t + 1000).size, 0);
    }
    assert.deepEqual([...stalls.observe([one, two], pools, t + 2500)], ['a']);
    assert.equal(stalls.observe([{...two, start: new Date(t + 53000).toISOString()}], pools, t + 61000).size, 0);
  });

  test('Unmatched HTTPS uses the proxy without probing unless adaptive routing is explicitly enabled', () => {
    const dns: DnsConfig = {
      mode: 'standard', remoteDns: 'https://1.1.1.1/dns-query', directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15', enableDnsRouting: true, servers: [],
    };
    const explicit: RouteRule = {
      id: 'pinned', name: 'Pinned', enabled: true, domains: ['pinned.example.com'], outbound: 'proxy',
    };
    const settings: AppSettings = { ...defaultSettings, routingMode: 'rule' };
    const runtime = (trafficMode: 'split' | 'custom') => ({
      coreProcessName: 'bluewing-vpn-core.exe',
      profiles: [{
        profile: { id: 'company', trafficMode, gateway: { host: 'vpn.example.com' }, socksPort: 22101, dnsPort: 22102 },
        socksUser: 'fixture', socksPassword: 'fixture', routePath: 'route.json',
        guardPath: 'guard.json', dnsPath: 'dns.json', internetPath: 'internet.json',
      }],
    } as VpnRuntime);
    const generate = (overrides: Partial<AppSettings>, company?: VpnRuntime) =>
      ConfigGenerator.generate(sampleNode.id, [sampleNode], [explicit], [], dns, { ...settings, ...overrides }, false, company);
    for (const company of [undefined, runtime('split'), runtime('custom')]) {
      const standard = generate({}, company);
      assert.equal(standard.route.final, 'proxy');
      assert.ok(!standard.outbounds.some((o: any) => o.type === 'bluewing-adaptive'));
      assert.ok(!standard.route.rules.some((r: any) => r.outbound === 'adaptive-public'));
      if (company?.profiles[0].profile.trafficMode === 'split') {
        assert.ok(standard.route.rules.some((r: any) => r.outbound === 'proxy' &&
          r.rules?.some((nested: any) => nested.rule_set?.includes('corp-internet-company'))));
      }
    }
    const optIn = { adaptivePublicRouting: true };
    const split = generate(optIn, runtime('split')).route.rules;
    const firstAdaptive = split.findIndex((rule: any) => rule.outbound === 'adaptive-public');
    assert.ok(firstAdaptive > split.findIndex((rule: any) => rule.domain?.includes('pinned.example.com')));
    assert.ok(firstAdaptive > split.findIndex((rule: any) => rule.rule_set?.includes('corp-guard-company')));
    assert.ok(split[firstAdaptive].rules.some((rule: any) => rule.rule_set?.includes('corp-internet-company')));
    assert.equal(split[firstAdaptive + 1].outbound, 'proxy');
    const custom = generate(optIn, runtime('custom')).route.rules;
    assert.equal(custom.filter((rule: any) => rule.outbound === 'adaptive-public').length, 1);
    assert.equal(custom.at(-1).outbound, 'adaptive-public');
    for (const override of [{ routingMode: 'global' }, { routingMode: 'direct' }, { tunEnabled: true }] as const) {
      const config = generate({ ...optIn, ...override });
      assert.ok(!config.outbounds.some((outbound: any) => outbound.tag === 'adaptive-public'));
    }
  });

  test('Configures custom DNS servers and cache capacity in Sing-box', () => {
    const dns: DnsConfig = {
      mode: 'fakeip',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      servers: [
        { id: 'custom-1', tag: 'custom-dns', address: 'tls://8.8.8.8:853', detour: 'proxy' },
      ],
    };

    const config = ConfigGenerator.generate('node-test', [sampleNode], [], [], dns, defaultSettings);

    // Check DNS servers
    const customServer = config.dns.servers.find((s: any) => s.tag === 'custom-dns');
    assert.ok(customServer, 'Custom DNS server must be included');
    assert.equal(customServer.type, 'tls');
    assert.equal(customServer.server, '8.8.8.8');
    assert.equal(customServer.server_port, 853);
    assert.equal(customServer.detour, 'proxy');

    // Check FakeIP server
    const fakeIpServer = config.dns.servers.find((s: any) => s.tag === 'fakeip-dns');
    assert.ok(fakeIpServer, 'fakeip-dns server must be included');
    assert.equal(fakeIpServer.type, 'fakeip');

    // Check cache capacity
    assert.equal(config.dns.cache_capacity, 4096, 'DNS cache capacity must be set');
  });

  test('Validates app routing and custom DNS config with real sing-box.exe check', async () => {
    const appRules: AppRule[] = [
      { id: '1', name: 'Google Chrome', exePath: 'chrome.exe', action: 'proxy', enabled: true },
      { id: '2', name: 'Steam Client', exePath: 'steam.exe', action: 'direct', enabled: true },
      { id: '3', name: 'Blocked App', exePath: 'malware.exe', action: 'block', enabled: true },
    ];

    const dns: DnsConfig = {
      mode: 'fakeip',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      servers: [
        { id: 'custom-1', tag: 'custom-dns', address: 'tls://8.8.8.8:853', detour: 'proxy' },
      ],
    };

    const config = ConfigGenerator.generate('node-test', [sampleNode], [], appRules, dns, defaultSettings);
    const tempConfigPath = path.resolve(__dirname, 'temp_routing_test_config.json');
    fs.writeFileSync(tempConfigPath, JSON.stringify(config, null, 2), 'utf-8');

    const singBoxExe = path.resolve(__dirname, '../../bin/sing-box.exe');
    try {
      await execFileAsync(singBoxExe, ['check', '-c', tempConfigPath]);
      assert.ok(true, 'sing-box check succeeded for app routing and DNS');
    } finally {
      if (fs.existsSync(tempConfigPath)) {
        fs.unlinkSync(tempConfigPath);
      }
    }
  });

  test('App process rules follow domain/IP rules and take precedence over automatic fallback', () => {
    // 修复回归:进程规则(chrome.exe→proxy)此前排在分流规则之前,导致国内站也被送进代理
    const dns: DnsConfig = {
      mode: 'standard',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      servers: [],
    };
    const rules: RouteRule[] = [
      { id: 'rule-lan', name: '局域网直连', enabled: true, ip: ['geoip:private'], outbound: 'direct' },
      { id: 'rule-cn', name: '国内直连', enabled: true, domains: ['geosite:cn'], outbound: 'direct' },
    ];
    const appRules: AppRule[] = [
      { id: '1', name: 'Google Chrome', exePath: 'chrome.exe', action: 'proxy', enabled: true },
    ];
    const settings = { ...defaultSettings, routingMode: 'rule' as const, adaptivePublicRouting: true };

    const config = ConfigGenerator.generate('node-test', [sampleNode], rules, appRules, dns, settings);
    const gen: any[] = config.route.rules;

    const appIdx = gen.findIndex((r) => r.process_name && r.process_name.includes('chrome.exe'));
    assert.ok(appIdx > -1, 'Chrome app rule must exist');

    // 所有 rule_set 类分流规则(自定义 geoip/geosite 与模式规则)必须排在进程规则之前
    const lastRuleSetIdx = Math.max(...gen.map((r, i) => (r.rule_set ? i : -1)));
    assert.ok(
      appIdx > lastRuleSetIdx,
      `app rule (index ${appIdx}) must come after the last routing rule (index ${lastRuleSetIdx})`
    );

    const adaptiveIdx = gen.findIndex((rule) => rule.outbound === 'adaptive-public');
    assert.ok(adaptiveIdx > appIdx, 'the explicit app rule must win over automatic fallback');
  });
  test('Remote rule-set fallback never mixes download_detour with http_client', () => {
    // 回归:本地规则文件缺失时回退远程规则集,旧代码同时写 http_client + 已废弃的
    // download_detour,sing-box 1.14.3 启动即 FATAL"http_client is conflict with
    // deprecated download_detour field"(sing-box check 查不出,仅启动时暴露)
    const dns: DnsConfig = {
      mode: 'standard',
      remoteDns: 'https://1.1.1.1/dns-query',
      directDns: '223.5.5.5',
      fakeIpRange: '198.18.0.0/15',
      enableDnsRouting: true,
      servers: [],
    };
    const rules: RouteRule[] = [
      { id: 'r1', name: 'geosite telegram', enabled: true, domains: ['geosite:telegram'], outbound: 'proxy' },
      { id: 'r2', name: 'geoip google', enabled: true, ip: ['geoip:google'], outbound: 'proxy' },
    ];

    const origExists = fs.existsSync;
    (fs as any).existsSync = (p: any) =>
      typeof p === 'string' && /[\\/]rules([\\/]|$)/.test(p) ? false : origExists(p);
    try {
      const config = ConfigGenerator.generate('node-test', [sampleNode], rules, [], dns, defaultSettings);
      const remotes: any[] = config.route.rule_set.filter((rs: any) => rs.type === 'remote');
      assert.ok(remotes.length >= 4, `expected remote fallback rule-sets, got ${remotes.length}`);
      for (const rs of remotes) {
        assert.equal(rs.download_detour, undefined, `rule-set ${rs.tag} must not carry deprecated download_detour`);
        assert.equal(rs.http_client, 'default', `rule-set ${rs.tag} must keep default http_client`);
      }
    } finally {
      (fs as any).existsSync = origExists;
    }
  });
});

describe('Isolated upload checks', () => {
  test('A queued transfer waits for the preceding selector reset even after failure', async t => {
    const runner = SpeedTestRunner as any;
    const order: string[] = [];
    t.mock.method(runner, 'setSpeedtestSelector', async (id: string) => { order.push('select ' + id); return true; });
    t.mock.method(runner, 'resetSpeedtestSelector', async () => {
      await new Promise<void>(resolve => setImmediate(resolve));
      order.push('reset');
      return true;
    });
    const signal = new AbortController().signal;
    const first = runner.onTestNode('one', 9090, signal, async () => { order.push('run one'); throw Error('timeout'); });
    const second = runner.onTestNode('two', 9090, signal, async () => { order.push('run two'); return 42; });
    await assert.rejects(first, /timeout/);
    assert.equal(await second, 42);
    assert.deepEqual(order, ['select one', 'run one', 'reset', 'select two', 'run two', 'reset']);
  });

  test('A stopped core or a rejected selector must never start a probe', async t => {
    const runner = SpeedTestRunner as any;
    const select = t.mock.method(runner, 'setSpeedtestSelector', async () => false);
    const tunnel = t.mock.method(runner, 'createConnectTunnel', () => assert.fail('unexpected upload'));
    const controller = new AbortController();
    assert.equal(await SpeedTestRunner.checkUpload('test', 9090, 2081, controller.signal), 0);
    controller.abort();
    assert.equal(await SpeedTestRunner.checkUpload('test', 9090, 2081, controller.signal), 0);
    assert.equal(select.mock.callCount(), 1);
    assert.equal(tunnel.mock.callCount(), 0);
  });
});

describe('SpeedTestRunner.classifyProbeFailure', () => {
  test('Classifies probe failures into actionable Chinese reasons', () => {
    assert.match(
      SpeedTestRunner.classifyProbeFailure('open connection to x:443: reality verification failed'),
      /REALITY/
    );
    assert.match(SpeedTestRunner.classifyProbeFailure('tls: certificate verification failure'), /TLS/);
    assert.match(SpeedTestRunner.classifyProbeFailure('exchange4: context deadline exceeded'), /超时/);
    assert.match(SpeedTestRunner.classifyProbeFailure('lookup node.example.com: no such host'), /域名解析/);
    assert.match(SpeedTestRunner.classifyProbeFailure('dial tcp: connection refused'), /拒绝/);
    assert.match(SpeedTestRunner.classifyProbeFailure(''), /未知/);
    // 未归类的原始错误应原样透出,不吞信息
    assert.match(SpeedTestRunner.classifyProbeFailure('something odd happened'), /something odd happened/);
  });
});

import { parseDnsAddress } from '../utils/dnsAddress';

describe('Enterprise address evidence', () => {
  function company(id:string, priority:number):VpnProfile {
    return {id, name:id, protocol:'softether', gateway:{host:id+'.example.org',port:443},
      username:'',authMethod:'',loginDomain:'',rememberPassword:false,rememberSession:false,tls:{},
      targets:[{domains:['work.example.org'],cidrs:['10.42.0.0/16'],ports:['443','8100:8200']}],
      hosts:{},bindInterface:'',socksPort:0,dnsPort:0,routingPriority:priority};
  }
  function connected():VpnSnapshot {
    const state = {state:'connected' as const,generation:1,trafficProtected:true};
    return {profiles:[company('west',40),company('east',10)],encryptionAvailable:false,
      states:{west:{...state},east:{...state}},state};
  }
  test('enterprise priority applies to live routes and retained guards, never offline unprotected profiles', () => {
    const snapshot=connected();
    const query=parseDestination('https://dev.work.example.org:8123/a')!;
    const hits=()=>vpnMatches(query,snapshot);
    assert.deepEqual(hits().map(m=>m.profile.id), ['east','west']);
    assert.equal(vpnPrediction(hits(),true)?.id,'east');
    assert.equal(vpnPrediction(hits(),false)?.id,undefined);
    snapshot.states.east.state='reconnect_wait';
    assert.equal(vpnPrediction(hits(),true)?.label,'地址保护 · east');
    snapshot.states.east.trafficProtected=false;
    assert.equal(vpnPrediction(hits(),true)?.id,'west');
    assert.match(vpnPrediction(hits(),true)!.reason,/排在前面的接入/);
    snapshot.profiles[0].routingPriority=10;
    snapshot.states.east.state='connected';
    assert.equal(vpnPrediction(hits(),true)?.id,'west');
    assert.equal(vpnPrediction([],true),undefined);
  });
  test('a company service uses just its host and TCP port across diagnosis and quick add', () => {
    for (const [value, host, port, target] of [
      ['https://Office.example.org:9443/login?ticket=sso#x','office.example.org',9443,'office.example.org'],
      ['http://intra/help','intra',80,'intra'],
      ['10.0.0.8：8443','10.0.0.8',8443,'10.0.0.8/32'],
    ] as const) {
      const d=parseDestination(value)!;
      assert.equal(d.host,host);
      assert.equal(d.port,port);
      assert.deepEqual(parseDestination(d.origin),d);
      assert.deepEqual(vpnServiceTarget(d),{
        domains:d.ip ? [] : [target], cidrs:d.ip ? [target] : [], ports:[String(port)],network:'tcp',
      });
      assert.equal(matchesVpnTarget(d,vpnServiceTarget(d)!),true);
      assert.equal(matchesVpnTarget({...d,port:port+1},vpnServiceTarget(d)!),false);
    }
    const ipv6=parseDestination('[fd00:0::1]:8022')!;
    assert.equal(ipv6.host,'fd00::1');
    assert.equal(ipv6.port,8022);
    assert.equal(vpnServiceTarget(ipv6),undefined);
    for (const raw of ['https://user:pass@company.example','ftp://corp','10.1','192.168.256.1',
      '10.0.0.1:', '192.168.0.8:65536','0x7f000001','vpn.example:0']) {
      assert.equal(parseDestination(raw),undefined,raw);
    }
    const d=parseDestination('10.42.0.8:8123')!;
    const r=connected().profiles[0].targets[0];
    assert.equal(matchesVpnTarget(d,r),true);
    assert.equal(matchesVpnTarget(d,{...r,guardOnly:true}),false);
    assert.equal(matchesVpnTarget(d,{...r,network:'udp'}),false);
    assert.equal(matchesVpnTarget(d,{...r,ports:['443']}),false);
    assert.equal(matchesVpnTarget(d,{...r,cidrs:['10.42.0.7/32']}),false);
  });
  test('an address-only guard cannot be mistaken for a permitted TCP route', () => {
    const snapshot=connected();
    const check=(raw:string)=>vpnPrediction(vpnMatches(parseDestination(raw)!, snapshot),true);
    assert.equal(check('10.42.0.20')?.label,'企业 VPN · east');
    assert.equal(check('10.42.0.20:8181')?.label,'企业 VPN · east');
    assert.equal(check('10.42.0.20:8080')?.label,'地址保护 · east');
    snapshot.profiles[1].targets[0].network='udp';
    assert.equal(check('work.example.org')?.label,'地址保护 · east');
    snapshot.profiles[1].targets[0].guardOnly=true;
    snapshot.profiles[1].targets[0].network=undefined;
    assert.equal(check('work.example.org')?.label,'地址保护 · east');
    assert.equal(check('notwork.example.org'),undefined);
    snapshot.profiles[1].hosts={'files.example.org':['fd00::3']};
    assert.equal(check('files.example.org')?.id,'east');
    assert.equal(check('[fd00:0:0:0::3]')?.id,'east');
    snapshot.states.east.resources={hosts:{'files.example.org':['10.24.5.5'],'backup.example.org':['10.24.5.6']},
      dnsServers:[],targets:[]};
    assert.deepEqual(vpnMatches(parseDestination('files.example.org')!,snapshot)[0].sources,['固定解析']);
    assert.equal(check('10.24.5.5'),undefined);
    assert.equal(check('10.24.5.6')?.id,'east');
    snapshot.discoveredTargets={east:[{domains:[],cidrs:['192.168.1.9/32']}]};
    assert.equal(check('192.168.1.9')?.id,undefined);
    assert.equal(check('192.168.1.9')?.label,'自动识别的企业资源');
  });
});

describe('Website and IP routing', () => {
  const userRules: RouteRule[] = [
    {id:'site', enabled:true, name:'*.docs.example', domains:['*.docs.example'], outbound:'direct'},
    {id:'private', enabled:true, name:'192.168.*', ip:['192.168.*'], outbound:'direct'},
    {id:'origin', enabled:true, name:'chat.example', domains:['chat.example'], outbound:'proxy'},
    {id:'off', enabled:false, name:'Off', domains:['disabled.example'], outbound:'direct'},
  ];
  test('the UI and saved rules use the same notation and remove URL components', () => {
    const items = parseSites(' *.DOCS.example，192.168.*;*.docs.example.\nhttps://Chat.Example:8443/path?a=b,c#frag');
    assert.deepEqual(items.map(p => p.text), ['*.docs.example', '192.168.*', 'chat.example']);
    assert.deepEqual(parseRuleDomains('*.intranet\nHELLO.Example\nregexp:^X\\.net$\nkeyword:test\ngeosite:cn'),
      ['*.intranet', 'hello.example', 'regexp:^X\\.net$', 'keyword:test', 'geosite:cn']);
    assert.equal(sitePattern('*.例子.测试').text, '*.xn--fsqu00a.xn--0zwm56d');
    assert.equal(addressPattern('https://[fd00::1]:443/admin').text, 'fd00::1');
    assert.equal(addressPattern('fd00:0:0::/64').value,'fd00::/64');
    for (const invalid of ['*', '*.*', 'a.*.example','*.192.168.1.2','http://user:pass@docs.example',
      'ftp://invalid.example','.example.test', '1.2.3.999','10.256.*','10.*.3','001.2.3.*','10.1.2.3/33',
      'full:abc.example','domain:abc.example','http:///docs.example','foo\\bar', 'http://bad.example:0']) {
      assert.throws(() => sitePattern(invalid), invalid);
    }
    assert.ok(!validSiteRule({...userRules[0], domains:['bad*input']}));
  });
  test('wildcards use hostname boundaries and whole IPv4 octets', () => {
    for (const host of ['docs.example','a.docs.example','a.b.docs.example']) assert.ok(matchesSite(host, '*.docs.example'));
    for (const host of ['notdocs.example','docs.example.net','docs.examplex']) assert.ok(!matchesSite(host, '*.docs.example'));
    assert.deepEqual(configuredMatches(parseDestination('https://chat.example:8443/path')!, userRules).map(r=>r.id), ['origin']);
    assert.deepEqual(configuredMatches(parseDestination('other.chat.example')!, userRules), []);
    assert.deepEqual(configuredMatches(parseDestination('disabled.example')!, userRules), []);
    for (const [pattern, cidr, edge, other] of [
      ['10.*','10.0.0.0/8','10.255.255.255','11.0.0.0'],
      ['192.168.*','192.168.0.0/16','192.168.255.255','192.169.0.0'],
      ['192.168.100.*','192.168.100.0/24','192.168.100.255','192.168.101.0'],
    ]) {
      assert.equal(addressPattern(pattern).value, cidr);
      assert.ok(containsAddress(pattern, cidr.split('/')[0]));
      assert.ok(containsAddress(pattern, edge));
      assert.ok(!containsAddress(pattern, other));
    }
    assert.deepEqual(configuredMatches(parseDestination('192.168.32.44')!, userRules).map(r=>r.id), ['private']);
  });
  test('Windows bypass list respects order, disabled rules and app blocks', () => {
    assert.deepEqual(windowsExclusions(userRules, []), ['docs.example','*.docs.example','192.168.*']);
    for (const domain of ['*.example','*.docs.example','git.docs.example','*.dev.docs.example']) {
      const entry = {id:'h',domain,ip:'192.0.2.3',enabled:true};
      assert.deepEqual(windowsBypass(userRules, [], true, [entry])[1], ['192.168.*']);
      assert.deepEqual(windowsExclusions(userRules, [], [{...entry,enabled:false}]), ['docs.example','*.docs.example','192.168.*']);
    }
    assert.deepEqual(windowsExclusions([userRules[2], ...userRules], []), []);
    assert.deepEqual(windowsExclusions([{...userRules[0], port:'443'}], []), []);
    assert.deepEqual(windowsExclusions(userRules, [{id:'b',name:'B',exePath:'test.exe',enabled:true,action:'block'}]), []);
  });
  test('LAN, app blocks and ad filtering obey the visible order and state', () => {
    const lan:RouteRule={id:'rule-lan',enabled:true,name:'LAN',outbound:'direct',ip:['geoip:private']};
    const ads:RouteRule={id:'rule-adblock',enabled:false,name:'Ads',outbound:'block',domains:['geosite:category-ads-all']};
    const override = {...userRules[1],outbound:'proxy'};
    const block:AppRule={id:'b',name:'B',exePath:'test.exe',enabled:true,action:'block'};
    const dns:DnsConfig={mode:'standard',remoteDns:'https://1.1.1.1/dns-query',directDns:'223.5.5.5',
      enableDnsRouting:false, fakeIpRange:'198.18.0.0/15',servers:[]};
    const build=(rules:RouteRule[])=>ConfigGenerator.generate(sampleNode.id,[sampleNode],rules,[block],dns,defaultSettings);
    const first=build([override,lan,ads]);
    const list=first.route.rules;
    const lanAt=list.findIndex((r:any)=>r.ip_is_private);
    assert.ok(lanAt>list.findIndex((r:any)=>r.ip_cidr?.includes('192.168.0.0/16') && r.outbound==='proxy'));
    assert.ok(lanAt>list.findIndex((r:any)=>r.process_name?.includes('test.exe') && r.action==='reject'));
    assert.equal(list.filter((r:any)=>r.rule_set?.includes('geoip-private')).length,1);
    assert.ok(!list.some((r:any)=>r.rule_set?.includes('geosite-category-ads-all')));
    assert.ok(!first.dns.rules.some((r:any)=>r.rule_set?.includes('geosite-cn')));
    const second=build([{...lan,enabled:false},{...ads,enabled:true}]);
    assert.ok(!second.route.rules.some((r:any)=>r.ip_is_private || r.rule_set?.includes('geoip-private')));
    assert.equal(second.route.rules.filter((r:any)=>r.rule_set?.includes('geosite-category-ads-all')).length,1);
    assert.deepEqual(windowsBypass([lan,override],[]),[true,[]]);
    assert.deepEqual(windowsBypass([override,lan],[]),[false,[]]);
    assert.deepEqual(windowsBypass([{...lan,enabled:false}],[]),[false,[]]);
    assert.deepEqual(windowsBypass([lan],[block]),[false,[]]);
    assert.deepEqual(windowsBypass([userRules[0],lan],[]),[true,['docs.example','*.docs.example']]);
  });
  test('UDP, encrypted and IPv6 resolvers share one parser with inline validation', () => {
    assert.deepEqual(parseDnsAddress('[2001:db8::1]:5353'),{type:'udp',server:'2001:db8::1',server_port:5353});
    assert.deepEqual(parseDnsAddress('2001:db8::1'),{type:'udp',server:'2001:db8::1',server_port:53});
    assert.deepEqual(parseDnsAddress('https://resolver.example:8443'),{type:'https',server:'resolver.example',server_port:8443,path:'/dns-query'});
    assert.deepEqual(parseDnsAddress('tls://dns.example'),{type:'tls',server:'dns.example',server_port:853});
    assert.deepEqual(parseDnsAddress('local'),{type:'local'});
    for (const bad of ['https://','udp://1.1.1.1:0','999.1.1.1','https://user@dns.example','10.0.0.1:65536','1.1.1.1:a','udp://a.example/path']) {
      assert.throws(()=>parseDnsAddress(bad));
    }
  });
  test('check the exact generated proxy and TUN configs offline', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bluewing-websites-'));
    try {
      for (const tunEnabled of [false, true]) {
        const dns: DnsConfig = { mode:tunEnabled?'fakeip':'standard', remoteDns:'https://1.1.1.1/dns-query',
          directDns:'223.5.5.5',fakeIpRange:'198.18.0.0/15',enableDnsRouting:true,servers:[] };
        const config = ConfigGenerator.generate(sampleNode.id,[sampleNode],userRules,[],dns,{...defaultSettings,tunEnabled});
        assert.ok(config.route.rules.some((r:any) => r.domain_suffix?.includes('docs.example') && r.outbound === 'site-direct'));
        assert.ok(config.route.rules.some((r:any) => r.ip_cidr?.includes('192.168.0.0/16') && r.outbound === 'direct'));
        assert.ok(config.route.rules.some((r:any) => r.domain?.includes('chat.example') && r.outbound === 'proxy'));
        assert.ok(!JSON.stringify(config).includes('disabled.example'));
        assert.equal(config.dns.rules.find((r:any) => r.domain_suffix?.includes('docs.example'))?.server,'dns-local');
        const file = path.join(dir,'config.json');
        fs.writeFileSync(file, JSON.stringify(config));
        if (process.platform === 'win32') await execFileAsync(path.resolve('bin/sing-box.exe'), ['check','-c',file],
          {windowsHide:true,cwd:dir,timeout:10000});
      }
    } finally { fs.rmSync(dir, { recursive:true, force:true }); }
  });
  test('company totals exclude an app’s public and direct connections', () => {
    const path = {active:3,matched:true,final:false,downloadSpeed:7,uploadSpeed:8,totalDownload:71,totalUpload:81};
    const input = [{ ...path, downloadSpeed:999, name:'sample.exe',recentDownload:0,recentUpload:0,
      paths:['corp-out-team','node-x','direct','corp-packet-team'].map(tag=>({...path,tag}))}];
    const [result] = companyTraffic(input);
    assert.equal(result.downloadSpeed,14);
    assert.equal(result.totalUpload,162);
    assert.equal(result.paths?.length,2);
    assert.equal(input[0].paths.length,4);
  });
});
