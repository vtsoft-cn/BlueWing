import { matchLog, type LogQuery, type LogScope } from '../../utils/logQuery';
import { LOG_WINDOW, type LogBatch, type LogEntry } from '../../types';

/** Local originals never enter the automatic log file, support bundle or backup.
 * Keep a larger window for jumping from an earlier incident to the raw lines. */
export class SessionLog {
  private rows: LogEntry[] = [];
  private delivered: LogEntry[] = [];
  private bytes = 0;
  private search?: { key: string; matches: (row: LogEntry) => boolean };

  add(row: LogEntry) {
    this.rows.push(row);
    this.bytes += Buffer.byteLength(row.message);
    while (this.rows.length > 10_000 || this.bytes > 16 * 1024 * 1024) {
      this.bytes -= Buffer.byteLength(this.rows.shift()!.message);
    }
  }
  clear() {
    this.rows = [];
    this.delivered = [];
    this.bytes = 0;
    this.search = undefined;
  }
  private matching(around?: number, query?: LogQuery) {
    let source = this.rows;
    if (query) {
      // Avoid rebuilding strings for up to 16 MiB of unchanged text on each
      // poll. Weak keys let evicted messages leave the cache automatically.
      const key = JSON.stringify([query.term, query.attempt, query.mode, query.level]);
      if (this.search?.key !== key) {
        const test = matchLog(query);
        const results = new WeakMap<LogEntry, boolean>();
        this.search = { key, matches: row => {
          if (!results.has(row)) results.set(row, test(row));
          return results.get(row)!;
        } };
      }
      source = source.filter(this.search.matches);
    } else this.search = undefined;
    return around == null ? source : source.filter(row => Math.abs(Date.parse(row.timestamp) - around) <= 30_000);
  }
  // Export the selected interval as it stands when Save is pressed. The
  // renderer only needs a window around the focused event, not the full file.
  snapshot({ at, query }: LogScope) {
    if (at === undefined ? !query : !Number.isFinite(at)) return [];
    return this.matching(at, query).slice();
  }
  read(after?: string, around?: number, query?: LogQuery, focus?: string): LogBatch {
    let source = this.matching(around, query);
    if (typeof around === 'number' && Number.isFinite(around)) {
      const candidates = source;
      const exact = focus ? candidates.findIndex(row => row.id === focus) : -1;
      const pivot = exact >= 0 ? exact : candidates.findIndex(row => Date.parse(row.timestamp) >= around);
      const start = Math.max(0, Math.min(pivot - LOG_WINDOW / 2, candidates.length - LOG_WINDOW));
      source = pivot < 0 ? candidates.slice(-LOG_WINDOW) : candidates.slice(start, start + LOG_WINDOW);
    }
    if (after && source.at(-1)?.id === after) return { reset: false, entries: [] };
    const tail = source.slice(-LOG_WINDOW);
    const cursor = after ? tail.findIndex(row => row.id === after) : -1;
    const entries = tail.slice(cursor + 1);
    this.delivered = this.delivered.slice(-LOG_WINDOW).concat(entries);
    return { reset: cursor < 0, entries };
  }
  select(ids?: string[]) {
    if (ids === undefined) return this.rows.slice();
    if (!Array.isArray(ids)) return [];
    const known = new Map([...this.delivered, ...this.rows].map(row => [row.id, row]));
    return [...new Set(ids.slice(0, LOG_WINDOW))].flatMap(id => known.get(id) ?? []);
  }
}
