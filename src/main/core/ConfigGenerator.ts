import path from 'path';
import fs from 'fs';
import { attachProtocolPairs } from './ProtocolPair';
import { coreApiSecret } from '../security/CoreApiAuth';
import { ProxyNode, RouteRule, AppRule, DnsConfig, AppSettings, VpnSplitConfig } from '../../types';
import { isValidDomain, isValidIpLiteral } from '../../utils/ip';
import { VpnRuntime } from '../../types/corporateVpn';
import { ADAPTIVE_PUBLIC_OUTBOUND, applyCorporateConfig } from '../vpn/CorporateConfig';
import { canBackUpUpload, smuxOptions, supportsIndependentConnection } from '../../utils/routingPools';

export class ConfigGenerator {
  // Keep rule IDs outside the core's JSON and bind them to this exact generation.
  static readonly rulePaths = new WeakMap<object, Map<string, { ruleId: string; nodeId: string }>>();
  /**
   * Generates the configuration for BlueWing's maintained sing-box core.
   */
  public static generate(
    activeNodeId: string,
    nodes: ProxyNode[],
    rules: RouteRule[],
    appRules: AppRule[],
    dns: DnsConfig,
    settings: AppSettings,
    forceDisableTun?: boolean,
    corporateRuntime?: VpnRuntime,
    vpn?: VpnSplitConfig | null
  ): Record<string, any> {
    const selected = nodes.find(n => n.id === activeNodeId) || nodes[0];
    if (settings.routingMode !== 'direct' && selected?.credentialsUnavailable) throw new Error('所选节点凭据暂时不可读取，请重新填写密码或添加节点');
    nodes = nodes.filter(n => !n.credentialsUnavailable);
    const activeNode = nodes.find((n) => n.id === activeNodeId) || nodes[0];

    // 1. Inbounds
    const inbounds: any[] = [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: settings.allowLan ? '0.0.0.0' : '127.0.0.1',
        listen_port: settings.mixedPort || 2080,
      },
      {
        type: 'mixed',
        tag: 'speedtest-in',
        listen: '127.0.0.1',
        listen_port: (settings.mixedPort || 2080) + 1,
      },
    ];

    if (settings.inboundAuth && settings.inboundUser && settings.inboundPass) {
      inbounds[0].users = [
        {
          username: settings.inboundUser,
          password: settings.inboundPass,
        },
      ];
    }

    const useTun = settings.tunEnabled && !forceDisableTun;
    // VPN 共存期间强制关闭 strict_route:其 WFP 过滤会掐断其他 VPN 适配器的流量
    const strictRoute = vpn && vpn.adapterName ? false : settings.tunStrictRoute || false;
    if (useTun) {
      const tunInbound: any = {
        type: 'tun',
        tag: 'tun-in',
        interface_name: 'BlueWingTun',
        address: settings.tunIPv6
          ? ['172.19.0.1/30', 'fdfe:dcba:9876::1/126']
          : ['172.19.0.1/30'],
        mtu: settings.tunMtu || 9000,
        auto_route: settings.tunAutoRoute !== false,
        strict_route: strictRoute,
        endpoint_independent_nat: settings.tunEndpointIndependentNat !== false,
      };

      // `native` 堆栈通过省略 stack 字段表达;显式选择 system/gvisor/mixed 时才写入 legacy stack
      if (settings.tunStack && settings.tunStack !== 'native') {
        tunInbound.stack = settings.tunStack;
      }

      inbounds.push(tunInbound);
    }

    // 2. Outbounds
    const outbounds: any[] = [];

    // System outbounds
    outbounds.push({ type: 'direct', tag: 'direct' });
    outbounds.push({ type: 'block', tag: 'block' });
    // VPN 内网出站:显式绑定到 VPN 虚拟网卡,覆盖 route.auto_detect_interface 的
    // "绑物理网卡"默认——内网路由只存在于 VPN 网卡上,绑物理网卡的 direct 连接
    // 会被路由约束判不可达。经此出站的连接即"经应用转发,再交还 VPN"的数据面。
    if (vpn && vpn.adapterName) {
      outbounds.push({
        type: 'direct',
        tag: 'vpn-corp',
        bind_interface: vpn.adapterName,
      });
    }

    // Node outbounds;WireGuard 自 sing-box 1.11 起走 endpoint 架构,不再是普通出站
    const nodeTags: string[] = [];
    const endpoints: any[] = [];
    for (const node of nodes) {
      if (node.type === 'wireguard') {
        const ep = this.buildWireGuardEndpoint(node);
        if (ep) {
          endpoints.push(ep);
          nodeTags.push(ep.tag);
        }
        continue;
      }
      const nodeOutbound = this.buildNodeOutbound(node);
      if (nodeOutbound) {
        // SMUX has no session heartbeat. Probe the underlying idle TCP socket
        // before a silent disconnect can strand new streams on the same link.
        // Keep these runtime defaults out of raw imports and legacy matching.
        if (!node.rawOutbound && nodeOutbound.multiplex?.enabled && nodeOutbound.multiplex.protocol === 'smux') {
          nodeOutbound.tcp_keep_alive = '20s';
          nodeOutbound.tcp_keep_alive_interval = '5s';
        }
        outbounds.push(nodeOutbound);
        nodeTags.push(nodeOutbound.tag);
      }
    }

    // No subscription is required for company VPN access. Direct mode also keeps
    // ordinary traffic local even when the user has saved proxy nodes.
    const directOnly = nodeTags.length === 0 || settings.routingMode === 'direct';
    // 1) Main proxy selector (user live traffic)
    const validMainTag = (activeNode && nodeTags.includes(`node-${activeNode.id}`))
      ? `node-${activeNode.id}`
      : (nodeTags[0] || 'direct');

