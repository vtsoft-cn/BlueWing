import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

// Never share state with Electron or follow the launch directory for user files.
export function dataDirectory() {
  process.umask(0o077);
  const base = process.env.BLUEWING_WEB_HOME || path.join(process.env.XDG_STATE_HOME ||
    path.join(os.homedir(), '.local/state'), 'bluewing-web');
  if (!path.isAbsolute(base) || path.resolve(base) === '/') throw Error('数据目录必须使用独立的绝对路径。');
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(base);
  if (!st.isDirectory() || st.uid !== process.getuid?.() || (st.mode & 0o077)) {
    throw Error('数据目录必须由当前用户所有，权限应为 700。');
  }
  return fs.realpathSync(base);
}

export function readPrivate(file: string) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077))
    throw Error('私有文件必须由当前用户所有，权限应为 600。');
  return fs.readFileSync(file, 'utf8');
}

export function savePrivate(file: string, content: string, exclusive = false) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600, flag: 'wx', flush: true });
    if (exclusive) fs.linkSync(tmp, file);
    else fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
