import { useId, useRef } from 'react';
import { formatSpeed } from './format';
import { type Direction, type TrafficPoint, peakOf, sampleLabel } from './history';

export const colors = {download: 'var(--bw-accent)', upload: 'var(--bw-upload)'};
export const directions = ['download','upload'] as const;
export function Graph({ points, interval, selected, direction, select }: {
  points: TrafficPoint[]; interval: number; selected?: TrafficPoint; direction: Direction;
  select: (point: TrafficPoint | undefined) => void;
}) {
  const gradient = useId();
  const end = points.at(-1)?.time || 0;
  const start = end - 1000 * interval;
  const max = Math.max(1, ...points.map(p => Math.max(p.stats.downloadSpeed, p.stats.uploadSpeed)));
  const x = (p: TrafficPoint) => (p.time - start) / (interval * 1000) * 500;
  const y = (p: TrafficPoint, dir: Direction) => 100 - 94 * (dir === 'download' ? p.stats.downloadSpeed : p.stats.uploadSpeed) / max;
  const chunks: TrafficPoint[][] = [];
  for (const point of points) {
    if (point.stats.applicationStatus === 'unavailable' || point.stats.applicationStatus === 'disabled') continue;
    const last = chunks.at(-1);
    if (!last || point.time - last.at(-1)!.time > 3500) chunks.push([point]);
    else last.push(point);
  }
  const anchor = selected && points.includes(selected) ? selected : peakOf(points, direction);
  const drag = useRef<{ id: number; initial?: TrafficPoint; preview?: TrafficPoint } | null>(null);
  const finish = (plot: HTMLElement, commit: boolean) => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    if (plot.hasPointerCapture(state.id)) plot.releasePointerCapture(state.id);
    plot.removeAttribute('data-tracing');
    plot.style.removeProperty('--track-x');
    plot.style.removeProperty('--track-y');
    if (!commit && state.preview !== state.initial) select(state.initial);
  };
  const trace = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || event.pointerId !== state.id || !points.length) return;
    const plot = event.currentTarget;
    const rect = plot.getBoundingClientRect();
    const padding = event.pointerType === 'touch' ? 12 : 5;
    const inside = event.clientX >= rect.left - padding && event.clientX <= rect.right + padding &&
      event.clientY >= rect.top - padding && event.clientY <= rect.bottom + padding;
    plot.toggleAttribute('data-tracing', inside);
    let preview = state.initial;
    if (inside) {
      const at = start + (event.clientX - rect.left) / rect.width * interval * 1000;
      const next = points.findIndex(p => p.time >= at);
      const a = next < 0 ? points[points.length - 1] : points[Math.max(0, next - 1)];
      const b = next < 0 ? a : points[next];
      preview = at - a.time < b.time - at ? a : b;
      // Only interpolate the dot on a continuous line. Numbers and rankings
      // always come from a real sample, including at gaps in the history.
      const pair = a !== b && b.time - a.time <= 3500 && [a,b].every(p =>
        p.stats.applicationStatus !== 'unavailable' && p.stats.applicationStatus !== 'disabled');
      const t = pair ? (at - a.time) / (b.time - a.time) : Number(preview === b);
      plot.style.setProperty('--track-x', (x(a) * (1-t) + x(b) * t) / 5 + '%');
      plot.style.setProperty('--track-y', y(a,direction) * (1-t) + y(b,direction) * t + '%');
    } else {
      plot.style.removeProperty('--track-x');
      plot.style.removeProperty('--track-y');
    }
    if (preview !== state.preview) {
      state.preview = preview;
      select(preview);
    }
  };
  const index = selected ? points.indexOf(selected) : points.length - 1;
  return <div className="bw-chart">
    <div className="bw-chart-plot" role="slider" tabIndex={points.length ? 0 : -1}
      aria-label="回看流量，左右键选择时间，Esc 返回实时" aria-disabled={!points.length}
      aria-valuemin={0} aria-valuemax={Math.max(0, points.length - 1)} aria-valuenow={Math.max(0, index)}
      aria-valuetext={selected ? sampleLabel(selected.time) + '，下行 ' + formatSpeed(selected.stats.downloadSpeed) + '，上行 ' + formatSpeed(selected.stats.uploadSpeed) : '实时'}
      onKeyDown={e => {
        if (drag.current) {
          if (e.key === 'Escape') { e.preventDefault(); finish(e.currentTarget, false); }
          return;
        }
        if (!points.length) return;
        switch (e.key) {
          case 'Home': select(points[0]); break;
          case 'Escape': case 'End': select(undefined); break;
          case 'ArrowLeft': case 'ArrowDown': select(points[Math.max(0, index-1)]); break;
          case 'ArrowRight': case 'ArrowUp': select(points[index+1]); break;
          default: return;
        }
        e.preventDefault();
      }}
      onPointerDown={e => {
        if (!points.length || !e.isPrimary || e.button !== 0 || drag.current) return;
        drag.current = {id: e.pointerId, initial: selected, preview: selected};
        e.currentTarget.setPointerCapture(e.pointerId);
        trace(e);
      }}
      onPointerMove={trace}
      onPointerUp={e => {
        if (drag.current?.id !== e.pointerId) return;
        trace(e);
        finish(e.currentTarget, true);
      }}
      onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) finish(e.currentTarget, false); }}
      onPointerCancel={e => { if (drag.current?.id === e.pointerId) finish(e.currentTarget, false); }}
      onBlur={e => finish(e.currentTarget, false)}>
      <svg aria-hidden="true" viewBox="0 0 500 100" preserveAspectRatio="none">
        <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={colors[direction]} stopOpacity=".16"/><stop offset="1" stopColor={colors[direction]} stopOpacity=".01"/>
        </linearGradient></defs>
        {[0, 25, 50, 75, 100].map(v => <path key={v} d={`M0 ${v}H500`} stroke="var(--bw-line)" strokeDasharray="2 3"/>)}
        {chunks.map(chunk => <g key={chunk[0].time}>
          {directions.map(dir => {
            const line = 'M' + chunk.map(p => x(p).toFixed(2) + ' ' + y(p, dir).toFixed(2)).join('L');
            return <g key={dir}>
              {dir === direction && <path d={line + `V100 H${x(chunk[0])}Z`} fill={`url(#${gradient})`}/>}
              <path d={line} fill="none" stroke={colors[dir]} strokeWidth={dir === direction ? 2 : 1.6}
                strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
            </g>;
          })}
        </g>)}
      </svg>
      {anchor && <span className="bw-graph-marker" data-picked={!!selected} style={{
        left: 'var(--track-x, ' + (x(anchor) / 5) + '%)', color: colors[direction],
      }}><i style={{ top: 'var(--track-y, ' + y(anchor, direction) + '%)' }}/></span>}
    </div>
    <div aria-hidden="true" className="bw-labels">{[1,.75,.5,.25,0].map(n =>
      <span key={n}>{n ? (interval*n) + ' 秒前' : '现在'}</span>)}</div>
  </div>;
}
