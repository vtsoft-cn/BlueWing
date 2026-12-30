import { useLayoutEffect, useRef, useState } from 'react';
import { Check, DownloadCloud, Globe2, Save, X, Zap } from 'lucide-react';
import type { ProxyNode } from '../../types';
import { measureNode, speedPatch, supportsTcpPing, type SpeedMode, type SpeedSample, type SpeedStage } from '../../utils/nodeSpeed';
import { Portal } from '../components/Portal';
import { MeasurementDial, ProbeButton } from '../components/ProbeButton';
import { Sheet } from '../components/Sheet';
import { toast } from '../components/Toast';
import './single-node-speed.css';

interface SingleNodeSpeedModalProps {
  coreRunning: boolean;
  node: ProxyNode;
  isActive: boolean;
  stale: boolean;
  onSelectNode?: (id: string) => void;
  onSaveNodePing: (nodeId: string, patch: Partial<ProxyNode>) => Promise<boolean>;
  onClose: () => void;
}

const steps = [
  { id: 'ping', key: 'ping', label: 'TCP 延迟', detail: '服务器端口', icon: Zap },
  { id: 'latency', key: 'httpLatency', label: 'HTTP 延迟', detail: '通过节点请求', icon: Globe2 },
  { id: 'download', key: 'downloadSpeed', label: '下载速度', detail: '最多约 5 MB', icon: DownloadCloud },
] as const;
const activity = { ping: '连接服务器', latency: '等待 HTTP 响应', download: '采样下载速度' };
type Probe = { mode: SpeedMode; stage: SpeedStage; completed: SpeedSample };

// Individual retests replace only their own metric, including any earlier error.
function combine(previous: SpeedSample, mode: SpeedMode, next: SpeedSample): SpeedSample {
  switch (mode) {
    case 'full': return next;
    case 'ping': return { ...previous, ping: next.ping };
    case 'latency': return { ...previous, httpLatency: next.httpLatency, httpSkipped: next.httpSkipped, httpError: next.httpError };
    case 'download': return { ...previous, downloadSpeed: next.downloadSpeed, downloadSkipped: next.downloadSkipped };
  }
}

function reading(stage: SpeedStage, value: number) {
  if (value <= 0) return stage === 'ping' ? '未连通' : '测试失败';
  if (stage !== 'download') return <>{value}<small>ms</small></>;
  const mbps = value / 1_000_000;
  return <>{mbps.toFixed(mbps < 10 ? 2 : 1)}<small>Mbps</small></>;
}

