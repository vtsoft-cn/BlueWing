import type { ProxyNode } from '../types';
import { formatEndpoint } from './ip';
import { vlessShareLink } from './vlessShareLink';

// Browser btoa accepts a byte string. A node label or a password can contain
// arbitrary Unicode and must use the same UTF-8 encoding as the importer.
function encode64(text: string) {
  let bytes = '';
  for (const byte of new TextEncoder().encode(text)) bytes += String.fromCharCode(byte);
  return btoa(bytes);
}

export function nodeShareText(node: ProxyNode): string | undefined {
  if (node.credentialsUnavailable || node.tlsCertificate) return;
  if (node.type === 'vless') return node.uuid || node.rawOutbound ? vlessShareLink(node) : undefined;
  // A native outbound may carry settings that have no link equivalent.
  // As with VLESS, keep its full JSON for the same import dialog.
  if (node.rawOutbound) return JSON.stringify({outbounds:[{...node.rawOutbound,tag:node.name}]});
  // These settings aren't representable by the corresponding importers.
  // Use a configuration backup rather than a link that changes the connection.
  if (node.xhttpExtraHeaders || (node.insecure && node.type !== 'naive')) return;
  if (node.type === 'vmess') {
    if (!node.uuid) return;
    return 'vmess://' + encode64(JSON.stringify({
      v: '2', ps: node.name, add: node.server, port: node.port, id: node.uuid,
      aid: node.alterId || 0, scy: node.method || 'auto', net: node.transport || 'tcp',
      type: 'none', tls: node.tls ? 'tls' : '', sni: node.sni || (node.tls ? node.server : ''),
      host: node.transportHost, path: node.transportPath,
    }));
  }

  const endpoint = formatEndpoint(node.server, node.port);
  const tag = '#' + encodeURIComponent(node.name);
  if (node.type === 'shadowsocks') {
    if (!node.method || !node.password || node.obfs) return;
    const auth = encode64(node.method + ':' + node.password).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
    return 'ss://' + auth + '@' + endpoint + tag;
  }

  const query = new URLSearchParams();
  if (node.type !== 'socks' && !node.password) return;
  const password = encodeURIComponent(node.password ?? '');
  const username = node.username || node.uuid || '';
  let user = password;
  switch (node.type) {
    case 'socks':
      if (!username && password) return;
      user = username ? encodeURIComponent(username) + ':' + password : '';
      break;
    case 'naive':
      user = encodeURIComponent(username) + ':' + password;
      if (node.insecure) query.set('allowInsecure','1');
      break;
    case 'tuic':
      if (!node.uuid) return;
      user = encodeURIComponent(node.uuid) + ':' + password;
      if (node.congestionControl) query.set('congestion_control', node.congestionControl);
      break;
    case 'trojan':
      if (node.transport) query.set('type', node.transport);
      if (node.transportPath) query.set('path', node.transportPath);
      if (node.transportHost) query.set('host', node.transportHost);
      break;
    case 'hysteria2':
      if (node.upMbps) query.set('up_mbps', String(node.upMbps));
      if (node.downMbps) query.set('down_mbps', String(node.downMbps));
      if (node.obfs) {
        query.set('obfs', 'salamander');
        query.set('obfs-password', node.obfs);
      }
      break;
    // An anonymous HTTP URL could be interpreted as a subscription. Don't
    // silently share another format or export a different kind of credential.
    default: return;
  }
  if ((node.type === 'trojan' || node.type === 'hysteria2') && node.alpn?.length) {
    query.set('alpn', node.alpn.join(','));
  }
  if (node.type !== 'socks') query.set('sni', node.sni || node.server);
  return node.type + '://' + (user ? user + '@' : '') + endpoint + (query.size ? '?' + query : '') + tag;
}
