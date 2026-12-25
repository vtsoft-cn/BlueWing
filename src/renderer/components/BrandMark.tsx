import React, { useId, useLayoutEffect, useRef } from 'react';
import artwork from '../../images/compact.svg?raw';
import { reduceMotion } from '../hooks/motion';

// Each pose retains the outline's path commands. The shoulder stays attached
// while the wrist leads the stroke and the feather tips trail it.
const poses = {
  back: [
    'M61 54C50 24 29 18 21 1C8 16 21 41 38 54Z',
    'M61 54C46 42 24 50 4 42C12 62 28 67 43 60Z',
  ],
  wing: [
    'M8 9C24 31 44 23 53 49C60 67 37 83 10 85L30 71Q12 67 5 46L20 50Q3 37 8 9Z',
    'M2 65C23 64 43 36 53 49C61 65 46 84 20 93L33 80Q19 87 8 83L21 74Q9 75 2 65Z',
  ],
  feather: [
    'M5 46C17 54 36 51 43 65Q25 74 5 46Z',
    'M8 83C20 80 31 65 44 66Q35 84 8 83Z',
  ],
};

function startFlight(mark: SVGSVGElement) {
  const get = (part: string) => mark.querySelector<SVGElement>('[data-part="'+part+'"]')!;
  const beat = 590;
  const animations: Animation[] = [];
  const play = (part: string, frames: Keyframe[], duration: number) => {
    animations.push(get(part).animate(frames, { duration, iterations: Infinity }));
  };
  for (const key of Object.keys(poses) as (keyof typeof poses)[]) {
    const [up, down] = poses[key];
    const rest = get(key).getAttribute('d')!;
    const offset = key === 'back' ? .43 : key === 'wing' ? .51 : .55;
    play(key, [rest, up, down, rest].map((d,i) => ({
      d: 'path("' + d + '")', offset: [0, .16, offset, 1][i], easing: 'ease-in-out',
    })), beat);
  }
  play('bird', ['none','translateY(2px) rotate(2deg)','translateY(-4px) rotate(-4deg)','none']
    .map((transform,i) => ({transform,offset:[0,.29,.67,1][i],easing:'ease-in-out'})), beat);
  play('eye', [1,1,.12,1,1].map((v,i)=>({transform:'scaleY('+v+')',offset:[0,.78,.80,.82,1][i]})), beat*5);
  play('trail', [
    {strokeDashoffset:'0', opacity:0}, {strokeDashoffset:'-18', opacity:.95, offset:.14},
    {strokeDashoffset:'-81', opacity:.88, offset:.8}, {strokeDashoffset:'-100', opacity:0},
  ], beat*2);
  return animations;
}

/** Use the same local vector source as the native shortcuts and tray icon. */
export function BrandMark({ size }: { size: number }) {
  const root = useRef<HTMLSpanElement>(null);
  const id = 'bw' + useId().replace(/[^a-z0-9_-]/gi,'') + '-';
  useLayoutEffect(() => {
    const host = root.current!;
    // Namespace the gradient references when the About and sidebar marks coexist.
    const xml = artwork.replaceAll('id="', 'id="'+id).replaceAll('url(#', 'url(#'+id);
    const svg = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
    const mark = document.importNode(svg, true) as unknown as SVGSVGElement;
    host.replaceChildren(mark);
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let active: Animation[] = [];
    const stop = () => {
      active.forEach(animation => animation.cancel());
      active = [];
    };
    const change = () => { if (reduceMotion() || document.hidden) stop(); };
    const enter = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || reduceMotion() || document.hidden) return;
      stop();
      active = startFlight(mark);
    };
    const leave = () => {
      // Settle from the current wing position, including on a very short hover.
      const poses = active.map(animation => {
        const target = (animation.effect as KeyframeEffect).target!;
        const style = getComputedStyle(target);
        const part = target.getAttribute('data-part');
        const frame: Keyframe = part === 'trail'
          ? { opacity: style.opacity, strokeDashoffset: style.strokeDashoffset }
          : part === 'bird' || part === 'eye' ? { transform: style.transform }
          : { d: style.getPropertyValue('d') };
        return {target, frame};
      });
      stop();
      active = poses.map(({target,frame}) =>
        target.animate([frame, {}], { duration: 180, easing: 'ease-out' }));
    };
    const observer = new MutationObserver(change);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-reduce-motion']});
    host.addEventListener('pointerenter',enter);
    host.addEventListener('pointerleave',leave);
    host.addEventListener('pointercancel',stop);
    document.addEventListener('visibilitychange',change);
    preference.addEventListener('change',change);
    return () => {
      stop(); observer.disconnect(); host.replaceChildren();
      host.removeEventListener('pointerenter',enter);
      host.removeEventListener('pointerleave',leave);
      host.removeEventListener('pointercancel',stop);
      document.removeEventListener('visibilitychange',change);
      preference.removeEventListener('change',change);
    };
  },[id]);
  return <span className="bw-brand-mark no-drag" ref={root} style={{width:size,height:size}} aria-hidden="true"/>;
}
