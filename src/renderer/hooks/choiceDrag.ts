import { reduceMotion } from './motion';
import { prepareControlLens } from '../appearance/NavigationLens';
import { onDragInterrupt } from './pointerDrag';

// Capture on the surrounding track only after an intentional drag. Ordinary
// clicks and keyboard activation stay native. The pressed button never gets
// a second click from the browser when the pointer is released elsewhere.
type Drag = {
  track: HTMLElement;
  vertical?: boolean;
  follow?: boolean;
  preview: (event: PointerEvent) => void;
  finish: (commit: boolean, nativeClick?: boolean) => void;
};

const selected = '[aria-current=page],[aria-selected=true],[aria-pressed=true]';
const disabled = ':disabled,[aria-disabled=true]';
const settling = new WeakMap<HTMLElement, () => void>();

// A click can run layout reads before React updates aria-* and measures the
// new selection. Keep the *same* marker in the drag layer across that commit.
// Only the last few pixels need easing. No trip back to the old selection.
function settle(element: HTMLElement, distance: number, paint: (t: number) => void,
                state: () => 'pending' | 'selected' | 'replaced', clear: () => void) {
  const duration = reduceMotion() || distance < .5 ? 0 : Math.min(200, 88 + distance * 1.5);
  const start = performance.now();
  let frame: number;
  let landed = false, acknowledged = false;
  const end = () => {
    cancelAnimationFrame(frame);
    settling.delete(element);
    clear();
  };
  const tick = (now: number) => {
    const selection = state();
    if (!element.isConnected || selection === 'replaced' || (acknowledged && selection !== 'selected')) {
      // A new keyboard selection, navigation or rollback wins immediately.
      end();
      return;
    }
    acknowledged = selection === 'selected';
    const elapsed = Math.max(0, now - start);
    if (!landed) {
      const t = duration ? Math.min(1, elapsed / duration) : 1;
      paint(1 - (1-t) ** 3);
      landed = t === 1;
    } else if (acknowledged || (elapsed > 800 && element.ariaBusy !== 'true')) {
      // The final coordinates have painted once. Hand over without
      // starting the normal click transition from the penultimate frame.
      end();
      return;
    }
    frame = requestAnimationFrame(tick);
  };
  settling.set(element, end);
  frame = requestAnimationFrame(tick);
}

