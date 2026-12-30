import { open } from 'node:fs/promises';
import type { VpnDiagnosticReport, VpnDiagnosticStep } from '../../types/corporateVpn';

// Load only on demand. Neither full log files nor HTTP bodies belong in the
// status snapshots broadcast on every VPN state change.
const tailBytes = 512 * 1024;
const maxSteps = 160;
const validAttempt = /^[0-9a-f]{12}$/;

async function tail(file: string) {
  const handle = await open(file, 'r').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!handle) return [];
  try {
    const {size} = await handle.stat();
    const start = Math.max(0, size - tailBytes);
    const buf = Buffer.alloc(size - start);
    const {bytesRead} = await handle.read(buf, 0, buf.length, start);
    const lines = buf.toString('utf8', 0, bytesRead).split('\n');
    if (start) lines.shift(); // the first JSON line can start mid-character
    return lines;
  } finally { await handle.close(); }
}

// Each file belongs to one profile. Also match the gateway and protocol:
// editing an existing profile must not compare two different installations.
function gatewayKey(row: Record<string,unknown>) {
  if (typeof row.host !== 'string' || !row.host ||
      typeof row.port !== 'number' || !Number.isInteger(row.port) ||
      typeof row.protocol !== 'string' || !row.protocol) return;
  return JSON.stringify([row.protocol,row.host.toLowerCase(),row.port]);
}

export async function readDiagnosticReport(file: string, requested: string | undefined,
  stages: Record<string, string>): Promise<VpnDiagnosticReport> {
  if (requested !== undefined && (typeof requested !== 'string' || !validAttempt.test(requested)))
    throw new Error('无效的连接记录编号');
  let attempt = requested;
  const steps: VpnDiagnosticStep[] = [];
  let complete = false, skipped = false;
  let compareGateway: string | undefined, previousSuccess: string | undefined;
  const ready = new Set<string>();
  const history = new Map<string,number>();
  // A single login can cross a rotation. A cleared or expired attempt must
  // never fall back to a different one, even if its HTTP status looks similar.
  files: for (const source of [file, file + '.1']) {
    const lines = await tail(source).catch(error => {
      if (complete) return []; // A missing archive must not hide the current error.
      throw error;
    });
    for (let i = lines.length - 1; i >= 0; i--) {
      const raw = lines[i].trim();
      if (!raw) continue;
      let row;
      try { row = JSON.parse(raw); } catch { if (!complete) skipped = true; continue; }
      if (typeof row?.attempt !== 'string' || !validAttempt.test(row.attempt) ||
          typeof row.event !== 'string' || !Object.hasOwn(stages, row.event)) continue;
      if (complete) {
        // Only look back after a failed connection. Keep just the identifier,
        // not another timeline or any HTTP content, until the user asks.
        if (row.attempt === attempt) continue;
        const count = (history.get(row.attempt) ?? 0) + 1;
        history.set(row.attempt,count);
        if (row.event === 'connection-ready') ready.add(row.attempt);
        if (row.event === 'connection-start' && ready.has(row.attempt) &&
            count <= maxSteps && gatewayKey(row) === compareGateway) {
          previousSuccess = row.attempt;
          break files;
        }
        continue;
      }
      attempt ??= row.attempt;
      if (attempt !== row.attempt) continue;
      steps.push({
        event: row.event, title: stages[row.event], time: typeof row.time === 'string' ? row.time : '',
        elapsedMs: Number.isFinite(row.elapsedMs) ? row.elapsedMs : undefined,
        deltaMs: Number.isFinite(row.deltaMs) ? row.deltaMs : undefined,
        message: typeof row.message === 'string' ? row.message : undefined,
        record: typeof row.record === 'string' ? row.record : undefined, raw,
      });
      if (row.event === 'connection-start' || row.event === 'discovery-start') {
        complete = true;
        if (row.event === 'connection-start' && steps.some(step => step.event === 'connection-error'))
          compareGateway = gatewayKey(row);
        if (!compareGateway) break files;
        continue;
      }
      if (steps.length >= maxSteps) break files;
    }
  }
  return {attempt, steps: steps.reverse(), partial: skipped || (!!attempt && !complete),
    ...(previousSuccess ? {previousSuccess} : {})};
}
