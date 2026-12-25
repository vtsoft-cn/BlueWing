import { useListMotion } from '../hooks/motion';
import { Segment } from './Segment';
import { AppMark, useAppDirectory } from './AppIdentity';
import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowDown, ArrowUp, ChevronRight, ListOrdered } from 'lucide-react';
import type { ApplicationTraffic, TrafficStats } from '../../types';
import { ModalCloseX, ModalShell, useModalClose } from './ModalShell';
import { Portal } from './Portal';

type Direction = 'download' | 'upload';
type Metric = Direction | 'total';
type Period = 'live' | 'recent' | 'session';
const periods = { live: '实时速度', recent: '近 1 分钟', session: '本次连接' } as const;
const metrics = { download: '下行', upload: '上行', total: '合计' } as const;

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(1)} ${units[index]}`;
}

export const formatSpeed = (value: number) => formatBytes(value) + '/s';

function periodTraffic(app: ApplicationTraffic, period: Period) {
  const [download, upload] = period === 'live' ? [app.downloadSpeed, app.uploadSpeed]
    : period === 'recent' ? [app.recentDownload, app.recentUpload] : [app.totalDownload, app.totalUpload];
  return { name: app.name, download, upload, total: download + upload };
}

type Props = { traffic: TrafficStats; connected: boolean };

export function TrafficCards({ traffic, connected }: Props) {
  const [direction, setDirection] = useState<Direction | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  return <>
    {(['download', 'upload'] as const).map(key => {
      const down = key === 'download';
      const label = '实时' + metrics[key];
      return <button key={key} type="button" aria-haspopup="dialog" aria-label={label + '，查看应用流量排行'}
        onClick={event => { opener.current = event.currentTarget; setDirection(key); }}
        className="group p-4 rounded-xl text-left bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-sm hover:border-blue-500/60 dark:hover:border-blue-400/60 focus-visible:outline-blue-500 transition-colors">
        <span className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
          {label}
          {down ? <ArrowDown className="w-4 h-4 text-emerald-500" /> : <ArrowUp className="w-4 h-4 text-blue-500" />}
        </span>
        <span className="block text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
          {formatSpeed(down ? traffic.downloadSpeed : traffic.uploadSpeed)}
        </span>
        <span className="flex items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400 mt-1">
          <span className="truncate">总量 {formatBytes(down ? traffic.totalDownload : traffic.totalUpload)}</span>
          <span className="flex items-center shrink-0 text-blue-600 dark:text-blue-400 group-hover:underline">
            应用排行<ChevronRight size={12} />
          </span>
        </span>
      </button>;
    })}
    {direction && <Portal>
      <ModalShell onClose={() => { setDirection(null); opener.current?.focus(); }}>
        <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
          <RankingDialog traffic={traffic} connected={connected} initial={direction} />
        </div>
      </ModalShell>
    </Portal>}
  </>;
}

export function RankingDialog({ traffic, connected, initial }: Props & { initial: Direction }) {
  const close = useModalClose();
  const [metric, setMetric] = useState<Metric>(initial);
  const [period, setPeriod] = useState<Period>('live');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.scrollTo(0, 0); }, [period, metric]);
  const rows = (traffic.applications ?? []).map(app => periodTraffic(app, period))
    .filter(row => row.total > 0)
    .sort((a, b) => b[metric] - a[metric] || b.total - a.total || a.name.localeCompare(b.name));
  const appInfo = useAppDirectory((traffic.applications || []).map(row => row.name));
  const ranking=useListMotion<HTMLTableSectionElement>(JSON.stringify(rows.map(a=>a.name)), 'viewport', list);
  const sum = rows.reduce((total, row) => total + row[metric], 0);
  const format = period === 'live' ? formatSpeed : formatBytes;
  const status = traffic.applicationStatus;
  const message = !connected ? '启动代理或直连分流后，即可查看应用流量'
    : status === 'disabled' ? '当前配置已关闭流量统计'
    : status === 'unavailable' ? '暂时无法读取流量，正在重试…'
    : status === 'unsupported' ? '当前路由核心不支持应用排行，请更新 BlueWing'
    : !status || (status === 'sampling' && period === 'live') ? '正在采集应用流量…'
    : !rows.length ? (period === 'live' ? '当前没有应用在传输数据' : '这段时间没有流量') : '';

  return <section role="dialog" aria-modal="true" aria-labelledby="traffic-title"
    className="flex h-[506px] max-h-[82vh] flex-col text-slate-800 dark:text-slate-100"
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key !== 'Tab') return;
      const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button');
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}>
    <div className="flex items-center justify-between px-5 pt-4">
      <h3 id="traffic-title" className="flex items-center gap-2 text-base font-semibold">
        <ListOrdered className="text-blue-500" size={19} />应用流量排行
      </h3>
      <ModalCloseX autoFocus onClick={close} />
    </div>
    <div className="flex items-center justify-between gap-3 px-5 py-4">
      <Segment value={period} aria-label="统计时段">
        {(Object.keys(periods) as Period[]).map(key => <button key={key} type="button"
          aria-pressed={key === period} onClick={() => setPeriod(key)}>{periods[key]}</button>)}
      </Segment>
      {!message && <div className="flex items-baseline gap-2 text-xs text-slate-500 dark:text-slate-400">
        {metrics[metric]}<strong className="text-sm tabular-nums text-slate-900 dark:text-slate-100">{format(sum)}</strong>
      </div>}
    </div>
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto border-y border-slate-200 dark:border-slate-800">
      <table className="bw-rank-table relative w-full table-fixed text-xs tabular-nums">
        <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
          <tr>
            <th className="w-[40%] pl-5 text-left font-medium">应用进程</th>
            {(Object.keys(metrics) as Metric[]).map(key => <th key={key} scope="col"
              aria-sort={metric === key ? 'descending' : 'none'} className="text-right">
              <button type="button" onClick={() => setMetric(key)} title={`按${metrics[key]}从高到低排序`}
                className={`inline-flex w-full items-center justify-end gap-1 py-2.5 pr-5 font-medium hover:text-blue-500 ${metric === key ? 'text-blue-600 dark:text-blue-400' : ''}`}>
                {metrics[key]}{metric === key && <ArrowDown size={13} />}
              </button>
            </th>)}
          </tr>
        </thead>
        {!message && <tbody ref={ranking} className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row, index) => <tr key={row.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
            <td className="py-3 pl-5">
              <div className="flex items-center gap-2">
                <span className="w-5 shrink-0 text-slate-500 dark:text-slate-400">{index + 1}</span>
                <AppMark identity={appInfo(row.name)}/>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium" title={appInfo(row.name).detail}>{appInfo(row.name).label}</div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className={`bw-rank-fill h-full rounded-full ${metric === 'download' ? 'bg-emerald-500' : 'bg-blue-500'}`}
                      style={{ width: `${sum ? row[metric] / sum * 100 : 0}%` }} />
                  </div>
                </div>
              </div>
            </td>
            {(Object.keys(metrics) as Metric[]).map(key => <td key={key}
              className={`pr-5 text-right whitespace-nowrap ${metric === key ? 'font-semibold' : 'text-slate-500 dark:text-slate-400'}`}>
              {format(row[key])}
            </td>)}
          </tr>)}
        </tbody>}
      </table>
      {message && <div className="flex h-[calc(100%-40px)] flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <Activity size={24} className="mb-1 opacity-60" />
        <span>{message}</span>
        {connected && status === 'ready' && period === 'live' &&
          <button type="button" className="text-blue-600 dark:text-blue-400 hover:underline" onClick={() => setPeriod('recent')}>查看近 1 分钟流量</button>}
      </div>}
    </div>
    <p className="px-5 py-3 text-[11px] text-slate-500 dark:text-slate-400">
      仅统计经过 BlueWing 的流量，同名进程合并显示。点击列名可按该列从高到低排序。
    </p>
  </section>;
}