function choice(track: HTMLElement, origin: HTMLElement, vertical: boolean, down: PointerEvent): Drag | undefined {
  // The press anchors the preview, but cancellation always goes back to
  // the actual selection. An inactive row never needs a preparatory click.
  const box = track.getBoundingClientRect();
  const offset = vertical ? box.top + track.clientTop - track.scrollTop : box.left + track.clientLeft - track.scrollLeft;
  const sidebar = track.matches('.bw-nav-list');
  const selector = track.matches('.vpn-profile-items') ? ':scope > .vpn-profile-item'
    : sidebar ? 'button[data-nav]' : ':scope > button';
  // Match useSelectionMotion's layout pixels for these strips. Mixing
  // fractional bounds with offsetWidth can start a second slide on release.
  const measured = !vertical && track.matches('.bw-sliding,.bw-section-tabs');
  const choices = Array.from(track.querySelectorAll<HTMLElement>(selector)).map(button => {
    if (measured) {
      const size = button.offsetWidth;
      return {button, size, center:offset + button.offsetLeft + size / 2, top:button.offsetTop};
    }
    const rect = button.getBoundingClientRect();
    const size = vertical ? rect.height : rect.width;
    return {button, size, center:(vertical ? rect.top : rect.left) + size / 2, top:rect.top};
  }).filter(item => item.size > 0).sort((a,b) => a.center - b.center);
  const from = choices.find(c => c.button === origin);
  if (!from || choices.length < 2 || (!vertical && choices.some(o => Math.abs(o.top - from.top) > 3))) return;
  const initial = choices.find(c => c.button.matches(selected));
  let lens = !vertical && track.matches('.bw-section-tabs,.bw-segment:not(.dock-track),.bw-filter-strip')
    ? prepareControlLens(track, origin) : undefined;

  // Once grabbed, navigation uses a single axis even outside the rail.
  // A mouse can leave the sidebar horizontally before moving down, just
  // as a thumb can arc above the floating dock on a phone.
  const follow = sidebar || (down.pointerType === 'touch' && track.hasAttribute('data-follow-touch'));
  const press = vertical ? down.clientY : down.clientX;
  // A second gesture may pick up a marker that is still settling.
  const pending = offset + parseFloat(track.style.getPropertyValue('--scrub-start')) +
    parseFloat(track.style.getPropertyValue('--scrub-span')) / 2;
  const pivot = from === initial && Math.abs(press - pending) <= from.size / 2 ? pending : from.center;
  const grip = (press - pivot) / from.size;
  const anchor = (item: typeof choices[number]) => item.center + grip * item.size;
  let last: typeof from | undefined;
  let center = from.center, size = from.size;
  const paint = (mid: number, span: number) => {
    lens?.(span);
    track.style.setProperty('--scrub-start', mid - span / 2 - offset + 'px');
    track.style.setProperty('--scrub-span', span + 'px');
  };
  return {
    track, vertical, follow,
    preview(event) {
      const {clientX:x, clientY:y} = event;
      const pad = event.pointerType === 'touch' ? 8 : 4;
      const inside = x >= box.left - pad && x <= box.right + pad && y >= box.top - pad && y <= box.bottom + pad;
      // Retain the grab offset. Pressing the edge of a wide pill must not
      // teleport its centre to the mouse as soon as the drag starts.
      const pos = vertical ? y : x;
      const upper = choices.findIndex(c => anchor(c) >= pos);
      const b = upper < 0 ? choices.at(-1)! : choices[upper];
      const a = upper > 0 ? choices[upper - 1] : b;
      const t = a === b ? 0 : (pos - anchor(a)) / (anchor(b) - anchor(a));
      size = a.size + (b.size - a.size) * t;
      center = a.center + (b.center - a.center) * t;
      // Keep the grab offset for the glass, but project the mouse itself
      // onto the sidebar rows, including a grab at the very edge of a row.
      const target = sidebar ? choices.reduce((near, c) =>
        Math.abs(pos - c.center) < Math.abs(pos - near.center) ? c : near) : t < .5 ? a : b;
      // The empty space above Settings and section headings are not targets.
      const inRow = !vertical || Math.abs(pos - target.center) <= target.size / 2 + pad;
      const next = (follow || inside) && inRow && !target.button.matches(disabled) ? target : undefined;
      if (last !== next) {
        last?.button.removeAttribute('data-aim');
        last = next;
        last?.button.setAttribute('data-aim', '');
      }
      if (event === down) {
        track.dataset.scrub = 'press';
        if (lens) track.setAttribute('data-lens','');
      }
      else if (track.dataset.scrub !== '') track.dataset.scrub = '';
      paint(center, size);
    },
    finish(commit, nativeClick) {
      // A new press can reuse the filter while this marker is settling.
      if (lens) { track.removeAttribute('data-lens'); lens = undefined; }
      const to = commit && last && track.contains(last.button) && !last.button.matches(disabled) ? last : initial;
      const clear = () => {
        last?.button.removeAttribute('data-aim');
        track.removeAttribute('data-scrub');
        track.style.removeProperty('--scrub-start');
        track.style.removeProperty('--scrub-span');
      };
      if (!to || !track.contains(to.button) || (initial && !initial.button.matches(selected))) {
        clear();
        return;
      }
      const button = to.button;
      const state = () => {
        if (button.matches(selected)) return 'selected';
        return (!initial || initial.button.matches(selected)) && track.contains(button) ? 'pending' : 'replaced';
      };
      if (nativeClick) {
        // pointerup precedes click. Navigation can commit several frames
        // later (lazy pages, transitions, saving preferences). Keep the
        // in-flight edges aimed at the pressed button until aria catches up.
        if (!commit || to === initial) { clear(); return; }
        track.dataset.scrub = 'release';
        settle(track, 0, () => {}, state, clear);
        return;
      }
      // Do not release the temporary styles before focus/click: both can
      // force a paint of the stale position.
      track.dataset.scrub = 'landing';
      if (to !== last) last?.button.removeAttribute('data-aim');
      settle(track, Math.abs(to.center - center),
        t => paint(center + (to.center - center)*t, size + (to.size - size)*t),
        state, clear);
      if ((to === initial || button.matches(selected)) && !(commit && last && track.ariaBusy === 'true')) return;
      if ((!follow || sidebar) && !button.matches('[role=option]')) button.focus({preventScroll:true});
      button.click();
    },
  };
}

function toggle(button: HTMLButtonElement, thumb: HTMLElement, down: PointerEvent): Drag {
  const box = thumb.getBoundingClientRect();
  const checked = button.ariaChecked === 'true';
  const travel = thumb.offsetWidth - thumb.offsetHeight;
  const scale = thumb.offsetWidth / box.width;
  // Translation is independent of the visual lift, including when a
  // second press interrupts an in-progress click or landing.
  const start = parseFloat(getComputedStyle(thumb, '::after').translate) || 0;
  let x = start;
  const paint = (left: number) => thumb.style.setProperty('--thumb-x', left + 'px');
  const clear = () => {
    thumb.removeAttribute('data-checked');
    thumb.style.removeProperty('--thumb-x');
  };
  return {
    track: button.parentElement!,
    preview(event) {
      if (event === down) thumb.setAttribute('data-held', '');
      const dy = Math.abs(event.clientY - down.clientY);
      x = dy > box.height ? start : Math.max(0, Math.min(travel, start + (event.clientX - down.clientX)*scale));
      thumb.setAttribute('data-checked', String(event === down ? checked : x > travel / 2));
      paint(x);
    },
    finish(commit, nativeClick) {
      thumb.removeAttribute('data-held');
      if (nativeClick) { clear(); return; }
      const current = button.ariaChecked === 'true';
      const next = commit && current === checked && button.isConnected && !button.disabled ? x > travel / 2 : current;
      const target = next ? travel : 0;
      thumb.setAttribute('data-checked', String(next));
      settle(thumb, Math.abs(target - x), t => paint(x + (target - x)*t),
        () => (button.ariaChecked === 'true') === next ? 'selected' : 'pending', clear);
      if (next !== current) button.click();
    },
  };
}