    outbounds.unshift({
      type: 'selector',
      tag: 'proxy',
      outbounds: directOnly ? ['direct'] : nodeTags,
      default: directOnly ? 'direct' : validMainTag,
    });
    // Probes can delay a cold HTTPS request and can select a direct route.
    // Keep unmatched traffic on the selected proxy unless explicitly opted in.
    if (!directOnly && !useTun && settings.routingMode === 'rule' && settings.adaptivePublicRouting === true) {
      outbounds.push({
        type: 'bluewing-adaptive',
        tag: ADAPTIVE_PUBLIC_OUTBOUND,
        proxy: 'proxy',
        direct: 'direct',
        alternate_dns: 'remote-dns',
      });
    }

    // 2) Dedicated speedtest selector (isolated for speed testing, never touches 'proxy')
    outbounds.push({
      type: 'selector',
      tag: 'speedtest-selector',
      outbounds: ['direct', ...nodeTags],
      default: 'direct',
    });

    // 3. DNS Configuration (Sing-box 1.14 compliant)
    // Note: direct-dns must NOT have detour: 'direct' because detour to empty direct outbound is fatal in sing-box
    const dnsServers: any[] = [
      this.parseDnsServer('remote-dns', directOnly ? (dns.directDns || '223.5.5.5') : (dns.remoteDns || 'https://1.1.1.1/dns-query'), directOnly ? undefined : 'proxy'),
      this.parseDnsServer('direct-dns', dns.directDns || '223.5.5.5'),
      {
        tag: 'dns-local',
        type: 'local',
      },
    ];

    if (dns.servers && Array.isArray(dns.servers)) {
      for (const s of dns.servers) {
        if (!s || !s.tag || !s.address) continue;
        if (['remote-dns', 'direct-dns', 'dns-local', 'fakeip-dns', 'vpn-dns'].includes(s.tag)) continue;
        dnsServers.push(this.parseDnsServer(s.tag, s.address, s.detour));
      }
    }

    // Imported outbounds may reference the subscription's system resolver by
    // tag. Keep that alias available without overriding a user-defined resolver.
    const needsLocalAlias = outbounds.some((outbound) =>
      outbound.domain_resolver === 'local' || outbound.domain_resolver?.server === 'local');
    if (needsLocalAlias && !dnsServers.some((server) => server.tag === 'local')) {
      dnsServers.push({ tag: 'local', type: 'local' });
    }

    // VPN 内网 DNS:查询经 vpn-corp 出站乘车企业 DNS(服务器在 VPN 网段内,
    // 物理/默认路由不可达),供内网域名后缀规则使用
    const vpnDnsReady = !!((vpn && (vpn.adapterName || vpn.wireguard)) && vpn.dnsServers && vpn.dnsServers.length > 0);
    if (vpnDnsReady && vpn) {
      dnsServers.push(this.parseDnsServer('vpn-dns', vpn.dnsServers[0], vpn.wireguard ? 'vpn-wg' : 'vpn-corp'));
    }

    if (dns.mode === 'fakeip') {
      dnsServers.unshift({
        tag: 'fakeip-dns',
        type: 'fakeip',
        inet4_range: dns.fakeIpRange || '198.18.0.0/15',
        inet6_range: 'fc00::/18',
      });
    }

    const dnsRules: any[] = [];

    // 应用内 Hosts 映射:生成 predefined DNS 规则直接返回固定记录(不修改系统 hosts)。
    // 必须排在 fakeip 规则之前,否则 fakeip 模式会先接管全部查询导致映射永不生效。
    for (const rule of this.buildHostsDnsRules(dns)) {
      dnsRules.push(rule);
    }

    // VPN 内网域名走企业 DNS:必须排在 fakeip 接管规则之前——fakeip 的 inbound
    // 通配会吞掉后续所有规则;内网域名拿到真实 IP 后由 ip_cidr 规则送进 vpn-corp。
    // 后缀去重 + 去掉起始句点(domain_suffix 语义即后缀匹配)
    if (vpnDnsReady && vpn) {
      const suffixes = ConfigGenerator.normalizeDomainSuffixes(vpn.domainSuffixes);
      if (suffixes.length > 0) {
        dnsRules.push({
          domain_suffix: suffixes,
          server: 'vpn-dns',
        });
      }
    }

    // 引擎 VPN 固定域名解析:predefined 直接返回固定记录(与 corporate/应用内
    // Hosts 同语义);不依赖 vpnDnsReady——固定记录无需查询任何 DNS 服务器
    for (const rule of ConfigGenerator.buildPredefinedHostsRules(vpn?.hosts)) {
      dnsRules.push(rule);
    }

    if (dns.mode === 'fakeip') {
      dnsRules.push({
        inbound: useTun ? ['tun-in', 'mixed-in'] : ['mixed-in'],
        server: 'fakeip-dns',
      });
    }

    // Direct resolution rules for domestic domains
    dnsRules.push(
      {
        rule_set: ['geosite-cn'],
        server: 'direct-dns',
      },
      {
        domain_suffix: [
          '.cn',
          'baidu.com',
          'qq.com',
          'alipay.com',
          'taobao.com',
          'jd.com',
          'bilibili.com',
          'zhihu.com',
          '163.com',
          'sina.com.cn',
          'weibo.com',
        ],
        server: 'direct-dns',
      },
      {
        clash_mode: 'direct',
        server: 'direct-dns',
      },
      {
        clash_mode: 'global',
        server: 'remote-dns',
      }
    );

