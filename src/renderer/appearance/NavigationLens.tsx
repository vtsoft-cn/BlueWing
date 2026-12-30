import React, { memo, useLayoutEffect, useRef, useState } from 'react';

// Signed distance and inward normal of a rounded rectangle. The centre
// stays flat so type is sharp. Refraction builds up at the curved rim.
function edgeMap(width: number, height: number, radius: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const map = ctx.createImageData(width, height);
  const pixels = map.data;
  const edge = Math.min(10, height / 4, width / 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + .5 - width / 2, dy = y + .5 - height / 2;
      const qx = Math.abs(dx) + radius - width / 2;
      const qy = Math.abs(dy) + radius - height / 2;
      const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
      const len = Math.hypot(ax, ay);
      const depth = radius - len - Math.min(Math.max(qx, qy), 0);
      const t = 1 - Math.min(1, Math.max(0, depth / edge));
      const bend = t * t * (2 - t) * 126;
      const i = (y * width + x) * 4;
      pixels[i] = 128 - Math.sign(dx) * bend * (len ? ax / len : Number(qx > qy));
      pixels[i + 1] = 128 - Math.sign(dy) * bend * (len ? ay / len : Number(qy >= qx));
      pixels[i + 3] = 255;
    }
  }
  ctx.putImageData(map, 0, 0);
  // Pixel extents matter here. A percentage feImage can resolve against
  // the zero-sized SVG host and turn refraction into a uniform offset.
  return { src: canvas.toDataURL(), width, height };
}

// There is one primary drag per window. Reuse the menu's optics host
// and stretch the same displacement map between unequal-width choices.
export function prepareControlLens(track: HTMLElement, origin: HTMLElement) {
  const filter = document.getElementById('bw-control-edge');
  if (!filter || document.documentElement.matches('[data-reduce-motion],[data-clean]') ||
      matchMedia('(prefers-reduced-motion:reduce),(prefers-reduced-transparency:reduce),(prefers-contrast:more),(forced-colors:active)').matches) return;
  const width = origin.offsetWidth, height = origin.offsetHeight;
  if (!width || !height) return;
  const marker = track.querySelector<HTMLElement>(':scope.bw-section-tabs > span');
  const style = marker ? getComputedStyle(marker) : getComputedStyle(track, '::before');
  const radius = Math.min(width / 2, height / 2, parseFloat(style.borderTopLeftRadius) || 0);
  const key = [width,height,radius].join('/');
  // An empty feImage records an invalid resource URL in Chromium. Attach
  // the shared image only once the first press has supplied a real map.
  const image = filter.querySelector('feImage') ?? document.createElementNS('http://www.w3.org/2000/svg', 'feImage');
  if (image.dataset.size !== key) {
    const map = edgeMap(width,height,radius);
    if (!map) return;
    image.setAttribute('href',map.src);
    image.setAttribute('height',String(height));
    image.dataset.size = key;
    if (!image.parentNode) {
      image.setAttribute('preserveAspectRatio','none');
      image.setAttribute('result','edge');
      filter.prepend(image);
    }
  }
  let last = 0;
  return (span: number) => {
    const size = Math.round(span);
    if (last === size) return;
    image.setAttribute('width',String(size));
    last = size;
  };
}

/** The small pane follows its parent transform. Moving it never redraws a
 * bitmap or reads the screen. Only changes to its geometry need a new map. */
export const NavigationLens = memo(function NavigationLens({ dock = false }: { dock?: boolean }) {
  const pane = useRef<HTMLSpanElement>(null);
  const [map, setMap] = useState<ReturnType<typeof edgeMap>>();
  useLayoutEffect(() => {
    const el = dock ? pane.current?.parentElement?.querySelector('button') : pane.current;
    if (!el) return;
    let previous = '';
    const measure = () => {
      const width = el.offsetWidth, height = el.offsetHeight;
      if (!width || !height) return;
      const radius = Math.min(width / 2, height / 2, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
      const key = [width, height, radius].join('/');
      if (key === previous) return;
      previous = key;
      setMap(edgeMap(width, height, radius));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const skin = new MutationObserver(measure);
    skin.observe(document.documentElement, { attributes: true, attributeFilter: ['data-scene','data-shaped'] });
    return () => { observer.disconnect(); skin.disconnect(); };
  }, [dock]);

  return <span ref={pane} aria-hidden="true" className={dock ? 'bw-dock-optics' : 'bw-menu-glass'}
    style={!dock && map ? {'--bend':'url("#bw-menu-edge")'} as React.CSSProperties : undefined}>
    {map && <svg width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <filter id={dock ? 'bw-dock-edge' : 'bw-menu-edge'} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
          <feImage href={map.src} x="0" y="0" width={map.width} height={map.height} preserveAspectRatio="none" result="edge"/>
          <feDisplacementMap in="SourceGraphic" in2="edge" scale={dock ? 11 : 7} xChannelSelector="R" yChannelSelector="G"/>
        </filter>
        <filter id="bw-control-edge" colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
          <feDisplacementMap in="SourceGraphic" in2="edge" scale="5" xChannelSelector="R" yChannelSelector="G"/>
        </filter>
      </defs>
    </svg>}
  </span>;
});
