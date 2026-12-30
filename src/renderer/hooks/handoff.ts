import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { reduceMotion } from './motion';
import { hasVisibleDialog } from './visibleDialog';
import { greetScene } from '../appearance/wingCue';
import './handoff.css';

type Departure = { tab: keyof typeof landing; rect: DOMRect; time: number; artwork?: string };

const group = '.bw-node-origins .bw-filter-strip > button[aria-pressed=true]';
const landing = {
  nodes: group,
  subscriptions: '[data-source-focus] button.bw-source-nodes',
  paths: '.bw-usage-title > .bw-appmark',
  dashboard: '.bw-dashboard .bw-gateway-main',
};

function enabled() {
  return !document.hidden && !reduceMotion() && document.documentElement.dataset.effect !== 'none' &&
    !matchMedia('(forced-colors: active)').matches && !hasVisibleDialog();
}

function tempo(el: Element) {
  return Math.max(.75, Math.min(1.2, Number(getComputedStyle(el).getPropertyValue('--bw-icon-speed')) || 1));
}

// A hidden group (including one outside the horizontal strip) is not a landing pad.
function measure(el: Element | null) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return;
  return r;
}

// Move the incoming mark itself. The title, selection and metrics remain live.
function carryMark(mark: HTMLElement, from: DOMRect, to: DOMRect) {
  const x = from.left - to.left + (from.width - to.width) / 2;
  const y = from.top - to.top + (from.height - to.height) / 2;
  const scale = from.width / to.width;
  const title = mark.parentElement!;
  const list = mark.closest('main')?.querySelector('.bw-app-list')?.getBoundingClientRect();
  const stacked = list && list.bottom < to.top;
  // The route bends in the empty space between panels on narrow screens,
  // or between the heading and the first metric on wide screens.
  const metric = title.parentElement?.querySelector('.bw-usage-metrics span')?.getBoundingClientRect();
  const edge = title.getBoundingClientRect();
  const gutter = stacked ? (list.bottom + edge.top) / 2 : (edge.bottom + (metric?.top ?? edge.bottom + 40)) / 2;
  const bend = gutter - to.top - to.height / 2;
  const smooth = (t: number, a: number, b: number) => {
    const s = Math.min(1, Math.max(0, (t - a) / (b - a)));
    return s * s * (3 - 2 * s);
  };
  const frames = Array.from({length: 31}, (_, i) => {
    const t = i / 30;
    const dx = x * (1 - smooth(t, stacked ? .09 : .38, .86));
    const approach = Math.max(0, 1 - t / (stacked ? .35 : .6));
    const dy = (y - bend) * approach ** 2 + bend * (1 - smooth(t, .79, 1));
    return { pointerEvents: 'none', transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + (scale + t * (1 - scale)) + ')' };
  });
  return mark.animate(frames, {
    id: 'bw-handoff-app', duration: 395 * tempo(mark), easing: 'cubic-bezier(.25,.14,.38,1)',
  });
}

