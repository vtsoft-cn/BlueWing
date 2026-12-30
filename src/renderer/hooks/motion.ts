import { type RefObject, useLayoutEffect, useRef } from 'react';

export const reduceMotion = () => typeof document !== 'undefined' && (
  document.documentElement.hasAttribute('data-reduce-motion') ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
);

/** Only interpolate nearby scrolls. A jump between distant results should
 * not force the user to watch every intervening card pass by. */
export function revealItem(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  const close = rect.bottom > -innerHeight && rect.top < 2 * innerHeight;
  el.scrollIntoView({block:'nearest', inline:'nearest', behavior: close && !reduceMotion() ? 'smooth' : 'instant'});
}

/** The glass and its foreground use the same two edges, even between
 * choices. Measure the local origins here, never during pointer moves. */
export function useSelectionMotion<T extends HTMLElement = HTMLDivElement>(selected: string | number | boolean) {
  const ref = useRef<T>(null);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    const active = root?.querySelector<HTMLElement>(':scope > [aria-pressed=true],:scope > [aria-selected=true],:scope > [aria-current=page]');
    if (!root || !active) {
      previous.current = null;
      root?.removeAttribute('data-placed');
      root?.removeAttribute('data-slide');
      return;
    }
    const horizontal = root.matches('.bw-section-tabs,.bw-segment,.bw-filter-strip,.bw-sliding[role=tablist]');
    let changing = previous.current !== active && previous.current?.parentElement === root;
    previous.current = active;
    const measure = () => {
      const {offsetLeft:left, offsetTop:top, offsetWidth:width, offsetHeight:height} = active;
      if (horizontal && !root.classList.contains('bw-policy')) {
        const slots = Array.from(root.querySelectorAll<HTMLElement>(':scope > button'), button => {
          const icon = button.querySelector<SVGSVGElement>(':scope > svg')?.getBoundingClientRect();
          return {button, x:button.offsetLeft, icon, offset:icon ? icon.left - button.getBoundingClientRect().left : 0};
        });
        for (const {button, x, icon, offset} of slots) {
          button.style.setProperty('--slot-x', x + 'px');
          if (icon?.width) {
            button.style.setProperty('--icon-x', offset + 'px');
            button.style.setProperty('--icon-w', icon.width + 'px');
          }
        }
      }
      const oldX = parseFloat(root.style.getPropertyValue('--item-x'));
      if (changing && Number.isFinite(oldX) && oldX !== left) {
        root.dataset.slide = left > oldX ? 'right' : 'left';
      } else if (oldX !== left || root.style.getPropertyValue('--item-width') !== width + 'px') {
        // Resize, rotation or a changing count must not chase a stationary label.
        root.removeAttribute('data-slide');
      }
      changing = false;
      root.style.setProperty('--item-x', left + 'px');
      root.style.setProperty('--item-y', top + 'px');
      root.style.setProperty('--item-width', width + 'px');
      root.style.setProperty('--item-height', height + 'px');
      root.toggleAttribute('data-placed', !!width && !!height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const child of root.children) if (!horizontal || child.tagName === 'BUTTON') observer.observe(child);
    return () => observer.disconnect();
  }, [selected]);
  return ref;
}

export const listEase = 'cubic-bezier(.2,.78,.22,1)';
const rowAnimation = 'bw-list-motion';
const originInView = new WeakMap<HTMLElement, number>();

/** A menu or keyboard move may also scroll the list. Bring the final slot
 * into view before layout, but start the animation at the original screen
 * position even if the two rows are many screens apart. */
export function moveRowInView(row: HTMLElement, target: HTMLElement, commit: () => void) {
  const list = row.parentElement!;
  const y = target.offsetTop + (target.offsetTop > row.offsetTop ? target.offsetHeight - row.offsetHeight : 0);
  const top = Math.max(y + row.offsetHeight - list.clientHeight, Math.min(list.scrollTop, y));
  if (top === list.scrollTop) return commit();
  const before = row.getBoundingClientRect().top;
  list.scrollTop = top;
  originInView.set(row, before - list.getBoundingClientRect().top - list.clientTop);
  try { commit(); } finally { originInView.delete(row); }
}

