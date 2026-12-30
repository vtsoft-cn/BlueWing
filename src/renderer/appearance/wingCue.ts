import { smooth } from './linkMotion';

/** A gesture never sets connection state or advances a motor. The scene
 * borrows the carrier's clock and paints in its existing frame loop. */
export const grip = .37;
export interface WingCue {
  gust: number;
  reply: number;
  follow: number;
  sweep: number;
}

export function wingCue(t:number, leaving=false): WingCue | undefined {
  if (!(t>.035 && t<.96) || Math.abs(t-grip)<.0001) return;
  const peak = (a:number, b:number, c:number) => smooth(t,a,b)*(1-smooth(t,b,c));
  const through = smooth(t,grip,.88);
  return {
    gust: peak(.035,.225,grip),
    reply: peak(grip,.56,.84),
    follow: peak(.5,.73,.96),
    sweep: leaving ? 1-through : through,
  };
}

type Source = { start:number; duration:number; flight?:Animation; leaving?:boolean };
const signals = new WeakMap<HTMLCanvasElement,Source>();

function surface(preview:boolean) {
  const selector = preview ? '.bw-theme-page:not([hidden]) .bw-preview' : '.bw-dashboard .bw-gateway-main';
  const card = document.querySelector(selector);
  if (card?.querySelector('.bw-control-point[data-live]')) {
    const canvas=card.querySelector<HTMLCanvasElement>('.bw-scene:not(.is-thumbnail) canvas');
    if (canvas) return {card,canvas};
  }
}

export function followFlight(flight:Animation, duration:number, leaving:boolean, preview:boolean,
  play:(part:Element, frames:Keyframe[])=>void) {
  const scene=surface(preview);
  if (!scene) return;
  const {card,canvas}=scene;
  const bars=card.querySelector('.bw-control-layer[data-headset] [data-symbol=letter][data-animated=true] .bw-symbol-detail');
  if (bars) {
    // Accent the existing waveform on contact. The off state still hides it.
    play(bars,[[0,1],[grip,1],[.425,.56],[.48,1.35],[.55,.85],[.64,1],[1,1]].map(([offset,k])=>({
      offset, transform:'scaleY('+k+')',easing:'ease-in-out',
    })));
  }
  signals.set(canvas,{flight,duration,leaving,start:0});
  return {
    artwork: canvas.closest<HTMLElement>('[data-art]')?.dataset.art,
    release: () => signals.delete(canvas),
  };
}

/** Just one answer to a logo hover, even if the pointer stays there.
 * Finish this small motion on pointer exit rather than snapping to rest. */
export function greetScene(beat:number) {
  const scene=surface(false) ?? surface(true);
  if (!scene) return;
  const {canvas}=scene;
  const previous=signals.get(canvas);
  const start=performance.now();
  if (previous && (previous.flight || start-previous.start<previous.duration)) return;
  signals.set(canvas,{start,duration:beat});
}

export function sceneCue(canvas:HTMLCanvasElement) {
  const source=signals.get(canvas);
  if (!source) return;
  if (source.flight) {
    return wingCue(Number(source.flight.currentTime)/source.duration,source.leaving);
  }
  const u=(performance.now()-source.start)/source.duration;
  if (u>=1) { signals.delete(canvas); return; }
  // A greeting has no approach or latch, just the returning wingbeat.
  return wingCue(grip+(1-grip)*u);
}
