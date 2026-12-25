import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AppUpdateState } from '../../types/updates';
import { latestRelease, parseRelease, type WindowsRelease } from './AppRelease';

interface Options {
  current: string;
  directory: string;
  request: (url: string, signal: AbortSignal) => Promise<Response>;
  notify: (state: AppUpdateState) => void;
  confirm: (version: string) => Promise<boolean>;
  launch: (file: string) => Promise<string>;
}

// Scope the Electron session (including all intermediate redirect hops) to
// the public release feed and GitHub's binary asset delivery hosts.
export function updateRequestAllowed(url: string) {
  if (url === latestRelease) return true;
  if (/^https:\/\/github\.com\/vtsoft-cn\/BlueWing\/releases\/download\/v(\d+\.\d+\.\d+)\/BlueWing-\1-Setup\.exe$/.test(url)) return true;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
      ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(u.hostname);
  } catch { return false; }
}

class UpdateError extends Error {}

function message(e: unknown, fallback: string) {
  if (e instanceof UpdateError) return e.message;
  if ((e as NodeJS.ErrnoException)?.code === 'ENOSPC') return '磁盘空间不足，请清理后重试';
  return fallback;
}

async function read(response: Response, limit: number, consume: (bytes: Uint8Array) => Promise<void>) {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new UpdateError('GitHub 请求失败（HTTP ' + response.status + '），请稍后重试');
  }
  const reader = response.body.getReader();
  let total = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return total;
      total += chunk.value.byteLength;
      if (total > limit) throw new UpdateError('下载内容超过预期大小，已停止');
      await consume(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Remove only files this updater could have created. Never follow a junction
// or recursively delete a user-selected directory.
export async function cleanOldUpdates(root: string) {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const item of entries) {
    if (!item.isDirectory() || !/^package-[a-zA-Z0-9]{6}$/.test(item.name)) continue;
    const dir = path.join(root, item.name);
    const st = await lstat(dir).catch(() => null);
    if (!st?.isDirectory() || Date.now() - st.mtimeMs < 86400000) continue;
    for (const name of await readdir(dir).catch(() => [])) {
      if (/^BlueWing-\d+\.\d+\.\d+-Setup\.exe(\.part)?$/.test(name)) await unlink(path.join(dir, name)).catch(() => {});
    }
    await rmdir(dir).catch(() => {});
  }
}

export class AppUpdates {
  private state: AppUpdateState = { phase: 'idle' };
  private release?: WindowsRelease;
  private downloading?: AbortController;
  private packagePath?: string;
  private busy = false;
  constructor(private readonly options: Options) {}

  snapshot() { return { ...this.state }; }
  private send(phase: AppUpdateState['phase'], extra: Partial<AppUpdateState> = {}) {
    const meta = this.release;
    this.state = meta ? { phase, version: meta.version, notes: meta.notes, size: meta.size, ...extra } : { phase, ...extra };
    this.options.notify(this.snapshot());
  }

  async check() {
    if (this.busy || this.packagePath) return;
    this.busy = true;
    this.send('checking');
    const timeout = AbortSignal.timeout(20000);
    try {
      const response = await this.options.request(latestRelease, timeout);
      const chunks: Buffer[] = [];
      await read(response, 1024 * 1024, async b => { chunks.push(Buffer.from(b)); });
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      try { this.release = parseRelease(data, this.options.current); }
      catch (e) { throw new UpdateError((e as Error).message); }
      this.send(this.release ? 'available' : 'current');
    } catch (e) {
      this.send(this.release ? 'available' : 'error', { error: message(e, timeout.aborted
        ? '检查更新超时，请稍后重试' : '未能检查更新，请检查网络或前往 GitHub 查看') });
    } finally { this.busy = false; }
  }

  cancel() { this.downloading?.abort(); }

  async download() {
    const info = this.release;
    if (this.busy || !info || this.packagePath) return;
    this.busy = true;
    const controller = this.downloading = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60_000)]);
    this.send('downloading', { received: 0 });
    let dir: string | undefined;
    try {
      await mkdir(this.options.directory, { recursive: true });
      dir = await mkdtemp(path.join(this.options.directory, 'package-'));
      const target = path.join(dir, info.file);
      const file = await open(target + '.part', 'wx', 0o600);
      const hash = createHash('sha256');
      let received = 0, last = 0;
      try {
        const response = await this.options.request(info.url, signal);
        await read(response, info.size, async bytes => {
          signal.throwIfAborted();
          await file.writeFile(bytes);
          hash.update(bytes);
          received += bytes.length;
          if (Date.now() - last >= 160) {
            last = Date.now();
            this.send('downloading', { received });
          }
        });
      } finally { await file.close(); }
      signal.throwIfAborted();
      if (received !== info.size || hash.digest('hex') !== info.digest)
        throw new UpdateError('安装包校验失败，文件已丢弃，请重新下载');
      await rename(target + '.part', target);
      if (process.platform === 'win32') {
        // Preserve the OS's normal protection for installers from the Internet.
        await writeFile(target + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=' + info.url + '\r\n');
      }
      signal.throwIfAborted();
      this.packagePath = target;
      this.send('ready');
    } catch (e) {
      if (dir) {
        const file = path.join(dir, info.file);
        await unlink(file + '.part').catch(() => {});
        await unlink(file).catch(() => {});
        await rmdir(dir).catch(() => {});
      }
      this.send('available', { error: controller.signal.aborted ? undefined
        : message(e, signal.aborted ? '下载超时，请重试' : '下载未完成，请检查网络和磁盘权限后重试') });
    } finally { this.busy = false; this.downloading = undefined; }
  }

  async install() {
    const file = this.packagePath, info = this.release;
    if (this.busy || !file || !info) return;
    this.busy = true;
    this.send('installing');
    try {
      if (!await this.options.confirm(info.version)) { this.send('ready'); return; }
      // Recheck the on-disk bytes after user confirmation, even if the file
      // spent hours waiting while the user continued working.
      try {
        const stat = await lstat(file);
        if (!stat.isFile() || stat.size !== info.size) throw new Error();
        const hash = createHash('sha256');
        for await (const bytes of createReadStream(file)) hash.update(bytes);
        if (hash.digest('hex') !== info.digest) throw new Error();
      } catch {
        this.packagePath = undefined;
        await unlink(file).catch(() => {});
        this.send('available', { error: '安装包已变化或丢失，请重新下载' });
        return;
      }
      if (await this.options.launch(file)) throw new Error();
      this.send('opened');
    } catch {
      this.send('ready', { error: '未能打开安装程序，请重试或从 GitHub 下载' });
    } finally { this.busy = false; }
  }
}
