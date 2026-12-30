import fs from 'fs';
import path from 'path';
import { HttpArchive } from './HttpArchive';
import { redactDiagnostic, redactVpnFailure } from '../security/DiagnosticRedaction';
import { VpnProfile } from '../../types/corporateVpn';

import { Operation, OperationSink } from '../log/Operation';
import { readDiagnosticReport } from './VpnDiagnosticReader';

const stages: Record<string,string> = {
  'discovery-start': '查询认证入口', 'discovery-ready': '已获取登录方式', 'discovery-error': '获取登录方式失败',
  'http-exchange': 'HTTP 收发', 'http-summary': 'HTTP 请求', 'http-error': 'HTTP 收发失败', 'capture-error': '报文记录失败',
  'connection-start': '开始连接', 'runtime-start': '准备本地隧道', 'runtime-ready': '本地端口就绪',
  'routing-prepare': '准备分流', 'routing-ready': '分流准备完成', 'interface-selected': '已选择底层出口',
  'gateway-trust': '检查网关信任策略', 'gateway-ready': '网关信任策略就绪',
  'auth-start': '交给内核认证', 'auth-challenge': '等待验证', 'auth-response': '提交验证',
  'auth-accepted': '网关认证通过', 'resource-report': '收到资源报告', 'resources': '应用企业资源',
  'tunnel-ready': '隧道就绪，验证本地分流', 'probe-retry': '重新检查本地分流', 'probe-success': '分流验证通过',
  'connection-ready': '企业接入已就绪', 'connection-error': '连接失败',
  'retry-planned': '等待重连', 'disconnect': '请求断开', 'policy-removed': '已撤销接入策略',
  'policy-error': '撤销接入策略失败', 'timeout': '阶段超时', 'private-route-cache-error': '保存内网路由失败',
};

// This compact line is for the activity stream. The local record keeps
// metadata and the provider's message in separate fields.
function description(event: string, data: Record<string,unknown>) {
  const title = stages[event];
  if (!title) return;
  const details: string[] = [];
  if (data.method && data.route) details.push(String(data.method) + ' ' + String(data.route));
  if (typeof data.durationMs === 'number') details.push(data.durationMs + 'ms');
  if (typeof data.host === 'string') details.push(data.host + ':' + data.port);
  if (typeof data.authMethod === 'string' && data.authMethod) details.push('认证=' + data.authMethod);
  if (typeof data.loginDomain === 'string' && data.loginDomain) details.push('登录域=' + data.loginDomain);
  if (typeof data.interface === 'string' && data.interface) details.push('网卡=' + data.interface);
  if (typeof data.contentType === 'string') details.push('类型=' + data.contentType);
  for (const key of ['generation','protocol','retry','delayMs','tun','rebuild','mode','state',
    'kind','switchToSms','timeoutMs','remainingMs','serverCode','tunnelStatus','stage','code','httpStatus','format','responseBytes',
    'fetchMs','parseMs','records','duplicates','skippedTypes','parsed','resourceRules','ipRules','domainRules',
    'dnsServers','hosts','tries','automatic','keepGuard','policyRevisionChanged']) {
    const v = data[key];
    if (typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v) ||
        typeof v === 'string' && /^[A-Za-z0-9_ -]{1,72}$/.test(v)) details.push(key + '=' + String(v));
  }
  if (typeof data.stage === 'string' && !details.some(v => v.startsWith('stage='))) details.push('stage=' + data.stage);
  if (typeof data.code === 'string' && !details.some(v => v.startsWith('code='))) details.push('code=' + data.code);
  if (typeof data.message === 'string' && data.message !== data.code) details.push(data.message);
  return title + (details.length ? ' · ' + details.join(' ') : '');
}