export function SingleNodeSpeedModal({
  node, coreRunning, isActive, stale, onSelectNode, onSaveNodePing, onClose,
}: SingleNodeSpeedModalProps) {
  const hasTcp = supportsTcpPing(node);
  const [sample, setSample] = useState<SpeedSample>({});
  const [probe, setProbe] = useState<Probe>();
  const [stopping, setStopping] = useState(false);
  const [saved, setSaved] = useState<'ready' | 'saving' | 'saved'>('ready');
  const running = useRef<AbortController | null>(null);
  const saving = saved === 'saving';
  const locked = !!probe || saving || stale;
  const available = (stage: SpeedStage) => stage === 'ping' ? hasTcp : coreRunning;
  const planned = steps.filter(step => probe?.mode === 'full' ? (step.id !== 'ping' || hasTcp) : step.id === probe?.mode);
  const done = probe ? planned.findIndex(step => step.id === probe.stage) : 0;
  const visible = probe ? combine(sample, probe.mode, probe.completed) : sample;

  // Stop before another network stage can start under a replaced configuration.
  useLayoutEffect(() => {
    if (stale) running.current?.abort();
    return () => running.current?.abort();
  }, [stale]);

  async function test(mode: SpeedMode) {
    if (running.current || locked || (mode === 'full' ? !coreRunning : !available(mode))) return;
    const controller = new AbortController();
    running.current = controller;
    try {
      const result = await measureNode(window.electronAPI, node, mode, controller.signal,
        (stage, completed) => setProbe({ mode, stage, completed }));
      if (!result || controller.signal.aborted) return;
      setSample(previous => combine(previous, mode, result));
      setSaved('ready');
    } finally {
      running.current = null;
      setProbe(undefined);
      setStopping(false);
    }
  }

  async function save() {
    const patch = speedPatch(sample);
    if (locked || saved !== 'ready' || !patch) return;
    setSaved('saving');
    try {
      if (!await onSaveNodePing(node.id, patch)) throw Error();
      setSaved('saved');
    } catch {
      setSaved('ready');
      toast.error('测速结果未保存，请确认节点仍然存在且配置未更改');
    }
  }

  const feedback = stale ? '节点配置已变化，请关闭后重新测速。'
    : stopping ? '正在停止，保留上次完成的结果'
    : probe ? `${done + 1} / ${planned.length} · ${activity[probe.stage]}`
    : !coreRunning ? (hasTcp ? '连接代理后可测 HTTP 延迟和下载速度。' : '此节点使用 UDP，请先连接代理。')
    : '点击单项可独立测试，测速不会切换当前节点。';

  return <Portal>
    <Sheet className="bw-single-speed" close={onClose} busy={saving} onExitStart={() => running.current?.abort()}>
      {dismiss => <>
        <header>
          <span className="bw-tool-tile"><MeasurementDial progress={probe && { done, total: planned.length }}/></span>
          <div>
            <h3 id="dialog-title" title={node.name}>{node.name}</h3>
            <p title={node.server + ':' + node.port}>{node.type.toUpperCase()} · {node.server}:{node.port}</p>
          </div>
          {isActive ? <span className="bw-tag" data-status="connected">{coreRunning ? '使用中' : '已选择'}</span>
            : <button type="button" className="bw-link" disabled={locked || !onSelectNode}
                onClick={() => { onSelectNode?.(node.id); dismiss(); }}>设为当前节点</button>}
          <button type="button" className="bw-link" disabled={saving} aria-label="关闭测速" onClick={dismiss}><X size={18}/></button>
        </header>

        <div className="bw-probe-metrics" aria-label="单项测速" role="group">
          {steps.map(({ id, key, label, detail, icon: Icon }) => {
            const participates = planned.some(step => step.id === id);
            const active = probe?.stage === id;
            const skipped = id === 'latency' ? visible.httpSkipped : id === 'download' && !!visible.downloadSkipped;
            const previous = !participates && !skipped && visible[key] == null && node[key] != null;
            const value = previous ? node[key] : visible[key];
            const unsupported = id === 'ping' && !hasTcp;
            const hint = unsupported ? 'UDP 节点' : previous ? '上次记录'
              : id === 'download' && value && value > 0 ? (value / 8_000_000).toFixed(2) + ' MB/s' : detail;
            return <button type="button" key={id} data-stage={id} aria-busy={active} disabled={locked || !available(id)}
              title={'单独测试' + label} onClick={() => void test(id)}
              data-error={!unsupported && !active && (skipped || (value != null && value <= 0))}>
              <span><Icon size={15}/>{label}</span>
              <strong>{unsupported ? '无需测试' : active ? (stopping ? '停止中' : '测速中')
                : skipped ? '已跳过' : value != null ? reading(id, value) : participates ? '待测' : '—'}</strong>
              <small>{hint}</small>
            </button>;
          })}
        </div>
        <p role="status" className="bw-probe-hint">{feedback}</p>
        {visible.httpError && <p className="bw-probe-issue">{visible.httpError}</p>}
        {visible.downloadSkipped && <p className="bw-probe-issue">{visible.downloadSkipped}</p>}

        <footer>
          <button type="button" className="bw-button" onClick={save}
            disabled={locked || saved !== 'ready' || !speedPatch(sample)}>
            {saved === 'saved' ? <Check size={15}/> : <Save size={15}/>}
            {saving ? '保存中' : saved === 'saved' ? '已保存' : '保存结果'}
          </button>
          <ProbeButton active={!!probe} disabled={saving || stale || stopping || (!probe && !coreRunning && !hasTcp)}
            onClick={() => {
              if (!probe) void test(coreRunning ? 'full' : 'ping');
              else { setStopping(true); running.current?.abort(); }
            }}>
            {probe ? stopping ? '正在停止' : '停止测速' : !coreRunning && hasTcp ? '测试 TCP' : '全面测速'}
          </ProbeButton>
        </footer>
      </>}
    </Sheet>
  </Portal>;
}
