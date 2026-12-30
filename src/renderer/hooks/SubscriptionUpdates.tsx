import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SubscriptionOutcome } from '../../types';

type Job = { preview: boolean; result: Promise<SubscriptionOutcome> };

// Recalculate local countdowns even on an idle, disconnected page. Never
// contact a provider to refresh the clock or keep a timer per subscription.
export function useSubscriptionClock(enabled: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => { if (!document.hidden) tick(Date.now()); };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled]);
  return Date.now();
}

// Hold the manual update queue above the pages. A second entry point can
// join an existing request, but must not re-download it or start it early.
function useQueue() {
  const jobs = useRef(new Map<string, Job>());
  const tail = useRef<Promise<unknown>>(Promise.resolve());
  const total = useRef(0);
  const [progress, report] = useState<{ active: string; preview: boolean; pending: Set<string>; total: number }>();

  function publish() {
    const first = jobs.current.entries().next().value;
    if (!first) {
      total.current = 0;
      report(undefined);
      return;
    }
    report({ active: first[0], preview: first[1].preview, pending: new Set(jobs.current.keys()), total: total.current });
  }

  async function update(ids: string[], preview = false) {
    const unique = [...new Set(ids)];
    const results = unique.map(id => {
      const existing = jobs.current.get(id);
      if (existing) return existing.result;
      const result = tail.current.then(() => window.electronAPI.subscriptions.update(id, preview))
        .catch(() => false as const)
        .finally(() => {
          jobs.current.delete(id);
          publish();
        });
      jobs.current.set(id, { preview, result });
      total.current++;
      tail.current = result;
      return result;
    });
    publish();
    const outcomes = await Promise.all(results);
    const failedIds = unique.filter((_, index) => outcomes[index] === false);
    return {
      updated: outcomes.filter(outcome => outcome === true).length,
      failed: failedIds.length,
      failedIds,
      reviews: unique.filter((_, index) => outcomes[index] === 'review'),
    };
  }

  const done = progress ? progress.total - progress.pending.size : 0;
  return { update, progress, done };
}

const Updates = createContext<ReturnType<typeof useQueue> | null>(null);

export function SubscriptionUpdates({ children }: { children: ReactNode }) {
  const queue = useQueue();
  return <Updates.Provider value={queue}>{children}</Updates.Provider>;
}

export function useSubscriptionUpdates() {
  const queue = useContext(Updates);
  if (!queue) throw new Error('Missing subscription update provider');
  return queue;
}