// Stretch the existing selection surface. Its label stays legible and clickable
// throughout, and there is never a second copy of the selection on screen.
function carryGroup(from: DOMRect, to: DOMRect, target: HTMLElement, entering: boolean) {
  const host = entering ? target.parentElement! : target;
  const duration = 340 * tempo(target);
  // Don't change overflow or scroll position on a strip with hidden groups.
  const clipped = entering && host.scrollWidth > host.clientWidth;
  if (entering && !clipped) host.setAttribute('data-arriving', '');
  // Returning to a grid: unfold from the nearer edge inside the destination
  // card instead of sliding a second highlight across its neighbours.
  const dx = entering ? from.x - to.x : Math.max(0, Math.min(from.x - to.x, to.width - from.width));
  const dy = entering ? from.y - to.y : (to.height - from.height) / 2;
  const start = {
    translate: clipped ? '0px 0px' : dx + 'px ' + dy + 'px',
    width: (clipped ? to.width : from.width) + 'px', height: (clipped ? to.height : from.height) + 'px',
  };
  const end = { translate: '0px 0px', width: to.width + 'px', height: to.height + 'px' };
  const tint = 'color-mix(in srgb, var(--bw-accent) 23%, transparent)';
  const ease = 'cubic-bezier(.22,.62,.25,1)';
  const frames: Keyframe[] = [{ ...start, backgroundColor: tint, easing: ease }];
  if (entering) {
    // Seat the leading edge under the label first, then draw in the tail.
    if (!clipped) {
      const tail = Math.max(0, Math.min(from.width / 2, (from.right - to.right) / 2));
      frames.push({ ...end, width: (to.width + tail) + 'px', backgroundColor: tint, offset: .34, easing: ease });
    }
    frames.push({ ...end, backgroundColor: tint, offset: .72 });
  }
  frames.push({ ...end, backgroundColor: entering ? 'var(--bw-accent)' : 'var(--bw-tint)' });
  const motion = host.animate(frames, { id: 'bw-handoff-source', duration, pseudoElement: '::before' });
  const label = entering ? target.animate([{color:'var(--bw-accent)'}, {color:'var(--bw-accent)'}],
    {id:'bw-handoff-label', duration: duration * .84}) : undefined;
  return { motion, cleanup: () => { label?.cancel(); host.removeAttribute('data-arriving'); } };
}

// The scene always covers the whole card. Start slightly closer, keeping
// the painted earpiece, wheel or cabin aligned to the fixed power control.
function openScene(target: HTMLElement, start: Departure, to: DOMRect) {
  const art = target.querySelector<HTMLElement>('.bw-scene');
  const button = target.querySelector('.bw-control-point[data-live] .bw-power');
  if (!art || !button || !start.artwork || art.dataset.art !== start.artwork) return;
  const box = button.getBoundingClientRect();
  const anchor = (box.left + box.width / 2 - to.left) + 'px ' + (box.top + box.height / 2 - to.top) + 'px';
  const speed = tempo(art);
  // A preview is already visible. Skip the usual initial fade on this path.
  for (const animation of art.getAnimations()) {
    if (animation instanceof CSSTransition && animation.transitionProperty === 'opacity') animation.finish();
  }
  greetScene(710 * speed);
  return { motion: art.animate([
    { transformOrigin: anchor, scale: '1.035' },
    { transformOrigin: anchor, scale: '1' },
  ], { id: 'bw-handoff-art', duration: 460 * speed, easing: 'cubic-bezier(.22,.55,.25,1)' }) };
}

function arrive(start: Departure, target: HTMLElement, end: DOMRect): { motion: Animation; cleanup?: () => void } | undefined {
  switch (start.tab) {
    case 'dashboard': return openScene(target, start, end);
    case 'paths': return { motion: carryMark(target, start.rect, end) };
    default: return carryGroup(start.rect, end, target, start.tab === 'nodes');
  }
}

/** A page change may suspend. Keep only the start geometry until the real target commits. */
export function usePageHandoff(scroller: RefObject<HTMLElement | null>, tab: string) {
  const pending = useRef<Departure | null>(null);
  useLayoutEffect(() => {
    const start = pending.current;
    pending.current = null;
    const main = scroller.current;
    if (!start || !main || start.tab !== tab || performance.now() - start.time > 900 || !enabled()) return;
    const target = main.querySelector<HTMLElement>(landing[start.tab]);
    const end = measure(target);
    if (!end || !target) return;
    // A distant jump (large window, scrolled grid) should not sweep through unrelated rows.
    if (Math.abs(start.rect.top - end.top) > (tab === 'paths' ? 620 : 180) ||
        Math.abs(start.rect.left - end.left) > 780) return;

    const cue = arrive(start, target, end);
    if (!cue) return;
    const controller = new AbortController();
    const options = { signal: controller.signal, passive: true };
    const clear = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      cue.motion.cancel();
      cue.cleanup?.();
    };
    cue.motion.finished.then(clear, clear);
    for (const type of ['pointerdown', 'keydown', 'wheel', 'resize', 'blur']) window.addEventListener(type, clear, options);
    main.addEventListener('scroll', clear, options);
    document.addEventListener('visibilitychange', clear, options);
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', clear, options);
    matchMedia('(forced-colors: active)').addEventListener('change', clear, options);
    return clear;
  }, [tab, scroller]);

  return (event: MouseEvent<HTMLElement>) => {
    pending.current = null;
    if (event.defaultPrevented || event.currentTarget.dataset.page !== tab || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>('button[data-handoff]:enabled');
    const next = button?.dataset.handoff;
    if (!button || !next || !Object.hasOwn(landing, next) || !enabled()) return;
    const source = next === 'paths' ? button.querySelector('.bw-appmark')
      : next === 'subscriptions' ? event.currentTarget.querySelector(group) : button;
    const rect = measure(source);
    const artwork = next === 'dashboard' ? button.querySelector<HTMLElement>('.bw-scene')?.dataset.art : undefined;
    if (rect) pending.current = { tab: next as Departure['tab'], rect, artwork, time: performance.now() };
  };
}

