import { useCallback, useLayoutEffect, useRef } from 'react';
import type { ProxyNode } from '../../types';

// Use the latest committed handlers without invalidating every result row
// on application status ticks. Only events read this ref.
export function useNodeActions<Action extends string>(actions: Record<Action, (node: ProxyNode) => void>) {
  const latest = useRef(actions);
  useLayoutEffect(() => { latest.current = actions; });
  return useCallback((action: Action, node: ProxyNode) => latest.current[action](node), []);
}
