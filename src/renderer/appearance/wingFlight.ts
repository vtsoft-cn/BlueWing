import { useLayoutEffect, useRef } from 'react';
import type { Appearance } from '../../types/appearance';
import { reduceMotion } from '../hooks/motion';
import { hasVisibleDialog } from '../hooks/visibleDialog';
import { followFlight, greetScene, grip } from './wingCue';
import { flightPath } from './flight';
import { animateBird, animateLatch, animatePerch, animateWake, hoverBird } from './flightPoses';
import './wingFlight.css';

const quiet = () => reduceMotion() || document.hidden ||
  matchMedia('(forced-colors: active)').matches;

function center(element: Element) {
  const box = element.getBoundingClientRect();
  if (box.width && box.height && box.left >= 0 && box.top >= 0) {
    return {x:box.left + box.width / 2, y:box.top + box.height / 2, width:box.width};
  }
}

function stage() {
  if (quiet() || hasVisibleDialog()) return;
  const logo = document.querySelector<HTMLElement>('.bw-brand .bw-brand-mark');
  const bird = logo?.querySelector<SVGGElement>('[data-part=bird]');
  const mark = bird?.ownerSVGElement;
  const link = document.querySelector<SVGSVGElement>('.bw-window [data-core-status]');
  if (!logo || !bird || !mark || !link) return;
  const brand = center(logo), lamp = center(link);
  const menuTop = document.querySelector('.bw-sidebar [data-nav=dashboard]')?.getBoundingClientRect().top;
  const titleRight = document.querySelector('.bw-brand h1')?.getBoundingClientRect().right;
  if (!brand || !lamp || !menuTop || !titleRight) return;
  return {logo,mark,bird,link,brand,lamp,menuTop,titleRight};
}

/** Move the original SVG group into the shared header for a single round
 * trip. Its position, shape and orientation match at both DOM handoffs. */
function fly(disconnect: boolean, onEnd: () => void, preview = false) {
  const scene = stage();
  if (!scene) return;
  const {logo,mark,bird,link,brand,lamp,menuTop,titleRight} = scene;
  const speed = Number(getComputedStyle(logo).getPropertyValue('--bw-icon-speed')) || 1;
  const route = flightPath(brand, lamp, disconnect, speed, {menuTop,titleRight,preview});
  if (!route) {
    // There's no flight lane in the shortest windows. Still acknowledge
    // the gesture on the perch without covering the navigation.
    logo.dispatchEvent(new Event('bw-flutter'));
    if (preview) greetScene(720);
    return;
  }
  const {frames,duration,clasp} = route;
  const layer = document.createElement('div');
  layer.className = 'bw-flight';
  layer.dataset.flight = preview ? 'preview' : disconnect ? 'return' : 'connect';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.width = lamp.x + 12 + 'px';
  layer.style.height = menuTop + 'px';
  const carrier = document.createElement('span');
  carrier.style.left = brand.x+'px';
  carrier.style.top = brand.y+'px';
  carrier.style.width = carrier.style.height = brand.width+'px';
  const wing = mark.cloneNode(false) as SVGSVGElement;
  carrier.append(wing);
  layer.append(carrier);

  // Keep the brand's paint servers in place, with no duplicate IDs or birds.
  logo.dispatchEvent(new Event('bw-takeoff'));
  const next = bird.nextSibling;
  wing.append(bird);
  link.dataset.coupling = layer.dataset.flight;
  document.body.append(layer);
  const listeners = new AbortController();
  // The first leg and the power button start in the same paint. The bill
  // reaches the jaw in about one switch transition. Only this leg speeds
  // up for a fast response; grip, banking and landing keep the theme pace.
  const contactTime = duration * grip;
  const approachMs = Math.max(280, Math.min(370, duration * .25));
  layer.dataset.stage = 'approach';
  const animations: Animation[] = [];
  const startTime = document.timeline.currentTime;
  const play = (part:Element, keys:Keyframe[]) => {
    const anim = part.animate(keys, {duration, iterations:grip, fill:'both'});
    anim.playbackRate = contactTime / approachMs;
    if (startTime!==null) anim.startTime = startTime;
    animations.push(anim);
    return anim;
  };
  const travelFrames = frames.map(({offset,x,y,angle,scale}) => ({
    offset,transform:'translate('+x+'px,'+y+'px) rotate('+angle+'deg) scale('+scale+')',
  }));
  const travel = play(carrier,travelFrames);
  const release = animateBird(bird,play);
  animatePerch(mark,play);
  const latch:Animation[] = [];
  const playContact = (part:Element,keys:Keyframe[])=>latch.push(play(part,keys));
  animateLatch(link,clasp,playContact);
  const response = followFlight(travel, duration, disconnect && !preview, preview, playContact);
  if (response?.artwork) animateWake(layer,brand,frames,play,response.artwork);
  let waiting: ReturnType<typeof hoverBird> | undefined;
  let accepted = preview;
  const stop = () => {
    if (listeners.signal.aborted) return;
    listeners.abort();
    waiting?.(false);
    response?.release();
    release();
    for (const animation of animations) animation.cancel();
    mark.insertBefore(bird,next);
    delete link.dataset.coupling;
    layer.remove();
    logo.dispatchEvent(new Event('bw-land'));
    onEnd();
  };
  const resume = (success:boolean) => {
    const atGrip = !!waiting || travel.playState==='finished';
    if (!success) {
      // If rejected before take-off, ease back onto the perch. In midair
      // skip the push/pull and turn home from the current approach.
      if (Number(travel.currentTime) < duration*.12) {
        if (!Number(travel.currentTime)) return stop();
        for (const a of animations) if (a.playState!=='idle') a.playbackRate = -1;
        return;
      }
      const turn = atGrip ? grip : Math.max(.34, Number(travel.currentTime)/duration);
      (travel.effect as KeyframeEffect).setKeyframes(
        travelFrames.filter(({offset}) => offset<=turn || offset>=.49));
    }
    for (const a of animations) {
      if (a.playState==='idle') continue;
      a.effect!.updateTiming({iterations:1});
      a.playbackRate = success ? 1 : 1.55;
      if (atGrip) {
        a.currentTime = contactTime;
        a.play();
      }
    }
    if (waiting) {
      for (const blend of waiting(true)) if (blend) animations.push(blend);
      waiting = undefined;
    }
  };
  // The click and the real result are independent. Whichever reaches the
  // clasp first waits for the other, without a timeout or another flight.
  travel.onfinish = () => {
    if (travel.playState!=='finished' || listeners.signal.aborted) return;
    if (layer.dataset.stage!=='approach') return stop();
    if (accepted) {
      layer.dataset.stage = 'release';
      resume(true);
    } else {
      waiting = hoverBird(bird, duration/1440);
      layer.dataset.stage = 'hover';
    }
  };
  const settle = (success:boolean) => {
    if (listeners.signal.aborted || layer.dataset.stage==='cancel') return;
    if (!success) {
      response?.release();
      delete link.dataset.coupling;
      for (const a of latch) a.cancel();
      const returning = layer.dataset.stage==='release';
      layer.dataset.stage = 'cancel';
      if (returning) {
        for (const a of animations) if (a.playState==='running') a.updatePlaybackRate(1.6);
      } else resume(false);
      return;
    }
    accepted = true;
    if (waiting || travel.playState==='finished') {
      layer.dataset.stage = 'release';
      resume(true);
    } else {
      // updatePlaybackRate preserves every part's current position.
      for (const a of animations) a.updatePlaybackRate(contactTime / 238);
    }
  };
  const options = {capture:true, passive:true, signal:listeners.signal};
  for (const event of ['resize','visibilitychange','pagehide']) {
    window.addEventListener(event,stop,options);
  }
  for (const query of ['(prefers-reduced-motion: reduce)','(forced-colors: active)']) {
    matchMedia(query).addEventListener('change',stop,options);
  }
  return {stop,settle};
}

