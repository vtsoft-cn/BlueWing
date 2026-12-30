import type { VpnProfile } from '../types/corporateVpn';
import { formatEndpoint, isValidDomain, isValidIpLiteral } from './ip';

type Gateway = VpnProfile['gateway'];
export const DEFAULT_VPN_PORT = 443;

/** Only the authority goes to the VPN client. Never persist a pasted login path or SSO query. */
export function parseVpnGateway(input: string, profilePort = DEFAULT_VPN_PORT): Gateway {
  const address = input.trim();
  if (!address) throw new Error('请填写服务器地址。');
  if (/[\x00-\x1f\\]/.test(address)) throw new Error('请检查服务器地址。');
  const https = /^https:\/\//i.test(address);
  if (!https && address.includes('://')) throw new Error('请使用 HTTPS 链接，或直接填写域名或 IP。');
  const authority = (https ? address.slice(8).split(/[/?#]/, 1)[0] : address.replace(/\/$/, ''))
    .replace(/：/g, ':');
  if (authority.includes('@')) throw new Error('服务器地址中不能包含账号或密码。');
  const invalid = '请填写有效的域名、IP 或 HTTPS 链接。';
  if (!authority || /[\s/%?#]/.test(authority)) throw new Error(invalid);

  // A bare IPv6 literal has no port. An explicit port must follow a closing bracket.
  const bareV6 = !https && !authority.includes('[') && !authority.includes(']') &&
    authority.includes(':') && isValidIpLiteral(authority);
  const match = bareV6 ? null : /^(\[[\da-f:]+\]|[^:[\]]+)(?::([^:]*))?$/i.exec(authority);
  if (!bareV6 && !match) throw new Error(invalid);
  const rawHost = (match?.[1] || authority).toLowerCase();
  const portText = match?.[2];
  const port = portText === undefined ? (https ? DEFAULT_VPN_PORT : profilePort)
    : /^\d{1,5}$/.test(portText) ? Number(portText) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('端口应为 1 至 65535 的整数。使用 443 时可以省略冒号和端口。');

  if (bareV6 || rawHost.startsWith('[')) {
    const host = bareV6 ? rawHost : rawHost.slice(1, -1);
    if (!host.includes(':') || !isValidIpLiteral(host)) throw new Error(invalid);
    return { host, port };
  }
  let host: string;
  try {
    host = new URL('https://' + rawHost).hostname.replace(/\.$/, '');
  } catch {
    throw new Error(invalid);
  }
  // URL would silently turn shortened, hex or octal IPv4 strings into another address.
  if (!isValidDomain(host) || (isValidIpLiteral(host) && rawHost !== host)) throw new Error(invalid);
  return { host, port };
}

export function vpnGatewayAddress({host, port}: Gateway): string {
  if (!host) return '';
  if (port !== DEFAULT_VPN_PORT) return formatEndpoint(host, port);
  return host.includes(':') ? '[' + host + ']' : host;
}

/** The default label is a placeholder in the editor so it tracks address changes. */
export function vpnAlias({name, gateway}: Pick<VpnProfile, 'name' | 'gateway'>): string {
  return name === vpnProfileName('', gateway) ? '' : name;
}

export function vpnProfileName(name: string, gateway: Gateway): string {
  return name.trim() || vpnGatewayAddress(gateway).slice(0, 100);
}
