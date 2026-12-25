import { isValidDomain, isValidIpLiteral } from './ip';

const ports = {https:443, tls:853, quic:853, udp:53} as const;
type Kind = keyof typeof ports;

/** Shared by inline validation and the core. A typo must not silently select a different resolver. */
export function parseDnsAddress(raw: string) {
  const value = raw.trim();
  if (value === 'local') return { type:'local' } as const;
  const invalid = () => { throw Error('请填写 IP 地址、DNS 服务器域名或完整的 DNS 网址'); };
  if (!value || /[\s\\?#@\x00-\x1f]/.test(value)) return invalid();
  const proto = value.match(/^([a-z]+):\/\//i);
  const type = (proto?.[1].toLowerCase() || 'udp') as Kind;
  if (!Object.hasOwn(ports, type)) return invalid();
  const address = value.slice(proto?.[0].length ?? 0);
  const p = address.indexOf('/');
  const path = p >= 0 ? address.slice(p) : '';
  if (type !== 'https' && path && path !== '/') return invalid();
  const authority = p < 0 ? address : address.slice(0,p);
  const isV6 = authority.includes(':') && !authority.startsWith('[') && isValidIpLiteral(authority);
  const match = isV6 ? [authority,authority,''] : authority.match(/^(\[[0-9a-f:]+\]|[^:\[\]]+)(?::(\d+))?$/i);
  if (!match) return invalid();
  const server = match[1].replace(/^\[|\]$/g,'');
  if (!isValidIpLiteral(server) && (!isValidDomain(server) || /^[\d.]+$/.test(server))) return invalid();
  const port = match[2] ? Number(match[2]) : ports[type];
  if (!Number.isInteger(port) || port < 1 || port > 65535) return invalid();
  return {type, server, server_port:port,
    ...(type === 'https' && {path:path && path!=='/' ? path : '/dns-query'})};
}
