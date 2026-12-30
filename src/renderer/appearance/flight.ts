export interface Point { x: number; y: number }
type Corridor = { titleRight: number; menuTop: number; preview?: boolean };

// Choreography uses one 0..100 clock for the body, feathers, latch and perch.
type Stop = [time:number, x:number, y:number, angle:number, scale:number];

/** Cubic interpolation through the banking turns. No layout reads during the trip. */
function smooth(stops: Stop[]) {
  const frames = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i+1];
    const prev = stops[i-1] ?? a, next = stops[i+2] ?? b;
    const dt = b[0] - a[0];
    for (let j = 0; j < dt; j++) {
      const t = j / dt;
      const coord = (k: number) => {
        // A stationary beak has zero tangent on both sides of contact.
        const enter = !i || a[0]>=37 && a[0]<=45 ? 0 : dt * (b[k] - prev[k]) / (b[0] - prev[0]);
        const leave = b[0]>=37 && b[0]<=45 || next===b ? 0 : dt * (next[k] - a[k]) / (next[0] - a[0]);
        return a[k] + t*t*(3-2*t)*(b[k]-a[k]) + t*(1-t)*((1-t)*enter-t*leave);
      };
      frames.push({offset:(a[0]+j)/100, x:coord(1), y:coord(2), angle:coord(3), scale:coord(4)});
    }
  }
  frames.push({offset:1, x:0, y:0, angle:0, scale:1});
  return frames;
}

/** The preview taps the left jaw and leaves its current electrical state alone. */
export function claspMotion(disconnect: boolean, preview: boolean) {
  const from = disconnect ? 0 : 2;
  const to = preview ? from : 2 - from;
  const grip = disconnect || preview ? from : 4;
  const press = preview ? from-1.5 : disconnect ? 6 : -1;
  return { from, to, grip, press, zoom:1.32, preview };
}

/** Measure the lane below the wordmark. Leave low, climb at the right edge,
 * and glide back on the inside of the curve, with room to flare above home. */
export function flightPath(brand: Point, lamp: Point, disconnect: boolean, speed = 1, area?: Corridor) {
  const x = lamp.x - brand.x, y = lamp.y - brand.y;
  if (!(x >= 145 && x <= 300 && Math.abs(y) <= 44 && brand.y >= 25 && lamp.y >= 14)) return;
  const room = area ? area.menuTop-brand.y : 60;
  const text = area ? area.titleRight-brand.x : 110;
  if (room < 48 || x-text < 44) return;
  const low = Math.min(43, room-16);
  const high = Math.min(low, 34);
  const turn = Math.max(text+12, x*.69);
  const rise = Math.min(12, brand.y-21);
  const across = Math.min(.86, .74 + (room-48)*.01);
  const clasp = claspMotion(disconnect, area?.preview ?? false);
  // Bird bill (94,43) in 100 units, leftmost jaw (3,12) in 24 units.
  // Both are horizontal here. Solve contact in CSS pixels in each direction.
  const tilt = Math.atan2(7,44) * 180/Math.PI;
  const beak = Math.hypot(44,7) * .35 * .77;
  const meet = (jaw: number) => x - (9+jaw)*.75*clasp.zoom - beak;
  const frames = smooth([
    [0,0,0,0,1], [3,-1.4,2.4,5,.97], [5,0,0,11,1],
    [8,6,13,35,.81], [11,19,high-5,29,.71], [14,40,high+1,17,.73],
    [20,turn*.65,low,9,across], [25,turn-7,high+3,-4,across],
    [28,turn+5,high-5,-24,.80], [32,x-35,y+11,-25,.77],
    [35,x-31,y+1,-2,.76], [37,meet(clasp.grip),y,tilt,.77],
    [43,meet(clasp.press),y,tilt,.77], [45,meet(clasp.press),y,tilt,.77],
    // Recoil, turn through the front-facing pose and dive below the lettering.
    [49,x-32,y+1,-12,.76], [52,x-35,y+6,0,.78],
    [56,turn+10,y+23,-32,.8], [60,turn,high-2,-17,.81],
    [65,turn*.63,high+1,4,across], [70,40,high,11,.74],
    [74,13,22,29,.75], [78,-4,2,22,.81],
    [82,-8,-rise,1,.85], [85,-4,-rise+1,-12,.94],
    // Touch down, compress the orbit under the feet, fold the wings last.
    [89,0,0,-4,1], [91,0,2.5,3,.99], [95,0,-.6,-1,1], [100,0,0,0,1],
  ]);
  const duration = Math.max(1110,Math.min(1700,Math.round(1440*(Number.isFinite(speed) ? speed : 1))));
  return {frames, duration, clasp};
}
