/**
 * BackupService.ts
 * Central facade orchestrating preview, import, export, and local overwrite backups.
 */

import path from 'path';
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'fs';
import { Database } from '../Database';
import { parseQuickInput, planQuickImport } from './QuickImport';
import { backupProtection, MAX_BACKUP_FILE_BYTES, PROFILE_TRANSFER_FORMAT } from '../../../utils/backupFormat';
import type { Operation } from '../../log/Operation';
import type { ImportDecision, QuickImportResult, TransferTarget } from '../../../types';
import { prepareTransfer } from '../../net/Transfer';
import { generateSync, SyncError } from '../../net/SyncPacket';
import { prepareSync } from '../../net/SyncPlan';
import type { SyncChoice, SyncPacket, SyncScope } from '../../../utils/syncCode';
import { BackupValidator } from './BackupValidator';
import { WindowsBackupCodec } from './WindowsBackupCodec';
import { BackupPreview, RawParsedBackupData } from './BackupPreview';
import { BackupTransaction } from './BackupTransaction';
import { UniversalSubscriptionParser } from '../../net/UniversalSubscriptionParser';
import { ProfileRepository, validateProfile } from '../../vpn/ProfileRepository';
import { ImportJournal } from './ImportJournal';
import { countMembers } from './NodeImport';
import { BackupProtection, unprotectBackup } from '../../security/BackupProtection';
import {
  BackupCategories,
  BackupPreviewResult,
  BackupImportResult,
  ProxyNode,
} from '../../../types';

// Called only after the file has been read, unlocked and parsed, immediately
// before the transaction. It never receives credentials or backup text.
export type BeforeRestore = (withCompany: boolean) => Promise<void>;

const previewKey = randomBytes(32);

export class BackupService {
  /** Explicit, portable export of connection profiles only. Never include
   * account settings, VPN secrets, cloud credentials or a diagnostic dump. */
  private static transfer(target: TransferTarget) {
    const db = Database.getInstance();
    const {json,review} = prepareTransfer(target, db.getNodes(), db.getSubscriptions(), db.getAppRules().length);
    if (Buffer.byteLength(json) > MAX_BACKUP_FILE_BYTES) review.problem = '配置过大。';
    const revision = createHmac('sha256', previewKey).update(target).update(json).digest('hex');
    return {json, review:{...review,revision}};
  }
  static reviewTransfer(target: TransferTarget) { return this.transfer(target).review; }
  private static syncSource() {
    const db = Database.getInstance();
    if (db.credentialStatus().mode !== 'normal') throw new SyncError('请先解锁本机凭据存储，再同步配置。');
    return {nodes:db.getNodes(), subscriptions:db.getSubscriptions(), selected:db.getActiveNodeId()};
  }

  static generateCode(scope: SyncScope) {
    return generateSync(this.syncSource(),scope);
  }

  static receiveCode(packet: SyncPacket, choice?: SyncChoice) {
    const {review,next} = prepareSync(this.syncSource(),packet,choice);
    if (next) {
      const db = Database.getInstance();
      db.replaceForImport({nodes:next.nodes, subscriptions:next.subscriptions, activeNodeId:next.selected,
        rules:db.getRules(), appRules:db.getAppRules(), dns:db.getDns(), settings:db.getSettings()});
    }
    return review;
  }
  static transferFile(target: TransferTarget = 'desktop', revision?: string): string {
    const {json,review} = this.transfer(target);
    if (review.problem) throw new Error(review.problem);
    if (revision !== undefined && revision !== review.revision) throw new Error('配置已变化，请重新检查。');
    return json;
  }