    const dnsConfig: any = {
      servers: dnsServers,
      rules: dnsRules,
      final: 'remote-dns',
      strategy: 'prefer_ipv4',
      reverse_mapping: true,
    };

    if (settings.dnsCache !== false) {
      dnsConfig.cache_capacity = 4096;
    }

    // 4. HTTP Clients for remote rule sets (Mandatory in Sing-box 1.14)
    // Note: Do not set detour: 'direct' here to avoid empty direct outbound error
    const http_clients = [
      {
        tag: 'default',
      },
    ];

    // 5. Route Rules & Rule Sets
    // 静态规则集优先使用本地文件(用户数据目录的最新更新版 > 安装包内置版,零网络依赖);
    // 单个文件缺失时该条回退远程 + cache_file 兜底,保证配置始终可生成
    const rulesDir = this.locateRulesDir();
    const mkRuleSet = (tag: string, file: string, remotePath: string): any => {
      if (rulesDir) {
        const localPath = path.join(rulesDir, file);
        if (fs.existsSync(localPath)) {
          return { tag, type: 'local', format: 'binary', path: localPath.replace(/\\/g, '/') };
        }
      }
      return {
        tag,
        type: 'remote',
        format: 'binary',
        url: `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/${remotePath}`,
        // 下载走 default http_client(未设 detour 即直连,不依赖尚未就绪的代理出站),
        // 成功后随 experimental.cache_file 落盘缓存,后续启动零网络依赖(冷缓存遇
        // CDN 阻断会 FATAL,由应用重试)。注意不能同时写 download_detour:
        // sing-box 1.14 起与 http_client 字段冲突,启动即 FATAL(check 查不出来)
        http_client: 'default',
      };
    };

    const ruleSets: any[] = [
      mkRuleSet('geosite-cn', 'geosite-cn.srs', 'geosite/cn.srs'),
      mkRuleSet('geoip-cn', 'geoip-cn.srs', 'geoip/cn.srs'),
      mkRuleSet('geosite-category-ads-all', 'geosite-category-ads-all.srs', 'geosite/category-ads-all.srs'),
      mkRuleSet('geoip-private', 'geoip-private.srs', 'geoip/private.srs'),
    ];

    const routeRules: any[] = [
      {
        inbound: ['speedtest-in'],
        outbound: 'speedtest-selector',
      },
      {
        action: 'sniff',
      },
      {
        protocol: 'dns',
        action: 'hijack-dns',
      },
      {
        port: [53],
        action: 'hijack-dns',
      },
      {
        rule_set: ['geosite-category-ads-all'],
        action: 'reject',
      },
    ];

    // VPN 共存分流:必须排在 ip_is_private/geoip-private 直连规则之前——
    // 私网规则会先把 10.x/172.16.x 等内网地址判直连(而 direct 出站绑定物理网卡,
    // 内网路由不在其上,等于不可达),VPN 规则必须先于它命中。引擎进程自身
    // (openvpn/openconnect 的隧道流量)固定 direct 出物理网卡,避免被 TUN 回收
    // 或被代理(企业网关常对代理出口 IP 风控)。
    // WireGuard 型 VPN 无外部网卡:注入 sing-box 原生 endpoint(vpn-wg),
    // 内网 CIDR/域名直接路由到该隧道,其余流量照常走代理节点。
    const vpnActive = !!(vpn && (vpn.adapterName || vpn.wireguard));
    if (vpnActive && vpn) {
      const vpnOutboundTag = vpn.wireguard ? 'vpn-wg' : 'vpn-corp';
      if (!vpn.wireguard) {
        routeRules.push({
          process_name: ['openvpn.exe', 'openconnect.exe'],
          outbound: 'direct',
        });
      }
      const vpnSuffixes = ConfigGenerator.normalizeDomainSuffixes(vpn.domainSuffixes);
      if (vpnSuffixes.length > 0) {
        routeRules.push({
          domain_suffix: vpnSuffixes,
          outbound: vpnOutboundTag,
        });
      }
      // 固定解析的域名精确匹配走 VPN(先于全局 Hosts 映射的 direct 规则,
      // 本块在其之前注入;corporate 的 hosts 同样路由进 VPN 而非直连)
      const vpnHostDomains = Object.keys(vpn.hosts || {});
      if (vpnHostDomains.length > 0) {
        routeRules.push({
          domain: vpnHostDomains,
          outbound: vpnOutboundTag,
        });
      }
      const vpnCidrs = ConfigGenerator.normalizeCidrs(vpn.routes);
      if (vpnCidrs.length > 0) {
        routeRules.push({
          ip_cidr: vpnCidrs,
          outbound: vpnOutboundTag,
        });
      }
      // WireGuard endpoint 自 sing-box 1.11 起独立于 outbounds,allowed_ips 收敛为
      // 内网段(路由含义由上面的分流规则承担)
      if (vpn.wireguard) {
        const wg = vpn.wireguard;
        const peer: any = {
          address: wg.server,
          port: wg.port,
          public_key: wg.peerPublicKey,
          allowed_ips: ConfigGenerator.normalizeCidrs(vpn.routes),
        };
        if (wg.presharedKey) peer.pre_shared_key = wg.presharedKey;
        endpoints.push({
          type: 'wireguard',
          tag: 'vpn-wg',
          address: [wg.localAddress],
          private_key: wg.privateKey,
          peers: [peer],
          mtu: wg.mtu || 1420,
        });
      }
    }

