import { timelineLabels, type NetworkEvent, type TimelineKind } from '../types/networkCare';

export function connectionAge(ms: number) {
  if (ms < 1000) return '不足 1 秒';
  if (ms < 60000) return Math.floor(ms / 1000) + ' 秒';
  if (ms < 3600000) return Math.floor(ms / 60000) + ' 分钟';
  return Math.floor(ms / 3600000) + ' 小时 ' + Math.floor(ms / 60000) % 60 + ' 分钟';
}

const relevant = new Set<TimelineKind>(['error', 'crashed', 'stopping', 'sleep', 'wake', 'control-offline',
  'proxy-conflict', 'slow', 'fresh', 'backup', 'udp-active', 'rollback', 'hot-switch']);

// Temporal proximity is evidence to inspect, never attribution. A reconnect
// may not appear at all when a program reuses its TCP connection.
export function reviewConnection(events: NetworkEvent[], app: string) {
  if (!app) return;
  const end = events.slice().reverse().find(e => e.app === app && (e.kind === 'task-ended' || e.kind === 'task-at-stop'));
  if (!end) return;
  if (end.kind === 'task-at-stop') return {
    event: end,
    hint: '最近一次核心停止前的采样仍有该应用的连接。请核对停止时间和应用的报错时间。',
  };
  const adjacent = events.filter(e => !e.app && relevant.has(e.kind) && Math.abs(e.at - end.at) <= 30_000)
    .sort((a,b) => Math.abs(a.at - end.at) - Math.abs(b.at - end.at));
  const labels = [...new Set(adjacent.map(e => timelineLabels[e.kind]))].slice(0, 2);
  return { event: end, hint: labels.length
    ? '最近一次连接消失前后 30 秒内记录到“' + labels.join('”、“') + '”。时间接近，原因还需对照应用日志确认。'
    : '最近一次连接消失前后 30 秒内未记录到核心停止或代理冲突。连接也可能正常结束。' };
}
