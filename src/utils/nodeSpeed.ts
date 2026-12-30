import type { DownloadResult, LatencyResult, ProxyNode } from '../types';

export type SpeedMode = 'ping' | 'latency' | 'download' | 'full';
export type SpeedStage = Exclude<SpeedMode, 'full'>;
export interface MeasurementProgress {
  done: number;
  total: number;
  mode: SpeedMode;
  phase: 'testing' | 'stopping' | 'saving';
}

export interface SpeedSample {
  ping?: number;
  httpLatency?: number;
  downloadSpeed?: number;
  httpError?: string;
  httpSkipped?: boolean;
  downloadSkipped?: string;
}

interface Probes {
  nodes: {
    ping(host: string, port: number): Promise<{ time: number }>;
    batchPing(nodes: { id: string; host: string; port: number }[]): Promise<Map<string, { time: number }>>;
  };
  speedTest: {
    testLatency(url: undefined, id: string): Promise<LatencyResult>;
    testDownload(url: undefined, id: string): Promise<DownloadResult>;
    cancel(id: string): Promise<void>;
  };
}

// A TCP socket on a UDP server may be absent or belong to a completely different service.
const udpOnly = new Set<ProxyNode['type']>(['hysteria', 'hysteria2', 'tuic', 'wireguard']);
export const supportsTcpPing = (node: ProxyNode) => !udpOnly.has(node.type);
// While the core is available, prefer the actual proxy measurement (even a failure).
// Historical TCP values are still labeled as TCP before the first HTTP test.
export const latencySource = (node: ProxyNode, online = true) =>
  !supportsTcpPing(node) || (online && (node.httpLatency != null || node.ping == null)) ? 'HTTP' : 'TCP';
export const quickLatency = (node: ProxyNode, online = true) =>
  latencySource(node, online) === 'HTTP' ? node.httpLatency : node.ping;

function valid(value: number) {
  return Number.isFinite(value) && value > 0 ? value : -1;
}

