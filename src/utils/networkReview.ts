import { proxyConflict, timelineLabels, type NetworkEvent, type TimelineKind } from '../types/networkCare';

export function connectionAge(ms: number) {
  if (ms < 1000) return '不足 1 秒';
  if (ms < 60000) return Math.floor(ms / 1000) + ' 秒';
  if (ms < 3600000) return Math.floor(ms / 60000) + ' 分钟';
  return Math.floor(ms / 3600000) + ' 小时 ' + Math.floor(ms / 60000) % 60 + ' 分钟';
}

const relevant = new Set<TimelineKind>(['error', 'crashed', 'stopping', 'sleep', 'wake', 'control-offline',
  'proxy-conflict', 'slow', 'fresh', 'backup', 'udp-active', 'rollback', 'hot-switch', 'handover', 'link-failed',
  'tcp-restored', 'proxy-restored', 'proxy-unknown']);

// A manual bookmark is useful even when the socket did not close. Recompute
// the context as the following 30 seconds of samples arrive.
export function reviewBookmark(events: NetworkEvent[], mark: NetworkEvent, app = '') {
  const nearby = events.filter(e => Math.abs(e.at - mark.at) <= 30_000 &&
    (relevant.has(e.kind) || ((e.kind === 'task-ended' || e.kind === 'task-at-stop') && (!app || app === e.app))))
    .sort((a, b) => Math.abs(a.at - mark.at) - Math.abs(b.at - mark.at));
  const hints = new Set<string>();
  if (mark.proxy && proxyConflict(mark.proxy)) {
    hints.add(mark.localPort ? '系统代理指向其他端口 ' + mark.localPort : '系统代理设置与预期不一致');
  }
  for (const item of nearby) {
    if (item.kind === 'proxy-conflict' && mark.proxy && proxyConflict(mark.proxy)) continue;
    const label = timelineLabels[item.kind];
    hints.add(item.app ? item.app + ' ' + label : label);
    if (hints.size === 3) break;
  }
  return hints.size ? '同期记录 · ' + [...hints].join('、') : '暂未记录到线路切换、代理异常或连接结束';
}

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