    // Hosts 映射域名固定直连:带域名的连接在规则评估时不会先解析,ip_is_private/
    // 自定义 IP 规则不生效,兜底会进代理出站——域名被发往远端节点解析,本地映射
    // (predefined)与"公网无记录的内网域名"随之全部落空。直连出站经规则管道解析,
    // 映射 IP 才能真正落到连接上(与系统 hosts 的语义一致)。
    const hostsRuleDomains = ConfigGenerator.validHostsRecords(dns).map((h) => h.domain);
    if (hostsRuleDomains.length > 0) {
      routeRules.push({
        domain: hostsRuleDomains,
        outbound: 'direct',
      });
    }

    // LAN & Private IP bypass
    if (settings.systemProxyBypassLan !== false) {
      routeRules.push(
        {
          ip_is_private: true,
          outbound: 'direct',
        },
        {
          rule_set: ['geoip-private'],
          outbound: 'direct',
        }
      );
    }

    // App rules (Windows process routing)——block 保持最前:进程"阻止"不可被任何直连规则绕过
    for (const app of appRules) {
      if (!app.enabled || app.action !== 'block') continue;
      const ruleItem = this.buildAppRouteRule(app);
      if (ruleItem) routeRules.push(ruleItem);
    }

    // Private outbounds are purposefully absent from both user selectors.
    // Each enabled rule gets its own transport, even for the same node.
    let poolIndex = 0;
    const rulePaths = new Map<string, { ruleId: string; nodeId: string }>();
    for (const r of rules) {
      if (!r.enabled) continue;
      const ruleObj: any = {};
      if (r.outbound === 'block') {
        ruleObj.action = 'reject';
      } else if (directOnly) {
        ruleObj.outbound = 'direct';
      } else if (r.outbound === 'proxy' || r.outbound === 'direct') {
        ruleObj.outbound = r.outbound;
      } else if (r.independentConnection === true) {
        const target = nodes.find(n => n.id === r.outbound);
        const source = outbounds.find(o => o.tag === `node-${r.outbound}`);
        if (source && supportsIndependentConnection(target)) {
          const index = ++poolIndex;
          const pooled = `rule-pool-${index}`;
          const managed = target?.type === 'vless' && !target.rawOutbound && source.multiplex?.protocol === 'smux';
          const mode = !managed ? 'reuse' : r.independentMode === 'fresh' ? 'fresh'
            : r.independentMode === 'reuse' || settings.clashApiEnabled === false ? 'reuse' : 'auto';
          ruleObj.outbound = pooled;
          if (mode !== 'fresh') outbounds.push({ ...source, tag: pooled });
          if (mode === 'fresh' || mode === 'auto') {
            const fresh = { ...source, tag: `rule-fresh-${index}` };
            delete fresh.multiplex;
            outbounds.push(fresh);
            ruleObj.outbound = fresh.tag;
            if (mode === 'auto') {
              ruleObj.outbound = `rule-path-${index}`;
              rulePaths.set(ruleObj.outbound, { ruleId: r.id, nodeId: r.outbound });
              const choices = [pooled, fresh.tag];
              const backup = r.uploadFallbackId && nodes.find(n => n.id === r.uploadFallbackId);
              if (backup && canBackUpUpload(backup, r.outbound) && nodeTags.includes(`node-${backup.id}`)) {
                choices.push(`node-${backup.id}`);
              }
              outbounds.push({
                type: 'selector', tag: ruleObj.outbound, outbounds: choices,
                default: pooled, interrupt_exist_connections: false,
              });
            }
          }
        } else if (source) {
          // Turning off multiplexing still preserves the fixed server.
          ruleObj.outbound = source.tag;
        } else {
          // Never send a missing dedicated node's traffic to another provider.
          ruleObj.action = 'reject';
        }
      } else if (nodes.some((n) => n.id === r.outbound)) {
        ruleObj.outbound = `node-${r.outbound}`;
      } else {
        ruleObj.outbound = 'proxy';
      }

      if (r.domains && r.domains.length > 0) {
        const full: string[] = [];
        const domain: string[] = [];
        const keyword: string[] = [];
        const regex: string[] = [];
        const geosite: string[] = [];

        for (const d of r.domains) {
          if (d.startsWith('full:')) full.push(d.slice(5));
          else if (d.startsWith('domain:')) domain.push(d.slice(7));
          else if (d.startsWith('keyword:')) keyword.push(d.slice(8));
          else if (d.startsWith('regexp:')) regex.push(d.slice(7));
          else if (d.startsWith('geosite:')) geosite.push(d.slice(8));
          else domain.push(d);
        }

        if (full.length > 0) ruleObj.domain = full;
        if (domain.length > 0) ruleObj.domain_suffix = domain;
        if (keyword.length > 0) ruleObj.domain_keyword = keyword;
        if (regex.length > 0) ruleObj.domain_regex = regex;
        if (geosite.length > 0) {
          ruleObj.rule_set = ruleObj.rule_set || [];
          for (const g of geosite) {
            const tag = `geosite-${g}`;
            ruleObj.rule_set.push(tag);
            if (!ruleSets.some((rs) => rs.tag === tag)) {
              ruleSets.push({
                tag,
                type: 'remote',
                format: 'binary',
                url: `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geosite/${g}.srs`,
                http_client: 'default',
              });
            }
          }
        }
      }

      if (r.ip && r.ip.length > 0) {
        const cidrs: string[] = [];
        const geoip: string[] = [];
        for (const ip of r.ip) {
          if (ip.startsWith('geoip:')) geoip.push(ip.slice(6));
          else cidrs.push(ip);
        }
        if (cidrs.length > 0) ruleObj.ip_cidr = cidrs;
        if (geoip.length > 0) {
          ruleObj.rule_set = ruleObj.rule_set || [];
          for (const g of geoip) {
            const tag = `geoip-${g}`;
            ruleObj.rule_set.push(tag);
            if (!ruleSets.some((rs) => rs.tag === tag)) {
              ruleSets.push({
                tag,
                type: 'remote',
                format: 'binary',
                url: `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geoip/${g}.srs`,
                http_client: 'default',
              });
            }
          }
        }
      }

      if (r.port) {
        const ports = r.port.split(',').map((p) => p.trim()).filter(Boolean);
        const singlePorts: number[] = [];
        const portRanges: string[] = [];
        for (const p of ports) {
          if (p.includes(':')) portRanges.push(p);
          else if (!isNaN(Number(p))) singlePorts.push(Number(p));
        }
        if (singlePorts.length > 0) ruleObj.port = singlePorts;
        if (portRanges.length > 0) ruleObj.port_range = portRanges;
      }

      if (r.protocol) ruleObj.protocol = [r.protocol];
      if (r.network) ruleObj.network = [r.network];
      if (r.processName && r.processName.length > 0) ruleObj.process_name = r.processName;
      if (r.processPath && r.processPath.length > 0) ruleObj.process_path = r.processPath;

      routeRules.push(ruleObj);
    }

