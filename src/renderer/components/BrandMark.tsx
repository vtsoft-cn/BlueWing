import { useId, useLayoutEffect, useRef } from 'react';
import { greetScene } from '../appearance/wingCue';
import artwork from '../../images/compact.svg?raw';
import { reduceMotion } from '../hooks/motion';

// Lift, downstroke and a tucked recovery. Keep the same path commands and
// shoulder in every pose. The feather shares the front wing's trailing tip.
export const wingPoses = {
  back: [
    'M61 54C53 25 32 19 24 1C10 16 20 41 38 54Z',
    'M61 54C47 36 25 44 6 34C12 55 29 64 43 58Z',
    'M61 54C52 32 32 32 13 20C12 42 24 52 41 56Z',
  ],
  wing: [
    'M7 8C22 31 44 22 53 49C60 67 38 83 10 85L30 71Q12 67 4 46L19 50Q3 38 7 8Z',
    'M2 56C23 59 42 35 53 49C61 64 42 83 10 85L31 76Q18 81 6 77L20 69Q8 69 2 56Z',
    'M9 40C28 48 44 34 53 49C60 65 42 81 12 86L31 73Q17 75 10 64L24 63Q11 58 9 40Z',
  ],
  feather: [
    'M4 46C17 54 36 51 43 65Q25 74 4 46Z',
    'M6 77C18 76 31 61 44 65Q33 82 6 77Z',
    'M10 64C21 65 34 56 43 65Q29 79 10 64Z',
  ],
};

function brandArtwork(id: string) {
  const xml = artwork.replaceAll('id="', 'id="'+id).replaceAll('url(#', 'url(#'+id);
  const svg = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
  return document.importNode(svg, true) as unknown as SVGSVGElement;
}

function beatWings(mark: SVGSVGElement, beat: number, iterations = Infinity) {
  const get = (part: string) => mark.querySelector<SVGElement>('[data-part="'+part+'"]')!;
  const animations: Animation[] = [];
  const play = (part: string, frames: Keyframe[], duration: number) => {
    animations.push(get(part).animate(frames, { duration, iterations }));
  };
  for (const key of Object.keys(wingPoses) as (keyof typeof wingPoses)[]) {
    const rest = get(key).getAttribute('d')!;
    // The far wing leads. Carry velocity through recovery and the loop seam.
    const offsets = key === 'back' ? [0, .15, .47, .7, 1] : [0, .2, .53, .76, 1];
    const easing = ['cubic-bezier(.27,.55,.55,1)', 'cubic-bezier(.42,0,.5,1)',
      'cubic-bezier(.4,0,.66,.55)', 'cubic-bezier(.32,.35,.7,.78)'];
    play(key, [rest, ...wingPoses[key], rest].map((d,i) => ({
      d: 'path("' + d + '")', offset: offsets[i], easing: easing[i] ?? 'linear',
    })), beat);
  }
  // Lift follows the downstroke. The globe and the orbit stay fixed.
  play('bird', ['none','translateY(1.3px) rotate(1deg)','translate(.6px,-2.3px) rotate(-2deg)','none']
    .map((transform,i) => ({transform,offset:[0,.28,.65,1][i],easing:'ease-in-out'})), beat);
  return animations;
}

