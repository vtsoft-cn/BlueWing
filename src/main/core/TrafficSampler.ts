import http from 'node:http';
import type { ApplicationTraffic, TrafficStats } from '../../types';
import { coreApiHeaders } from '../security/CoreApiAuth';

type Bytes = { download: number; upload: number };
type PathBytes = Bytes & { active: number; matched?: boolean; final?: boolean };
type Totals = Bytes & { paths?: Record<string, PathBytes> };
type Snapshot = {
  downloadTotal: number;
  uploadTotal: number;
  activeConnections: number;
  applications?: Record<string, Totals>;
};
type Sample = Snapshot & { time: number };
type Baseline = { time: number; bytes: Map<string, Bytes> };
type Reading = Omit<TrafficStats, 'latency'>;

export function readControllerConnections(port: number, summary = false): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const req = http.get({
      host: '127.0.0.1', port, path: summary ? '/connections?summary=apps' : '/connections',
      headers: coreApiHeaders(), timeout: summary ? 800 : 1800,
    }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('Traffic statistics unavailable · HTTP ' + res.statusCode + ' ' + res.statusMessage));
        return;
      }
      let data = '';
      let length = 0;
      res.setEncoding('utf8');
      res.on('data', chunk => {
        length += Buffer.byteLength(chunk);
        if (length > 8 * 1024 * 1024) {
          res.destroy(new Error('Traffic summary exceeds size limit'));
          return;
        }
        data += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Traffic statistics timeout')));
    const timer = setTimeout(() => req.destroy(new Error('Controller deadline exceeded')), summary ? 1600 : 3000);
    req.once('close', () => clearTimeout(timer));
  });
}

export async function fetchTrafficSnapshot(port: number): Promise<Snapshot> {
  const body = await readControllerConnections(port, true);
  if (!Number.isFinite(body.downloadTotal) || !Number.isFinite(body.uploadTotal)) {
    throw new Error('Invalid traffic totals');
  }
  return {
    downloadTotal: body.downloadTotal, uploadTotal: body.uploadTotal,
    activeConnections: body.activeConnections ?? body.connections?.length ?? 0,
    applications: body.applications,
  };
}

// One sampler per running core. Use the same samples and elapsed time for
// dashboard rates and application rates, even if a poll was missed.
export class TrafficSampler {
  private previous?: Sample;
  private history: Baseline[] = [];
  constructor(private started = performance.now()) {}

  sample(snapshot: Snapshot, now = performance.now()): Reading {
    let previous = this.previous;
    if (previous && (now <= previous.time || snapshot.downloadTotal < previous.downloadTotal ||
        snapshot.uploadTotal < previous.uploadTotal)) {
      this.history = [];
      this.started = now;
      previous = undefined;
    }
    const seconds = previous ? (now - previous.time) / 1000 : 0;
    const rate = (bytes: number) => seconds ? Math.max(0, Math.round(bytes / seconds)) : 0;
    this.previous = { ...snapshot, time: now };
    // Path details are only needed for the next rate calculation. Do not
    // retain sixty complete copies of every app's nested connection maps.
    const bytesByApp = new Map<string, Bytes>();
    this.history.push({ time: now, bytes: bytesByApp });
    // Retain one baseline immediately before the rolling window.
    const cutoff = now - 60_000;
    while (this.history.length > 1 && this.history[1].time <= cutoff) this.history.shift();
    const baseline = this.history[0].time <= cutoff ? this.history[0].bytes : undefined;
    const applications: ApplicationTraffic[] = [];
    for (const [name, bytes] of Object.entries(snapshot.applications ?? {})) {
      const last = previous?.applications?.[name];
      const prior = baseline?.get(name);
      bytesByApp.set(name, { download: bytes.download, upload: bytes.upload });
      applications.push({
        name,
        paths: bytes.paths && Object.entries(bytes.paths).map(([tag, path]) => {
          const lastPath = last?.paths?.[tag];
          return {
            tag, active: path.active, matched: !!path.matched, final: !!path.final,
            totalDownload: path.download, totalUpload: path.upload,
            downloadSpeed: rate(path.download - (lastPath?.download ?? 0)),
            uploadSpeed: rate(path.upload - (lastPath?.upload ?? 0)),
          };
        }),
        downloadSpeed: rate(bytes.download - (last?.download ?? 0)),
        uploadSpeed: rate(bytes.upload - (last?.upload ?? 0)),
        recentDownload: Math.max(0, bytes.download - (prior?.download ?? 0)),
        recentUpload: Math.max(0, bytes.upload - (prior?.upload ?? 0)),
        totalDownload: bytes.download,
        totalUpload: bytes.upload,
      });
    }
    return {
      downloadSpeed: rate(snapshot.downloadTotal - (previous?.downloadTotal ?? 0)),
      uploadSpeed: rate(snapshot.uploadTotal - (previous?.uploadTotal ?? 0)),
      totalDownload: snapshot.downloadTotal, totalUpload: snapshot.uploadTotal,
      uptime: Math.floor((now - this.started) / 1000),
      activeConnections: snapshot.activeConnections,
      applications,
      applicationStatus: !snapshot.applications ? 'unsupported' : previous ? 'ready' : 'sampling',
    };
  }

  unavailable(status: 'disabled' | 'unavailable'): Reading {
    const last = this.previous;
    return {
      downloadSpeed: 0, uploadSpeed: 0,
      totalDownload: last?.downloadTotal ?? 0, totalUpload: last?.uploadTotal ?? 0,
      uptime: Math.floor((performance.now() - this.started) / 1000),
      activeConnections: 0, applicationStatus: status,
    };
  }
}
