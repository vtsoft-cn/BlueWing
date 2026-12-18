import { isDeepStrictEqual } from 'node:util';
import type { ProxyNode, RouteRule } from '../../types';
import { ConfigGenerator } from '../core/ConfigGenerator';
import { smuxOptions } from '../../utils/routingPools';

interface Profiles {
  nodes: ProxyNode[];
  rules: RouteRule[];
  activeNodeId: string;
}

// Only recognize the previous manually generated profile family. Never infer
// identity from a shared hostname, or coalesce entries from a subscription.
export function mergeConnectionProfiles(input: Profiles): Profiles {
  const { nodes, rules, activeNodeId } = input;
  const current = nodes.find(n => n.id === activeNodeId);
  const suffix = '（并发优化）';
  if (current?.type !== 'vless' || typeof current.name !== 'string' || !current.name.endsWith(suffix)) return input;
  const name = current.name.slice(0, -suffix.length);
  const family = nodes.filter(n => n.name === name ||
    (typeof n.name === 'string' && n.name.startsWith(name + '（') && n.name.endsWith('）')));
  if (family.some(n => n.groupId !== 'default' || n.type !== 'vless')) return input;
  const base = family.find(n => n.name === name);
  const old = family.find(n => n.name === name + '（连接复用）');
  const dedicated = family.filter(n => n.name.endsWith(' 专用）'));
  if (!name || !base || !old || !family.includes(current) || family.length !== dedicated.length + 3 ||
      !dedicated.length || !base.uuid || base.rawOutbound || base.smuxMode ||
      family.some(n => n.credentialsUnavailable || !n.id || nodes.filter(o => o.id === n.id).length !== 1)) return input;
  const plain = ConfigGenerator.buildNodeOutbound(base);
  for (const node of [old, current, ...dedicated]) {
    const raw = node.rawOutbound;
    if (!raw || node.server !== base.server || node.port !== base.port || node.uuid !== base.uuid ||
        !isDeepStrictEqual({ ...raw, tag: plain.tag }, {
          ...plain, multiplex: smuxOptions(node === old ? 'reuse' : 'parallel'),
        })) return input;
  }
  const ids = new Set(dedicated.map(n => n.id));
  if (rules.some(r => r.outbound === base.id || r.outbound === old.id) ||
      dedicated.some(n => rules.filter(r => r.outbound === n.id).length !== 1)) return input;
  const removed = new Set([old, current, ...dedicated]);
  const merged: ProxyNode = { ...base, smuxMode: 'parallel', starred: family.some(n => n.starred) };
  // Old latency readings measured a different transport.
  delete merged.ping;
  delete merged.httpLatency;
  delete merged.downloadSpeed;
  delete merged.lastTested;
  return {
    activeNodeId: base.id,
    nodes: nodes.filter(n => !removed.has(n)).map(n => n === base ? merged : n),
    rules: rules.map(r => ids.has(r.outbound)
      ? { ...r, outbound: base.id, independentConnection: true }
      : r.outbound === current.id ? { ...r, outbound: base.id } : r),
  };
}
