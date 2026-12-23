import fs from 'fs';
import path from 'path';
import { redactDiagnostic } from '../security/DiagnosticRedaction';
import { VpnProfile } from '../../types/corporateVpn';

/** Metadata-only diagnostics; credentials and HTTP payloads are never written. */
export class VpnDiagnostics {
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
    return { exists: fs.existsSync(file), path: file, mode: profile.diagnosticMode || 'off', error: this.errors.get(profile.id) };
  }
  begin(profile: VpnProfile, generation: number) {
    this.modes.set(profile.id, profile.diagnosticMode || 'off');
    this.write(profile.id, { event: 'connection-start', generation, protocol: profile.protocol,
      gateway: profile.gateway, username: '[REDACTED]', loginDomain: profile.loginDomain,
      authMethod: profile.authMethod, authName: profile.authName, diagnosticMode: profile.diagnosticMode || 'off' });
  }
  input(id: string, kind: 'password' | 'verification-code', value: string) {
    if (this.modes.get(id) === 'full') this.write(id, { event: 'submitted-input', kind, redacted: true });
  }
  trace(id: string, detail: unknown, generation?: number) {
    if (['detail', 'full'].includes(this.modes.get(id) || '')) this.write(id, { event: 'native-trace', generation, detail });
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
      const file = this.file(id);
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      if (fs.existsSync(file) && fs.statSync(file).size >= this.maxBytes) {
        const previous = `${file}.1`;
        fs.rmSync(previous, { force: true });
        fs.renameSync(file, previous);
      }
      fs.appendFileSync(file, JSON.stringify({ time: new Date().toISOString(), ...redactDiagnostic(detail) as object }) + '\n', { mode: 0o600 });
      this.errors.delete(id);
    } catch (e) {
      this.errors.set(id, e instanceof Error ? e.message : String(e));
    }
  }
  clear(id: string) {
    const file = this.file(id);
    for (const target of [file, `${file}.1`]) fs.rmSync(target, { force: true });
    this.errors.delete(id);
  }
}
