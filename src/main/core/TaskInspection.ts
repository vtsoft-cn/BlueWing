import { randomUUID } from 'node:crypto';
import { win32 } from 'node:path';
import type { NetworkEvent, TaskImpact, RoutingArea } from '../../types/networkCare';
import { readControllerConnections } from './TrafficSampler';

export interface Task {
  id: string;
  app: string;
  outlet: NonNullable<NetworkEvent['outlet']>;
  start: number;
  bytes: number;
  detail: string;
}

// The raw controller response may include hostnames, paths, user names, etc.
// The connection description is for the local original log. No HTTP
// headers, bodies, node credentials or proxy configuration are collected.
export function taskList(value: unknown, transports: Map<string, Task['outlet']>): Task[] {
  if (!Array.isArray(value)) throw new Error('Missing connection list');
  const tasks: Task[] = [];
  for (const c of value) {
    if (!c || typeof c.id !== 'string' || !c.id || typeof c.metadata?.network !== 'string') throw new Error('Invalid connection');
    if (c.metadata.network !== 'tcp') continue;
    const tags: string[] = Array.isArray(c.chains) ? c.chains.filter((t: unknown) => typeof t === 'string') : [];
    if (tags.includes('speedtest-selector')) continue;
    const processPath = typeof c.metadata.processPath === 'string' ? c.metadata.processPath : '';
    const name = win32.basename(processPath.replace(/(\.exe) \(.*\)$/i, '$1'));
    const app = (process.platform === 'linux' ? /^[\p{L}\p{N} ._()+-]{1,100}$/u.test(name) : /^[\p{L}\p{N} ._()+-]{1,70}\.exe$/iu.test(name)) ? name : '未知应用';
    const start = Date.parse(c.start);
    if (!Number.isFinite(start)) throw new Error('Invalid connection start');
    const outlet = tags.some(tag => tag.startsWith('corp-') || tag === 'vpn-wg') ? 'company' :
      tags.find(tag => tag === 'site-direct' || tag === 'direct') ? 'direct' :
      tags.map(tag => transports.get(tag)).find(Boolean) ||
      (tags.some(tag => /^(proxy$|node-|rule-)/.test(tag)) ? 'proxy' : 'other');
    const m = c.metadata;
    const detail = [
      'id=' + c.id, '应用=' + app, '进程=' + (processPath || '未上报'), '入口=' + (m.type || '未上报'),
      '来源=' + (m.sourceIP || '未上报') + ':' + (m.sourcePort || '未上报'), '域名=' + (m.host || '未上报'),
      '目标=' + (m.destinationIP || '未上报') + ':' + (m.destinationPort || '未上报'), 'DNS=' + (m.dnsMode || '未上报'),
      '规则=' + (c.rule || '未上报'), '出口链=' + (tags.join(' → ') || '未上报'), '开始=' + c.start,
      '上传=' + (c.upload ?? 0) + ' B', '下载=' + (c.download ?? 0) + ' B',
    ].join(' · ');
    tasks.push({ id: c.id, app, start, outlet, bytes: Number(c.upload || 0) + Number(c.download || 0), detail });
  }
  return tasks;
}

export async function readTasks(port: number, transports: Map<string, Task['outlet']>) {
  return taskList((await readControllerConnections(port)).connections, transports);
}

export function atRisk(tasks: Task[], now: number) {
  return tasks.filter(t => now - t.start >= 30_000 || t.bytes >= 256 * 1024);
}

export function impact(tasks: Task[] | undefined, pending: RoutingArea[], now: number): TaskImpact {
  const apps = new Map<string, TaskImpact['apps'][number]>();
  for (const t of tasks ?? []) {
    const item = apps.get(t.app) ?? { name: t.app, count: 0, oldest: 0 };
    item.count++;
    item.oldest = Math.max(item.oldest, Math.floor((now - t.start) / 1000));
    apps.set(t.app, item);
  }
  return { ticket: randomUUID(), available: !!tasks, pending, count: tasks?.length ?? 0,
    apps: [...apps.values()].sort((a, b) => b.oldest - a.oldest).slice(0, 8) };
}