/** Arm only a manual toggle. The very same pending render starts both the
 * dashboard and the bird. The core event releases the latch, never a timer
 * or an IPC promise which may settle after the interface has updated. */
export function useWingFlight(state:string, dashboard:boolean, {flight, reducedMotion}: Pick<Appearance,'flight'|'reducedMotion'>) {
  const pending = useRef<{target:string; phase:string} | undefined>(undefined);
  const active = useRef<ReturnType<typeof fly>>(undefined);
  function cancel() {
    pending.current = undefined;
    active.current?.settle(false);
  }
  function reset() {
    pending.current = undefined;
    active.current?.stop();
  }
  useLayoutEffect(() => {
    document.addEventListener('visibilitychange',reset);
    return () => {
      document.removeEventListener('visibilitychange',reset);
      reset();
    };
  }, [flight,reducedMotion]);
  useLayoutEffect(() => {
    if (!dashboard && pending.current) cancel();
  }, [dashboard]);
  useLayoutEffect(() => {
    const request = pending.current;
    if (!request || (request.phase!==state && request.target!==state)) return cancel();
    if (!active.current) {
      active.current = fly(request.target==='stopped',()=>{
        active.current = undefined;
        pending.current = undefined;
      });
      if (!active.current) pending.current = undefined;
    }
    if (request.target===state) {
      pending.current = undefined;
      active.current?.settle(!hasVisibleDialog());
    }
  }, [state]);
  function previewFlight() {
    // Demonstrate the real path in place, without making a core request,
    // changing the live status, or having to turn on automatic flights.
    if (active.current || pending.current || state==='starting' || state==='stopping') return;
    active.current = fly(state==='running', () => { active.current = undefined; }, true);
  }
  function beginFlight(connect:boolean) {
    if (!flight || reducedMotion || !dashboard || quiet()) return;
    if (active.current) return cancel();
    const request = {target:connect ? 'running':'stopped', phase:connect ? 'starting':'stopping'};
    pending.current = request;
    return () => { if (pending.current===request) cancel(); };
  }
  return {beginFlight, previewFlight};
}
