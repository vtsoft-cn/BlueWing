import path from 'node:path';
import fs from 'node:fs';
import type { ExchangeIndex, HttpExchange } from '../../types/exchanges';
import { CredentialSecurity } from '../security/CredentialSecurity';

type PartialReport = { size: number; offset: number; buffers: Buffer[]; time: number };
const maxReport = 64 * 1024 * 1024;
const maxArchive = 96 * 1024 * 1024;
const keyPattern = /^[a-f0-9]{32}$/;
const recordPattern = /^\d{13}-[a-f0-9]{32}\.bwhttp$/;

/** Native code already removed login secrets. Even business responses can
 * contain sensitive company data, so they never enter logs, snapshots or the
 * clipboard automatically. A file is usable only on the original account. */
export class HttpArchive {
  private pending = new Map<string,PartialReport>();
  private reserved = 0;
  private last = 0;
  constructor(private folder: string) {}

  private discard(key: string) {
    const previous = this.pending.get(key);
    if (previous) this.reserved -= previous.size;
    this.pending.delete(key);
  }

  accept(chunk: Record<string,unknown>, attempt: string, generation: number) {
    const key = String(chunk.exchangeId || ''), now = Date.now();
    if (!keyPattern.test(key) || typeof chunk.chunk !== 'string' || chunk.chunk.length > 360000 ||
      !Number.isSafeInteger(chunk.offset) || !Number.isSafeInteger(chunk.length)) throw Error('无效的报文分片');
    for (const [k,v] of this.pending) if (now-v.time > 30000) this.discard(k);
    const size = Number(chunk.length), offset = Number(chunk.offset);
    if (offset === 0) {
      this.discard(key);
      if (size < 1 || this.reserved + size > maxReport || this.pending.size >= 12) throw Error('并行报文超过记录上限');
      this.pending.set(key, { size, offset, buffers: [], time: now });
      this.reserved += size;
    }
    const part = this.pending.get(key);
    const data = Buffer.from(chunk.chunk, 'base64');
    if (!part || part.size !== size || part.offset !== offset || !data.length || offset+data.length>size) {
      this.discard(key);
      throw Error('收发报文分片不完整');
    }
    part.buffers.push(data);
    part.offset += data.length;
    part.time = now;
    if (part.offset < size) return;
    this.discard(key);
    const raw = Buffer.concat(part.buffers, size).toString('utf8');
    const report: HttpExchange = JSON.parse(raw);
    const url = new URL(report.url);
    if (!['http:','https:'].includes(url.protocol) || !/^[A-Z]{2,16}$/.test(report.method)) throw Error('报文地址无效');
    fs.mkdirSync(this.folder, {recursive:true,mode:0o700});
    // Use sortable monotonic filenames without leaking addresses or payloads.
    this.last = Math.max(now, this.last+1);
    const name = this.last + '-' + key + '.bwhttp';
    const meta: ExchangeIndex = { name, attempt, generation, timestamp:report.startedAt, method:report.method,
      status:report.status, durationMs:report.durationMs, responseBytes:report.responseBytes,
      route:(url.host + url.pathname).slice(0,400) };
    const encrypted = CredentialSecurity.encrypt(raw);
    const target = path.join(this.folder,name);
    try {
      fs.writeFileSync(target,JSON.stringify(meta) + '\n' + encrypted, {mode:0o600,flag:'wx'});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') fs.rmSync(target,{ force:true });
      throw error;
    }
    let total = 0;
    for (const [i,n] of this.names().entries()) {
      const p = path.join(this.folder,n);
      total += fs.statSync(p).size;
      if (i >= 80 || i > 0 && total > maxArchive) fs.rmSync(p,{ force:true });
    }
    return meta;
  }

  private names() {
    return fs.existsSync(this.folder) ? fs.readdirSync(this.folder).filter(n => recordPattern.test(n)).sort().reverse() : [];
  }
  async list(): Promise<ExchangeIndex[]> {
    const records: ExchangeIndex[] = [];
    const names = await fs.promises.readdir(this.folder).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [] as string[];
    });
    const newest = names.filter(n => recordPattern.test(n)).sort().reverse();
    // Read only the small index. Bound file handles and preserve newest-first
    // order even when Windows completes the individual reads out of order.
    for (let i = 0; i < newest.length && records.length < 80; i += 8) {
      const block = await Promise.all(newest.slice(i, i+8).map(async name => {
        try {
          const file = await fs.promises.open(path.join(this.folder,name),'r');
          try {
            const buf = Buffer.alloc(4096);
            const {bytesRead} = await file.read(buf,0,buf.length,0);
            const index: ExchangeIndex = JSON.parse(buf.toString('utf8',0,bytesRead).split('\n',1)[0]);
            if (index.name === name) return index;
          } finally { await file.close(); }
        } catch { /* A retired or incomplete record must not hide earlier ones. */ }
      }));
      for (const item of block) if (item) records.push(item);
    }
    return records.slice(0,80);
  }

  async read(name:string):Promise<HttpExchange> {
    if (typeof name!=='string' || !recordPattern.test(name)) throw Error('报文编号不正确');
    const target = path.join(this.folder,name);
    const info = await fs.promises.lstat(target);
    if (!info.isFile() || info.size > 2*maxArchive) throw Error('报文文件无效');
    const data = await fs.promises.readFile(target,'utf8');
    const payload = data.substring(data.indexOf('\n')+1);
    if (!payload.startsWith('enc:dpapi:')) throw Error('请在原 Windows 账户下查看报文');
    return JSON.parse(CredentialSecurity.decrypt(payload));
  }
  clear() {
    this.pending.clear();
    this.reserved = 0;
    for (const name of this.names()) fs.rmSync(path.join(this.folder,name), {force:true});
  }
}
