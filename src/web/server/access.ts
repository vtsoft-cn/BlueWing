import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { readPrivate, RequestError, savePrivate } from './storage';

const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const lifetime = 8 * 3600_000;
const idleLimit = 30 * 60_000;
const expired = () => new RequestError('请重新登录管理端。', 401);
const limited = () => new RequestError('登录尝试过于频繁，请稍后再试。', 429);

export function generatePassword(file: string, reset: boolean): string {
  const password = randomBytes(18).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password, salt, 32, options).toString('hex');
  savePrivate(file, salt + ':' + digest + '\n', !reset);
  return password;
}

type Session = { since: number; last: number; owner: symbol };

export class Access {
  private sessions = new Map<string, Session>();
  private attempts = new Map<string, { count: number; until: number }>();
  private checking = 0;
  private record = '';

  constructor(private file: string) { this.reload(); }

  private reload() {
    const record = readPrivate(this.file).trim();
    if (!/^[\da-f]{32}:[\da-f]{64}$/.test(record)) throw Error('请在服务器上重置管理密码。');
    if (record !== this.record) {
      this.sessions.clear();
      this.attempts.clear();
      this.record = record;
    }
    return record;
  }

  async verifyPassword(ip: string, password: unknown) {
    const record = this.reload();
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    if (this.checking >= 2 || this.attempts.size >= 2048) throw limited();
    const entry = this.attempts.get(ip) || { count: 0, until: now + 60_000 };
    if (++entry.count > 5) throw limited();
    this.attempts.set(ip, entry);
    const wrong = new RequestError('管理密码不正确。', 401);
    if (typeof password !== 'string' || password.length > 128 || !password) throw wrong;
    const [salt, digest] = record.split(':');
    this.checking++;
    try {
      const key = await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32, options,
        (err, value) => err ? reject(err) : resolve(value)));
      if (record !== this.reload() || !timingSafeEqual(key, Buffer.from(digest, 'hex'))) throw wrong;
    } finally {
      this.checking--;
    }
    this.attempts.delete(ip);
  }

  async login(ip: string, password: unknown) {
    await this.verifyPassword(ip,password);
    const now = Date.now();
    const token = randomBytes(32).toString('base64url');
    if (this.sessions.size >= 16) this.sessions.delete(this.sessions.keys().next().value!);
    this.sessions.set(token, { since: now, last: now, owner: Symbol() });
    return token;
  }

  require(header?: string, interactive = false) {
    this.reload();
    const token = /^Bearer ([\w-]{43})$/.exec(header ?? '')?.[1] ?? '';
    const session = this.sessions.get(token);
    const now = Date.now();
    if (!session || now - session.last > idleLimit || now - session.since > lifetime) {
      this.sessions.delete(token);
      throw expired();
    }
    // Polling status in a forgotten tab must not keep a session alive forever.
    if (interactive) session.last = now;
    return { token, owner: session.owner };
  }

  logout(token: string) { this.sessions.delete(token); }
}