    // Older imports may lack either built-in. A saved entry (even disabled)
    // owns its position and state, so never append a second copy of it.
    if (settings.routingMode === 'rule') {
      if (!rules.some(r => r.id === 'rule-cn-domains')) {
        routeRules.push({ rule_set: ['geosite-cn'], outbound: 'direct' });
      }
      if (!rules.some(r => r.id === 'rule-cn-ips')) {
        routeRules.push({ rule_set: ['geoip-cn'], outbound: 'direct' });
      }
    }

    // App rules 的 proxy/direct 位于域名规则(含国内直连)之后:应用分流只接管未命中的流量,
    // 避免代理节点不可用时,浏览器进程规则抢先命中导致国内网站也全部经代理失败(体感全断网)
    for (const app of appRules) {
      if (!app.enabled || app.action === 'block') continue;
      const ruleItem = this.buildAppRouteRule(app);
      if (ruleItem) routeRules.push(ruleItem);
    }

    const finalOutbound = directOnly ? 'direct' : 'proxy';

    // 域名解析器:出站(含系统代理模式 direct 出站)的域名解析入口。
    // 注意:一旦显式指定 server tag,sing-box 会"直连该服务器"解析,完全绕过
    // dns.rules——应用内 Hosts 映射与 VPN 内网 DNS 规则(predefined/vpn-dns)
    // 在系统代理模式下将永不生效(实测:规则查询命中、出站解析 502)。
    // 因此存在启用中的 Hosts 记录或 VPN 分流时省略该字段,恢复"经规则管道解析"
    // 的行为(需子进程环境变量 ENABLE_DEPRECATED_MISSING_DOMAIN_RESOLVER=true,
    // 由 SingBoxManager 拉起核心时统一注入;本机 1.14.3 实测无该字段+env 时
    // check 即 FATAL,故两处必须成对存在)。
    const hostsEnabled = ConfigGenerator.validHostsRecords(dns).length > 0;
    const routeConfig: any = {
      default_domain_resolver: hostsEnabled || vpn ? undefined : 'direct-dns',
      default_http_client: 'default',
      rules: routeRules,
      rule_set: ruleSets,
      final: finalOutbound,
      // Binding every outbound to the default NIC prevents TUN loops, but in
      // proxy-only mode it bypasses more-specific routes from other VPN clients.
      auto_detect_interface: !!useTun,
    };
    if (routeConfig.default_domain_resolver === undefined) delete routeConfig.default_domain_resolver;

    // 6. Root Configuration
    const rootConfig: Record<string, any> = {
      log: {
        level: settings.logLevel || 'info',
        timestamp: true,
      },
      dns: dnsConfig,
      inbounds,
      outbounds,
      route: routeConfig,
      http_clients,
    };
    if (endpoints.length > 0) {
      rootConfig.endpoints = endpoints;
    }

    // Rule-set 磁盘缓存:首次成功下载后,后续启动直接命中缓存,
    // 规则源(jsdelivr)被间歇性重置时核心仍可正常启动(下载失败降级为后台重试)。
    // path 必须显式指向应用数据目录:默认相对路径 cache.db 落在工作目录(安装目录),
    // 装到 Program Files 等不可写目录时核心启动即 FATAL (Access is denied)
    rootConfig.experimental = {
      cache_file: {
        enabled: true,
        path: (process.env.BLUEWING_DATA_DIR
          ? path.join(process.env.BLUEWING_DATA_DIR, 'cache.db')
          : path.join(process.cwd(), 'cache.db')
        ).replace(/\\/g, '/'),
      },
    };

    // Clash API for GUI stats/traffic tracking
    if (settings.clashApiEnabled !== false) {
      // Application traffic needs local process ownership even without app rules.
      routeConfig.find_process = true;
      rootConfig.experimental.clash_api = {
        external_controller: `127.0.0.1:${settings.clashApiPort || 9090}`,
        external_ui: '',
        secret: coreApiSecret(),
        access_control_allow_origin: ['bluewing://app'],
        access_control_allow_private_network: false,
      };
    }

