import type { ProxyNode, RouteRule } from '../../types';
import { nodeKey } from '../net/Profiles';
import { canPairUdp } from '../../utils/routingPools';

// Associate the loaded configuration with the inputs it really used. The
// diagnostic JSON on disk omits credentials, so it cannot detect an edited
// account at the same endpoint. These references never enter that JSON.
const inputs = new WeakMap<object, ReadonlyMap<string, ProxyNode>>();
export const runtimeNodes = (config: object) => inputs.get(config);
export function recordNodeInputs(config: object, nodes: ProxyNode[]) {
  inputs.set(config, new Map(nodes.map(node => [node.id, node])));
}

export function sameNodeConfig(left: ProxyNode, right: ProxyNode) {
  return left.id === right.id && left.protocolFallbackId === right.protocolFallbackId &&
    !!left.credentialsUnavailable === !!right.credentialsUnavailable && nodeKey(left) === nodeKey(right);
}

export function canReuseNode(loaded: ReadonlyMap<string, ProxyNode>, next: ProxyNode, nodes: ProxyNode[]) {
  const old = loaded.get(next.id);
  if (!old || !sameNodeConfig(old, next)) return false;
  const id = next.protocolFallbackId;
  if (!id) return true;
  const candidate = nodes.find(n => n.id === id);
  const previous = loaded.get(id);
  if (!candidate || !canPairUdp(next, candidate)) return !previous || !canPairUdp(old,previous);
  return !!previous && sameNodeConfig(previous,candidate);
}

export function affectsLiveExit(id: string, nodes: ProxyNode[], selected: string, rules: RouteRule[]) {
  const inUse = new Set([selected]);
  for (const rule of rules) if (rule.enabled) {
    inUse.add(rule.outbound);
    if (rule.uploadFallbackId) inUse.add(rule.uploadFallbackId);
  }
  return inUse.has(id) || nodes.some(n => inUse.has(n.id) && n.protocolFallbackId === id);
}
