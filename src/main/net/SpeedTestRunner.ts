import http from 'http';
import { coreApiHeaders } from '../security/CoreApiAuth';
import https from 'https';
import tls from 'tls';
import net from 'net';
import { randomBytes } from 'node:crypto';
import { URL } from 'url';
import { LatencyResult } from '../../types';

export class SpeedTestRunner {
  // All per-node transfers use the same selector. Hold it through the reset
  // response so a previous test cannot change the route of a later one.
  private static selectorQueue: Promise<void> = Promise.resolve();

  private static async onTestNode(
    tag: string, clashPort: number, signal: AbortSignal, run: () => Promise<number>,
  ): Promise<number> {
    const previous = this.selectorQueue;
    let release!: () => void;
    this.selectorQueue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      if (signal.aborted || !await this.setSpeedtestSelector(tag, clashPort)) return 0;
      try {
        return signal.aborted ? 0 : await run();
      } finally {
        await this.resetSpeedtestSelector(clashPort);
      }
    } finally {
      release();
    }
  }

  /** Opt-in verification only. Never use a direct connection or replay app data. */
  static async checkUpload(nodeId: string, clashPort: number, testPort: number, parent: AbortSignal): Promise<number> {
    return this.checkUploadTag('node-' + nodeId, clashPort, testPort, parent);
  }

  // Internal transport tags point to a specific path even while the node is on UDP.
  static async checkUploadTag(tag: string, clashPort: number, testPort: number, parent: AbortSignal): Promise<number> {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(6000)]);
    return this.onTestNode(tag, clashPort, signal, async () => {
      const host = 'speed.cloudflare.com';
      const body = randomBytes(256 * 1024);
      const start = performance.now();
      const socket = await this.createConnectTunnel('127.0.0.1', testPort, host, 443, 3500, signal);
      try {
        if (signal.aborted) return 0;
        return await new Promise<number>(resolve => {
          const req = https.request({
            hostname: host, method: 'POST', path: '/__up', signal,
            createConnection: () => tls.connect({ socket, servername: host, rejectUnauthorized: true }),
            headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, Connection: 'close' },
          }, res => {
            res.on('error', () => resolve(0));
            res.on('end', () => resolve(res.statusCode === 200 && res.complete && req.writableFinished
              ? body.length * 1000 / Math.max(1, performance.now() - start) : 0));
            res.resume();
          });
          req.on('error', () => resolve(0));
          req.end(body);
        });
      } finally {
        socket.destroy();
      }
    }).catch(() => 0);
  }

  // Map of active test task AbortControllers keyed by taskId or nodeId
  private static activeTasks: Map<string, AbortController> = new Map();

  /** 统一的 User-Agent,版本号取自应用版本(纯 Node 测试环境下回退) */
  private static userAgent(suffix = ''): string {
    let ver = '0.0.0';
    try {
      if(process.versions.electron)ver = (require('electron') as typeof import('electron')).app.getVersion();
    } catch {}
    return `BlueWingConnect/${ver}${suffix}`;
  }

  /**
   * Cancel specific test task or all active tests
   */
  public static cancel(nodeId?: string) {
    if (nodeId) {
      const ctrl = this.activeTasks.get(nodeId);
      if (ctrl) {
        ctrl.abort();
        this.activeTasks.delete(nodeId);
      }
    } else {
      for (const ctrl of this.activeTasks.values()) {
        ctrl.abort();
      }
      this.activeTasks.clear();
    }
  }

  /** A node check always probes that outbound. TCP port checks are separate. */
  public static async testLatency(
    testUrl: string = 'http://cp.cloudflare.com/generate_204',
    timeoutMs: number = 5000,
    proxyPort?: number,
    nodeId?: string,
    clashPort: number = 9090,
  ): Promise<LatencyResult> {
    const taskId = nodeId || `latency-${Date.now()}-${Math.random()}`;
    const abortCtrl = new AbortController();
    this.activeTasks.get(taskId)?.abort();
    this.activeTasks.set(taskId, abortCtrl);

    try {
      // 墙钟看门狗:经 createConnection 提供的隧道 socket 上 options.timeout 会失效(Node 实证),
      // 任何探测链路都必须在有限时间内结算,否则渲染层永久 await
      let watchdog: NodeJS.Timeout | undefined;
      const deadline = new Promise<LatencyResult>((r) => {
        watchdog = setTimeout(() => {
          abortCtrl.abort();
          r({ latency: -1, via: 'watchdog' });
        }, timeoutMs * 2 + 3000);
      });
      const result = await Promise.race([
        this.testLatencyCore(testUrl, timeoutMs, proxyPort, nodeId, clashPort, abortCtrl.signal),
        deadline,
      ]);
      if (watchdog) clearTimeout(watchdog);
      return result;
    } finally {
      if (this.activeTasks.get(taskId) === abortCtrl) this.activeTasks.delete(taskId);
    }
  }

  private static async testLatencyCore(
    testUrl: string,
    timeoutMs: number,
    proxyPort?: number,
    nodeId?: string,
    clashPort: number = 9090,
    signal: AbortSignal = new AbortController().signal
  ): Promise<LatencyResult> {
    // 1. If nodeId is specified, test via Sing-box Clash API outbound delay probe
    if (nodeId) {
      try {
        const clashDelay = await this.testViaClashApi(nodeId, testUrl, timeoutMs, clashPort, signal);
        return { latency: clashDelay, via: 'proxy-probe' };
      } catch (err: any) {
        // API 已应答但该节点出站探测失败:节点代理通道真实故障,带核心原始错误返回
        if (err?.probeFailed) {
          return { latency: -1, via: 'proxy-probe', reason: this.classifyProbeFailure(err.message) };
        }
        if (signal.aborted) return { latency: -1, via: 'watchdog' };
        return { latency: -1, via: 'unavailable', reason: '未能访问测速接口，请检查核心状态' };
      }
    }

    // A failed proxy request must never produce a successful direct measurement.
    const via = proxyPort ? 'proxy-port' : 'direct';
    const started = performance.now();
    try {
      const response = await this.requestProbe(new URL(testUrl), timeoutMs, proxyPort, signal);
      const status = response.statusCode ?? 0;
      response.destroy();
      return { latency: status >= 200 && status < 400 ? Math.max(1, Math.round(performance.now() - started)) : -1, via };
    } catch {
      return { latency: -1, via };
    }
  }

  /**
   * 把节点出站探测的真实失败原因归类为可操作的中文提示。
   * Clash API 的 delay 探测失败会把 sing-box 核心错误原样带回,
   * 如 "reality verification failed"——REALITY 无法穿透 CDN(域名被 Cloudflare
   * 等接管后 TLS 在边缘终结),是"TCP 可达但节点不可用"的最常见根因。
   */
  public static classifyProbeFailure(msg: string): string {
    const m = String(msg || '');
    if (/reality verification failed/i.test(m)) {
      return 'REALITY 握手失败:节点域名可能被 CDN(如 Cloudflare)接管或服务端参数变更,可将节点地址改为服务器 IP 试探';
    }
    if (/tls|certificate|x509|handshake/i.test(m)) {
      return 'TLS 握手失败:节点证书或加密参数可能已变更';
    }
    if (/timeout|context deadline/i.test(m)) {
      return '代理通道超时:服务器可达但代理无响应';
    }
    if (/lookup|no such host|ENOTFOUND|dns/i.test(m)) {
      return '节点域名解析失败:核心无法解析节点服务器地址';
    }
    if (/refused/i.test(m)) {
      return '节点拒绝连接:服务端可能未监听或已封禁本机 IP';
    }
    return m ? `探测失败:${m}` : '探测失败:未知原因';
  }

  /**
   * Test download speed using isolated speedtest-selector without touching user's 'proxy' selector.
   */
  public static async testDownload(
    downloadUrl: string = 'https://speed.cloudflare.com/__down?bytes=5000000',
    durationSec: number = 4,
    proxyPort?: number,
    nodeId?: string,
    clashPort: number = 9090,
    onProgress?: (speedBps: number) => void
  ): Promise<number> {
    const taskId = nodeId || `dl-${Date.now()}-${Math.random()}`;
    const abortCtrl = new AbortController();
    this.activeTasks.get(taskId)?.abort();
    this.activeTasks.set(taskId, abortCtrl);

    // Speedtest uses dedicated loopback port (mixedPort + 1, e.g. 2081)
    const speedtestPort = proxyPort ? proxyPort + 1 : undefined;

    try {
      if (nodeId && !speedtestPort) return 0;
      if (nodeId && speedtestPort) {
        return await this.onTestNode(`node-${nodeId}`, clashPort, abortCtrl.signal, () =>
          this.withDownloadWatchdog(
            this.doDownload(downloadUrl, durationSec, speedtestPort, abortCtrl.signal, onProgress),
            durationSec,
            abortCtrl
          ));
      }

      // If no nodeId, download via active proxyPort or direct
      return await this.withDownloadWatchdog(
        this.doDownload(downloadUrl, durationSec, proxyPort, abortCtrl.signal, onProgress),
        durationSec,
        abortCtrl
      );
    } finally {
      if (this.activeTasks.get(taskId) === abortCtrl) this.activeTasks.delete(taskId);
    }
  }

  /**
   * 下载墙钟看门狗:经 createConnection 提供的隧道 socket 上 options.timeout 会失效(Node 实证),
   * 硬时限保证 testDownload 必然结算;到期 abort 摧毁在途 socket,避免黑洞链路永久挂死
   */
  private static withDownloadWatchdog(
    p: Promise<number>,
    durationSec: number,
    abortCtrl: AbortController
  ): Promise<number> {
    let watchdog: NodeJS.Timeout | undefined;
    return new Promise<number>((resolve) => {
      watchdog = setTimeout(() => {
        abortCtrl.abort();
        resolve(0);
      }, (durationSec + 8) * 1000);
      p.then(
        (v) => {
          if (watchdog) clearTimeout(watchdog);
          resolve(v);
        },
        () => {
          if (watchdog) clearTimeout(watchdog);
          resolve(0);
        }
      );
    });
  }

  /**
   * Query delay for specific node outbound via Clash API
   */
  private static testViaClashApi(
    nodeId: string,
    testUrl: string,
    timeoutMs: number,
    clashPort: number,
    signal: AbortSignal
  ): Promise<number> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        return reject(new Error('Aborted'));
      }

      const tag = `node-${nodeId}`;
      const url = `http://127.0.0.1:${clashPort}/proxies/${encodeURIComponent(tag)}/delay?timeout=${timeoutMs}&url=${encodeURIComponent(testUrl)}`;

      const req = http.get(url, { timeout: timeoutMs, headers: coreApiHeaders() }, (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            const data = JSON.parse(raw);
            if (res.statusCode === 200 && typeof data.delay === 'number' && data.delay > 0) {
              resolve(data.delay);
            } else {
              // API 正常应答但探测失败:打上标记,调用方不得用 TCP ping 掩盖
              const err = new Error(data.message || 'No delay data');
              (err as any).probeFailed = true;
              reject(err);
            }
          } catch (e) {
            (e as any).probeFailed = true;
            reject(e);
          }
        });
      });

      const onAbort = () => {
        req.destroy();
        reject(new Error('Aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      req.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      });

      req.on('timeout', () => {
        signal.removeEventListener('abort', onAbort);
        req.destroy();
        reject(new Error('Clash API timeout'));
      });
    });
  }

  /**
   * Switch the dedicated speedtest-selector in Clash API
   */
  private static setSpeedtestSelector(tag: string, clashPort: number, timeout = 2000): Promise<boolean> {
    return new Promise((resolve) => {
      const payload = JSON.stringify({ name: tag });
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: clashPort,
          path: '/proxies/speedtest-selector',
          method: 'PUT',
          headers: {
            ...coreApiHeaders(), 'Content-Type': 'application/json',
            'Content-Length': String(Buffer.byteLength(payload)),
          },
          timeout,
        },
        (res) => { res.resume(); resolve(res.statusCode === 204 || res.statusCode === 200); }
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.write(payload);
      req.end();
    });
  }

  /**
   * Reset the dedicated speedtest-selector back to 'direct'
   */
  private static resetSpeedtestSelector(clashPort: number): Promise<boolean> {
    return this.setSpeedtestSelector('direct', clashPort, 1000);
  }

  /** Use the same proxy, certificate checks and cancellation for latency and downloads. */
  private static async requestProbe(
    url: URL, timeout: number, proxyPort?: number, signal?: AbortSignal, suffix = ''
  ): Promise<http.IncomingMessage> {
    signal?.throwIfAborted();
    const secure = url.protocol === 'https:';
    if (!secure && url.protocol !== 'http:') throw new Error('Unsupported test URL');
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const port = Number(url.port) || (secure ? 443 : 80);
    const options: https.RequestOptions = {
      method: 'GET', hostname, port, path: url.pathname + url.search, signal, timeout,
      headers: {
        Host: url.host, 'User-Agent': this.userAgent(suffix),
        'Accept-Encoding': 'identity', Connection: 'close',
      },
    };
    if (proxyPort && secure) {
      const socket = await this.createConnectTunnel('127.0.0.1', proxyPort, url.hostname, port, timeout, signal);
      if (signal?.aborted) {
        socket.destroy();
        throw new Error('Aborted');
      }
      // Only dial the origin through the established HTTP CONNECT tunnel.
      options.createConnection = () => tls.connect({
        socket, host: hostname, servername: net.isIP(hostname) ? undefined : hostname,
      });
    } else if (proxyPort) {
      options.hostname = '127.0.0.1';
      options.port = proxyPort;
      options.path = url.origin + options.path;
    }
    return new Promise((resolve, reject) => {
      const req = (secure ? https : http).request(options, resolve);
      req.once('error', reject);
      req.once('timeout', () => req.destroy(new Error('Probe timeout')));
      req.end();
    });
  }

  /**
   * HTTP download speed measurement with progress reporting.
   * Supports HTTPS-over-proxy via HTTP CONNECT tunneling and relative redirects.
   */
  private static doDownload(
    downloadUrl: string,
    durationSec: number,
    proxyPort?: number,
    signal?: AbortSignal,
    onProgress?: (speedBps: number) => void,
    originUrl?: string,
    hop = 0,
    expectedBytes?: number
  ): Promise<number> {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve(0);

      let urlObj: URL;
      try {
        // originUrl 使相对路径重定向 (/path) 能正确解析为绝对地址
        urlObj = new URL(downloadUrl, originUrl);
      } catch {
        return resolve(0);
      }

      const timeoutMs = (durationSec + 4) * 1000;
      // Carry the known size through redirects so a portal cannot masquerade as a test file.
      const expected = expectedBytes ?? (urlObj.hostname === 'speed.cloudflare.com' && urlObj.pathname === '/__down'
        ? Number(urlObj.searchParams.get('bytes')) : 0);

      const handleResponse = (res: http.IncomingMessage) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          if (hop >= 5) return resolve(0);
          resolve(this.doDownload(res.headers.location, durationSec, proxyPort, signal, onProgress, urlObj.href, hop + 1, expected));
          return;
        }

        const size = res.headers['content-length'];
        if (status !== 200 || /^\s*(text\/html|application\/xhtml\+xml)\b/i.test(res.headers['content-type'] ?? '') ||
            (expected > 0 && size != null && Number(size) !== expected)) {
          res.destroy();
          return resolve(0);
        }

        let totalBytes = 0;
        const startTime = performance.now();
        const speed = () => totalBytes * 8000 / Math.max(1, performance.now() - startTime);
        // Only our own sampling cutoff may end a valid transfer early. A reset,
        // cancellation or truncated response should never yield a speed.
        const cutoff = setTimeout(() => {
          resolve(signal?.aborted ? 0 : speed());
          res.destroy();
        }, durationSec * 1000);
        const failed = () => { clearTimeout(cutoff); resolve(0); };
        res.once('error', failed);
        res.once('aborted', failed);
        res.once('close', () => {
          clearTimeout(cutoff);
          if (!res.complete) resolve(0);
        });
        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (signal?.aborted || (expected > 0 && totalBytes > expected)) {
            failed();
            res.destroy();
            return;
          }
          onProgress?.(speed());
        });
        res.once('end', () => {
          clearTimeout(cutoff);
          resolve(res.complete && !signal?.aborted && (!expected || totalBytes === expected) ? speed() : 0);
        });
      };

      this.requestProbe(urlObj, timeoutMs, proxyPort, signal, ' SpeedTest')
        .then(handleResponse, () => resolve(0));
    });
  }

  /**
   * Establishes a raw TCP tunnel via HTTP CONNECT to an upstream proxy
   */
  private static createConnectTunnel(
    proxyHost: string,
    proxyPort: number,
    targetHost: string,
    targetPort: number,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: proxyHost,
        port: proxyPort,
        method: 'CONNECT',
        signal,
        path: `${targetHost}:${targetPort}`,
        headers: {
          Host: `${targetHost}:${targetPort}`,
        },
        timeout: timeoutMs,
      });

      req.on('connect', (res, socket) => {
        if (res.statusCode === 200) {
          resolve(socket);
        } else {
          socket.destroy();
          reject(new Error(`CONNECT failed with status ${res.statusCode}`));
        }
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('CONNECT timeout'));
      });

      req.on('error', reject);
      req.end();
    });
  }
}