/** JSONL holds connection metadata. Full mode stores HTTP content separately in HttpArchive. */
export class VpnDiagnostics {
  private archives = new Map<string,HttpArchive>();
  archive(id:string) {
    this.file(id);
    if (!this.archives.has(id)) this.archives.set(id,new HttpArchive(path.join(this.folder,id + '.http')));
    return this.archives.get(id)!;
  }
  private operations = new Map<string, Operation>();
  // A later aTrust login-method lookup must not replace the failed connection
  // behind "本次日志". Neither the session generation nor the time is unique.
  private attempts = new Map<string, { attempt?: string; discovery?: string }>();
  onStep?: OperationSink;
  private modes = new Map<string, VpnProfile['diagnosticMode']>();
  private errors = new Map<string, string>();
  private folder: string;
  constructor(dir: string, private maxBytes = 10 * 1024 * 1024) {
    this.folder = path.resolve(dir, 'logs', 'vpn');
  }
  file(id: string): string {
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new Error('日志配置 ID 不正确');
    const file = path.join(this.folder, `${id}.log`);
    if (path.dirname(file) !== this.folder) throw new Error('日志路径不正确');
    return file;
  }
  info(profile: VpnProfile) {
    const file = this.file(profile.id);
    return { exists: fs.existsSync(file), path: file, mode: profile.diagnosticMode || 'off',
      error: this.errors.get(profile.id), ...this.attempts.get(profile.id) };
  }
  read(id: string, attempt?: string) {
    return readDiagnosticReport(this.file(id), attempt, stages);
  }
  begin(profile: VpnProfile, generation: number, retry = 0, discovery = false) {
    const previous = discovery ? this.operations.get(profile.id) : undefined;
    const mode = this.modes.get(profile.id);
    this.archives.delete(profile.id);
    this.modes.set(profile.id, profile.diagnosticMode || 'off');
    const operation = new Operation('企业VPN', this.onStep);
    this.operations.set(profile.id, operation);
    this.attempts.set(profile.id, { ...this.attempts.get(profile.id), [discovery ? 'discovery' : 'attempt']: operation.attempt });
    this.write(profile.id, { event: discovery ? 'discovery-start' : 'connection-start', generation, retry, protocol: profile.protocol,
      host: profile.gateway.host, port: profile.gateway.port, loginDomain: profile.loginDomain,
      authMethod: profile.authMethod, authName: profile.authName, diagnosticMode: profile.diagnosticMode || 'off' });
    return () => {
      // A discovery can run after a failed connection. A later disconnect
      // must still be recorded against that connection, not the lookup.
      if (!discovery || this.operations.get(profile.id) !== operation) return;
      if (previous) this.operations.set(profile.id, previous);
      else this.operations.delete(profile.id);
      if (mode) this.modes.set(profile.id, mode);
      else this.modes.delete(profile.id);
    };
  }
  input(id: string, kind: 'password' | 'verification-code', value: string) {
    if (this.modes.get(id) === 'full') this.write(id, { event: 'submitted-input', kind, redacted: true });
  }
  trace(id: string, detail: unknown, generation?: number) {
    const mode = this.modes.get(id);
    if (mode !== 'detail' && mode !== 'full') return;
    if (detail && typeof detail === 'object' && ('chunk' in detail || 'exchangeId' in detail)) {
      if (mode !== 'full') return;
      try {
        const item = this.archive(id).accept(detail as Record<string,unknown>, this.operations.get(id)?.attempt || '', generation ?? 0);
        if (item) this.write(id, {event:!item.status || item.status >= 400 ? 'http-error':'http-exchange',
          generation, method:item.method, route:item.route, httpStatus:item.status, durationMs:item.durationMs,
          responseBytes:item.responseBytes, record:item.name});
      } catch (error) {
        this.write(id, {event:'capture-error', generation, message:error instanceof Error ? error.message : String(error)});
      }
      return;
    }
    if (detail && typeof detail === 'object') {
      const trace = detail as Record<string,unknown>;
      if (typeof trace.captureError === 'string') {
        this.write(id, {event:'capture-error', generation, message:trace.captureError});
      }
      if (typeof trace.method === 'string' && typeof trace.stage === 'string') {
        // In full mode the archived response was already linked to a step
        // above. The same request also emits a final metadata-only event.
        if (mode === 'full' && !trace.captureError) return;
        const status = typeof trace.status === 'number' ? trace.status : 0;
        this.write(id, {
          event:!status || status >= 400 || trace.error ? 'http-error' : 'http-summary',
          generation, method:trace.method, route:trace.stage.split(/[?#]/,1)[0],
          httpStatus:status, durationMs:trace.durationMs,
          message:typeof trace.error === 'string' ? trace.error : undefined,
        });
        return;
      }
    }
    this.write(id, { event: 'native-trace', generation, detail });
  }
  /** Resource counters are safe and useful even when HTTP tracing is off. */
  resourceReport(id: string, generation: number, data: Record<string, unknown>) {
    const summary: Record<string, unknown> = {};
    for (const key of ['httpStatus', 'responseBytes', 'fetchMs', 'parseMs', 'records', 'skippedTypes',
      'duplicates', 'ipRules', 'domainRules', 'dnsServers', 'hosts', 'invalidDns']) {
      const value = data[key];
      if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) summary[key] = value;
    }
    for (const key of ['parsed', 'dnsPresent']) {
      if (typeof data[key] === 'boolean') summary[key] = data[key];
    }
    if (typeof data.format === 'string' && ['resource', 'resources', 'rcs', 'response', 'html', 'auth'].includes(data.format)) {
      summary.format = data.format;
    }
    if (typeof data.contentType === 'string' && ['application/xml', 'text/xml', 'text/html', 'text/plain',
      'application/json', 'application/octet-stream', 'other'].includes(data.contentType)) {
      summary.contentType = data.contentType;
    }
    this.write(id, { event: 'resource-report', generation, ...summary });
  }
  write(id: string, detail: Record<string, unknown>) {
    try {
      const event = String(detail.event);
      const safe = redactDiagnostic(detail) as Record<string,unknown>;
      if (detail.code === detail.message && typeof detail.code === 'string' && !/^[A-Z][A-Z0-9_]{1,64}$/.test(detail.code))
        delete safe.code;
      const summary = description(event, safe);
      if ((event.endsWith('-error') || event === 'timeout') && typeof detail.message === 'string')
        safe.message = redactVpnFailure(detail.message);
      const level = event.endsWith('-error') ? 'error' :
        ['retry-planned', 'timeout', 'probe-retry'].includes(event) ? 'warn' : 'info';
      const operation = this.operations.get(id);
      const timing = summary ? operation?.step(summary, level) : { attempt: operation?.attempt };
      const file = this.file(id);
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      if (fs.existsSync(file) && fs.statSync(file).size >= this.maxBytes) {
        const previous = `${file}.1`;
        fs.rmSync(previous, { force: true });
        fs.renameSync(file, previous);
      }
      fs.appendFileSync(file, JSON.stringify({ time: new Date().toISOString(), ...timing, ...safe }) + '\n', { mode: 0o600 });
      this.errors.delete(id);
    } catch (e) {
      this.errors.set(id, e instanceof Error ? e.message : String(e));
    }
  }
  clear(id: string, forget = false) {
    const file = this.file(id);
    this.archive(id).clear();
    this.archives.delete(id);
    // Clearing storage mid-session must not turn off recording for the
    // remaining steps. Only removing the profile discards the writer.
    if (forget) {
      this.attempts.delete(id);
      this.operations.delete(id);
      this.modes.delete(id);
    }
    for (const target of [file, `${file}.1`]) fs.rmSync(target, { force: true });
    this.errors.delete(id);
  }
}
