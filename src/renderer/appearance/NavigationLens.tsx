import React, { memo, useLayoutEffect, useRef, useState } from 'react';

// A displacement field, not a snapshot of the menu. The centre is neutral.
// Only the last few pixels at the rounded perimeter bend the real backdrop.
function edgeMap(width: number, height: number, radius: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const map = ctx.createImageData(width, height);
  const pixels = map.data;
  const edge = Math.min(7, height / 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + .5 - width / 2, dy = y + .5 - height / 2;
      const qx = Math.abs(dx) + radius - width / 2;
      const qy = Math.abs(dy) + radius - height / 2;
      const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
      const len = Math.hypot(ax, ay);
      const depth = radius - len - Math.min(Math.max(qx, qy), 0);
      const bend = Math.pow(1 - Math.min(1, Math.max(0, depth / edge)), 2) * 126;
      const i = (y * width + x) * 4;
      pixels[i] = 128 - Math.sign(dx) * bend * (len ? ax / len : Number(qx > qy));
      pixels[i + 1] = 128 - Math.sign(dy) * bend * (len ? ay / len : Number(qy >= qx));
      pixels[i + 3] = 255;
    }
  }
  ctx.putImageData(map, 0, 0);
  return canvas.toDataURL();
}

/** The small pane follows its parent transform. Moving it never redraws a
 * bitmap or reads the screen. Only changes to its geometry need a new map. */
export const NavigationLens = memo(function NavigationLens() {
  const pane = useRef<HTMLSpanElement>(null);
  const [map, setMap] = useState<string>();
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return;
    let previous = '';
    const measure = () => {
      const width = el.offsetWidth, height = el.offsetHeight;
      if (!width || !height) return;
      const radius = Math.min(height / 2, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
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
  }, []);

  return <span ref={pane} className="bw-menu-glass" style={map ? {'--bend':'url("#bw-menu-edge")'} as React.CSSProperties : undefined}>
    {map && <svg width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <filter id="bw-menu-edge" colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
          <feImage href={map} width="100%" height="100%" preserveAspectRatio="none" result="edge"/>
          <feDisplacementMap in="SourceGraphic" in2="edge" scale="6" xChannelSelector="R" yChannelSelector="G"/>
        </filter>
      </defs>
    </svg>}
  </span>;
});
