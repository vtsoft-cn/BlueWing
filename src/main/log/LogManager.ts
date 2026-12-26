import fs from 'fs';
import path from 'path';
import type { BrowserWindow } from 'electron';
import { LOG_WINDOW, type LogEntry, type LogBatch } from '../../types';
import { Operation, OperationArea } from './Operation';
import { SessionLog } from './SessionLog';
import type { LogScope } from '../../utils/logQuery';
import { OriginalRecording } from './OriginalRecording';
import { redactLogMessage } from '../security/DiagnosticRedaction';
import { Database } from '../db/Database';

// Construct one formatter for the lifetime of the process, not one per message.
const clock = new Intl.DateTimeFormat('zh-CN', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });
const marker = Buffer.from('[TRIMMED] 日志超过 10MB 上限,较旧内容已裁剪,以下为最新部分\n');

export class LogManager {
  private static instance: LogManager;
  private logBuffer: LogEntry[] = [];
  readonly originals = new SessionLog();
  readonly recording = new OriginalRecording(state => {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) this.mainWindow.webContents.send('log:recording', state);
  });
  // Keep references to the last displayed window plus one in-flight batch.
  // Pause must freeze exports, even after the live buffer has rolled over.
  private delivered: LogEntry[] = [];
  private readonly maxFileSizeBytes = 10 * 1024 * 1024; // 10 MB per log file

  private logDir: string;
  private logFilePath: string;
  private mainWindow: BrowserWindow | null = null;

  // Asynchronous write queue to prevent main thread event loop blockage
  private writeQueue: string[] = [];
  private pending?: Promise<void>;
  private flushTimer: NodeJS.Timeout | null = null;

  private constructor() {
    this.logDir = path.join(Database.getInstance().getDataDir(), 'logs');

    try {
      if (!fs.existsSync(this.logDir)) {
        fs.mkdirSync(this.logDir, { recursive: true });
      }
    } catch (e) {
      console.error('Failed to create logs directory:', e);
    }

    this.logFilePath = path.join(this.logDir, 'bluewing.log');

    // 1. Load historical logs from disk on startup
    this.loadHistoryFromDisk();

    // Initial system start event
    this.addLog('info', '青翼连接 运行日志系统初始化完成', 'app');
  }

  public static getInstance(): LogManager {
    if (!LogManager.instance) {
      LogManager.instance = new LogManager();
    }
    return LogManager.instance;
  }

  public setMainWindow(window: BrowserWindow | null) {
    this.mainWindow = window;
  }

  /**
   * Load existing lines from bluewing.log on app startup into the memory buffer
   */
  private loadHistoryFromDisk(): void {
    try {
      if (!fs.existsSync(this.logFilePath)) return;

      const stats = fs.statSync(this.logFilePath);
      if (stats.size === 0) return;

      // The first asynchronous append handles any overdue rotation.
      // Read last ~500KB to avoid reading massive historical files
      const readSize = Math.min(stats.size, 512 * 1024);
      const buffer = Buffer.alloc(readSize);
      const fd = fs.openSync(this.logFilePath, 'r');
      fs.readSync(fd, buffer, 0, readSize, stats.size - readSize);
      fs.closeSync(fd);

      const content = buffer.toString('utf8');
      const lines = content.trimEnd().split(/\r?\n/).slice(-LOG_WINDOW);

      const parsedEntries: LogEntry[] = [];
      // Regex parses [ISO_TIMESTAMP] [SOURCE] [LEVEL] message
      const logPattern = /^\[([^\]]+)\]\s+\[([^\]]+)\]\s+\[([^\]]+)\]\s+(.*)$/;

      for (const line of lines) {
        const match = line.match(logPattern);
        if (match) {
          const isoTime = match[1];
          const src = match[2].toLowerCase() as any;
          const lvl = match[3].toLowerCase() as any;
          const msg = redactLogMessage(match[4]);

          const dateObj = new Date(isoTime);
          const timeFormatted = isNaN(dateObj.getTime())
            ? isoTime
            : clock.format(dateObj);

          parsedEntries.push({
            id: 'hist-' + Math.random().toString(36).substring(2, 9),
            timestamp: isoTime,
            timeFormatted,
            level: ['debug', 'info', 'warn', 'error'].includes(lvl) ? lvl : 'info',
            source: ['core', 'app', 'system', 'net'].includes(src) ? src : 'app',
            message: msg,
          });
        }
      }

      // Keep up to maxBufferSize entries
      this.logBuffer = parsedEntries.slice(-LOG_WINDOW);
    } catch (e) {
      console.warn('Failed to load log history from disk:', e);
    }
  }

  /**
   * Main entry point to record a log message
   */
  public operation(area: OperationArea, source: LogEntry['source'] = 'app') {
    return new Operation(area, (level, message) => this.addLog(level, message, source));
  }

  /** Detailed events only needed locally, e.g. per-connection path changes. */
  public detail(message: string, level: LogEntry['level'] = 'debug', source: LogEntry['source'] = 'net') {
    if (!message) return;
    const now = new Date();
    const id = 'raw-' + Math.random().toString(36).slice(2);
    const entry = { id, timestamp: now.toISOString(), timeFormatted: clock.format(now), message, level, source };
    this.originals.add(entry);
    this.recording.write(entry);
    return id;
  }

  public addLog(
    level: 'info' | 'warn' | 'error' | 'debug',
    message: string,
    source: 'core' | 'app' | 'system' | 'net' = 'app'
  ) {
    const now = new Date();
    const timestamp = now.toISOString();
    const timeFormatted = clock.format(now);

    if (message) this.detail(message, level, source);
    const cleanMessage = redactLogMessage(message || '');
    if (!cleanMessage) return;

    const entry: LogEntry = {
      id: Math.random().toString(36).substring(2, 11),
      timestamp,
      timeFormatted,
      level,
      message: cleanMessage,
      source,
    };

    // 1. Maintain in-memory ring buffer
    this.logBuffer.push(entry);
    if (this.logBuffer.length > LOG_WINDOW) {
      this.logBuffer.shift();
    }

    // 2. Queue formatted line for asynchronous disk flush
    const line = `[${timestamp}] [${source.toUpperCase()}] [${level.toUpperCase()}] ${cleanMessage}\n`;
    this.writeQueue.push(line);

    // Record even when the UI is hidden. Only an open log view requests data.
    if (this.writeQueue.length >= 30) this.flushQueueAsync();
    else if (!this.pending && !this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flushQueueAsync(), 100);
      this.flushTimer.unref();
    }
  }

  // A clear, export snapshot and file rotation must not overtake one another.
  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = (this.pending ?? Promise.resolve()).then(task);
    const barrier = result.then(() => {}, () => {}).finally(() => {
      if (this.pending !== barrier) return;
      this.pending = undefined;
      if (this.writeQueue.length) setImmediate(() => this.flushQueueAsync());
    });
    this.pending = barrier;
    return result;
  }

  private flushQueueAsync(force = false) {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    if ((this.pending && !force) || !this.writeQueue.length) return;
    const chunk = this.writeQueue.splice(0).join('');
    void this.serialize(async () => {
      try { await this.rotate(Buffer.byteLength(chunk)); }
      catch (error) { console.warn('Failed to trim log file:', error); }
      await fs.promises.appendFile(this.logFilePath, chunk, 'utf8');
    }).catch(error => console.error('Failed to append to log file:', error));
  }

  /** Drain the active append before exporting, clearing or exiting. */
  public async drain(): Promise<void> {
    while (this.pending || this.writeQueue.length) {
      this.flushQueueAsync();
      await this.pending;
    }
  }

  /**
   * Synchronously flush pending queue (used on quit or clear)
   */
  public flushSync() {
    if (this.writeQueue.length === 0) return;
    try {
      const chunk = this.writeQueue.splice(0, this.writeQueue.length).join('');
      fs.appendFileSync(this.logFilePath, chunk, 'utf8');
    } catch (e) {
      console.error('Failed to flush logs synchronously:', e);
    }
  }

  private async rotate(incomingBytes: number) {
    const file = this.logFilePath;
    const stats = await fs.promises.stat(file).catch(async error => {
      if (error.code !== 'ENOENT') throw error;
      await fs.promises.mkdir(this.logDir, { recursive: true });
      return undefined;
    });
    if (!stats || stats.size + incomingBytes < this.maxFileSizeBytes) return;
    const keep = Math.min(stats.size, this.maxFileSizeBytes / 2);
    const tail = Buffer.alloc(keep);
    const fd = await fs.promises.open(file, 'r');
    try {
      const { bytesRead } = await fd.read(tail, 0, keep, stats.size - keep);
      if (bytesRead !== keep) return;
    } finally { await fd.close(); }
    const start = stats.size === keep ? 0 : tail.indexOf(0x0a) + 1;
    const tmp = file + '.rotating';
    try {
      await fs.promises.writeFile(tmp, Buffer.concat([marker, tail.subarray(start)]));
      await fs.promises.rename(tmp, file);
    } finally { await fs.promises.rm(tmp, { force: true }); }
  }

  public getLogs(ids?: string[]): LogEntry[] {
    if (ids === undefined) return [...this.logBuffer];
    if (!Array.isArray(ids)) return [];
    const byId = new Map<string, LogEntry>();
    for (const entry of this.delivered) byId.set(entry.id, entry);
    for (const entry of this.logBuffer) byId.set(entry.id, entry);
    const selected: LogEntry[] = [];
    for (const id of new Set(ids.slice(0, LOG_WINDOW))) {
      const entry = byId.get(id);
      if (entry) selected.push(entry);
    }
    return selected;
  }

  public readAfter(after?: string): LogBatch {
    if (after && this.logBuffer.at(-1)?.id === after) return { reset: false, entries: [] };
    const cursor = after ? this.logBuffer.findIndex(entry => entry.id === after) : -1;
    // The reader may have paused past a rollover, or the user cleared the buffer.
    const entries = this.logBuffer.slice(cursor + 1);
    if (entries.length) this.delivered = this.delivered.slice(-LOG_WINDOW).concat(entries);
    return { reset: cursor < 0, entries };
  }

  public async clearLogs() {
    // End writes synchronously and queue truncation before yielding. Lines
    // produced while the old recording drains belong to the new log.
    const stopped = this.recording.stop();
    this.originals.clear();
    this.logBuffer = [];
    this.delivered = [];
    this.writeQueue = [];
    await Promise.all([stopped, this.serialize(() => fs.promises.writeFile(this.logFilePath, '', 'utf8'))]);
    this.addLog('info', '运行日志已由用户清空', 'app');
  }

  private async exportText() {
    this.flushQueueAsync(true);
    const snapshot = await this.serialize(() => fs.promises.readFile(this.logFilePath, 'utf8'));
    const lines: string[] = [];
    let start = performance.now();
    // Older files may contain secrets. Sanitize in short slices to keep the
    // Electron main loop available to window events, including cancel/close.
    for (const line of snapshot.split(/\r?\n/)) {
      if (/^\[\d{4}-/.test(line)) lines.push(redactLogMessage(line));
      if (performance.now() - start > 6) {
        await new Promise<void>(resolve => setImmediate(resolve));
        start = performance.now();
      }
    }
    return lines.join('\n');
  }

  /**
   * Export logs using native OS save dialog
   */
  public async exportLogs(suggestedName?: string, ids?: string[], original = false, scope?: LogScope): Promise<{ success: boolean; filePath?: string; error?: string }> {
    try {
      if (scope !== undefined && (!scope || !original || ids !== undefined)) {
        return { success: false, error: '日志范围无效，请重新选择' };
      }
      const snapshot = scope ? this.originals.snapshot(scope)
        : original ? this.originals.select(ids) : this.getLogs(ids);
      if (ids !== undefined && (!Array.isArray(ids) || new Set(ids).size !== snapshot.length)) {
        return { success: false, error: '部分日志已移出缓存，请复制当前列表或重新筛选' };
      }
      if ((ids || scope) && !snapshot.length) return { success: false, error: '所选范围已没有可导出的日志' };
      const defaultFilename =
        suggestedName ||
        `bluewing-${original ? 'original' : 'log'}-${new Date().toISOString().slice(0, 10)}.log`;

      const options: Electron.SaveDialogOptions = {
        title: original ? '导出原始日志（包含实际地址及错误原文，请勿公开）' : '导出青翼连接运行日志',
        defaultPath: defaultFilename,
        filters: [
          { name: 'Log 文本文件 (*.log)', extensions: ['log', 'txt'] },
          { name: 'JSON 结构化日志 (*.json)', extensions: ['json'] },
          { name: '所有文件 (*.*)', extensions: ['*'] },
        ],
      };

      const { dialog } = require('electron') as typeof import('electron');
      const result = this.mainWindow
        ? await dialog.showSaveDialog(this.mainWindow, options)
        : await dialog.showSaveDialog(options);

      if (result.canceled || !result.filePath) {
        return { success: false };
      }

      const ext = path.extname(result.filePath).toLowerCase();
      const blocked = [this.logFilePath, this.recording.snapshot().file].filter((file): file is string => !!file);
      if (blocked.some(file => path.resolve(result.filePath!).toLowerCase() === path.resolve(file).toLowerCase())) {
        return { success: false, error: '请选择其他文件，避免覆盖当前运行日志' };
      }
      const output = ext === '.json' ? JSON.stringify(snapshot, null, 2)
        : !original && ids === undefined ? await this.exportText()
        : snapshot.map(l => `[${l.timestamp}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${l.message}`).join('\n');
      await fs.promises.writeFile(result.filePath, output, 'utf8');

      this.addLog('info', '日志已导出', 'app');
      return { success: true, filePath: result.filePath };
    } catch (e: any) {
      this.addLog('error', `导出日志失败: ${e.message}`, 'app');
      return { success: false, error: e.message };
    }
  }

  public getLogFilePath(): string {
    return this.logFilePath;
  }

  public destroy() {
    void this.recording.stop();
    this.originals.clear();
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushSync();
  }
}
