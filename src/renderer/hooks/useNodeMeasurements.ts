import { useEffect, useRef, useState } from 'react';
import type { ProxyNode } from '../../types';
import { measureNodes, speedPatch, type NodeSample, type SpeedMode } from '../../utils/nodeSpeed';
import { toast } from '../components/Toast';

// The node grid and the detailed speed page share cancellation and persistence.
// A run always operates on the selection as it was when Start was pressed.
export function useNodeMeasurements(publish?: (rows: NodeSample[]) => void) {
  const run = useRef<AbortController | null>(null);
  const [testing, setTesting] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number; mode: SpeedMode }>();

  useEffect(() => () => {
    run.current?.abort();
    run.current = null;
  }, []);

  const start = async (targets: ProxyNode[], mode: SpeedMode) => {
    const api = window.electronAPI;
    if (!api || !targets.length || run.current) return;
    const ctrl = new AbortController();
    run.current = ctrl;
    setProgress({ done: 0, total: targets.length, mode });
    const completed: { id: string; patch: Partial<ProxyNode>; expected: ProxyNode }[] = [];
    let skipped = 0, reason = '';
    try {
      await measureNodes(api, targets, mode, ctrl.signal, setTesting, rows => {
        for (const row of rows) {
          const patch = speedPatch(row, row.measuredAt);
          if (patch) completed.push({ id: row.node.id, patch, expected: row.node });
          else {
            skipped++;
            reason ||= row.httpError || row.downloadSkipped || 'UDP 节点不适用 TCP 测试';
          }
        }
        publish?.(rows);
        setProgress({ done: completed.length + skipped, total: targets.length, mode });
      });
      if (skipped && !ctrl.signal.aborted) toast.info(`已跳过 ${skipped} 个节点，${reason}`);
    } catch {
      if (!ctrl.signal.aborted) toast.error('测速中断，请重试');
    } finally {
      try {
        if (completed.length && await api.nodes.bulkUpdate(completed) < completed.length) {
          toast.info('部分节点已更改，已跳过这些节点的测速记录');
        }
      } catch {
        toast.error('测速结果未能保存');
      }
      if (run.current === ctrl) {
        run.current = null;
        setTesting([]);
        setProgress(undefined);
      }
    }
  };
  return { progress, testing, start, stop: () => run.current?.abort() };
}
