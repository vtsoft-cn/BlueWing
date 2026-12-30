import { parseDestination } from './diagnosis';
import { targets } from '../../utils/website';

const key = 'bluewing.diagnostics.pinnedOrigins';
export const pinLimit = 5;

// Bookmarks are explicit desktop preferences. Queries, request paths, app
// names and rule matches must never enter the list or a subscription backup.
export function pinnedOrigins(raw: unknown): string[] {
  const result = new Set<string>();
  if (Array.isArray(raw)) for (const value of raw) {
    const origin = typeof value === 'string' && parseDestination(value)?.origin;
    if (origin) result.add(origin);
    if (result.size === pinLimit) break;
  }
  return [...result];
}

export function readPins(): string[] {
  try { return pinnedOrigins(JSON.parse(localStorage.getItem(key) || '[]')); }
  catch { return []; }
}

export function writePins(values: string[]): string[] {
  const pins = pinnedOrigins(values);
  if (pins.length) localStorage.setItem(key, JSON.stringify(pins));
  else localStorage.removeItem(key);
  return pins;
}

const defaults = [...targets, ['国内网站', 'www.baidu.com']].map(([label,host]) =>
  ({label, host, origin: 'https://' + host, pinned: false}));

export function targetChoices(pins: string[]) {
  const pinned = pins.map(origin => {
    const host = origin.replace(/^https:\/\//, '');
    const label = defaults.find(item => item.origin === origin)?.label ?? host;
    return { label, host, origin, pinned: true };
  });
  return [...pinned, ...defaults.filter(item => !pins.includes(item.origin))];
}