export function listenForChoiceDrags() {
  let stop: (() => void) | undefined;
  function begin(down: PointerEvent) {
    if (stop || down.button !== 0 || !down.isPrimary || down.defaultPrevented || !(down.target instanceof Element)) return;
    const button = down.target.closest<HTMLElement>('button,.vpn-profile-item');
    if (!button || button.matches(disabled)) return;
    const thumb = down.target.closest<HTMLElement>('.bw-switch');
    const group = button.closest<HTMLElement>('.bw-segment,.bw-section-tabs,.bw-filter-strip,.bw-sliding[role=tablist],.bw-nav-list,.bw-app-list,.vpn-profile-items,.bw-select-list');
    if (group?.matches('.vpn-profile-items') && !button.matches('.vpn-profile-item')) return;
    const vertical = !!group?.matches('.bw-nav-list,.bw-app-list,.vpn-profile-items,.bw-select-list');
    // Never steal vertical touch scrolling, or a horizontal scroll on a long filter strip.
    if (down.pointerType === 'touch' && (vertical || group && group.scrollWidth > group.clientWidth)) return;
    const drag = thumb && button instanceof HTMLButtonElement && button.matches('[role=switch]')
      ? toggle(button,thumb,down) : group && choice(group,button,vertical,down);
    const active = thumb ?? group;
    if (active) settling.get(active)?.();
    if (!drag) return;

    const {track, follow} = drag;
    const events = new AbortController();
    const options = { signal: events.signal, capture: true };
    const slop = down.pointerType === 'touch' ? 8 : 4;
    let dragging = false;
    // Horizontal controls respond to pressure before the drag threshold.
    // A regular click keeps native focus/activation. Lists wait for motion.
    const previewPress = !drag.vertical;
    if (previewPress) drag.preview(down);
    const end = (commit: boolean) => {
      events.abort();
      stop = undefined;
      if (dragging || previewPress) drag.finish(commit && track.isConnected, !dragging);
    };
    const cancel = () => end(false);
    stop = cancel;
    window.addEventListener('pointermove', e => {
      if (e.pointerId !== down.pointerId) return;
      if (!track.isConnected || !e.buttons) { cancel(); return; }
      if (!dragging) {
        const dx = Math.abs(e.clientX - down.clientX), dy = Math.abs(e.clientY - down.clientY);
        const travel = drag.vertical ? dy : dx;
        const across = drag.vertical ? dx : dy;
        if (!follow && across > slop && across > travel) { cancel(); return; }
        if (travel < slop && (!follow || across < slop)) return;
        try { track.setPointerCapture(down.pointerId); }
        catch { cancel(); return; }
        dragging = true;
      }
      drag.preview(e);
    }, options);
    window.addEventListener('pointerup', e => {
      if (e.pointerId !== down.pointerId) return;
      if (dragging) drag.preview(e);
      end(dragging || (e.target instanceof Node && button.contains(e.target)));
    }, options);
    window.addEventListener('pointerdown', cancel, options);
    window.addEventListener('pointercancel', e => { if (e.pointerId === down.pointerId) cancel(); }, options);
    window.addEventListener('lostpointercapture', e => {
      if (e.target === track && e.pointerId === down.pointerId) cancel();
    }, options);
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || (!dragging && !previewPress)) return;
      e.preventDefault();
      e.stopPropagation();
      // On a stationary press, release on the track instead of clicking the
      // button the user just cancelled. A true drag already owns capture.
      if (!dragging && track.isConnected && down.buttons) {
        try { track.setPointerCapture(down.pointerId); } catch { /* pointer already up */ }
      }
      cancel();
    }, options);
    window.addEventListener('scroll', e => {
      if (e.target instanceof Node && e.target.contains(track)) cancel();
    }, options);
    onDragInterrupt(events.signal, cancel);
  }
  document.addEventListener('pointerdown', begin);
  return () => { stop?.(); document.removeEventListener('pointerdown', begin); };
}
