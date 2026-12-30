import { Segment } from '../components/Segment';
import { MeasurementCount, MeasurementDial, measurementAction, ProbeButton } from '../components/ProbeButton';
import React, { useState } from 'react';
import {
  Zap,
  Activity,
  AlertTriangle,
  CheckCircle,
  RotateCcw,
  LayoutGrid,
  List,
  Download,
} from 'lucide-react';
import type { ProxyNode } from '../../types';
import { speedVerdict, supportsTcpPing, type SpeedMode, type NodeSample } from '../../utils/nodeSpeed';
import { useNodeProbes } from '../NetworkProviders';
import { useNodeMeasurements } from '../hooks/useNodeMeasurements';
import { useNodeActions } from '../hooks/useNodeActions';
import type { NodeRegion } from '../../utils/nodeRegion';
import { indexNodes, type NodeGroup } from '../../utils/nodeSearch';
import { EmptySearch, NodeSearch } from '../components/NodeSearch';
import './speed-test.css';

interface SpeedTestProps {
  running: boolean;
  nodes: ProxyNode[];
  subscriptions: NodeGroup[];
  activeNodeId: string;
  onSelectNode: (id: string) => void;
}

function TestStatus({ result, testing, hasHistory }: { result?: NodeSample; testing: boolean; hasHistory: boolean }) {
  if (testing) return <span className="text-blue-500 flex items-center gap-1">
    <Activity size={13} /> 测速中
  </span>;
  if (!result) return <span className="text-slate-400">{hasHistory ? '上次记录' : '未测试'}</span>;
  const { state, text } = speedVerdict(result.mode, result);
  const Icon = state === 'ok' ? CheckCircle : AlertTriangle;
  const tone = state === 'ok' ? 'text-emerald-600 dark:text-emerald-400' :
    state === 'failed' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400';
  return <span className={tone + ' inline-flex items-center gap-1 font-medium'} title={result.httpError || result.downloadSkipped}>
    <Icon size={13} className="shrink-0" />{text}
  </span>;
}

const guidance: Record<SpeedMode, string> = {
  ping: '只检查 TCP 端口。判断代理能否访问网站，请测 HTTP 延迟。',
  latency: '通过各节点请求同一测速网址，也适用于 UDP 节点。',
  download: '通过各节点下载测试数据，每个节点最多约 5 MB。',
  full: '分别检查端口、HTTP 和下载。UDP 节点自动跳过 TCP 检查。',
};
const formatSpeed = (bps?: number): string => {
  if (!bps || bps <= 0) return '-';
  const mbps = bps / 1000000;
  const mbytePerSec = bps / 8000000;
  if (mbytePerSec >= 1) {
    return `${mbytePerSec.toFixed(1)} MB/s (${mbps.toFixed(1)} Mbps)`;
  }
  const kbps = bps / 1000;
  const kbytePerSec = bps / 8000;
  if (kbytePerSec >= 1) {
    return `${kbytePerSec.toFixed(0)} KB/s (${kbps.toFixed(0)} Kbps)`;
  }
  return `${kbps.toFixed(0)} Kbps`;
};

const formatSpeedShort = (bps?: number): string => {
  if (!bps || bps <= 0) return '-';
  const mbytePerSec = bps / 8000000;
  if (mbytePerSec >= 1) {
    return `${mbytePerSec.toFixed(1)} MB/s`;
  }
  const kbytePerSec = bps / 8000;
  return `${kbytePerSec.toFixed(0)} KB/s`;
};

interface ResultProps {
  node: ProxyNode;
  address: string;
  region: NodeRegion;
  result?: NodeSample;
  testing: boolean;
  table: boolean;
  isSelected: boolean;
  busy: boolean;
  unavailable: boolean;
  onAction: (action: 'measure' | 'select', node: ProxyNode) => void;
}