  /** This path is additive from start to finish. Do not run the disruptive
   * restore lifecycle or let the file choose the active exit, DNS or proxy. */
  static quickImport(raw: string, trace?: Operation, decision?: 'review' | ImportDecision): QuickImportResult {
    const fail = (message: string): QuickImportResult => {
      trace?.step(message, 'error');
      return { state: 'error', message };
    };
    if (typeof raw !== 'string' || !raw.trim()) return fail('没有可导入的内容。');
    if (Buffer.byteLength(raw) > MAX_BACKUP_FILE_BYTES) return fail('文件超过 46 MiB，请拆分后导入。');
    const content = raw.trim();
    const protection = backupProtection(content);
    trace?.step('开始读取 · ' + protection + ' · ' + Buffer.byteLength(content) + ' 字节');
    const db = Database.getInstance();
    const dir = db.getDataDir();
    if (protection === 'portable') return fail('这份文件需要口令，请在备份页展开高级选项后选择备份文件。');
    let parsed: RawParsedBackupData;
    try {
      parsed = parseQuickInput(content, value => this.parseRawContent(value));
    } catch {
      if (protection === 'local') return fail('这份本机备份无法解锁，请在导出它的电脑和 Windows 账户下打开。');
      return fail('没有识别到可用配置，请检查链接或文件内容。');
    }
    trace?.step('格式识别完成 · ' + parsed.format);
    let stage = '检查现有配置';
    try {
      const vpn = new ProfileRepository(dir);
      const current = { nodes: db.getNodes(), subscriptions: db.getSubscriptions(), corporateVpn: vpn.list(),
        rules: db.getRules(), appRules: db.getAppRules() };
      stage = '匹配节点与分流规则';
      const { added, duplicate, skipped, repairs, pairNotes, linked } = planQuickImport(current, parsed, protection === 'local');
      const counts = { nodes: added.nodes.length, groups: added.subscriptions.length, rules: added.rules.length,
        appRules: added.appRules.length, corporateVpn: added.corporateVpn.length, settings: 0 };
      const total = Object.values(counts).reduce((a,b) => a+b, 0);
      trace?.step(`新增节点 ${counts.nodes} · 订阅 ${counts.groups} · 规则 ${counts.rules + counts.appRules} · VPN ${counts.corporateVpn} · 重复 ${duplicate} · 无效 ${skipped}`);
      if (!total && !duplicate) return fail(skipped ? '配置不完整或缺少凭据，请使用原始链接或完整备份。' : '未找到可新增的配置。恢复系统设置请使用高级导入。');
      const notes = [...pairNotes];
      if (linked) notes.push('随新节点导入 ' + linked + ' 组主备配对。');
      const chosen = new Map<string, string>();
      if (decision || repairs.size || pairNotes.length) {
        // Never trust a destination ID or a node sent back by the renderer.
        // Exclude volatile counters so traffic updates cannot invalidate a preview.
        const revision = createHmac('sha256', previewKey).update(content).update('\0')
          .update(JSON.stringify({ ...current, nodes: current.nodes.map(({trafficUp, trafficDown, ping,
            httpLatency, downloadSpeed, lastTested, ...node}) => node) })).digest('hex');
        if (!decision || decision === 'review' || revision !== decision.revision || !Array.isArray(decision.pairIds)) {
          const pairs = current.nodes.filter(n => repairs.has(n.id)).map(n => ({
            id:n.id, primary:n.name, backup:repairs.get(n.id)!.name,
          }));
          return { state:'preview', message:decision && decision !== 'review' ? '本机配置已变化，请重新确认' : '换机检查',
            revision, counts, duplicate, skipped, pairs, linked,
            notes: counts.appRules ? [...notes, '请检查应用路径与本机是否一致。'] : notes };
        }
        for (const id of decision.pairIds) {
          const target = repairs.get(id);
          if (target) chosen.set(id, target.id);
        }
      }
      if (total || chosen.size) {
        if (counts.corporateVpn + current.corporateVpn.length > 32) return fail('最多保存 32 个 VPN 接入，请先整理已有接入。');
        const mode = db.credentialStatus().mode;
        if (mode === 'locked' || mode === 'session') return fail('Windows 暂时无法保存凭据，请先解锁系统凭据存储。');
        const nodes = current.nodes.map(n => chosen.has(n.id) ? { ...n, protocolFallbackId: chosen.get(n.id) } : n)
          .concat(added.nodes);
        stage = '保存配置';
        if (counts.corporateVpn) { db.flushPending(); ImportJournal.begin(dir); }
        try {
          if (counts.corporateVpn) vpn.import(added.corporateVpn, 'merge');
          db.replaceForImport({ nodes, subscriptions: countMembers(current.subscriptions.concat(added.subscriptions), nodes),
            rules: current.rules.concat(added.rules), appRules: current.appRules.concat(added.appRules),
            dns: db.getDns(), settings: db.getSettings(), activeNodeId: db.getActiveNodeId() || nodes[0]?.id || '' });
          if (counts.corporateVpn) ImportJournal.commit(dir);
        } catch (e) {
          if (counts.corporateVpn) { ImportJournal.recover(dir); db.reloadFromDisk(); }
          throw e;
        }
        if (db.credentialStatus().mode === 'session') notes.push('系统加密暂时不可用，本次修改仅在本次运行中有效。');
        if (counts.rules + counts.appRules) notes.push(protection === 'local' ? '新规则下次连接生效。' : '新规则已停用，可在分流页面确认后启用。');
        if (counts.groups) notes.push('订阅已保存，更新后获取最新节点。');
        if (counts.corporateVpn) notes.push('接入已保存，首次连接时填写密码。');
        if (chosen.size) notes.push('已补上 ' + chosen.size + ' 组主备配对，下次连接生效。');
      }
      const labels = [[counts.nodes,'个节点'],[counts.groups,'个订阅'],[counts.rules + counts.appRules,'条规则'],[counts.corporateVpn,'个 VPN 接入']];
      const message = (total ? '已添加 ' + labels.filter(([n]) => n).map(v => v.join(' ')).join('、') :
        chosen.size ? '已更新备用线路' : '已存在，没有重复添加') +
        (duplicate && total ? '，跳过 ' + duplicate + ' 项重复配置' : '') + (skipped ? '，略过 ' + skipped + ' 项不完整配置' : '');
      trace?.step(message + (notes.length ? ' · ' + notes.join(' ') : ''), skipped ? 'warn' : 'info');
      return { state: 'done', message, counts, duplicate, skipped, notes, repaired: chosen.size,
        subscriptions: added.subscriptions.map(s => s.id) };
    } catch { return fail(stage + '失败，请检查文件格式和存储权限。'); }
  }

