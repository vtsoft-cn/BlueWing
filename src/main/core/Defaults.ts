import type { AppSettings, DnsConfig, RouteRule } from '../../types';
import { defaultAppearance } from '../../types/appearance';

export function defaultDns(): DnsConfig {
  return {
    mode: 'standard',
    remoteDns: 'https://1.1.1.1/dns-query',
    directDns: '223.5.5.5',
    fakeIpRange: '198.18.0.0/15',
    enableDnsRouting: true,
    hosts: [],
    servers: [
      { id: '1', tag: 'remote-dns', address: 'https://1.1.1.1/dns-query', detour: 'proxy' },
      { id: '2', tag: 'direct-dns', address: '223.5.5.5', detour: 'direct' },
    ],
  };
}

export function defaultSettings(): AppSettings {
  return {
    theme: 'system',
    appearance: defaultAppearance(),
    language: 'zh-CN',
    startOnBoot: false,
    startMinimized: false,
    autoConnectOnLaunch: false,
    closeToTray: true,

    mixedPort: 2080,
    allowLan: false,
    inboundAuth: false,
    systemProxyEnabled: true,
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
    dnsOptimistic: true,

    routingMode: 'rule',
    adaptivePublicRouting: false,
    logLevel: 'info',
    clashApiEnabled: true,
    clashApiPort: 9090,

    testUrl: 'http://cp.cloudflare.com/generate_204',
    testTimeoutMs: 5000,
    testConcurrent: 10,

    webdav: {
      serverUrl: '',
      username: '',
      password: '',
      remotePath: 'BlueWingConnect',
      autoSync: false,
    },
  };
}

export function defaultRules(): RouteRule[] {
  return [
    {
      id: 'rule-lan',
      name: '局域网直连 (Private IPs)',
      enabled: true,
      ip: ['geoip:private'],
      outbound: 'direct',
    },
    {
      id: 'rule-cn-domains',
      name: '国内域名直连 (GeoSite CN)',
      enabled: true,
      domains: ['geosite:cn'],
      outbound: 'direct',
    },
    {
      id: 'rule-cn-ips',
      name: '国内 IP 直连 (GeoIP CN)',
      enabled: true,
      ip: ['geoip:cn'],
      outbound: 'direct',
    },
    {
      id: 'rule-adblock',
      name: '广告与恶意域名拦截 (GeoSite Category Ads)',
      enabled: true,
      domains: ['geosite:category-ads-all'],
      outbound: 'block',
    },
  ];
}
