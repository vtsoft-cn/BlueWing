import type { ApplicationTraffic, ProxyNode } from '../../types';
import type { VpnSnapshot } from '../../types/corporateVpn';

export const protocolName = { softether: 'SoftEther', atrust: 'aTrust', easyconnect: 'EasyConnect' };

export function vpnState(snapshot: VpnSnapshot, id: string) {
  return snapshot.states?.[id] ?? (snapshot.state.profileId === id ? snapshot.state : undefined);
}

export function describeOutlet(tag: string, nodes: ProxyNode[], snapshot: VpnSnapshot) {
  const node = tag.startsWith('node-') && nodes.find(n => n.id === tag.slice(5));
  if (node) return {name: node.name, kind: '代理节点', detail: node.type.toUpperCase() };
  const vpn = snapshot.profiles.find(p => ['corp-out-', 'corp-packet-', 'corp-packet-icmp-'].some(prefix => prefix + p.id === tag));
  if (vpn) return {name: vpn.name, kind: '企业 VPN', detail: protocolName[vpn.protocol]};
  switch (tag) {
    case 'site-direct': return {name: '排除代理', kind: '直连', detail: '使用本机网络和系统 DNS'};
    case 'direct': return {name: '本机直连', kind: '直连', detail: '使用系统网络'};
    case 'block': return {name: '已拦截', kind: '阻止', detail: '拒绝转发'};
    case 'dns': return {name: 'DNS 查询', kind: '解析', detail: '域名解析服务'};
    case 'adaptive-public': return {name: '自适应出口', kind: '自动选择', detail: '由核心决定公网路径'};
    case 'corp-private-out': return {name: '企业内网发现', kind: '企业 VPN', detail: '自动识别内网资源'};
    case 'vpn-corp':
    case 'vpn-wg': return {name: 'VPN 通道', kind: '企业 VPN', detail: '内网转发'};
    case 'proxy': return {name: '默认代理', kind: '代理', detail: '公网节点'};
    default:
      if (tag.startsWith('rule-')) return {name: '规则独立连接', kind: '指定节点', detail: tag.startsWith('rule-fresh-') ? '新建连接' : '独立连接池'};
      if (tag.startsWith('node-')) return {name: '代理节点', kind: '代理', detail: '节点已变更'};
      if (tag.startsWith('corp-')) return {name: '企业网络', kind: '企业 VPN', detail: '接入已变更'};
      return {name: '其他出口', kind: '未识别', detail: '暂无出口详情'};
  }
}

/** Only count paths actually attributed to a company tunnel. The same
 * browser can also be sending traffic over a public node or a local route. */
export function companyTraffic(apps: ApplicationTraffic[] = []): ApplicationTraffic[] {
  return apps.flatMap(app => {
    const paths = app.paths?.filter(p => /^(?:corp-(?:out-|packet-)|vpn-(?:corp|wg)$)/.test(p.tag));
    if (!paths?.length) return [];
    const result = { ...app, paths, downloadSpeed:0, uploadSpeed:0, totalDownload:0, totalUpload:0 };
    for (const p of paths) {
      result.downloadSpeed += p.downloadSpeed;
      result.uploadSpeed += p.uploadSpeed;
      result.totalDownload += p.totalDownload;
      result.totalUpload += p.totalUpload;
    }
    return [result];
  });
}