  private static getLocalBackupPath(): string {
    const dataDir = Database.getInstance().getDataDir();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    return path.join(dataDir, 'BlueWing_latest.bluewingbackup');
  }

  /**
   * Generates non-destructive dry-run preview from raw content.
   */
  public static async previewImport(
    content: string,
    categories?: Partial<BackupCategories>, passphrase?: string
  ): Promise<BackupPreviewResult> {
    const db = Database.getInstance();
    const current = {
      nodes: db.getNodes(),
      subscriptions: db.getSubscriptions(),
      rules: db.getRules(),
      appRules: db.getAppRules(),
      settings: db.getSettings(),
      corporateVpn: new ProfileRepository(db.getDataDir()).list(),
    };

    const parsedData = this.parseRawContent(content, passphrase);
    return BackupPreview.generatePreview(parsedData, current, categories);
  }

  /**
   * Imports data with atomic transaction, category filtering, and pre-import snapshot.
   */
  public static async importWithTransaction(
    content: string,
    categories: BackupCategories = { profiles: true, rules: true, settings: true, corporateVpn:true },
    mode: 'merge' | 'replace' = 'merge', passphrase?: string, beforeRestore?: BeforeRestore
  ): Promise<BackupImportResult> {
    const parsed = this.parseRawContent(content, passphrase);

    const db=Database.getInstance(),dir=db.getDataDir();
    const withCompany=categories.corporateVpn===true&&!!parsed.corporateVpn?.length;
    if (withCompany) db.flush();
    if (beforeRestore) await beforeRestore(withCompany);
    if (withCompany) ImportJournal.begin(dir);
    try {
    const result=BackupTransaction.execute(
      {
        nodes: parsed.nodes,
        subscriptions: parsed.subscriptions,
        rules: parsed.rules,
        appRules: parsed.appRules,
        settings: parsed.settings,
        dns: parsed.dns,
      },
      categories,
      mode
    );
    if(withCompany){result.importedCounts.corporateVpn=new ProfileRepository(dir).import(parsed.corporateVpn,mode);db.flush();ImportJournal.commit(dir);}
    return result;
    }catch(e){if(withCompany){ImportJournal.recover(dir);db.reloadFromDisk();}throw e;}
  }

  /**
   * Exports native Windows backup file content (.bluewingbackup).
   */
  public static async exportWindowsBackup(
    categories: BackupCategories = { profiles: true, rules: true, settings: true, corporateVpn:true },
    protection: BackupProtection = {}
  ): Promise<string> {
    const db = Database.getInstance();
    return WindowsBackupCodec.encode(
      db.getNodes(),
      db.getSubscriptions(),
      db.getRules(),
      db.getAppRules(),
      db.getDns(),
      db.getSettings(),
      categories,
      new ProfileRepository(db.getDataDir()).export(), protection
    );
  }

  /**
   * Maintains local automatic overwrite backup: BlueWing_latest.bluewingbackup and .bak.
   */
  public static async createLocalBackup(): Promise<{ success: boolean; filePath: string }> {
    const targetPath = this.getLocalBackupPath();
    const tmpPath = `${targetPath}.tmp`;
    const bakPath = `${targetPath}.bak`;

    const db = Database.getInstance();
    const content = WindowsBackupCodec.encode(
      db.getNodes(),
      db.getSubscriptions(),
      db.getRules(),
      db.getAppRules(),
      db.getDns(),
      db.getSettings(),
      { profiles: true, rules: true, settings: true, corporateVpn:true },
      new ProfileRepository(db.getDataDir()).export(), { local: true }
    );

    if (fs.existsSync(targetPath)) {
      const previous = fs.readFileSync(targetPath, 'utf8');
      if (backupProtection(previous) !== 'local')
        throw new Error('本地备份位置已有其他格式的文件，未覆盖。');
      WindowsBackupCodec.decode(previous);
      const backupTemp = `${bakPath}.tmp`;
      fs.writeFileSync(backupTemp, previous, { mode: 0o600 });
      fs.renameSync(backupTemp, bakPath);
    }

    fs.writeFileSync(tmpPath, content, { mode: 0o600 });
    fs.renameSync(tmpPath, targetPath);
    return { success: true, filePath: targetPath };
  }