// The IPC notification can unmount a card before the save promise resolves
// (removing it while "only favorites" is on). Keep the original toolbar.
export function favoriteFeedback(button: HTMLButtonElement, adding: boolean) {
  const filter = button.closest('.bw-nodes')?.querySelector<HTMLButtonElement>('.bw-only-stars');
  const count = filter?.querySelector('span');
  const before = count?.textContent;
  const play = () => {
    if (!filter?.isConnected || !count || !before || !enabled()) return;
    if (Number(count.textContent) - Number(before) !== (adding ? 1 : -1)) return;
    const speed = tempo(filter);
    const beat = (el: Element | null, name: string, frames: Keyframe[], delay = 0, pseudoElement?: string) => {
      if (!el?.isConnected) return;
      const id = 'bw-favorite-' + name;
      el.getAnimations({subtree: !!pseudoElement}).forEach(a => { if (a.id === id) a.cancel(); });
      return el.animate(frames, { id, delay: delay * speed, duration: 320 * speed, pseudoElement,
        easing: 'cubic-bezier(.22,.68,.32,1)', fill: 'backwards' });
    };
    beat(button.querySelector('svg'), 'star', adding ? [
      { transform: 'scale(.68) rotate(-25deg)' }, { transform: 'scale(1.28) rotate(5deg)', offset: .48 },
      { transform: 'none' },
    ] : [
      { transform: 'scale(1)' }, { transform: 'scale(.68) rotate(15deg)', offset: .4 }, { transform: 'none' },
    ]);
    if (adding) beat(button, 'rays', [
      { scale: '.48', opacity: 0 }, { scale: '.82', opacity: 1, offset: .48 }, { scale: '1.08', opacity: 0 },
    ], 0, '::after');
    beat(filter.querySelector('svg'), 'catch', [
      { scale: '1' }, { scale: adding ? '1.22' : '.8', color: 'var(--bw-accent)' }, { scale: '1' },
    ], 65);
    count.dataset.previous = before;
    count.toggleAttribute('data-decrease', !adding);
    const roll = beat(count, 'count', [{translate: adding ? '0 100%' : '0 -100%'}, {translate: '0 0'}], 48);
    const reset = () => {
      if (count.dataset.previous === before) {
        delete count.dataset.previous;
        count.removeAttribute('data-decrease');
      }
    };
    roll?.finished.then(reset, reset);
  };
  return () => {
    if (!count?.isConnected || !enabled()) return;
    if (count.textContent !== before) return play();
    // The reply and React's commit of nodes:changed can arrive in either
    // order. Watch just this number until its first change, never the list.
    const observer = new MutationObserver(() => {
      observer.disconnect();
      window.clearTimeout(expiry);
      play();
    });
    const expiry = window.setTimeout(() => observer.disconnect(), 500);
    observer.observe(count, { childList: true, characterData: true, subtree: true });
  };
}
