import { useLayoutEffect, useRef } from 'react';
import { reduceMotion } from './motion';

/** One continuous track for all groups. Only the transform changes when
 * switching pages. The compositor retargets rapid clicks from the live frame. */
export function useMenuMarker(currentTab: string) {
  const root = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const list = root.current;
    const item = list?.querySelector<HTMLButtonElement>('[aria-current=page]');
    const bar = marker.current;
    const nav = list?.parentElement;
    if (!list || !item || !bar || !nav) return;
    let previousY = NaN;
    const measure = (animate: boolean) => {
      const box = item.getBoundingClientRect();
      const track = list.getBoundingClientRect();
      const y = box.top - track.top;
      if (!box.height || (previousY === y && bar.style.height === box.height + 'px')) return;
      previousY = y;
      const view = nav.getBoundingClientRect();
      const smooth = animate && !!bar.style.transform && !reduceMotion();
      const distance = Math.abs(box.top - bar.getBoundingClientRect().top);
      bar.style.setProperty('--travel', (smooth ? Math.min(395, 222 + distance * .42) : 0) + 'ms');
      bar.style.height = box.height + 'px';
      bar.style.transform = 'translate3d(0,' + y + 'px,0)';
      const delta = box.top < view.top ? box.top - view.top - 6
        : box.bottom > view.bottom ? box.bottom - view.bottom + 6 : 0;
      if (delta) nav.scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'instant' });
    };
    measure(true);
    // Writing the marker height synchronously invalidates the lens's own
    // observer during the same delivery. Coalesce resize writes per frame.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure(false); });
    });
    for (const element of [list, item, nav, ...list.querySelectorAll('section')]) observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [currentTab]);
  return { root, marker };
}
