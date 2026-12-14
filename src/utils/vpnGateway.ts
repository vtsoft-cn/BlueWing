import type { VpnProfile } from '../types/corporateVpn';

export function parseVpnGatewayUrl(
  input: string,
  protocol: VpnProfile['protocol'],
): VpnProfile['gateway'] | undefined {
  const address = input.trim();
  if (protocol !== 'atrust' || !address.includes('://')) return;
  if (!/^https:\/\//i.test(address)) throw new Error('aTrust 网关 URL 必须使用 HTTPS。');

  // The gateway is an origin. Login paths are selected by the aTrust protocol.
  if (!/^https:\/\/[^\s/?#\\@%]+\/?$/i.test(address) || /:\/?$/.test(address))
    throw new Error('请填写 aTrust 网关的 HTTPS 地址，可带端口。');
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error('aTrust 网关的 HTTPS 地址或端口格式不正确。');
  }
  const port = Number(url.port || 443);
  if (port < 1) throw new Error('网关端口不正确');
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port };
}
