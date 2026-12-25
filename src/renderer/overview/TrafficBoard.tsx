import { useListMotion } from '../hooks/motion';
import { Segment } from '../components/Segment';
import { AppMark, useAppDirectory } from '../components/AppIdentity';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Activity, ArrowDown, ArrowUp, ChevronRight, History, Layers3, Radio } from 'lucide-react';
import type { ApplicationTraffic, TrafficStats } from '../../types';
import { formatBytes, formatSpeed, RankingDialog } from '../components/TrafficRanking';
import { ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import type { VpnSnapshot } from '../../types/corporateVpn';
import { type Direction, type TrafficPoint, peakOf, rateOf, sampleLabel, topApps } from './history';
import { describeOutlet } from './outlets';
import type { ProxyNode } from '../../types';

const colors = {download: 'var(--bw-accent)', upload: 'var(--bw-upload)'};
const directions = ['download','upload'] as const;
function Graph({ points, interval, selected, direction, select }: {
  points: TrafficPoint[]; interval: number; selected?: TrafficPoint; direction: Direction;
  select: (point: TrafficPoint | undefined) => void;
}) {
  const gradient = useId();
  const end = points.at(-1)?.time || 0;
  const start = end - 1000 * interval;
  const max = Math.max(1, ...points.map(p => Math.max(p.stats.downloadSpeed, p.stats.uploadSpeed)));
  const x = (p: TrafficPoint) => (p.time - start) / (interval * 1000) * 500;
  const y = (p: TrafficPoint, dir: Direction) => 100 - 94 * (dir === 'download' ? p.stats.downloadSpeed : p.stats.uploadSpeed) / max;
  const chunks: TrafficPoint[][] = [];
  for (const point of points) {
    if (point.stats.applicationStatus === 'unavailable' || point.stats.applicationStatus === 'disabled') continue;
    const last = chunks.at(-1);
    if (!last || point.time - last.at(-1)!.time > 3500) chunks.push([point]);
    else last.push(point);
  }
  const anchor = selected && points.includes(selected) ? selected : peakOf(points, direction);
  const drag = useRef<{ id: number; initial?: TrafficPoint; preview?: TrafficPoint } | null>(null);
  const finish = (plot: HTMLElement, commit: boolean) => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    if (plot.hasPointerCapture(state.id)) plot.releasePointerCapture(state.id);
    plot.removeAttribute('data-tracing');
    plot.style.removeProperty('--track-x');
    plot.style.removeProperty('--track-y');
    if (!commit && state.preview !== state.initial) select(state.initial);
  };
  const trace = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || event.pointerId !== state.id || !points.length) return;
    const plot = event.currentTarget;
    const rect = plot.getBoundingClientRect();
    const padding = event.pointerType === 'touch' ? 12 : 5;
    const inside = event.clientX >= rect.left - padding && event.clientX <= rect.right + padding &&
      event.clientY >= rect.top - padding && event.clientY <= rect.bottom + padding;
    plot.toggleAttribute('data-tracing', inside);
    let preview = state.initial;
    if (inside) {
      const at = start + (event.clientX - rect.left) / rect.width * interval * 1000;
      const next = points.findIndex(p => p.time >= at);
      const a = next < 0 ? points[points.length - 1] : points[Math.max(0, next - 1)];
      const b = next < 0 ? a : points[next];
      preview = at - a.time < b.time - at ? a : b;
      // Only interpolate the dot on a continuous line. Numbers and rankings
      // always come from a real sample, including at gaps in the history.
      const pair = a !== b && b.time - a.time <= 3500 && [a,b].every(p =>
        p.stats.applicationStatus !== 'unavailable' && p.stats.applicationStatus !== 'disabled');
      const t = pair ? (at - a.time) / (b.time - a.time) : Number(preview === b);
      plot.style.setProperty('--track-x', (x(a) * (1-t) + x(b) * t) / 5 + '%');
      plot.style.setProperty('--track-y', y(a,direction) * (1-t) + y(b,direction) * t + '%');
    } else {
      plot.style.removeProperty('--track-x');
      plot.style.removeProperty('--track-y');
    }
    if (preview !== state.preview) {
      state.preview = preview;
      select(preview);
    }
  };
  const index = selected ? points.indexOf(selected) : points.length - 1;
  return <div className="bw-chart">
    <div className="bw-chart-plot" role="slider" tabIndex={points.length ? 0 : -1}
      aria-label="回看流量，左右键选择时间，Esc 返回实时" aria-disabled={!points.length}
      aria-valuemin={0} aria-valuemax={Math.max(0, points.length - 1)} aria-valuenow={Math.max(0, index)}
      aria-valuetext={selected ? sampleLabel(selected.time) + '，下行 ' + formatSpeed(selected.stats.downloadSpeed) + '，上行 ' + formatSpeed(selected.stats.uploadSpeed) : '实时'}
      onKeyDown={e => {
        if (drag.current) {
          if (e.key === 'Escape') { e.preventDefault(); finish(e.currentTarget, false); }
          return;
        }
        if (!points.length) return;
        switch (e.key) {
          case 'Home': select(points[0]); break;
          case 'Escape': case 'End': select(undefined); break;
          case 'ArrowLeft': case 'ArrowDown': select(points[Math.max(0, index-1)]); break;
          case 'ArrowRight': case 'ArrowUp': select(points[index+1]); break;
          default: return;
        }
        e.preventDefault();
      }}
      onPointerDown={e => {
        if (!points.length || !e.isPrimary || e.button !== 0 || drag.current) return;
        drag.current = {id: e.pointerId, initial: selected, preview: selected};
        e.currentTarget.setPointerCapture(e.pointerId);
        trace(e);
      }}
      onPointerMove={trace}
      onPointerUp={e => {
        if (drag.current?.id !== e.pointerId) return;
        trace(e);
        finish(e.currentTarget, true);
      }}
      onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) finish(e.currentTarget, false); }}
      onPointerCancel={e => { if (drag.current?.id === e.pointerId) finish(e.currentTarget, false); }}
      onBlur={e => finish(e.currentTarget, false)}>
      <svg aria-hidden="true" viewBox="0 0 500 100" preserveAspectRatio="none">
        <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={colors[direction]} stopOpacity=".16"/><stop offset="1" stopColor={colors[direction]} stopOpacity=".01"/>
        </linearGradient></defs>
        {[0, 25, 50, 75, 100].map(v => <path key={v} d={`M0 ${v}H500`} stroke="var(--bw-line)" strokeDasharray="2 3"/>)}
        {chunks.map(chunk => <g key={chunk[0].time}>
          {directions.map(dir => {
            const line = 'M' + chunk.map(p => x(p).toFixed(2) + ' ' + y(p, dir).toFixed(2)).join('L');
            return <g key={dir}>
              {dir === direction && <path d={line + `V100 H${x(chunk[0])}Z`} fill={`url(#${gradient})`}/>}
              <path d={line} fill="none" stroke={colors[dir]} strokeWidth={dir === direction ? 2 : 1.6}
                strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
            </g>;
          })}
        </g>)}
      </svg>
      {anchor && <span className="bw-graph-marker" data-picked={!!selected} style={{
        left: 'var(--track-x, ' + (x(anchor) / 5) + '%)', color: colors[direction],
      }}><i style={{ top: 'var(--track-y, ' + y(anchor, direction) + '%)' }}/></span>}
    </div>
    <div aria-hidden="true" className="bw-labels">{[1,.75,.5,.25,0].map(n =>
      <span key={n}>{n ? (interval*n) + ' 秒前' : '现在'}</span>)}</div>
  </div>;
}