const SpeedResult = React.memo(function SpeedResult({
  node, address, region, result, testing, table, isSelected, busy, unavailable, onAction,
}: ResultProps) {
  // Never combine an old successful measurement with a new, failed check.
  const sample = result ?? node;
  const tcpPing = supportsTcpPing(node) ? sample.ping : undefined;
  const row = {
    result, testing, tcpPing,
    httpLatency: sample.httpLatency, downloadSpeed: sample.downloadSpeed,
    hasHistory: [tcpPing, sample.httpLatency, sample.downloadSpeed].some(value => value != null),
  };
  if (table) return (
    <tr
      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
        isSelected ? 'bg-blue-50/30 dark:bg-blue-900/10' : ''
      }`}
    >
      <td className="font-medium flex items-center space-x-2">
        <span title={region.name}>{region.flag}</span>
        <span className="truncate" title={node.name}>{node.name}</span>
        {isSelected && (
          <span className="shrink-0 text-[10px] px-1.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold">
            当前
          </span>
        )}
      </td>
      <td className="truncate font-mono text-slate-500 dark:text-slate-400"
        title={`${node.type.toUpperCase()} · ${address}`}>
        <span className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 mr-2">
          {node.type}
        </span>
        {address}
      </td>
      <td>
        {row.tcpPing !== undefined && row.tcpPing > 0 ? (
          <span
            className={`font-semibold ${
              row.tcpPing < 100
                ? 'text-emerald-500'
                : row.tcpPing <= 250
                ? 'text-amber-500'
                : 'text-rose-500'
            }`}
          >
            {row.tcpPing} ms
          </span>
        ) : row.tcpPing === -1 ? (
          <span className="text-rose-400">未连通</span>
        ) : (
          <span className="text-slate-400">{supportsTcpPing(node) ? '—' : '不适用'}</span>
        )}
      </td>
      <td className="font-mono" title={row.result?.httpError}>
        {row.httpLatency != null && row.httpLatency > 0 ? row.httpLatency + ' ms' :
          row.httpLatency === -1 ? <span className="text-rose-500">未成功</span> : '—'}
      </td>
      <td className="font-mono" title={row.result?.downloadSkipped || (row.downloadSpeed != null && row.downloadSpeed > 0 ? formatSpeed(row.downloadSpeed) : undefined)}>
        {row.downloadSpeed == null ? '—' : row.downloadSpeed <= 0 ? <span className="text-rose-500">未成功</span> :
          <span className="font-semibold text-blue-600 dark:text-blue-400">{formatSpeedShort(row.downloadSpeed)}</span>}
      </td>
      <td>
        <TestStatus {...row} />
      </td>
      <td className="text-right">
        <div className="flex items-center justify-end space-x-2">
          <button
            onClick={() => onAction('measure', node)}
            disabled={busy || unavailable}
            className="p-1 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
            title={unavailable ? '代理核心未运行,当前测试类型不可用' : '单独测速'}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          {!isSelected && (
            <button
              onClick={() => onAction('select', node)}
              className="px-2.5 py-1 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
            >
              使用
            </button>
          )}
        </div>
      </td>
    </tr>
  );

  const hasPing = tcpPing !== undefined && tcpPing > 0;
  const isTimeout = tcpPing === -1;
  return (
    <div
      data-current-node={isSelected || undefined}
      className="bw-card bw-speed-card p-4 relative flex flex-col justify-between"
    >
      <div>
        {/* Top: Protocol, Flag, Name */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center space-x-2 flex-1 min-w-0">
            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
              {node.type}
            </span>
            <span className="text-sm shrink-0" title={region.name}>
              {region.flag}
            </span>
            <h4 className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate flex-1" title={node.name}>
              {node.name}
            </h4>
          </div>

          {isSelected && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold shrink-0">
              当前
            </span>
          )}
        </div>

        <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-2 font-mono truncate" title={address}>
          {address}
        </p>

        {/* Metrics Pills */}
        <div className="bw-node-metrics flex flex-wrap items-center gap-1.5 mt-3">
          {supportsTcpPing(node) && (row.tcpPing != null || !row.result) && <span
            className={`text-[10px] font-medium px-2 py-0.5 rounded-full flex items-center space-x-1 ${
              hasPing
                ? row.tcpPing! < 100
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-semibold'
                  : row.tcpPing! <= 250
                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-medium'
                  : 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/40 font-semibold'
                : isTimeout
                ? 'bg-rose-500/10 text-rose-500 dark:text-rose-400 border border-rose-500/25 font-medium'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
            }`}
          >
            <Zap className="w-2.5 h-2.5" />
            <span>TCP {hasPing ? `${row.tcpPing} ms` : isTimeout ? '未连通' : '未测'}</span>
          </span>}

          {row.httpLatency != null && row.httpLatency > 0 && (
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full border bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700">
              HTTP {row.httpLatency} ms
            </span>
          )}
          {(row.result?.httpError || row.result?.downloadSkipped) && <span title={row.result.httpError || row.result.downloadSkipped}
            className="max-w-full truncate text-[11px] text-amber-600 dark:text-amber-400">{row.result.httpError || row.result.downloadSkipped}</span>}

          {/* Download Bandwidth Pill */}
          {row.downloadSpeed !== undefined && row.downloadSpeed > 0 && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 flex items-center space-x-1">
              <Download className="w-2.5 h-2.5" />
              <span>{formatSpeedShort(row.downloadSpeed)}</span>
            </span>
          )}
        </div>
      </div>

      {/* Bottom Row: Status and Actions */}
      <div className="flex items-center justify-between gap-2 pt-3 mt-3 border-t border-slate-100 dark:border-slate-800/60 text-xs">
        <div className="min-w-0">
          <TestStatus {...row} />
        </div>

        <div className="flex items-center space-x-1.5 shrink-0">
          <button
            onClick={() => onAction('measure', node)}
            disabled={busy || unavailable}
            className="p-1 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
            title={unavailable ? '代理核心未运行,当前测试类型不可用' : '单独测试此节点'}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {!isSelected && (
            <button
              onClick={() => onAction('select', node)}
              className="px-2 py-1 rounded-lg text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
            >
              使用
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

export const SpeedTest: React.FC<SpeedTestProps> = ({
  nodes,
  subscriptions,
  running,
  activeNodeId,
  onSelectNode,
}) => {
  const [chosenMode, setTestMode] = useState<SpeedMode>('latency');
  // The section already animates on entry. Animate results separately only
  // when the user switches between cards and the table on this page.
  const [{viewMode, switched}, setView] = useState(() => ({
    viewMode: localStorage.getItem('bluewing_speedtest_view') === 'table' ? 'table' : 'cards',
    switched: false,
  }));
  const viewClass = switched ? 'bw-page-enter ' : '';
  const [searchQuery, setSearchQuery] = useState('');
  const coreOff = !running;
  const probes = useNodeProbes();
  const local = useNodeMeasurements({ retainResults: true });
  const { start, stop, progress, testing, sampleFor } = probes.progress ? probes : local;
  const isRunning = !!progress;
  const testMode = progress?.mode ?? (coreOff ? 'ping' : chosenMode);
  const onAction = useNodeActions({
    measure: node => { void start([node], testMode); },
    select: node => onSelectNode(node.id),
  });

  const handleToggleView = (mode: 'table' | 'cards') => {
    setView({viewMode: mode, switched: true});
    try {
      localStorage.setItem('bluewing_speedtest_view', mode);
    } catch {}
  };

  const [favorites, setFavorites] = useState(false);
  const index = React.useMemo(() => indexNodes(nodes, subscriptions), [nodes, subscriptions]);
  const filteredNodes = React.useMemo(() => nodes.filter(index.match(searchQuery, favorites)),
    [nodes, index, searchQuery, favorites]);

  const longList = filteredNodes.length > 60 || undefined;
  const results = filteredNodes.map(node => (
    <SpeedResult key={node.id} node={node} address={index.address(node)} region={index.regions.get(node.id)!}
      table={viewMode === 'table'} isSelected={node.id === activeNodeId}
      testing={testing.includes(node.id)} result={sampleFor(node)} busy={isRunning}
      unavailable={coreOff && testMode !== 'ping'} onAction={onAction}/>
  ));
  return (
    <div className="space-y-4">
      {/* 1. Test Controls Panel */}
      <section className="bw-card p-5 space-y-4" aria-label="节点测速">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center space-x-2">
              <MeasurementDial progress={progress}/>
              <span>节点测速</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {guidance[testMode]}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {progress && progress.total > 1 && <MeasurementCount progress={progress}/>}
            <ProbeButton active={isRunning}
              onClick={isRunning ? stop : () => start(filteredNodes, testMode)}
              disabled={progress ? progress.phase !== 'testing' : !filteredNodes.length || (coreOff && testMode !== 'ping')}>
              {progress ? measurementAction(progress) : '开始测速'}
            </ProbeButton>
          </div>
        </div>

        <Segment value={testMode} aria-label="测速类型">
          {([['ping','TCP 延迟'],['latency','HTTP 延迟'],['download','下载速度'],['full','综合测速']] as const)
            .map(([id,label]) => <button key={id} aria-pressed={testMode===id} onClick={()=>setTestMode(id)}
              disabled={isRunning || (coreOff && id!=='ping')}>{label}</button>)}
        </Segment>

        {/* 核心未运行提示:HTTP/带宽测试依赖核心代理链路 */}
        {coreOff && (
          <div className="flex items-start space-x-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              连接代理后可测 HTTP 和下载，支持 UDP 节点。
            </span>
          </div>
        )}
      </section>

      {/* 2. Results Toolbar (Search & View Toggle) */}
      <div className="bw-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <NodeSearch query={searchQuery} onQuery={setSearchQuery} aria-label="搜索测速节点"
          placeholder="搜索节点名称、服务器或协议" favorites={index.favorites}
          onlyFavorites={favorites} onFavorites={setFavorites}/>

        <div className="flex items-center space-x-3">
          <span className="text-xs text-slate-400">
            共 {filteredNodes.length} 个节点
          </span>

          <Segment value={viewMode} aria-label="结果展示">
            <button aria-pressed={viewMode==='cards'} onClick={()=>handleToggleView('cards')}>
              <LayoutGrid size={14}/>卡片</button>
            <button aria-pressed={viewMode==='table'} onClick={()=>handleToggleView('table')}>
              <List size={14}/>列表</button>
          </Segment>
        </div>
      </div>

      {/* 3. Results Container: Cards or Table */}
      {!filteredNodes.length && nodes.length > 0
        ? <EmptySearch reset={() => { setSearchQuery(''); setFavorites(false); }} noFavorites={favorites && !index.favorites}/>
        : viewMode === 'cards' ? (
        <div key="grid" data-long-list={longList}
          className={viewClass+'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3'}>
          {results}
        </div>
      ) : (
        /* Table View */
        <div key="table" className={viewClass+'bw-card overflow-hidden'}>
          <div className="overflow-x-auto">
            <table className="bw-speed-table w-full text-left text-xs" aria-label="节点测速结果" data-long-list={longList}>
              <thead className="bg-slate-50/70 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800/80 text-slate-500 font-medium">
                <tr>
                  <th>节点名称</th>
                  <th>协议 / 服务器</th>
                  <th>TCP 延迟</th>
                  <th>HTTP 延迟</th>
                  <th>下行速度</th>
                  <th>测试状态</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-slate-800 dark:text-slate-200">
                {results}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