    if (!directOnly) attachProtocolPairs(rootConfig, nodes, rulePaths);
    applyCorporateConfig(rootConfig, corporateRuntime);
    this.rulePaths.set(rootConfig, rulePaths);
    return rootConfig;
  }

  /** 取启用中且域名/IP 均合法的 Hosts 记录(生成 DNS 规则与直连路由规则共用) */
  public static validHostsRecords(dns: DnsConfig): { domain: string; ip: string }[] {
    const out: { domain: string; ip: string }[] = [];
    for (const h of dns.hosts || []) {
      if (!h || !h.enabled) continue;
      const domain = String(h.domain || '').trim().toLowerCase().replace(/\.$/, '');
      const ip = String(h.ip || '').trim().replace(/^\[|\]$/g, '');
      if (isValidDomain(domain) && isValidIpLiteral(ip)) out.push({ domain, ip });
    }
    return out;
  }

  /** 域名后缀归一化:去空白/起始句点/重复,过滤明显非法项 */
  public static normalizeDomainSuffixes(list?: string[]): string[] {
    if (!Array.isArray(list)) return [];
    const out: string[] = [];
    for (const raw of list) {
      const s = String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/^\.+/, '')
        .replace(/\.$/, '');
      if (!s || /[^a-z0-9.*-]/.test(s)) continue;
      if (!out.includes(s)) out.push(s);
    }
    return out;
  }

  /** CIDR 归一化:接受 a.b.c.d/n 或裸 IP(补 /32);过滤广播/组播/非法项 */
  public static normalizeCidrs(list?: string[]): string[] {
    if (!Array.isArray(list)) return [];
    const out: string[] = [];
    for (const raw of list) {
      const s = String(raw || '').trim();
      if (!s) continue;
      let cidr = s;
      if (!s.includes('/')) {
        if (!isValidIpLiteral(s)) continue;
        cidr = s.includes(':') ? `${s}/128` : `${s}/32`;
      } else {
        const [ip, bitsStr] = s.split('/');
        if (!isValidIpLiteral(ip) || !/^\d{1,3}$/.test(bitsStr)) continue;
      }
      if (!out.includes(cidr)) out.push(cidr);
    }
    return out;
  }

  /** 定位本地规则目录:优先用户数据目录(更新规则按钮写入的最新数据),其次应用内置(随包分发);都找不到返回 null(回退远程规则) */  private static locateRulesDir(): string | null {
    const dataRules = process.env.BLUEWING_DATA_DIR
      ? path.join(process.env.BLUEWING_DATA_DIR, 'rules')
      : '';
    const candidates = [
      dataRules,
      process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'rules') : '',
      path.join(path.dirname(process.execPath || ''), 'resources', 'bin', 'rules'),
      path.join(process.cwd(), 'bin', 'rules'),
      path.join(__dirname, '../../bin/rules'),
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(path.join(c, 'geosite-cn.srs'))) {
        return c;
      }
    }
    return null;
  }

  /**
   * 应用内 Hosts 映射 -> sing-box predefined DNS 规则(sing-box 1.14 无 dns.hosts 字段,
   * 经实测以 RFC 1035 字符串记录的 answer 形式通过 check)。同域名的 IPv4/IPv6
   * 合并为单条规则的多个 answer;非法记录跳过,保证配置始终可生成。
   */
  private static buildHostsDnsRules(dns: DnsConfig): any[] {
    return ConfigGenerator.buildPredefinedRecords(
      ConfigGenerator.validHostsRecords(dns),
    );
  }

  /** 引擎 VPN 固定域名解析:域名→IP 列表 → predefined DNS 规则。
   *  与应用内 Hosts/corporate 固定解析同一套记录分组与 answer 格式;
   *  非法 IP 跳过,保证配置始终可生成。 */
  private static buildPredefinedHostsRules(hosts?: Record<string, string[]>): any[] {
    if (!hosts) return [];
    const records: Array<{ domain: string; ip: string }> = [];
    for (const [domain, ips] of Object.entries(hosts)) {
      const d = domain.trim().toLowerCase();
      if (!d || !Array.isArray(ips)) continue;
      for (const ip of ips) {
        if (typeof ip === 'string' && ip.trim()) records.push({ domain: d, ip: ip.trim() });
      }
    }
    return ConfigGenerator.buildPredefinedRecords(records);
  }

  /** 记录数组 → RFC 1035 answer 分组(同域 IPv4/IPv6 合并;非法跳过) */
  private static buildPredefinedRecords(records: Array<{ domain: string; ip: string }>): any[] {
    // domain(lowercase) -> answer 记录数组;后写入的同 IP 版本覆盖先前的
    const grouped = new Map<string, string[]>();
    for (const { domain, ip } of records) {
      const type = ip.includes(':') ? 'AAAA' : 'A';
      const rr = `${domain}. 60 IN ${type} ${ip}`;
      const list = grouped.get(domain) || [];
      const idx = list.findIndex((r) => r.includes(` IN ${type} `));
      if (idx >= 0) list[idx] = rr;
      else list.push(rr);
      grouped.set(domain, list);
    }

    const rules: any[] = [];
    for (const [domain, answer] of grouped) {
      rules.push({
        domain: [domain],
        action: 'predefined',
        rcode: 'NOERROR',
        answer,
      });
    }
    return rules;
  }

  private static parseDnsServer(tag: string, address: string, detour?: string): any {
    if (!address) {
      const server: any = {
        tag,
        type: 'udp',
        server: '223.5.5.5',
        server_port: 53,
      };
      if (detour && detour !== 'direct') server.detour = detour;
      return server;
    }

    if (address.startsWith('https://')) {
      try {
        const url = new URL(address);
        const server: any = {
          tag,
          type: 'https',
          server: url.hostname,
          server_port: url.port ? parseInt(url.port, 10) : 443,
          path: url.pathname || '/dns-query',
        };
        if (detour && detour !== 'direct') server.detour = detour;
        return server;
      } catch {
        const server: any = {
          tag,
          type: 'https',
          server: '1.1.1.1',
          server_port: 443,
          path: '/dns-query',
        };
        if (detour && detour !== 'direct') server.detour = detour;
        return server;
      }
    }

    if (address.startsWith('tls://')) {
      try {
        const url = new URL(address);
        const server: any = {
          tag,
          type: 'tls',
          server: url.hostname,
          server_port: url.port ? parseInt(url.port, 10) : 853,
        };
        if (detour && detour !== 'direct') server.detour = detour;
        return server;
      } catch {
        const server: any = {
          tag,
          type: 'tls',
          server: '8.8.8.8',
          server_port: 853,
        };
        if (detour && detour !== 'direct') server.detour = detour;
        return server;
      }
    }

    if (address.startsWith('quic://')) {
      try {
        const url = new URL(address);
        const server: any = {
          tag,
          type: 'quic',
          server: url.hostname,
          server_port: url.port ? parseInt(url.port, 10) : 853,
        };
        if (detour && detour !== 'direct') server.detour = detour;
        return server;
      } catch {
        const server: any = {
          tag,
          type: 'quic',
          server: 'dns.adguard-dns.com',
          server_port: 853,
        };
        if (detour && detour !== 'direct') server.detour = detour;
        return server;
      }
    }

    if (address === 'local') {
      const server: any = {
        tag,
        type: 'local',
      };
      if (detour && detour !== 'direct') server.detour = detour;
      return server;
    }

    const cleaned = address.replace(/^udp:\/\//, '');
    const colonIdx = cleaned.indexOf(':');
    if (colonIdx !== -1) {
      const server: any = {
        tag,
        type: 'udp',
        server: cleaned.substring(0, colonIdx),
        server_port: parseInt(cleaned.substring(colonIdx + 1), 10) || 53,
      };
      if (detour && detour !== 'direct') server.detour = detour;
      return server;
    }

    const server: any = {
      tag,
      type: 'udp',
      server: cleaned || '223.5.5.5',
      server_port: 53,
    };
    if (detour && detour !== 'direct') server.detour = detour;
    return server;
  }

  private static buildTransport(node: ProxyNode): any | undefined {
    if (!node.transport || node.transport === 'tcp') return undefined;

    // HTTP 层 Host 缺失时回退 SNI:CDN(IP 直连)节点若以裸 IP 作 Host,
    // 会被 Cloudflare 以 403 (Direct IP access not allowed) 拒绝——
    // 订阅未携带 host 参数或旧版导入的节点均无 transportHost,统一在此兜底
    const host = node.transportHost || node.sni || undefined;

    if (node.transport === 'xhttp') {
      const transport: any = {
        type: 'httpupgrade',
      };
      if (node.transportPath) transport.path = node.transportPath;
      if (host) transport.host = host;
      if (node.xhttpExtraHeaders) transport.headers = node.xhttpExtraHeaders;
      return transport;
    }

    if (node.transport === 'ws') {
      const transport: any = {
        type: 'ws',
        path: node.transportPath || '/',
      };
      if (host) {
        transport.headers = { Host: host };
      }
      return transport;
    }

    if (node.transport === 'grpc') {
      return {
        type: 'grpc',
        service_name: node.transportHost || node.transportPath || 'GunService',
      };
    }

    if (node.transport === 'http') {
      const transport: any = {
        type: 'http',
        path: node.transportPath || '/',
      };
      if (host) {
        transport.host = [host];
      }
      return transport;
    }

    return undefined;
  }

  /** 应用分流规则 -> sing-box process_name 路由规则;取不到有效进程名时返回 null(无匹配条件的规则会误伤全部流量) */
  private static buildAppRouteRule(app: AppRule): any | null {
    const ruleItem: any = {};
    if (app.action === 'block') {
      ruleItem.action = 'reject';
    } else {
      ruleItem.outbound = app.action;
    }

    let procName = '';
    if (app.exePath) {
      const clean = app.exePath.trim().replace(/^["']|["']$/g, '');
      procName = path.basename(clean);
    } else if (app.name) {
      const cleanName = app.name.trim();
      procName = cleanName.endsWith('.exe') ? cleanName : `${cleanName}.exe`;
    }

    if (!procName) return null;
    ruleItem.process_name = [procName];
    return ruleItem;
  }

  /** WireGuard 自 sing-box 1.11 起采用 endpoint 架构(非普通出站),selector 仍按 tag 引用 */
  private static buildWireGuardEndpoint(node: ProxyNode): any | null {
    if (!node.privateKey || !node.peerPublicKey) {
      console.warn(`[ConfigGenerator] WireGuard node "${node.name}" missing private/peer key, omitted safely.`);
      return null;
    }

    const peer: any = {
      address: node.server,
      port: node.port,
      public_key: node.peerPublicKey,
      allowed_ips: ['0.0.0.0/0', '::/0'],
    };
    if (node.presharedKey) peer.pre_shared_key = node.presharedKey;

    const endpoint: any = {
      type: 'wireguard',
      tag: `node-${node.id}`,
      address: node.localAddress ? [node.localAddress] : ['10.0.0.2/32'],
      private_key: node.privateKey,
      peers: [peer],
      mtu: node.mtu || 1420,
    };
    if (node.reserved) endpoint.reserved = node.reserved;
    return endpoint;
  }

  static buildNodeOutbound(node: ProxyNode): any | null {
    if (node.rawOutbound) {
      return {
        ...node.rawOutbound,
        tag: `node-${node.id}`,
      };
    }

    const tag = `node-${node.id}`;

    switch (node.type) {      case 'vless': {
        const outbound: any = {
          type: 'vless',
          tag,
          server: node.server,
          server_port: node.port,
          uuid: node.uuid || '',
        };

        if (node.flow) outbound.flow = node.flow;
        const multiplex = smuxOptions(node.smuxMode);
        if (multiplex) outbound.multiplex = multiplex;

        if (node.tls || node.reality) {
          outbound.tls = {
            enabled: true,
            server_name: node.sni || node.server,
            insecure: node.insecure || false,
            utls: {
              enabled: true,
              fingerprint: node.fingerprint || 'chrome',
            },
          };

          if (node.alpn && node.alpn.length > 0) {
            outbound.tls.alpn = node.alpn;
          }

          if (node.reality) {
            outbound.tls.reality = {
              enabled: true,
              public_key: node.publicKey || '',
              short_id: node.shortId || '',
            };
          }
        }

        const transport = this.buildTransport(node);
        if (transport) outbound.transport = transport;

        return outbound;
      }

      case 'vmess': {
        const outbound: any = {
          type: 'vmess',
          tag,
          server: node.server,
          server_port: node.port,
          uuid: node.uuid || '',
          security: node.method || 'auto',
          alter_id: node.alterId || 0,
        };

        if (node.tls) {
          outbound.tls = {
            enabled: true,
            server_name: node.sni || node.server,
            insecure: node.insecure || false,
          };
        }

        const transport = this.buildTransport(node);
        if (transport) outbound.transport = transport;

        return outbound;
      }

      case 'trojan': {
        const outbound: any = {
          type: 'trojan',
          tag,
          server: node.server,
          server_port: node.port,
          password: node.password || '',
          tls: {
            enabled: true,
            server_name: node.sni || node.server,
            insecure: node.insecure || false,
          },
        };
        if (node.alpn) outbound.tls.alpn = node.alpn;
        const transport = this.buildTransport(node);
        if (transport) outbound.transport = transport;
        return outbound;
      }

      case 'shadowsocks': {
        return {
          type: 'shadowsocks',
          tag,
          server: node.server,
          server_port: node.port,
          method: node.method || 'aes-256-gcm',
          password: node.password || '',
          plugin: node.obfs || undefined,
        };
      }

      case 'shadowsocksr':
      case 'snell': {
        // Sing-box native core does not support ShadowsocksR or Snell outbound natively
        console.warn(`[ConfigGenerator] Node "${node.name}" (${node.type}) is not supported by native sing-box core, omitted safely.`);
        return null;
      }

      case 'hysteria': {
        const outbound: any = {
          type: 'hysteria',
          tag,
          server: node.server,
          server_port: node.port,
          auth_str: node.authStr || node.password || '',
          up_mbps: node.upMbps || 100,
          down_mbps: node.downMbps || 100,
          tls: {
            enabled: true,
            server_name: node.sni || node.server,
            insecure: node.insecure || false,
            alpn: node.alpn && node.alpn.length > 0 ? node.alpn : ['hysteria'],
          },
        };
        if (node.protocol) outbound.protocol = node.protocol;
        if (node.obfs) outbound.obfs = node.obfs;
        return outbound;
      }

      case 'hysteria2': {
        const outbound: any = {
          type: 'hysteria2',
          tag,
          server: node.server,
          server_port: node.port,
          password: node.password || '',
          tls: {
            enabled: true,
            server_name: node.sni || node.server,
            insecure: node.insecure || false,
          },
        };
        if (node.alpn && node.alpn.length > 0) outbound.tls.alpn = node.alpn;
        if (node.tlsCertificate) {
          if (!/^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*$/.test(node.tlsCertificate)) {
            throw new Error('Hysteria 2 信任证书格式错误');
          }
          outbound.tls.certificate = [node.tlsCertificate];
          outbound.tls.insecure = false;
        }
        if (node.upMbps) outbound.up_mbps = node.upMbps;
        if (node.downMbps) outbound.down_mbps = node.downMbps;
        if (node.obfs) {
          outbound.obfs = {
            type: 'salamander',
            password: node.obfs,
          };
        }
        return outbound;
      }

      case 'tuic': {
        return {
          type: 'tuic',
          tag,
          server: node.server,
          server_port: node.port,
          uuid: node.uuid || '',
          password: node.password || '',
          congestion_control: node.congestionControl || 'bbr',
          udp_relay_mode: 'native',
          tls: {
            enabled: true,
            server_name: node.sni || node.server,
            insecure: node.insecure || false,
          },
        };
      }

      case 'naive': {
        // NaiveProxy:真实 Chrome TLS 指纹(Cronet);核心需 with_naive_outbound 构建,并要求 libcronet.dll 随行
        return {
          type: 'naive',
          tag,
          server: node.server,
          server_port: node.port,
          username: node.username || node.uuid || '',
          password: node.password || '',
          tls: {
            enabled: true,
            server_name: node.sni || node.server,
            insecure: node.insecure || false,
          },
        };
      }

      case 'socks': {
        const outbound: any = {
          type: 'socks',
          tag,
          server: node.server,
          server_port: node.port,
          version: '5',
        };
        if (node.username || node.uuid || node.password) {
          outbound.username = node.username || node.uuid || '';
          outbound.password = node.password || '';
        }
        return outbound;
      }

      case 'http': {
        const outbound: any = {
          type: 'http',
          tag,
          server: node.server,
          server_port: node.port,
        };
        if (node.username || node.uuid || node.password) {
          outbound.username = node.username || node.uuid || '';
          outbound.password = node.password || '';
        }
        return outbound;
      }

      default:
        return null;
    }
  }
}