/** Hand an interrupted list transition over to direct manipulation without
 * snapping to the row's layout slot. Return the offset still on screen. */
export function takeRowMotion(row: HTMLElement) {
  const active = row.getAnimations().filter(a => a.id === rowAnimation);
  if (!active.length) return 0;
  const transform = getComputedStyle(row).transform;
  active.forEach(a => a.cancel());
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
}

export function returnRow(row: HTMLElement) {
  const transform = getComputedStyle(row).transform;
  if (transform === 'none' || new DOMMatrixReadOnly(transform).isIdentity) return;
  const animation = row.animate([{transform}, {transform:'none'}],
    {id:rowAnimation, duration:200, easing:listEase});
  row.dataset.rankMotion = 'return';
  const done = () => {
    if (row.dataset.rankMotion === 'return' && !row.getAnimations().some(a => a.id === rowAnimation))
      delete row.dataset.rankMotion;
  };
  animation.onfinish = done;
  animation.oncancel = done;
}
type Position = { x: number; y: number };

/** Track keyed nodes in layout coordinates, independent of the scroll offset.
 * A ranking can scroll in its own container or in a parent (the dialog table). */
export function useListMotion<T extends HTMLElement>(
  key: string,
  scope: 'all' | 'viewport' | 'grid' = 'all',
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
    // A card grid scrolls with the page. Skip off-screen rows just like the
    // ranking list, even if a filter replaces an entire page of cards.
    const grid = scope === 'grid';
    const top = viewport ? scroller.scrollTop : grid && animate ? -container.getBoundingClientRect().top : 0;
    const height = viewport ? scroller.clientHeight : grid ? window.innerHeight : Infinity;
    const visible = (y: number, h: number) => y < top + height && y + h > top;
    const positions = new Map<HTMLElement, Position>();
    const moves: {row: HTMLElement; start: number; end: number; x: number; entering: boolean}[] = [];

    // Batch all layout reads before changing styles. Offscreen rows only need
    // a slot for next time, even if a large list just reversed completely.
    if (viewport || container.childElementCount <= 300) {
      for (const row of Array.from(container.children) as HTMLElement[]) {
        if (viewport && !row.matches('button,li,tr,[role="button"]')) continue;
        const pos = {x: row.offsetLeft, y: row.offsetTop};
        positions.set(row, pos);
        if (!animate) continue;
        const old = last.current.get(row);
        const interrupted = moving.current.has(row);
        if (!interrupted && old && old.x === pos.x && old.y === pos.y && !row.hasAttribute('data-preview')) continue;
        const transform = (interrupted || row.hasAttribute('data-preview')) && getComputedStyle(row).transform;
        const current = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform) : undefined;
        const x = (old?.x ?? pos.x) - pos.x + (current?.m41 ?? 0);
        const screenY = viewport ? originInView.get(row) : undefined;
        const y = screenY === undefined
          ? (old?.y ?? pos.y) - pos.y + (current?.m42 ?? 0)
          : screenY + top - pos.y;
        if (old && !x && !y) continue;
        let start = y, end = 0;
        if (grid) {
          const h = row.offsetHeight;
          if (!visible(pos.y, h) && !visible(pos.y+y, h)) continue;
          // Distant results enter from the nearest edge. They should not
          // streak through rows that did not move during the filter.
          if (Math.abs(y)>height) {
            if (!visible(pos.y,h)) continue;
            start = Math.sign(y)*Math.min(h,64);
          }
        }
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
        {id:rowAnimation, duration: entering ? 185 : viewport ? 320 : 240, easing: listEase});
      moving.current.set(row, animation);
      animation.oncancel = animation.onfinish = () => {
        if (moving.current.get(row) !== animation) return;
        moving.current.delete(row);
        row.removeAttribute('data-rank-motion');
      };
    }
  }, [key, scope, scrollRef]);
  return ref;
}
