import { type RefObject, useLayoutEffect, useRef } from 'react';

export const reduceMotion = () => typeof document !== 'undefined' && (
  document.documentElement.hasAttribute('data-reduce-motion') ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
);

/** Measure the selected item only when the selection or its size changes.
 * No cloned text and no stale timers when the user clicks through a row. */
export function useSelectionMotion(selected: string | number | boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    const active = root?.querySelector<HTMLElement>(':scope > [aria-pressed=true],:scope > [aria-selected=true],:scope > [aria-current=page]');
    if (!root || !active) {
      root?.removeAttribute('data-placed');
      return;
    }
    const measure = () => {
      const {offsetLeft:left, offsetTop:top, offsetWidth:width, offsetHeight:height} = active;
      const previous = parseFloat(root.style.getPropertyValue('--item-x'));
      if (Number.isFinite(previous) && previous !== left) {
        root.dataset.slide = left > previous ? 'right' : 'left';
      }
      root.style.setProperty('--item-x', left + 'px');
      root.style.setProperty('--item-y', top + 'px');
      root.style.setProperty('--item-width', width + 'px');
      root.style.setProperty('--item-height', height + 'px');
      root.toggleAttribute('data-placed', !!width && !!height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const child of root.children) observer.observe(child);
    return () => observer.disconnect();
  }, [selected]);
  return ref;
}

const ease = 'cubic-bezier(.2,.8,.24,1)';
type Position = { x: number; y: number };

/** Track keyed nodes in layout coordinates, independent of the scroll offset.
 * A ranking can scroll in its own container or in a parent (the dialog table). */
export function useListMotion<T extends HTMLElement>(
  key: string,
  scope: 'all' | 'viewport' = 'all',
  scrollRef?: RefObject<HTMLElement | null>,
) {
  const ref = useRef<T>(null);
  const last = useRef(new Map<HTMLElement, Position>());
  const moving = useRef(new Map<HTMLElement, Animation>());
  useLayoutEffect(() => {
    const container = ref.current;
    const scroller = scrollRef?.current ?? container;
    const stop = (row: HTMLElement) => {
      moving.current.get(row)?.cancel();
      moving.current.delete(row);
      row.removeAttribute('data-rank-motion');
    };
    for (const row of moving.current.keys()) {
      if (!container || row.parentNode !== container) stop(row);
    }
    if (!container || !scroller) { last.current.clear(); return; }

    const viewport = scope === 'viewport';
    const animate = !reduceMotion() && last.current.size > 0;
    const top = viewport ? scroller.scrollTop : 0;
    const height = viewport ? scroller.clientHeight : Infinity;
    const visible = (y: number, h: number) => y < top + height && y + h > top;
    const positions = new Map<HTMLElement, Position>();
    const moves: {row: HTMLElement; start: number; end: number; x: number; entering: boolean}[] = [];

    // Batch all layout reads before changing styles. Offscreen rows only need
    // a slot for next time, even if a large list just reversed completely.
    if (viewport || container.childElementCount <= 300) {
      for (const row of Array.from(container.children) as HTMLElement[]) {
        if (viewport && !row.matches('button,li,tr')) continue;
        const pos = {x: row.offsetLeft, y: row.offsetTop};
        positions.set(row, pos);
        if (!animate) continue;
        const old = last.current.get(row);
        const interrupted = moving.current.has(row);
        if (!interrupted && old && old.x === pos.x && old.y === pos.y) continue;
        const transform = (interrupted || row.hasAttribute('data-preview')) && getComputedStyle(row).transform;
        const current = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform) : undefined;
        const x = (old?.x ?? pos.x) - pos.x + (current?.m41 ?? 0);
        const y = (old?.y ?? pos.y) - pos.y + (current?.m42 ?? 0);
        if (old && !x && !y) continue;
        let start = y, end = 0;
        if (viewport) {
          const h = row.offsetHeight;
          const arrives = visible(pos.y, h);
          if (!arrives && !visible(pos.y + y, h)) continue;
          // Bound the visible travel even for a jump of hundreds of ranks.
          const travel = Math.sign(y) * Math.min(Math.abs(y), height + h);
          if (arrives) start = travel;
          else end = y - travel;
        }
        moves.push({row, start, end, x, entering: !old});
      }
    }
    last.current = positions;
    for (const row of moving.current.keys()) stop(row);
    for (const {row, start, end, x, entering} of moves) {
      if (viewport && !entering) row.dataset.rankMotion = start > end ? 'up' : 'down';
      const animation = row.animate(entering
        ? [{opacity:0,transform:'translateY(-6px)'},{opacity:1,transform:'translateY(0)'}]
        : [{ transform: `translate3d(${x}px,${start}px,0)` }, { transform: `translate3d(0,${end}px,0)` }],
        {duration: entering ? 185 : viewport ? 320 : 240, easing: ease});
      moving.current.set(row, animation);
      animation.onfinish = () => {
        if (moving.current.get(row) !== animation) return;
        moving.current.delete(row);
        row.removeAttribute('data-rank-motion');
      };
    }
  }, [key, scope, scrollRef]);
  return ref;
}