function startFlight(mark: SVGSVGElement, beat: number) {
  const animations = beatWings(mark, beat);
  const play = (part: string, frames: Keyframe[], duration: number) => {
    const target = mark.querySelector<SVGElement>('[data-part="'+part+'"]')!;
    animations.push(target.animate(frames, { duration, iterations: Infinity }));
  };
  play('eye', [1,1,.12,1,1].map((v,i)=>({transform:'scaleY('+v+')',offset:[0,.74,.76,.79,1][i]})), beat*4);
  play('trail', [
    {strokeDashoffset:'0', opacity:0}, {strokeDashoffset:'-11', opacity:.95, offset:.1},
    {strokeDashoffset:'-64', opacity:.88, offset:.56}, {strokeDashoffset:'-90', opacity:0, offset:.8},
    {strokeDashoffset:'-100', opacity:0},
  ], beat*2);
  play('signal', [
    { fill:'#1260d9' }, { fill:'#1260d9', offset:.43 },
    { fill:'#58dcff', offset:.54 }, { fill:'#1260d9', offset:.72 }, { fill:'#1260d9' },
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
    const mark = brandArtwork(id);
    host.replaceChildren(mark);
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const highContrast = window.matchMedia('(forced-colors: active)');
    let active: Animation[] = [];
    let blend: Animation[] = [];
    const stop = () => {
      active.forEach(animation => animation.cancel());
      blend.forEach(animation => animation.cancel());
      active = [];
      blend = [];
    };
    const still = () => reduceMotion() || document.hidden || highContrast.matches ||
      document.documentElement.dataset.effect === 'none';
    const change = () => { if (still()) stop(); };
    const tempo = () => Math.min(1.4,Math.max(.65,Number(getComputedStyle(host).getPropertyValue('--bw-icon-speed')) || 1));
    // A re-entry during landing blends from the visible pose into the new
    // wingbeat. Read once per pointer boundary, never on an animation frame.
    const interrupt = () => {
      const pose = active.filter(a => a.playState !== 'finished').map(animation => {
        const target = (animation.effect as KeyframeEffect).target!;
        const style = getComputedStyle(target);
        const part = target.getAttribute('data-part');
        const frame: Keyframe = part === 'trail'
          ? { opacity: style.opacity, strokeDashoffset: style.strokeDashoffset }
          : part === 'signal' ? { fill: style.fill }
          : part === 'bird' || part === 'eye' ? { transform: style.transform }
          : { d: style.getPropertyValue('d') };
        return {target, frame};
      });
      stop();
      return (duration: number) => pose.map(({target,frame}) =>
        target.animate([frame, {}], { duration, easing: 'cubic-bezier(.22,.61,.36,1)' }));
    };
    const lift = (greet=false) => {
      if (still() || !mark.querySelector('[data-part=bird]')) return;
      const resume = interrupt();
      const beat = 800 * tempo();
      active = startFlight(mark, beat);
      if (greet && host.closest('.bw-brand') && document.documentElement.hasAttribute('data-wing-response')) {
        greetScene(beat);
      }
      blend = resume(140);
    };
    const enter = (event: PointerEvent) => { if (event.pointerType !== 'touch') lift(true); };
    const land = () => { if (host.matches(':hover')) lift(); };
    const flutter = () => {
      if (document.hidden || reduceMotion() || !mark.querySelector('[data-part=bird]')) return;
      const resume = interrupt();
      const beat=510*tempo();
      active = beatWings(mark,beat,1);
      // At compact heights keep the orbit in the brand and send the
      // glint around it, clear of the first menu row.
      active.push(mark.querySelector('[data-part=trail]')!.animate([
        {opacity:0,strokeDashoffset:'0'}, {opacity:.96,strokeDashoffset:'-21',offset:.24},
        {opacity:0,strokeDashoffset:'-92'},
      ],{duration:beat}));
      blend = resume(95);
    };
    const leave = () => {
      const settle = interrupt();
      active = settle(220);
    };
    const observer = new MutationObserver(change);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-reduce-motion','data-effect']});
    host.addEventListener('bw-takeoff',stop);
    host.addEventListener('bw-land',land);
    host.addEventListener('bw-flutter',flutter);
    host.addEventListener('pointerenter',enter);
    host.addEventListener('pointerleave',leave);
    host.addEventListener('pointercancel',stop);
    document.addEventListener('visibilitychange',change);
    preference.addEventListener('change',change);
    highContrast.addEventListener('change',change);
    return () => {
      stop(); observer.disconnect(); host.replaceChildren();
      host.removeEventListener('bw-takeoff',stop);
      host.removeEventListener('bw-land',land);
      host.removeEventListener('bw-flutter',flutter);
      host.removeEventListener('pointerenter',enter);
      host.removeEventListener('pointerleave',leave);
      host.removeEventListener('pointercancel',stop);
      document.removeEventListener('visibilitychange',change);
      preference.removeEventListener('change',change);
      highContrast.removeEventListener('change',change);
    };
  },[id]);
  return <span className="bw-brand-mark no-drag" ref={root} style={{width:size,height:size}} aria-hidden="true"/>;
}
