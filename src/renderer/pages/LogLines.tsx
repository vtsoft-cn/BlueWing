import React, { memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LogEntry } from '../../types';
import { troubleshooting } from '../../utils/troubleshooting';

import { levels, operation, sources } from '../../utils/logQuery';

export function entryModel(entry: LogEntry) {
  const match = operation.exec(entry.message);
  const line = match?.[6] || entry.message;
  const [body, recorded] = match?.[1] === '企业VPN' ? [line] : line.split(' · 建议 ', 2);
  const suggestion = recorded;
  return {entry, suggestion, id: match?.[2], area: match?.[1], step: match?.[3], delta: match?.[4], elapsed: match?.[5],
    body};
}

export type LogRow = ReturnType<typeof entryModel>;

const LogLine = memo(function LogLine({ row, onAttempt, focused }: { row: LogRow; onAttempt: (id: string) => void; focused: boolean }) {
  const {entry: l, id, area, step, body, elapsed, delta} = row;
  const suggestion = row.suggestion || (l.level === 'error' && area !== '企业VPN' ? troubleshooting(body) : undefined);
  return <div className="bw-log-line" data-level={l.level} aria-current={focused || undefined}>
    <time title={l.timestamp}>{l.timeFormatted || l.timestamp.slice(11,23)}</time>
    <span>{levels[l.level]}</span>
    <span>{area || sources[l.source]}</span>
    <div>{id && <button className="bw-record" title={'筛选本次操作 #' + id} onClick={() => onAttempt(id)}>
      #{id.slice(-6)} · {step}</button>}{body}
      {suggestion && <p>建议 · {suggestion}</p>}</div>
    {id && <small>+{delta}ms / {elapsed}ms</small>}
  </div>;
});

function rowAt(offsets: number[], y: number) {
  let low = 0, high = offsets.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (offsets[mid + 1] <= y) low = mid + 1;
    else high = mid;
  }
  return low;
}

export type LogScroll = { latest: () => void };

// Keep natural wrapping, including multi-line failures and suggestions. Anchor
// the first visible entry, not an absolute scrollTop, when old entries expire.
export const LogLines = memo(function LogLines({ rows, onAttempt, focus, ref, empty }: {
  rows: LogRow[]; onAttempt: (id: string) => void; ref: React.Ref<LogScroll>; focus?: string; empty?: string;
}) {
  const view = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [anchor, hold] = useState<{row: LogRow; inset: number}>();
  const [size, resize] = useState({height: 540, width: 0});
  const [revision, measure] = useState(0);
  // Drop old measurements on reflow. Weak keys let the ring release old lines.
  const heights = useMemo(() => new WeakMap<LogRow, number>(), [size.width]);
  const offsets = useMemo(() => {
    const result = [0];
    for (const row of rows) result.push(result[result.length - 1] + (heights.get(row) ?? 36));
    return result;
  }, [rows, heights, revision]);
  const total = offsets[rows.length];
  const limit = Math.max(0, total - size.height);
  const index = anchor ? rows.indexOf(anchor.row) : -1;
  const match = focus ? rows.findIndex(r => r.entry.id === focus) : -1;
  const origin = match < 0 ? limit : Math.min(limit, Math.max(0, offsets[match] - size.height / 3));
  const y = !anchor ? origin : index < 0 ? 0 : Math.min(limit, offsets[index] + anchor.inset);
  const first = rowAt(offsets, y - 220);
  const end = Math.min(rows.length, rowAt(offsets, y + size.height + 220) + 1);

  useImperativeHandle(ref, () => ({ latest: () => hold(undefined) }), []);
  useLayoutEffect(() => {
    const el = view.current!;
    const update = () => {
      const width = el.clientWidth, height = el.clientHeight;
      resize(prev => prev.height === height && prev.width === width ? prev : {height, width});
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const children = list.current!.children;
    let changed = false;
    for (let i = 0; i < end - first; i++) {
      const h = (children[i] as HTMLElement).offsetHeight;
      const row = rows[first + i];
      if (h && heights.get(row) !== h) {
        heights.set(row, h);
        changed = true;
      }
    }
    if (changed) measure(n => n + 1);
  }, [first, end, heights, rows]);
  useLayoutEffect(() => {
    const el = view.current!;
    if (Math.abs(el.scrollTop - y) >= 1) el.scrollTop = y;
  }, [y, total, revision]);

  return <div className="bw-log-lines" ref={view} tabIndex={0} aria-label="运行记录" onScroll={e => {
    const top = e.currentTarget.scrollTop;
    if (Math.abs(top - y) < 1) return;
    const i = rowAt(offsets, top);
    hold((!focus && top >= limit - 3) || !rows[i] ? undefined : {row: rows[i], inset: top - offsets[i]});
  }}>
    <div ref={list} style={{paddingTop: offsets[first], paddingBottom: total - offsets[end]}}>
      {rows.slice(first, end).map(row => <LogLine key={row.entry.id} row={row} focused={row.entry.id === focus} onAttempt={onAttempt}/>)}
    </div>
    {!rows.length && <div className="bw-quiet">{empty || '没有匹配的记录'}</div>}
  </div>;
});
