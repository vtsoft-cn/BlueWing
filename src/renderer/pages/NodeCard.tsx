import { memo, useState, type MouseEvent } from 'react';
import { favoriteFeedback } from '../hooks/handoff';
import { toast } from '../components/Toast';
import { Activity, Check, CheckCircle2, Copy, Download, Edit2, Star, Trash2, Zap } from 'lucide-react';
import type { ProxyNode, RuleHealth } from '../../types';
import type { detectRegion } from '../../utils/nodeRegion';
import { latencySource, quickLatency, type NodeSample } from '../../utils/nodeSpeed';
import { ExitTrack } from '../overview/ExitTrack';
import { ProtocolStatus } from './ProtocolRouting';

type Action = 'select' | 'measure' | 'inspect' | 'copy' | 'edit' | 'remove';

interface CardProps {
  node: ProxyNode;
  address: string;
  region: ReturnType<typeof detectRegion>;
  paired: boolean;
  health?: RuleHealth;
  isSelected: boolean;
  applying: boolean;
  selectionDisabled?: boolean;
  running: boolean;
  busy: boolean;
  measuring: boolean;
  current?: NodeSample;
  copied: boolean;
  onAction: (action: Action, node: ProxyNode) => void;
}

export const NodeCard = memo(function NodeCard({
  node, address, region, paired, health, isSelected, applying, selectionDisabled,
  running, busy, measuring, current, copied, onAction,
}: CardProps) {
  const [savingStar, setSavingStar] = useState(false);
  const copyLabel = copied ? '已复制' : node.rawOutbound ? '复制节点配置' : '复制节点分享链接';
  async function toggleFavorite(event: MouseEvent<HTMLButtonElement>) {
    if (savingStar) return;
    const showSaved = favoriteFeedback(event.currentTarget, !node.starred);
    setSavingStar(true);
    try {
      const saved = await window.electronAPI.nodes.update(node.id, { starred: !node.starred }, node);
      if (!saved) { toast.warn('节点已变化，请重新选择。'); return; }
    } catch {
      toast.error('收藏未保存，请重试。');
      return;
    } finally {
      setSavingStar(false);
    }
    showSaved();
  }

  function dispatch(event: MouseEvent, action: Action) {
    event.stopPropagation();
    onAction(action, node);
  }
  const latency = current ? current.mode === 'ping' ? current.ping : current.httpLatency : quickLatency(node, running);
  const hasPing = latency != null && latency > 0;
  const isTimeout = latency === -1;
  const protocol = current ? current.mode === 'ping' ? 'TCP' : 'HTTP' : latencySource(node, running);
  return (
    <div
      data-applying={applying || undefined}
      data-fallback={!!node.protocolFallbackId || undefined}
      onClick={e => {
        // A disabled action (for instance during a batch) must not bubble
        // through its SVG child and unexpectedly switch the active route.
        if ((e.target as Element).closest('button') && !(e.target as Element).closest('h4')) return;
        if (!selectionDisabled && !isSelected) onAction('select', node);
      }}
      data-current-node={isSelected || undefined}
      className="bw-card bw-node-card p-4 cursor-pointer relative group flex flex-col justify-between"
    >
      <div>
        {/* Top row: Type badge, Country Flag, Name, Star */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center space-x-2 flex-1 min-w-0">
            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
              {node.type}
            </span>
            <span className="text-sm shrink-0" title={region.name}>
              {region.flag}
            </span>
            <h4 className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate flex-1">
              <button type="button" className="block w-full truncate text-left" title={node.name}
                aria-pressed={isSelected} aria-busy={applying} disabled={selectionDisabled}>{node.name}</button>
            </h4>
          </div>

          <button
            type="button" aria-pressed={!!node.starred} aria-busy={savingStar} disabled={savingStar}
            onClick={toggleFavorite}
            className={`bw-node-star p-1 rounded-md transition-colors shrink-0 ${
              node.starred
                ? 'text-amber-500'
                : 'text-slate-300 dark:text-slate-600 hover:text-slate-400'
            }`}
            title={node.starred ? '取消收藏' : '收藏此节点'}
          >
            <Star className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Server & Port */}
        <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-2 font-mono truncate" title={address}>
          {address}
        </p>
        {node.protocolFallbackId && <ProtocolStatus paired={paired} running={running && isSelected}
          status={health} />}
      </div>

      {/* Metrics Row: Ping / Download / HTTP badges */}
      <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800/60">
        <div className="bw-node-metrics flex flex-wrap items-center gap-1.5">
          {/* Ping button / badge */}
          <button
            onClick={e => dispatch(e, 'measure')}
            disabled={busy}
            aria-busy={measuring}
            className={`text-[10px] font-medium px-2 py-0.5 rounded-full flex items-center space-x-1 transition-colors shrink-0 whitespace-nowrap ${
              measuring
                ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30'
                : hasPing
                ? latency! < 100
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-semibold'
                  : latency! <= 250
                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-medium'
                  : 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/40 font-semibold'
                : isTimeout
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/40 font-semibold'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
            title={running ? '通过节点测试 HTTP 延迟' : protocol === 'TCP' ? '只检查 TCP 端口，点击重测' : '连接代理后测 HTTP 延迟'}
          >
            {measuring ? (
              <>
                <Activity className="w-3 h-3" />
                <span>测速中</span>
              </>
            ) : (
              <>
                <Zap className="w-2.5 h-2.5" />
                <span>{protocol} {hasPing ? latency + ' ms' : isTimeout ? '未成功' : current ? '已跳过' : '测速'}</span>
              </>
            )}
          </button>

          {/* Download Bandwidth Badge (if tested) */}
          {node.downloadSpeed !== undefined && node.downloadSpeed > 0 && (
            <span
              className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 flex items-center space-x-1 shrink-0 whitespace-nowrap"
              title="下载带宽吞吐"
            >
              <Download className="w-2.5 h-2.5" />
              <span>
                {node.downloadSpeed >= 8000000
                  ? `${(node.downloadSpeed / 8000000).toFixed(1)} MB/s`
                  : `${(node.downloadSpeed / 1000000).toFixed(1)} Mbps`}
              </span>
            </span>
          )}

          {/* HTTP Latency Badge (if tested) */}
          {protocol === 'TCP' && node.httpLatency !== undefined && node.httpLatency > 0 && (
            <span
              className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 flex items-center space-x-1 shrink-0 whitespace-nowrap"
              title="HTTP 真实响应时延"
            >
              <span className="text-[9px] opacity-70">HTTP</span>
              <span>{node.httpLatency} ms</span>
            </span>
          )}

        </div>

        {/* Footer: Active Indicator + Actions */}
        <div className="flex items-center gap-2 mt-2.5">
          {applying ? <span className="bw-node-change"><ExitTrack state="switching"/>正在切换</span> : isSelected ? (
            <span className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold flex items-center space-x-0.5 shrink-0 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{running ? '使用中' : '已选择'}</span>
            </span>
          ) : <button type="button" className="bw-choose-node" disabled={selectionDisabled}
            onClick={e=>dispatch(e,'select')} aria-label={'选择节点 ' + node.name}>
            {running ? '切换到此节点' : '选择此节点'}
          </button>}

          {/* Action buttons (Single Node Speed Test, Copy link, Edit, Delete) */}
          <div className="flex items-center space-x-1 shrink-0 ml-auto opacity-80 group-hover:opacity-100 transition-opacity">
            <button
              disabled={busy}
              aria-label={'测速 ' + node.name}
              onClick={e => dispatch(e, 'inspect')}
              className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={busy ? '批量测速结束后可单独测试' : '单节点测速'}
            >
              <Activity className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={(e) => dispatch(e, 'copy')}
              className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={copyLabel}
              aria-label={copyLabel}
            >
              {copied ? (
                <Check className="bw-copy-ok w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              onClick={e => dispatch(e, 'edit')}
              className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="编辑节点配置"
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={(e) => dispatch(e, 'remove')}
              className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="删除节点"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
