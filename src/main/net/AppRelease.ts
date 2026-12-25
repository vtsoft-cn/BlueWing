const repo = 'vtsoft-cn/BlueWing';
export const latestRelease = 'https://api.github.com/repos/' + repo + '/releases/latest';
const number = '(0|[1-9][0-9]{0,8})';
const version = new RegExp('^' + [number, number, number].join('\\.') + '$');

export interface WindowsRelease {
  version: string;
  notes: string;
  size: number;
  file: string;
  url: string;
  digest: string;
}

// Only promote a stable release. A preview can upgrade to the same stable triplet.
function newer(current: string, next: string) {
  const base = current.split('+')[0];
  const now = version.exec(base.split('-')[0]);
  const target = version.exec(next);
  if (!now || !target) throw new Error('无法识别版本号');
  for (let i = 1; i <= 3; i++) {
    if (+target[i] !== +now[i]) return +target[i] > +now[i];
  }
  return base.includes('-');
}

export function parseRelease(data: unknown, current: string): WindowsRelease | undefined {
  const entry = data as Record<string, unknown>;
  if (!entry || typeof entry.tag_name !== 'string' || !entry.tag_name.startsWith('v')
      || entry.draft !== false || entry.prerelease !== false) {
    throw new Error('未找到正式版本');
  }
  const next = entry.tag_name.slice(1);
  if (!newer(current, next)) return;
  const file = 'BlueWing-' + next + '-Setup.exe';
  const url = 'https://github.com/' + repo + '/releases/download/v' + next + '/' + file;
  const asset = Array.isArray(entry.assets) && entry.assets.find(a => a?.name === file);
  if (!asset || asset.state !== 'uploaded' || asset.browser_download_url !== url
      || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 512 * 1024 ** 2
      || typeof asset.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest)) {
    throw new Error('Windows 安装包或校验信息不完整，请稍后重试');
  }
  const notes = typeof entry.body === 'string'
    ? entry.body.slice(0, 3000).replace(/^#{1,6}\s+/gm, '').replace(/\*\*/g, '').trim() : '';
  return { version: next, notes, size: asset.size, file, url, digest: asset.digest.slice(7).toLowerCase() };
}
