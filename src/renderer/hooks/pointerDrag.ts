import { useLayoutEffect, useRef, type PointerEvent as Press } from 'react';

// Do not listen for blur in the capture phase. Moving focus from the
// previous field to the handle itself is a normal part of the first press.
export function onDragInterrupt(signal: AbortSignal, cancel: () => void) {
  window.addEventListener('blur', cancel, {signal});
  window.addEventListener('pagehide', cancel, {signal});
  window.addEventListener('resize', cancel, {signal});
}

/** Immediate capture for plots, range inputs and the window title bar.
 * Tracks with clickable children delay capture until the drag threshold. */
export function usePointerDrag() {
  const active = useRef<{id: number; end: (commit: boolean) => void} | null>(null);
  useLayoutEffect(() => () => active.current?.end(false), []);
  function begin(e: Press<HTMLElement>, done: (commit: boolean) => void) {
    if (active.current || !e.isPrimary || e.button !== 0) return false;
    const {currentTarget: element, pointerId: id} = e;
    try { element.setPointerCapture(id); } catch { return false; }
    const events = new AbortController();
    const {signal} = events;
    const end = (commit: boolean) => {
      if (signal.aborted) return;
      active.current = null;
      events.abort();
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
      done(commit);
    };
    active.current = {id, end};
    const cancel = () => end(false);
    const lost = (event: PointerEvent) => { if (event.pointerId === id) cancel(); };
    element.addEventListener('lostpointercapture', lost, {signal});
    element.addEventListener('pointercancel', lost, {signal});
    onDragInterrupt(signal, cancel);
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }, {signal, capture:true});
    return true;
  }
  return {
    begin,
    held: () => !!active.current,
    cancel: () => active.current?.end(false),
    release: (e: Press<HTMLElement>) => {
      if (active.current?.id === e.pointerId) active.current.end(true);
    },
  };
}