// Single-node and batch checks must use the same evidence. A failed TCP ping never
// gates a proxy test. A cancelled run does not publish a partially measured row.
export async function measureNode(
  api: Probes, node: ProxyNode, mode: SpeedMode, signal: AbortSignal,
  onStage?: (stage: SpeedStage, completed: Readonly<SpeedSample>) => void,
): Promise<SpeedSample | undefined> {
  const sample: SpeedSample = {};
  if (signal.aborted) return;
  if ((mode === 'ping' || mode === 'full') && supportsTcpPing(node)) {
    onStage?.('ping', {});
    try { sample.ping = valid((await api.nodes.ping(node.server, node.port)).time); }
    catch { sample.ping = -1; }
  }
  if (signal.aborted || mode === 'ping') return signal.aborted ? undefined : sample;

  const cancel = () => { void api.speedTest.cancel(node.id).catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (mode === 'latency' || mode === 'full') {
      onStage?.('latency', { ...sample });
      try {
        const result = await api.speedTest.testLatency(undefined, node.id);
        if (result.via !== 'proxy-probe' && result.via !== 'watchdog') {
          sample.httpSkipped = true;
          sample.httpError = result.reason || '未通过指定节点测试，请检查代理核心后重试';
        } else {
          sample.httpLatency = valid(result.latency);
          if (sample.httpLatency < 0) sample.httpError = result.reason || 'HTTP 请求未成功';
        }
      } catch {
        sample.httpLatency = -1;
        sample.httpError = 'HTTP 测试请求失败';
      }
    }
    if (!signal.aborted && (mode === 'download' || mode === 'full')) {
      onStage?.('download', { ...sample });
      try {
        const download = await api.speedTest.testDownload(undefined, node.id);
        if (typeof download === 'number') sample.downloadSpeed = valid(download);
        else sample.downloadSkipped = download.unavailable;
      } catch { sample.downloadSpeed = -1; }
    }
    return signal.aborted ? undefined : sample;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export interface NodeSample extends SpeedSample {
  mode: SpeedMode;
  node: ProxyNode;
  measuredAt: number;
}

export async function measureNodes(api: Probes, targets: ProxyNode[], mode: SpeedMode, signal: AbortSignal,
  testing: (ids: string[]) => void, publish: (rows: NodeSample[]) => void) {
  if (signal.aborted || !targets.length) return;
  if (mode === 'ping' && targets.length > 1) {
    const list = targets.filter(supportsTcpPing);
    const skipped = targets.filter(n => !supportsTcpPing(n));
    if (skipped.length) publish(skipped.map(node => ({ node, mode, measuredAt: Date.now() })));
    for (let i = 0; i < list.length && !signal.aborted; i += 10) {
      const chunk = list.slice(i, i + 10);
      testing(chunk.map(node => node.id));
      const responses = await api.nodes.batchPing(chunk.map(n => ({ id: n.id, host: n.server, port: n.port })));
      if (signal.aborted) break;
      publish(chunk.filter(n => responses.has(n.id)).map(node => ({
        node, mode, measuredAt: Date.now(), ping: valid(responses.get(node.id)!.time),
      })));
    }
    return;
  }
  // Delay probes are independent per outbound. Keep bandwidth samples serial:
  // downloads must not compete with one another or share a moving selector.
  const active = new Set<string>();
  let next = 0;
  async function worker() {
    while (!signal.aborted && next < targets.length) {
      const node = targets[next++];
      active.add(node.id);
      testing([...active]);
      const result = await measureNode(api, node, mode, signal);
      active.delete(node.id);
      if (!result || signal.aborted) return;
      publish([{ ...result, node, mode, measuredAt: Date.now() }]);
      if (next >= targets.length) testing([...active]);
    }
  }
  await Promise.all(Array.from({ length: mode === 'latency' ? Math.min(4, targets.length) : 1 }, worker));
}

// Omit unmeasured fields. In particular a fallback or a skipped UDP node
// must not refresh lastTested or persist a TCP result as HTTP latency.
export function speedPatch(sample: SpeedSample, now = Date.now()): Partial<ProxyNode> | undefined {
  const patch: Partial<ProxyNode> = {};
  for (const key of ['ping', 'httpLatency', 'downloadSpeed'] as const) {
    if (sample[key] != null) patch[key] = valid(sample[key]);
  }
  if (Object.keys(patch).length) return { ...patch, lastTested: now };
}

export function speedVerdict(mode: SpeedMode, sample: SpeedSample) {
  const httpOK = (sample.httpLatency ?? 0) > 0;
  const downloadOK = (sample.downloadSpeed ?? 0) > 0;
  if (mode === 'ping') {
    if (sample.ping == null) return { state: 'skip', text: 'UDP 节点，改测 HTTP' };
    return sample.ping > 0 ? { state: 'ok', text: 'TCP 可达' } : { state: 'failed', text: 'TCP 未连通' };
  }
  if (sample.downloadSkipped) {
    if (mode === 'download' || sample.httpSkipped) return { state: 'skip', text: mode === 'full' ? '代理测试未执行' : '下载未测' };
    return { state: 'partial', text: httpOK ? '下载未测' : 'HTTP 未成功，下载未测' };
  }
  if (mode === 'download') {
    return downloadOK ? { state: 'ok', text: '下载成功' } : { state: 'failed', text: '下载未成功' };
  }
  if (mode === 'full' && httpOK !== downloadOK) {
    return { state: 'partial', text: httpOK ? '下载未成功' : sample.httpSkipped ? 'HTTP 未测' : 'HTTP 未成功' };
  }
  if (sample.httpSkipped) return { state: 'skip', text: mode === 'full' ? '下载失败，HTTP 未测' : 'HTTP 未测' };
  if (!httpOK) return { state: 'failed', text: mode === 'full' ? '代理测试未通过' : 'HTTP 未成功' };
  return { state: 'ok', text: mode === 'full' ? '代理测试通过' : 'HTTP 可达' };
}
