import { colors, directions, Graph } from './Graph';
import { useListMotion } from '../hooks/motion';
import { Segment } from '../components/Segment';
import { AppMark, useTrafficApps } from '../components/AppIdentity';
import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowDown, ArrowUp, ChevronRight, History, Layers3, Radio } from 'lucide-react';
import type { ApplicationTraffic, TrafficStats } from '../../types';
import { formatBytes, formatSpeed, RankingDialog } from '../components/TrafficRanking';
import { ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import type { VpnSnapshot } from '../../types/corporateVpn';
import { type Direction, type TrafficPoint, peakOf, rateOf, sampleLabel, topApps } from './history';
import { describeOutlet } from './outlets';
import type { ProxyNode } from '../../types';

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
  const {applications, appInfo} = useTrafficApps(stats.applications);
  const leaders = topApps({...stats, applications}, direction);
  const best = peakOf(points, direction);
  const rankings = useListMotion<HTMLOListElement>(JSON.stringify(leaders.map(app=>app.name)), 'viewport');
  const magnitude = Math.max(1, ...leaders.map(app => rateOf(app, direction)));
  const select = (point?: TrafficPoint) => { setSelected(point); expand(undefined); };
  const row = (app: ApplicationTraffic) => {
    const identity = appInfo(app.name);
    return <li key={app.name} title={identity.detail}>
    <button type="button" data-handoff={replay ? undefined : 'paths'} aria-expanded={replay ? expanded === app.name : undefined} onClick={() => {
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
