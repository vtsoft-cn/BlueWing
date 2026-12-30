import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProxyNode } from '../../types';
import { sameNodeConfig } from '../../utils/nodeIdentity';
import { measureNodes, speedPatch, type MeasurementProgress, type NodeSample, type SpeedMode } from '../../utils/nodeSpeed';
import { toast } from '../components/Toast';

// The node grid and the detailed speed page share cancellation and persistence.
// A run always operates on the selection as it was when Start was pressed.
export function useNodeMeasurements({ retainResults = false } = {}) {
  const run = useRef<AbortController | null>(null);
  const [results, setResults] = useState(new Map<string, NodeSample>());
  const [testing, setTesting] = useState<string[]>([]);
  const [progress, setProgress] = useState<MeasurementProgress>();
  const [outcome, setOutcome] = useState<'finished' | 'stopped' | 'error'>();

  const sampleFor = useCallback((node: ProxyNode) => {
    const sample = results.get(node.id);
    return sample && sample.measuredAt >= (node.lastTested ?? 0) &&
      (sample.node === node || sameNodeConfig(sample.node, node)) ? sample : undefined;
  }, [results]);

  useEffect(() => () => {
    run.current?.abort();
    run.current = null;
  }, []);

  const start = async (targets: ProxyNode[], mode: SpeedMode) => {
    const api = window.electronAPI;
    if (!api || !targets.length || run.current) return;
    const ctrl = new AbortController();
    run.current = ctrl;
    setOutcome(undefined);
    setProgress({ done: 0, total: targets.length, mode, phase: 'testing' });
    const completed: { id: string; patch: Partial<ProxyNode>; expected: ProxyNode }[] = [];
    let skipped = 0, reason = '', failed = false;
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
        setResults(previous => {
          const next = new Map(previous);
          for (const row of rows) next.set(row.node.id, row);
          return next;
        });
        setProgress({ done: completed.length + skipped, total: targets.length, mode, phase: 'testing' });
      });
      if (skipped && !ctrl.signal.aborted) toast.info(`已跳过 ${skipped} 个节点，${reason}`);
    } catch {
      failed = true;
      if (!ctrl.signal.aborted) toast.error('测速中断，请重试');
    } finally {
      if (run.current === ctrl) {
        setTesting([]);
        if (completed.length) setProgress(value => value && { ...value, phase: 'saving' });
      }
      try {
        if (completed.length && await api.nodes.bulkUpdate(completed) < completed.length) {
          toast.info('部分节点已更改，已跳过这些节点的测速记录');
        }
      } catch {
        failed = true;
        toast.error('测速结果未能保存');
      }
      if (run.current === ctrl) {
        run.current = null;
        if (!retainResults) setResults(new Map());
        setOutcome(failed ? 'error' : ctrl.signal.aborted ? 'stopped' : 'finished');
        setProgress(undefined);
      }
    }
  };
  function stop() {
    if (progress?.phase !== 'testing' || !run.current || run.current.signal.aborted) return;
    run.current.abort();
    setTesting([]);
    setProgress({ ...progress, phase: 'stopping' });
  }
  return { progress, outcome, testing, start, stop, sampleFor };
}
