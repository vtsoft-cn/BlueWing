import React, { useState, useRef, useEffect } from 'react';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { useModalClose } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { toast } from '../components/Toast';
import {
  Play,
  Square,
  Zap,
  Globe,
  DownloadCloud,
  CheckCircle2,
  Activity,
  RotateCw,
  Server,
  Save,
  Check,
  AlertTriangle,
} from 'lucide-react';
import type { ProxyNode } from '../../types';
import { measureNode, speedPatch, supportsTcpPing, type SpeedMode, type SpeedSample } from '../../utils/nodeSpeed';
import { detectRegion } from './Nodes';

interface SingleNodeSpeedModalProps {
  coreRunning: boolean;
  node: ProxyNode;
  isActive: boolean;
  onSelectNode: (id: string) => void;
  onSaveNodePing: (nodeId: string, patch: Partial<ProxyNode>) => Promise<boolean>;
  onClose: () => void;
}

export const SingleNodeSpeedModal: React.FC<SingleNodeSpeedModalProps> = ({
  node,
  coreRunning,
  isActive,
  onSelectNode,
  onSaveNodePing,
  onClose,
}) => (
  <Portal>
    <ModalShell overlayClassName="bg-black/60 z-[200]" onClose={onClose}>
      <SingleNodeSpeedPanel
        node={node}
        coreRunning={coreRunning}
        isActive={isActive}
        onSelectNode={onSelectNode}
        onSaveNodePing={onSaveNodePing}
        onClose={onClose}
      />
    </ModalShell>
  </Portal>
);

