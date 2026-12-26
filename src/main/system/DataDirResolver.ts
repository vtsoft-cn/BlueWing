import fs from 'fs';
import path from 'path';

const PORTABLE_MARKER = '.portable-mode';

/** Select one data home for Electron and all services. Never copy or remove the other directory. */
export function resolveDataDir(
  portableDir: string,
  userDir: string,
  elevated: boolean,
): string {
  const marker = path.join(portableDir, PORTABLE_MARKER);
  if (fs.existsSync(marker)) return portableDir;

  // An elevated launch cannot establish that a normal launch can write here.
  // A per-user installation keeps its data home across reinstalls.
  if (!elevated && !fs.existsSync(path.join(userDir, 'bluewing.json'))) {
    try {
      fs.mkdirSync(portableDir, { recursive: true });
      fs.writeFileSync(marker, 'portable data home\n', { flag: 'wx' });
      return portableDir;
    } catch {
      if (fs.existsSync(marker)) return portableDir;
    }
  }

  fs.mkdirSync(userDir, { recursive: true });
  return userDir;
}
