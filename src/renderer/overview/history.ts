import type { ApplicationTraffic, TrafficStats } from '../../types';
import { groupApplicationTraffic } from './applicationTraffic';

type Lookup = Parameters<typeof groupApplicationTraffic>[1];

export type Direction = 'download' | 'upload';
export type TrafficPoint = { time: number; stats: TrafficStats };
export const windowMs = 300_000;
export const rateOf = (app: ApplicationTraffic, direction: Direction) =>
  direction === 'download' ? app.downloadSpeed : app.uploadSpeed;

export function topApps(stats: TrafficStats, direction: Direction, limit = 5) {
  return (stats.applications ?? []).filter(app => rateOf(app, direction) > 0)
    .sort((a, b) => rateOf(b, direction) - rateOf(a, direction) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

// Keep only leaders for each direction. Full counters remain available to
// the live ranking. Do not store URLs, process paths or a browsing history.
export function appendSample(points: TrafficPoint[], stats: TrafficStats, time: number, lookup?: Lookup): TrafficPoint[] {
  const last = points.at(-1);
  const reset = last && (time <= last.time || stats.uptime < last.stats.uptime
    || stats.totalDownload < last.stats.totalDownload || stats.totalUpload < last.stats.totalUpload);
  // Group before pruning. Two processes below the top five can be the
  // busiest application together. Only the counters enter the replay ring.
  const ranked = lookup && stats.applications?.length
    ? {...stats, applications:groupApplicationTraffic(stats.applications,lookup).applications} : stats;
  const leaders = new Set([...topApps(ranked, 'download'), ...topApps(ranked, 'upload')]);
  const sample = { time, stats: { ...stats, applications: Array.from(leaders, app => ({
    ...app, paths: app.paths?.filter(p => p.downloadSpeed || p.uploadSpeed)
      .sort((a, b) => b.downloadSpeed + b.uploadSpeed - a.downloadSpeed - a.uploadSpeed).slice(0, 5),
  })) } };
  const recent = reset ? [] : points.filter(p => p.time >= time - windowMs);
  return [...recent.slice(-300), sample];
}

export function peakOf(points: TrafficPoint[], direction: Direction): TrafficPoint | undefined {
  let best: TrafficPoint | undefined;
  for (const point of points) {
    if (rateOfStats(point.stats, direction) > (best ? rateOfStats(best.stats, direction) : 0)) best = point;
  }
  return best;
}
function rateOfStats(stats: TrafficStats, direction: Direction) {
  return direction === 'download' ? stats.downloadSpeed : stats.uploadSpeed;
}

export function sampleLabel(stamp: number) {
  return new Date(stamp).toLocaleTimeString('zh-CN', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Keep the five-minute history even on other pages. Only views that display
 * traffic subscribe to paints. Hidden windows catch up once when restored. */
export function createTrafficFeed(empty: TrafficStats, lookup?: Lookup) {
  let data = { traffic: empty, history: [] as TrafficPoint[] };
  const listeners = new Set<() => void>();
  const notify = () => {
    if (!document.hidden) listeners.forEach(listener => listener());
  };
  return {
    snapshot: () => data,
    publish(traffic: TrafficStats) {
      data = {traffic, history: appendSample(data.history, traffic, Date.now(), lookup)};
      notify();
    },
    clear() {
      data = {traffic: empty, history: []};
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) document.addEventListener('visibilitychange', notify);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) document.removeEventListener('visibilitychange', notify);
      };
    },
  };
}

export const noTrafficUpdates = () => () => {};