// 面板必须是 ModalShell 的真实子组件:useModalClose 的 Context 只提供给 children
const SingleNodeSpeedPanel: React.FC<SingleNodeSpeedModalProps> = ({
  node,
  coreRunning,
  isActive,
  onSelectNode,
  onSaveNodePing,
  onClose,
}) => {
  const hasTcp = supportsTcpPing(node);
  const [sample, setSample] = useState<SpeedSample>({});
  const [stage, setStage] = useState<SpeedMode>();
  const running = useRef<AbortController | null>(null);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const coreOff = !coreRunning;
  const tcpPing = hasTcp ? sample.ping ?? node.ping ?? null : null;
  const httpLatency = sample.httpLatency ?? null;
  const httpNote = sample.httpError ?? null;
  const downloadSpeed = sample.downloadSpeed ?? null;
  const isTestingTcp = stage === 'ping';
  const isTestingHttp = stage === 'latency';
  const isTestingDownload = stage === 'download';
  const isAnyRunning = stage != null;

  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
  }, []);

  const region = detectRegion(node.name, node.server);

  async function test(mode: SpeedMode) {
    const api = window.electronAPI;
    if (!api || running.current || (coreOff && mode !== 'ping')) return;
    const controller = new AbortController();
    running.current = controller;
    setSavedSuccess(false);
    try {
      const result = await measureNode(api, node, mode, controller.signal, setStage);
      if (!result || controller.signal.aborted) return;
      setSample(previous => {
        if (mode === 'full') return result;
        if (mode === 'download') return { ...previous, downloadSpeed: undefined, downloadSkipped: undefined, ...result };
        if (mode === 'latency') return { ...previous, httpLatency: undefined, httpError: undefined, httpSkipped: false, ...result };
        return { ...previous, ...result };
      });
    } finally {
      if (running.current === controller) {
        running.current = null;
        setStage(undefined);
      }
    }
  }

  async function handleSaveToNode() {
    const patch = speedPatch(sample);
    if (!patch || isAnyRunning) return;
    try {
      if (!await onSaveNodePing(node.id, patch)) throw Error();
      setSavedSuccess(true);
    } catch {
      toast.error('测速结果未保存，请确认节点仍然存在且配置未更改');
    }
  }

  const formatSpeed = (bps: number | null): { value: string; unit: string; secondary?: string } => {
    if (bps === null) return { value: '-', unit: '' };
    if (bps <= 0) return { value: '0', unit: 'Mbps' };
    const mbps = bps / 1000000;
    const mbpsFormatted = mbps >= 10 ? mbps.toFixed(1) : mbps.toFixed(2);
    const mbytePerSec = (bps / 8000000).toFixed(2);
    return {
      value: mbpsFormatted,
      unit: 'Mbps',
      secondary: `${mbytePerSec} MB/s`,
    };
  };

  const speedData = formatSpeed(downloadSpeed);

  // 经 ModalShell Context 拿收场关闭;直接调 onClose prop 会跳过动画
  const requestClose = useModalClose();
  return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200/90 dark:border-slate-800/90 shadow-2xl space-y-5 text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 border border-blue-500/20">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-base" title={region.name}>{region.flag}</span>
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate max-w-[260px]">
                  {node.name}
                </h3>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
                  {node.type}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">单节点网络与带宽专项诊断测速</p>
            </div>
          </div>

          <ModalCloseX onClick={requestClose} />
        </div>

        {/* Node Connection Details Bar */}
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800/60 flex items-center justify-between text-xs">
          <div className="flex items-center space-x-2 truncate">
            <Server className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="font-mono text-slate-600 dark:text-slate-300 truncate">
              {node.server}:{node.port}
            </span>
          </div>
          <div className="shrink-0 flex items-center space-x-1.5">
            {isActive ? (
              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center space-x-1 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                <CheckCircle2 className="w-3 h-3" />
                <span>当前使用中</span>
              </span>
            ) : (
              <button
                onClick={() => onSelectNode(node.id)}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                设为当前节点
              </button>
            )}
          </div>
        </div>

        {/* 核心未运行提示:与测速页保持一致的体验 */}
        {coreOff && (
          <div className="flex items-start space-x-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{hasTcp ? '当前可测 TCP 延迟。' : '此节点使用 UDP。'}连接代理后可测 HTTP 延迟和下载速度。</span>
          </div>
        )}

        {/* Metrics Grid */}
        <div className="grid grid-cols-3 gap-3">
          {/* Card 1: TCP Ping */}
          <div className="p-3.5 rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-800/30 flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center space-x-1">
                <Zap className="w-3 h-3 text-amber-500" />
                <span>TCP 延迟</span>
              </span>
              <button
                onClick={() => test('ping')}
                disabled={isAnyRunning || !hasTcp}
                className="p-1 rounded-md text-slate-400 hover:text-blue-500 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors disabled:opacity-40"
                title="单独测试 TCP 延迟"
              >
                <RotateCw className={`w-3 h-3 ${isTestingTcp ? 'animate-spin text-blue-500' : ''}`} />
              </button>
            </div>

            <div className="py-1">
              {isTestingTcp ? (
                <div className="text-xs text-blue-500 animate-pulse font-medium">检测中...</div>
              ) : tcpPing !== null ? (
                tcpPing === -1 ? (
                  <div className="text-base font-bold text-rose-500">未连通</div>
                ) : (
                  <div className="flex items-baseline space-x-1">
                    <span
                      className={`text-xl font-black ${
                        tcpPing < 200
                          ? 'text-emerald-500'
                          : tcpPing < 400
                          ? 'text-amber-500'
                          : 'text-rose-500'
                      }`}
                    >
                      {tcpPing}
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">ms</span>
                  </div>
                )
              ) : (
                <div className="text-lg font-bold text-slate-300 dark:text-slate-600">-</div>
              )}
            </div>

            <div className="text-[10px] text-slate-400 leading-tight">{hasTcp ? '服务器端口' : 'UDP 节点无需测 TCP'}</div>
          </div>

          {/* Card 2: HTTP Latency */}
          <div className="p-3.5 rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-800/30 flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center space-x-1">
                <Globe className="w-3 h-3 text-blue-500" />
                <span>HTTP 延迟</span>
              </span>
              <button
                onClick={() => test('latency')}
                disabled={isAnyRunning || coreOff}
                className="p-1 rounded-md text-slate-400 hover:text-blue-500 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors disabled:opacity-40"
                title="单独测试 HTTP 延迟"
              >
                <RotateCw className={`w-3 h-3 ${isTestingHttp ? 'animate-spin text-blue-500' : ''}`} />
              </button>
            </div>

            <div className="py-1">
              {isTestingHttp ? (
                <div className="text-xs text-blue-500 animate-pulse font-medium">请求中...</div>
              ) : httpLatency !== null ? (
                httpLatency === -1 ? (
                  <div className="text-base font-bold text-rose-500" title={httpNote ?? undefined}>
                    请求失败
                  </div>
                ) : (
                  <div className="flex items-baseline space-x-1">
                    <span
                      className={`text-xl font-black ${
                        httpLatency < 250
                          ? 'text-emerald-500'
                          : httpLatency < 500
                          ? 'text-amber-500'
                          : 'text-rose-500'
                      }`}
                    >
                      {httpLatency}
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">ms</span>
                  </div>
                )
              ) : (
                <div className="text-lg font-bold text-slate-300 dark:text-slate-600">-</div>
              )}
            </div>

            <div
              className={`text-[10px] leading-tight ${
                httpLatency === -1 && httpNote
                  ? 'text-rose-500'
                  : httpNote
                  ? 'text-amber-500'
                  : 'text-slate-400'
              }`}
              title={httpNote ?? undefined}
            >
              {sample.httpSkipped ? 'HTTP 未测' : '通过节点请求测速网址'}
            </div>
          </div>

          {/* Card 3: Download Speed */}
          <div className="p-3.5 rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-800/30 flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center space-x-1">
                <DownloadCloud className="w-3 h-3 text-purple-500" />
                <span>下行吞吐</span>
              </span>
              <button
                onClick={() => test('download')}
                disabled={isAnyRunning || coreOff}
                className="p-1 rounded-md text-slate-400 hover:text-blue-500 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors disabled:opacity-40"
                title="单独测试下行速率"
              >
                <RotateCw className={`w-3 h-3 ${isTestingDownload ? 'animate-spin text-blue-500' : ''}`} />
              </button>
            </div>

            <div className="py-1">
              {isTestingDownload ? (
                <div className="text-xs text-purple-500 animate-pulse font-medium">测速中...</div>
              ) : downloadSpeed !== null ? (
                downloadSpeed <= 0 ? (
                  <div
                    className="text-base font-bold text-rose-500"
                    title="经核心代理链路的下载测速失败:核心未运行、节点代理通道不可用或测速目标不可达"
                  >
                    测速失败
                  </div>
                ) : (
                  <div className="flex items-baseline space-x-1">
                    <span className="text-xl font-black text-purple-600 dark:text-purple-400">
                      {speedData.value}
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">{speedData.unit}</span>
                  </div>
                )
              ) : (
                <div className="text-lg font-bold text-slate-300 dark:text-slate-600">-</div>
              )}
            </div>

            <div className="text-[10px] text-slate-400 leading-tight">
              {sample.downloadSkipped ? '下载未测' : speedData.secondary || '5 MB 采样测速'}
            </div>
          </div>
        </div>

        {(httpNote || sample.downloadSkipped) && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-600 dark:text-rose-400 leading-relaxed flex items-start space-x-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{httpNote || sample.downloadSkipped}</span>
          </div>
        )}

        {/* Progress Bar when testing all */}
        {isAnyRunning && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="flex items-center space-x-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500 animate-ping" />
                <span>
                  {isTestingTcp
                    ? '正在测试服务器 TCP 握手时延...'
                    : isTestingHttp
                    ? '正在测试真实 HTTP 代理响应...'
                    : '正在测试下行带宽速率...'}
                </span>
              </span>
            </div>
            <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 overflow-hidden">
              <div className="bg-blue-600 h-1.5 rounded-full animate-pulse w-full" />
            </div>
          </div>
        )}

        {/* Actions Footer */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2">
            {!isActive ? (
              <button
                onClick={() => {
                  onSelectNode(node.id);
                  onClose();
                }}
                className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center space-x-1.5 transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-500" />
                <span>立即切换使用</span>
              </button>
            ) : (
              <button
                onClick={handleSaveToNode}
                disabled={isAnyRunning || savedSuccess || !speedPatch(sample)}
                className="disabled:opacity-60 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center space-x-1.5 transition-colors"
              >
                {savedSuccess ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">已保存</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5 text-slate-400" />
                    <span>保存结果</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="flex items-center space-x-2">
            {isAnyRunning ? (
              <button
                onClick={() => running.current?.abort()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center space-x-1.5 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>停止</span>
              </button>
            ) : (
              <button
                onClick={() => test(coreOff ? 'ping' : 'full')}
                disabled={coreOff && !hasTcp}
                className="disabled:opacity-40 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white text-xs font-semibold flex items-center space-x-1.5 shadow-sm shadow-blue-500/25 transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{coreOff && hasTcp ? '测试 TCP' : '全面测速'}</span>
              </button>
            )}

            <button
              onClick={requestClose}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
  );
};
