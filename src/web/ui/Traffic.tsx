import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, History, Layers3, Radio } from 'lucide-react';
import { Segment } from '../../renderer/components/Segment';
import { Graph, colors, directions } from '../../renderer/overview/Graph';
import { formatBytes, formatSpeed } from '../../renderer/overview/format';
import { peakOf, sampleLabel, type Direction, type TrafficPoint, windowMs } from '../../renderer/overview/history';
import type { TrafficSample } from '../contract';
import { readTraffic } from './client';

// Keep the scene and controls mounted across restarts. Never show the previous
// process's samples, or lose the selected point when a new sample arrives.
export function useTraffic(startedAt: number | null) {
  const [series, show] = useState<{session:number; points:TrafficPoint[]}>();
  const [failed, mark] = useState<number>();
  useEffect(() => {
    if (!startedAt) return;
    let disposed = false, polling = false;
    let last: TrafficSample | undefined;
    let timer: number;
    const poll = async () => {
      if (disposed || document.hidden || polling) return;
      polling = true;
      try {
        const batch = await readTraffic(last?.[0] || 0);
        if (disposed || batch.startedAt !== startedAt) return;
        const points: TrafficPoint[] = [];
        for (const sample of batch.samples) {
          const [time, totalUpload, totalDownload] = sample;
          const previous = last;
          last = sample;
          if (!previous || previous[0] >= time) continue;
          const delta = (time - previous[0]) / 1000;
          points.push({time, stats:{
            totalUpload, totalDownload, latency:0, activeConnections:0, uptime:(time - startedAt) / 1000,
            uploadSpeed: (totalUpload - previous[1]) / delta,
            downloadSpeed: (totalDownload - previous[2]) / delta,
          }});
        }
        mark(undefined);
        if (points.length) {
          const oldest = points.at(-1)!.time - windowMs;
          show(previous => {
            const history = previous?.session === startedAt ? previous.points : [];
            return {session:startedAt, points:[...history, ...points].filter(p => p.time >= oldest)};
          });
        }
      } catch { if (!disposed) mark(startedAt); }
      finally {
        polling = false;
        if (!disposed && !document.hidden) timer = window.setTimeout(poll, 1000);
      }
    };
    const wake = () => { clearTimeout(timer); void poll(); };
    document.addEventListener('visibilitychange', wake);
    void poll();
    return () => { disposed = true; clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [startedAt]);
  return {history:series?.session === startedAt ? series.points : [], unavailable:failed === startedAt};
}

export function TrafficChart({history, unavailable, running}: ReturnType<typeof useTraffic> & {running:boolean}) {
  const [interval, range] = useState(60);
  const [direction, prefer] = useState<Direction>('download');
  const [selected, select] = useState<TrafficPoint>();
  const end = history.at(-1)?.time || 0;
  const points = history.filter(p => end - p.time <= interval * 1000);
  const replay = selected && points.includes(selected) ? selected : undefined;
  const stats = replay?.stats ?? (unavailable ? undefined : points.at(-1)?.stats);
  const best = peakOf(points, direction);
  return <section className="bw-card bw-traffic">
    <div className="bw-line">
      <h3>{replay ? '流量回看' : '实时流量'}</h3>
      <button className="bw-replay" disabled={!replay && !best} onClick={() => select(replay ? undefined : best)}>
        {replay ? <><Radio size={13}/>返回实时</> : <>回看峰值<History size={13}/></>}
      </button>
      <Segment value={interval} aria-label="图表范围">
        {[60,300].map(n => <button key={n} aria-pressed={interval === n} onClick={() => {range(n); select(undefined);}}>{n/60} 分钟</button>)}
      </Segment>
    </div>
    <div className="bw-rates">
      {directions.map(dir => {
        const Icon = dir === 'download' ? ArrowDown : ArrowUp;
        const name = dir === 'download' ? '下行' : '上行';
        return <button key={dir} aria-pressed={dir === direction} aria-label={'查看' + name + '曲线'} onClick={() => prefer(dir)}>
          <small><Icon color={colors[dir]} size={15}/>{name}</small>
          <strong>{unavailable && !stats ? '—' : formatSpeed((dir === 'download' ? stats?.downloadSpeed : stats?.uploadSpeed) ?? 0)}</strong>
        </button>;
      })}
      <span><small><Layers3 size={14}/>累计流量</small>
        <strong>{unavailable && !stats ? '—' : formatBytes(stats ? stats.totalDownload + stats.totalUpload : 0)}</strong></span>
    </div>
    <Graph points={points} interval={interval} selected={replay} select={select} direction={direction}/>
    <div className="bw-trace-note" data-important={!!replay || unavailable}>{replay ? sampleLabel(replay.time) + ' · 拖动曲线查看相邻时刻'
      : !running ? '连接后开始记录本次流量' : unavailable ? '流量统计暂时不可用，正在重试'
      : !stats ? '正在采集流量…' : '仅统计经过这台 Linux 代理的流量'}</div>
  </section>;
}
