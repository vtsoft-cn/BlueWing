/** Wire format shared by the desktop app, the management page and SyncCode.java.
 * The check value detects damaged/mixed frames. It does not authenticate a sender. */
// Byte-mode capacity of a version 40 QR. Keep M correction whenever it fits.
export const QR_MEDIUM_BYTES = 2331;
const QR_MAX_BYTES = 2953;
export const MAX_SYNC_DATA = QR_MAX_BYTES - 'BW1:0000000000:000000000000000000000000:1:1:'.length;
export const SYNC_TOO_LARGE = '配置过大，一张二维码装不下。请改选「当前节点」「仅订阅」，或使用跨设备文件。';
// Receive-only compatibility with rotating codes from older devices.
const LEGACY_CHUNK = 460;
export const MAX_FRAMES = 96;
export const MAX_RECEIVE_DATA = LEGACY_CHUNK * MAX_FRAMES;
export const LIFE_SECONDS = 300;
export type SyncScope = 'all' | 'current' | 'subscriptions';
export type SyncMode = 'merge' | 'overwrite';
export type SyncPacket = { expires: number; hash: string; data: string };
export type SyncCounts = { nodes: number; groups: number; pairs: number };
export type SyncDisplay = SyncCounts & { packet: SyncPacket; skipped: number };
export type SyncChoice = { revision: string; mode: SyncMode };
export type SyncChange = { label: string; detail: string };
export type SyncSummary = SyncCounts & {
  duplicate: number;
  skipped: number;
  conflicts: SyncChange[];
  added: SyncChange[];
  warning: string;
};
export type SyncReview = SyncSummary & {
  state: 'review' | 'done';
  revision: string;
  mergeError: string;
  overwriteError: string;
  overwritePreview?: SyncSummary;
  changed?: boolean;
};
export interface SyncBackend {
  generate(scope: SyncScope, password?: string): Promise<SyncDisplay>;
  receive(packet: SyncPacket, choice?: SyncChoice): Promise<SyncReview>;
}

export function validateTime(expires: number, now = Date.now()) {
  if (!Number.isSafeInteger(expires) || expires * 1000 > now + (LIFE_SECONDS + 60) * 1000)
    throw Error('设备时间不一致，请校准时间后重新生成。');
  if (expires * 1000 <= now) throw Error('同步码已过期，请在发送端重新生成。');
}

export function syncCode({expires,hash,data}: SyncPacket) {
  if (!data || data.length > MAX_SYNC_DATA) throw Error(SYNC_TOO_LARGE);
  return ['BW1',expires,hash,1,1,data].join(':');
}

export class FrameCollector {
  private batch = '';
  private parts = new Map<number,string>();
  clear() { this.batch = ''; this.parts.clear(); }

  accept(code: string, now = Date.now()): { scanned: number; count: number; nextMissing?: number; packet?: SyncPacket } {
    const invalid = '请扫描 BlueWing 生成的同步码。';
    if (code.length > QR_MAX_BYTES) throw Error(invalid);
    const match = /^BW1:(\d{10}):([0-9a-f]{24}):([1-9]\d?):([1-9]\d?):([\w-]+)$/.exec(code);
    if (!match) throw Error(invalid);
    const [,time,hash,part,total,chunk] = match;
    const expires = Number(time), index = Number(part), count = Number(total);
    validateTime(expires, now);
    if (count > MAX_FRAMES || index > count || (count > 1 && chunk.length > LEGACY_CHUNK) ||
        (index < count && chunk.length !== LEGACY_CHUNK)) throw Error(invalid);
    const key = [time,hash,count].join(':');
    if (this.batch && key !== this.batch) throw Error('读到了另一组同步码，切换设备请先重新扫描。');
    if (this.parts.has(index) && this.parts.get(index) !== chunk) throw Error('同步码内容不一致，请重新扫描。');
    this.batch = key;
    this.parts.set(index,chunk);
    const scanned = this.parts.size;
    if (scanned < count) {
      let nextMissing=1;
      while (this.parts.has(nextMissing)) nextMissing++;
      return { scanned, count, nextMissing };
    }
    const data = Array.from({length:count},(_,i) => this.parts.get(i+1)).join('');
    return { scanned, count, packet:{expires,hash,data} };
  }
}
