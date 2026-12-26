import type { LogEntry } from '../types';

export const levels = { debug: '调试', info: '信息', warn: '警告', error: '错误' };
export const sources = { core: '内核', app: '应用', net: '网络', system: '系统' };
export const operation = /^\[([^\]#]+) #([0-9a-f]{12}) · (\d+) · \+(\d+)ms \/ (\d+)ms\] (.*)$/s;
export const asLine = (l: LogEntry) => '[' + l.timestamp + '] [' + l.source.toUpperCase() + '] [' + l.level.toUpperCase() + '] ' + l.message;

export interface LogScope {
  at?: number;
  query?: LogQuery;
}

export interface LogQuery {
  term: string;
  attempt: string;
  level: string;
  mode: 'all' | 'operations' | 'issues';
}

// Used on the complete local session in the main process and on frozen rows
// while paused. Plain text only, including time on the user's local clock.
export function matchLog({ term, attempt, level, mode }: LogQuery) {
  const terms = typeof term === 'string' ? term.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
  return (entry: LogEntry) => {
    if (mode === 'issues' && entry.level !== 'error' && entry.level !== 'warn') return false;
    if (level !== 'all' && level !== entry.level) return false;
    if (attempt || mode === 'operations') {
      const id = operation.exec(entry.message)?.[2];
      if (!id || (attempt && id !== attempt)) return false;
    }
    if (!terms.length) return true;
    const text = [asLine(entry), entry.timeFormatted, sources[entry.source], levels[entry.level]].join(' ').toLowerCase();
    return terms.every(part => text.includes(part));
  };
}
