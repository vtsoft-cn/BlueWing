import type { ProxyNode } from '../../types';
import { canPairUdp } from '../../utils/routingPools';

export interface ProtocolPair {
  primary: string;
  backup: string;
  // Each selector has its own original TCP path, including isolated rule pools.
  selectors: Map<string, string>;
}

const pairs = new WeakMap<object, ProtocolPair[]>();
export const protocolPairs = (config: object): ProtocolPair[] => pairs.get(config) ?? [];

// Only augment generated public proxy outbounds. Never walk or rewrite route
// rules, corporate outbounds, DNS policy, or user-supplied raw configurations.
export function attachProtocolPairs(config: Record<string, any>, nodes: ProxyNode[],
  rulePaths: Map<string, { ruleId: string; nodeId: string }>) {
  if (!config.experimental?.clash_api) return;
  const out: any[] = config.outbounds;
  const tests = out.find(o => o.tag === 'speedtest-selector');
  const plans: ProtocolPair[] = [];
  for (const node of nodes) {
    if (!node.protocolFallbackId) continue;
    const udp = nodes.find(b => b.id === node.protocolFallbackId);
    if (!udp || !canPairUdp(node, udp)) continue;
    const tag = 'node-' + node.id;
    const tcp = out.find(o => o.tag === tag && o.type === 'vless');
    const backup = 'node-' + udp.id;
    if (!tcp || !out.some(o => o.tag === backup && o.type === 'hysteria2')) continue;
    const primary = 'transport-tcp-' + node.id;
    tcp.tag = primary;
    out.push({ tag, type: 'selector', default: primary, outbounds: [primary, backup], interrupt_exist_connections: false });
    tests.outbounds.push(primary);
    const selectors = new Map([[tag, primary]]);
    for (const [name, path] of rulePaths) {
      if (path.nodeId !== node.id) continue;
      const group = out.find(o => o.tag === name);
      // An explicit per-rule alternative takes priority over node defaults.
      if (!group || group.outbounds.length > 2) continue;
      group.outbounds.push(backup);
      selectors.set(name, group.default);
      tests.outbounds.push(group.default);
    }
    plans.push({ primary, backup, selectors });
  }
  if (plans.length) pairs.set(config, plans);
}
