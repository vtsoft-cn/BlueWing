import http from 'node:http';
import type { ApplicationTraffic, TrafficStats } from '../../types';
import { coreApiHeaders } from '../security/CoreApiAuth';

type Bytes = { download: number; upload: number };
type Snapshot = {
  downloadTotal: number;
  uploadTotal: number;
  activeConnections: number;
  applications?: Record<string, Bytes>;
};
type Sample = Snapshot & { time: number };
type Reading = Omit<TrafficStats, 'latency'>;

export function fetchTrafficSnapshot(port: number): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const req = http.get({
      host: '127.0.0.1', port, path: '/connections?summary=apps',
      headers: coreApiHeaders(), timeout: 800,
    }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('Traffic statistics unavailable'));
        return;
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const body = JSON.parse(data);
          if (!Number.isFinite(body.downloadTotal) || !Number.isFinite(body.uploadTotal)) {
            throw new Error('Invalid traffic totals');
          }
          // Older cores ignore the summary parameter. Keep the dashboard
          // working without passing their connection details to the renderer.
          resolve({
            downloadTotal: body.downloadTotal, uploadTotal: body.uploadTotal,
            activeConnections: body.activeConnections ?? body.connections?.length ?? 0,
            applications: body.applications,
          });
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Traffic statistics timeout')));
  });
}

// One sampler per running core. Use the same samples and elapsed time for
// dashboard rates and application rates, even if a poll was missed.
export class TrafficSampler {
  private history: Sample[] = [];
  constructor(private started = performance.now()) {}

  sample(snapshot: Snapshot, now = performance.now()): Reading {
    let previous = this.history.at(-1);
    if (previous && (now <= previous.time || snapshot.downloadTotal < previous.downloadTotal ||
        snapshot.uploadTotal < previous.uploadTotal)) {
      this.history = [];
      this.started = now;
      previous = undefined;
    }
    const seconds = previous ? (now - previous.time) / 1000 : 0;
    const rate = (bytes: number) => seconds ? Math.max(0, Math.round(bytes / seconds)) : 0;
    this.history.push({ ...snapshot, time: now });
    // Retain one baseline immediately before the rolling window.
    const cutoff = now - 60_000;
    while (this.history.length > 1 && this.history[1].time <= cutoff) this.history.shift();
    const baseline = this.history[0].time <= cutoff ? this.history[0].applications : undefined;
    const applications: ApplicationTraffic[] = [];
    for (const [name, bytes] of Object.entries(snapshot.applications ?? {})) {
      const last = previous?.applications?.[name];
      const prior = baseline?.[name];
      applications.push({
        name,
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
    const last = this.history.at(-1);
    return {
      downloadSpeed: 0, uploadSpeed: 0,
      totalDownload: last?.downloadTotal ?? 0, totalUpload: last?.uploadTotal ?? 0,
      uptime: Math.floor((performance.now() - this.started) / 1000),
      activeConnections: 0, applicationStatus: status,
    };
  }
}
