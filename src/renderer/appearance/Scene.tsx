import { memo, useLayoutEffect, useRef } from 'react';
import { createMatrix, type CoreState } from './matrix';
import { createGalleryScene, procedural } from './gallery';
import { sceneCue } from './wingCue';
import { paintGlobe } from './globe';
import { paintCity } from './landscapes';
import { ambientTime, createDrive } from './linkMotion';

type Props = { id: string; active?: boolean; thumbnail?: boolean; speed?: number; signal?: CoreState };

// A gallery can contain a dozen independent renderers. Share a small
// first-frame budget instead of drawing every tile in one React commit.
const waiting = new Set<() => void>();
const stills = new Map<string, { key: string; image: HTMLCanvasElement }>();
let nextBatch = 0;
function drawBatch() {
  const until = performance.now() + 5;
  nextBatch = 0;
  for (const draw of waiting) {
    waiting.delete(draw);
    draw();
    if (performance.now() >= until) break;
  }
  if (waiting.size) nextBatch = requestAnimationFrame(drawBatch);
}

/** Scenes use a shared monotonic clock. Tab changes, traffic samples and
 * connection updates must not rewind a scene or schedule extra frame loops. */
export const Scene = memo(function Scene({ id, active = false, thumbnail = false, speed=100, signal }: Props) {
  const layer = useRef<HTMLCanvasElement>(null);
  const current = useRef(signal);
  const running = useRef(active);
  const resume = useRef<(() => void) | undefined>(undefined);
  const rate=useRef(speed);
  useLayoutEffect(() => {
    running.current = active;
    resume.current?.();
  }, [active]);
  const repaint = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    rate.current=speed;
    current.current = signal;
    repaint.current?.();
  }, [signal,speed]);
  useLayoutEffect(() => {
    const canvas = layer.current;
    if (!canvas) return;
    const c = canvas.getContext('2d', { alpha: id !== 'orbit' });
    if (!c) return;
    const artwork = id === 'matrix' ? createMatrix(c,thumbnail) :
      procedural(id) ? createGalleryScene(c,id,thumbnail) : undefined;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const container = canvas.closest('button');
    let visible = false;
    let frame = 0;
    let last = 0;
    const animate = () => running.current && !motion.matches && !document.hidden && visible
      && (!thumbnail || container?.matches(':hover'));
    let seconds = 0;
    let initialized = false;
    const advance=createDrive();
    let interval=1000/30;
    const paint = () => {
      initialized = true;
      c.setTransform(canvas.width / 402,0,0,canvas.height / 300,0,0);
      const props=current.current;
      const moving=animate();
      const drive=advance(seconds,props?.state,moving);
      const cue=moving && !thumbnail ? sceneCue(canvas) : undefined;
      // Keep ambient reflections and wind alive when the switch is off.
      // Only slow the frame cadence once the motor has actually coasted down.
      interval=!cue && drive.position===0 && drive.speed===0 ? 1000/15 : 1000/30;
      const clock=ambientTime(seconds,drive);
      if (artwork) artwork(clock,{...props,drive,cue});
      else if (id === 'orbit') paintGlobe(c,clock,drive.position,cue);
      else if (id === 'city') paintCity(c,clock,drive.position,cue);
    };
    // One static frame per preset. Never retain a mounted canvas or a
    // running animation. The live emblem remains a separate, current layer.
    const stillKey = () => [canvas.width, canvas.height, current.current?.daylight, current.current?.state].join('/');
    const firstFrame = () => {
      if (!visible || document.hidden || initialized) return;
      paint();
      if (seconds !== 0 || animate()) return;
      const image = document.createElement('canvas');
      image.width = canvas.width;
      image.height = canvas.height;
      const context = image.getContext('2d');
      if (!context) return;
      context.drawImage(canvas,0,0);
      stills.set(id,{ key:stillKey(), image });
    };
    const schedulePreview = () => {
      if (initialized || !visible || document.hidden) return;
      const cached = stills.get(id);
      if (seconds === 0 && cached?.key === stillKey()) {
        c.resetTransform();
        c.drawImage(cached.image,0,0);
        initialized = true;
        return;
      }
      waiting.add(firstFrame);
      if (!nextBatch) nextBatch = requestAnimationFrame(drawBatch);
    };
    const update = (now: number) => {
      if (!animate()) return;
      if (now - last >= interval - 1) {
        seconds += Math.min(100, now - last) * rate.current / 100000;
        last = now;
        paint();
      }
      frame = requestAnimationFrame(update);
    };
    repaint.current = () => {
      // The selected tile can change palette or link state while scrolled
      // out of view. Its previous pixels are no longer a valid first frame.
      if (thumbnail && (!visible || document.hidden)) { initialized = false; return; }
      if (thumbnail && !initialized) { schedulePreview(); return; }
      if (visible && !document.hidden && !animate()) paint();
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      frame=0;
      if (!animate()) {
        if (thumbnail) schedulePreview();
        else repaint.current?.();
        return;
      }
      if (thumbnail) waiting.delete(firstFrame);
      last = performance.now();
      frame = requestAnimationFrame(update);
    };
    // Pause in place. Changing a motion preference never resets the canvas,
    // projection or observers, including those of the preset thumbnails.
    resume.current = sync;
    const resize = () => {
      const width = Math.ceil(canvas.clientWidth * (thumbnail ? 2 : Math.min(2, window.devicePixelRatio)));
      if (!width) return;
      const w = Math.min(thumbnail ? 385 : 1280, width);
      const h = Math.max(1, Math.round(w * (artwork ? canvas.clientHeight / canvas.clientWidth : 300 / 402)));
      if (canvas.width === w && canvas.height === h && (initialized || thumbnail)) return;
      canvas.width = w;
      canvas.height = h;
      initialized = false;
      if (thumbnail) schedulePreview();
      else paint();
    };
    if (!thumbnail) resize();
    const size = new ResizeObserver(resize);
    size.observe(canvas);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting; sync();
    });
    observer.observe(canvas);
    document.addEventListener('visibilitychange',sync);
    motion.addEventListener('change', sync);
    const events = thumbnail ? ['pointerenter','pointerleave'] : [];
    for (const name of events) container?.addEventListener(name,sync);
    return () => {
      waiting.delete(firstFrame);
      cancelAnimationFrame(frame);
      resume.current = undefined;
      repaint.current = undefined;
      observer.disconnect(); size.disconnect();
      document.removeEventListener('visibilitychange',sync);
      motion.removeEventListener('change',sync);
      for (const name of events) container?.removeEventListener(name,sync);
    };
  }, [id, thumbnail]);

  if(id==='minimal')return <span className={'bw-scene'+(thumbnail?' is-thumbnail':'')} data-art={id} aria-hidden="true"/>;
  return <span className={`bw-scene${thumbnail ? ' is-thumbnail' : ''}`} data-art={id} data-fluid={procedural(id) || undefined} aria-hidden="true">
    <span className="bw-landscape">
      <canvas className="bw-atmosphere" ref={layer}/>
    </span>
  </span>;
});