export function trafficMessage(running: boolean, stats: TrafficStats) {
  if (!running) return '启动代理或直连分流后显示';
  switch (stats.applicationStatus) {
    case 'disabled': return '控制接口已关闭，无法统计流量';
    case 'unsupported': return '当前内核未提供应用明细';
    case 'unavailable': return '暂时无法读取，正在重试';
    case 'ready': return '当前没有应用在传输数据';
    default: return '正在采集流量…';
  }
}

export function TrafficBoard({ running, traffic, history, onPaths, nodes, snapshot }: {
  snapshot: VpnSnapshot;
  running: boolean; traffic: TrafficStats; history: TrafficPoint[];
  onPaths: (name?: string) => void; nodes: ProxyNode[];
}) {
  const [interval, setIntervalS] = useState(60);
  const [direction, setDirection] = useState<Direction>('download');
  const [rank, setRank] = useState<Direction>();
  const opener = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<TrafficPoint>();
  const [expanded, expand] = useState<string>();
  const end = history.at(-1)?.time || 0;
  const points = history.filter(p => end - p.time <= interval * 1000);
  const replay = selected && points.includes(selected) ? selected : undefined;
  useEffect(() => { if (selected && !replay) setSelected(undefined); }, [selected, replay]);
  const stats = replay?.stats ?? traffic;
  const leaders = topApps(stats, direction);
  const appInfo = useAppDirectory((stats.applications ?? []).map(app => app.name));
  const best = peakOf(points, direction);
  const rankings = useListMotion<HTMLOListElement>(JSON.stringify(leaders.map(app=>app.name)), 'viewport');
  const magnitude = Math.max(1, ...leaders.map(app => rateOf(app, direction)));
  const select = (point?: TrafficPoint) => { setSelected(point); expand(undefined); };
  const row = (app: ApplicationTraffic) => {
    const identity = appInfo(app.name);
    return <li key={app.name} title={identity.detail}>
    <button type="button" aria-expanded={replay ? expanded === app.name : undefined} onClick={() => {
      if (replay) expand(expanded === app.name ? undefined : app.name);
      else onPaths(app.name);
    }}>
      <AppMark identity={identity}/>
      <span><strong>{identity.label}</strong><i style={{
        width: Math.max(1, rateOf(app, direction) / magnitude * 100) + '%', background: colors[direction],
      }}/></span>
      <b>{formatSpeed(rateOf(app, direction))}</b><ChevronRight size={14}/>
    </button>
    {replay && expanded === app.name && <div className="bw-replay-detail">
      {app.paths?.length ? app.paths.map(p => <div key={p.tag}>
        <span>{describeOutlet(p.tag, nodes, snapshot).name}</span>
        <span>↓ {formatSpeed(p.downloadSpeed)} · ↑ {formatSpeed(p.uploadSpeed)}</span>
      </div>) : '该采样未提供出口明细'}
    </div>}
  </li>;
  };
  return <>
    <section className="bw-card bw-traffic">
      <div className="bw-line">
        <h3>{replay ? '流量回看' : '实时流量'}</h3>
        <button className="bw-replay" disabled={!replay && !best} onClick={() => select(replay ? undefined : best)}>
          {replay ? <><Radio size={13}/>返回实时</> : <>回看峰值<History size={13}/></>}
        </button>
        <Segment value={interval}  aria-label="图表范围">
          {[60, 300].map(n => <button key={n} aria-pressed={interval === n} onClick={() => {setIntervalS(n); select();}}>{n/60} 分钟</button>)}
        </Segment>
      </div>
      <div className="bw-rates">
        {directions.map(dir => {
          const name = dir === 'download' ? '下行' : '上行';
          const Icon = dir === 'download' ? ArrowDown : ArrowUp;
          return <button key={dir} type="button" aria-haspopup={replay ? undefined : 'dialog'}
            aria-label={replay ? '回看' + name + '排行' : '实时' + name + '，查看应用流量排行'}
            onClick={e => { setDirection(dir); if (!replay) { opener.current = e.currentTarget; setRank(dir); } }}>
            <small><Icon color={colors[dir]} size={15}/>{name}<ChevronRight size={12}/></small>
            <strong>{formatSpeed(dir === 'download' ? stats.downloadSpeed : stats.uploadSpeed)}</strong>
          </button>;
        })}
        <span><small><Layers3 size={13}/>累计流量</small>
          <strong>{formatBytes(stats.totalDownload + stats.totalUpload)}</strong></span>
      </div>
      <Graph points={points} interval={interval} selected={replay} select={select} direction={direction}/>
      <div className="bw-trace-note">{replay ? sampleLabel(replay.time) + ' · 拖动曲线查看相邻时刻'
        : !running ? '连接后开始记录本次流量' : !best ? '等待本次连接的流量数据' : '拖动曲线可回看应用排行'}</div>
    </section>
    <section className="bw-card bw-leaders">
      <div className="bw-line">
        <h3>{replay ? sampleLabel(replay.time) + ' 排行' : <button type="button" onClick={() => onPaths()}>应用流量排行 <ChevronRight size={16}/></button>}</h3>
        <Segment value={direction}  aria-label="排行方向">
          {directions.map(dir => <button key={dir} type="button" aria-pressed={direction === dir}
            onClick={() => { setDirection(dir); expand(undefined); }}>{dir === 'download' ? '下载' : '上传'}</button>)}
        </Segment>
      </div>
      {leaders.length ? <ol ref={rankings}>{leaders.map(row)}</ol>
        : <div role="status" className="bw-quiet"><Activity size={26}/>
          {running && stats.applicationStatus === 'ready' ? (replay ? '所选时刻' : '当前') + '没有' + (direction === 'download' ? '下载' : '上传') + '流量' : trafficMessage(running, stats)}
        </div>}
      <div className="bw-trace-note">{replay ? '展开应用查看当时的主要出口' : '仅统计经过 BlueWing 的流量'}</div>
    </section>
    {rank && <Portal><ModalShell onClose={() => { setRank(undefined); opener.current?.focus(); }}>
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
        <RankingDialog traffic={traffic} connected={running} initial={rank}/>
      </div>
    </ModalShell></Portal>}
  </>;
}