  /**
   * Restores from local latest backup.
   */
  public static async restoreLocalBackup(beforeRestore?: BeforeRestore): Promise<BackupImportResult> {
    const targetPath = this.getLocalBackupPath();
    if (!fs.existsSync(targetPath)) {
      throw new Error('未找到本地备份文件 (BlueWing_latest.bluewingbackup)');
    }
    const content = fs.readFileSync(targetPath, 'utf8');
    return this.importWithTransaction(content, { profiles: true, rules: true, settings: true, corporateVpn:true }, 'replace', undefined, beforeRestore);
  }

  /**
   * Returns information about the latest local overwrite backup.
   */
  public static async getLatestLocalBackupInfo(): Promise<{
    exists: boolean;
    timestamp?: number;
    size?: number;
    filePath?: string;
  }> {
    const targetPath = this.getLocalBackupPath();
    if (!fs.existsSync(targetPath)) {
      return { exists: false };
    }
    const stat = fs.statSync(targetPath);
    return {
      exists: true,
      timestamp: stat.mtimeMs,
      size: stat.size,
      filePath: targetPath,
    };
  }

  /**
   * Parses raw text or buffer into normalized parsed backup structure.
   */
  public static parseRawContent(content: string | Buffer, passphrase?: string): RawParsedBackupData {
    content = unprotectBackup(typeof content === 'string' ? content : content.toString('utf8'), passphrase);
    const detection = BackupValidator.detectFormat(content);

    if (detection.format === 'bluewing_profiles') {
      const { nodes = [], subscriptions = [] } = detection.rawJson;
      if (!Array.isArray(nodes) || !Array.isArray(subscriptions) || (!nodes.length && !subscriptions.length))
        throw new Error('跨设备文件缺少有效的节点或订阅。');
      return { format: detection.format, nodes, subscriptions };
    }

    if (detection.format === 'bluewing_windows') {
      const decoded = WindowsBackupCodec.decode(content);
      return {
        format: 'bluewing_windows',
        nodes: decoded.nodes || [],
        subscriptions: decoded.subscriptions || [],
        rules: decoded.routing?.rules || [],
        appRules: decoded.routing?.appRules || [],
        settings: decoded.settings || {},
        dns: decoded.dns,
        corporateVpn: decoded.corporateVpn?.map(p=>({...validateProfile(p),rememberPassword:false,rememberSession:false})),
      };
    }

    if (detection.format === 'singbox_config' && detection.rawJson) {
      const nodes: ProxyNode[] = [];
      const outbounds = detection.rawJson.outbounds || [];
      for (const out of outbounds) {
        if (['direct', 'block', 'dns', 'selector', 'urltest'].includes(out.type)) continue;
        nodes.push({
          id: Math.random().toString(36).substring(2),
          name: out.tag || out.server || out.type,
          type: out.type,
          server: out.server || '127.0.0.1',
          port: out.server_port || 443,
          groupId: 'default',
          uuid: out.uuid,
          password: out.password,
          tls: !!out.tls?.enabled,
          sni: out.tls?.server_name,
          reality: !!out.tls?.reality?.enabled,
          publicKey: out.tls?.reality?.public_key,
          shortId: out.tls?.reality?.short_id,
          transport: out.transport?.type,
          transportPath: out.transport?.path,
          rawOutbound: out,
        });
      }
      return {
        format: 'singbox_config',
        nodes,
      };
    }

    if (detection.rawJson && ('schema_version' in detection.rawJson || 'format' in detection.rawJson ||
        'nodes' in detection.rawJson || 'subscriptions' in detection.rawJson || 'routing' in detection.rawJson ||
        'profiles' in detection.rawJson || 'groups' in detection.rawJson)) {
      throw new Error('备份格式或版本不受支持，请使用当前版本导出的备份或跨设备文件。');
    }

    // Try parsing as raw subscription links
    if (typeof content === 'string') {
      const nodes = UniversalSubscriptionParser.parse(content);
      if (nodes.length > 0) {
        return {
          format: 'singbox_config',
          nodes,
        };
      }
    }

    throw new Error('无法识别的备份文件格式，请确保上传的是有效的备份文件');
  }
}
