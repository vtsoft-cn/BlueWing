import rows from './artwork/land.json';
import type { WingCue } from './wingCue';

type Vector = [number, number, number];
type Point = { x: number; y: number; z: number };
const deg = Math.PI / 180;
const tau = 2 * Math.PI;
const radius = 177;
const centerX = 207, centerY = 263;
const tilt = 14 * deg, cosTilt = Math.cos(tilt), sinTilt = Math.sin(tilt);

function unit(lon: number, lat: number, r = 1): Vector {
  const k = Math.cos(lat * deg) * r;
  return [Math.sin(lon * deg) * k, Math.sin(lat * deg) * r, Math.cos(lon * deg) * k];
}

// Dots follow latitude rings. Convert once, then use just a rotation matrix
// per frame. The land mask is generated offline by scripts/scene-land.cjs.
function landMask() {
  const points: number[] = [];
  for (const row of rows) {
    const [lat, width] = row;
    for (let k = 2; k < row.length; k += 2)
      for (let i = row[k]; i < row[k + 1]; i++)
        points.push(...unit((i + .5) * 360 / width - 180, lat));
  }
  return new Float32Array(points);
}

function gridLines() {
  const lines: Vector[][] = [];
  for (let lat = -75; lat < 90; lat += 15)
    lines.push(Array.from({ length: 121 }, (_, i) => unit(i * 3, lat)));
  for (let lon = 0; lon < 360; lon += 20)
    lines.push(Array.from({ length: 61 }, (_, i) => unit(lon, i * 3 - 90)));
  return lines;
}

function flight(a: Vector, b: Vector) {
  const angle = Math.acos(a[0]*b[0] + a[1]*b[1] + a[2]*b[2]);
  return Array.from({ length: 55 }, (_, index): Vector => {
    const t = index / 54;
    const height = 1 + (.055 + .085 * angle) * Math.sin(Math.PI * t);
    const p = Math.sin((1 - t) * angle) * height / Math.sin(angle);
    const q = Math.sin(t * angle) * height / Math.sin(angle);
    return [a[0]*p + b[0]*q, a[1]*p + b[1]*q, a[2]*p + b[2]*q];
  });
}

// Decorative cities only. No lookup of user addresses or current locations.
const anchors = [
  [121,31], [140,36], [104,1], [77,29], [55,25], [31,30], [2,49], [-74,41],
  [-122,38], [-99,19], [-46,-23], [-3,40], [18,-34], [151,-34], [37,56],
  [-158,21], [-149,61], [127,50], [90,55], [115,-32],
].map(([lon, lat]) => unit(lon, lat));
const routes = [[1,0],[0,2],[0,3],[2,13],[3,4],[4,6],[5,12],[6,7],[8,7],
  [7,10],[9,8],[8,15],[15,1],[1,16],[16,8],[17,18],[18,0],[18,14],[14,6],
  [4,5],[11,10],[11,5],[2,19],[19,4],[9,10]].map(([a,b]) => flight(anchors[a], anchors[b]));
let land: Float32Array | undefined;
let grid: Vector[][] | undefined;

function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  c.beginPath(); c.arc(x, y, r, 0, tau); c.fillStyle = color; c.fill();
}

function halo(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const light = c.createRadialGradient(x,y,0,x,y,r);
  light.addColorStop(0, color); light.addColorStop(1,'#1ef7ed00');
  c.fillStyle = light; c.fillRect(x-r, y-r, r*2, r*2);
}

export function paintGlobe(c: CanvasRenderingContext2D, time: number, power=1, cue?:WingCue) {
  land ??= landMask();
  grid ??= gridLines();
  const spin = (time % 80) * tau / 80 - 95 * deg;
  const sin = Math.sin(spin), cos = Math.cos(spin);
  const project = ([x,y,z]: Vector): Point => {
    const depth = cos*z - sin*x;
    return { x: centerX + radius * (cos*x + sin*z),
      y: centerY - radius * (cosTilt*y - sinTilt*depth), z: sinTilt*y + cosTilt*depth };
  };
  c.fillStyle = '#06121e';
  c.fillRect(0,0,402,300);
  for (let i = 1; i <= 116; i++) {
    const x = (i*133.41) % 402, y = (i*i*21.344) % 198;
    c.globalAlpha = .33 + .25 * Math.sin(time * .92 + i * 112.7);
    dot(c,x,y,i % 3 === 0 ? .85 : .42, '#8cebf7');
  }
  c.globalAlpha = 1;
  const ocean = c.createRadialGradient(centerX,centerY,0,centerX,centerY,radius+31);
  for (const [t, color] of [[0,'#081727'],[.64,'#0a2437'],[.795,'#073347'],[.83,'#075367'],
    [.847,'#1498a6'],[.851,'#7bfff6'],[.857,'#47f7e4'],[.866,'#16eeed6a'],[.916,'#19ccde1d'],[1,'#15ddef00']] as const)
    ocean.addColorStop(t, color);
  c.fillStyle = ocean; c.fillRect(0,0,402,300);
  c.lineWidth = .5; c.strokeStyle = '#68edfd4a'; c.beginPath();
  for (const line of grid) {
    let visible = false;
    for (const node of line) {
      const p = project(node);
      if (p.z > 0) { if (visible) c.lineTo(p.x,p.y); else c.moveTo(p.x,p.y); }
      visible = p.z > 0;
    }
  }
  c.stroke();

  c.fillStyle = '#53dddf';
  c.beginPath();
  for (let i=0; i<land.length; i+=3) {
    const x=land[i], y=land[i+1], z=land[i+2];
    const k = cos*z - sin*x;
    const depth = sinTilt*y + cosTilt*k;
    if (depth < .08) continue;
    const py = centerY - radius * (y*cosTilt - k*sinTilt);
    if (py>300) continue;
    const px = centerX + radius * (cos*x + sin*z);
    const size = .32 + .48 * depth;
    c.moveTo(px+size,py); c.arc(px,py,size,0,tau);
  }
  c.fill();
  c.lineCap='round';
  routes.forEach((arc, n) => {
    c.globalAlpha=Math.max(0,Math.min(1,(power-(n%6)*.12)*2.5));
    if (!c.globalAlpha) return;
    const head = ((time / (2.6 + n%4 * .52) + n*.647) % 1) * 65;
    let prev: Point | undefined;
    c.beginPath();
    const trace: Point[] = [];
    for (let i=0; i<arc.length; i++) {
      const p = project(arc[i]);
      if (p.z <= 0) { prev = undefined; trace.length = 0; continue; }
      if (prev) c.lineTo(p.x,p.y); else c.moveTo(p.x,p.y);
      if (i > head - 9 && i <= head) trace.push(p);
      prev = p;
    }
    c.lineWidth = .85; c.strokeStyle = '#7ef9ff7d'; c.stroke();
    if (trace.length < 2) return;
    const start = trace[0], end = trace[trace.length-1];
    const light = c.createLinearGradient(start.x,start.y,end.x,end.y);
    light.addColorStop(0,'#60faff00'); light.addColorStop(1,'#b9fffc');
    c.strokeStyle = light; c.lineWidth = 1.6;
    c.beginPath(); trace.forEach(p => c.lineTo(p.x,p.y)); c.stroke();
    dot(c,end.x,end.y,1.24,'#f4fffe');
  });
  anchors.forEach((v, i) => {
    const {x,y,z} = project(v);
    if (z < .02 || y > 316) return;
    const pulse = (time * .45 + i*.31) % 1;
    c.globalAlpha = Math.min(1,z*5) * Math.max(.14, Math.min(1,power*2-(i%5)/4));
    // A single wave crosses the ground stations that are actually visible.
    const response=cue ? (cue.reply+cue.follow)*Math.max(0,1-Math.abs(x-402*cue.sweep)/100) : 0;
    c.globalAlpha=Math.min(1,c.globalAlpha*(1+response));
    halo(c,x,y,(i%3 ? 12 : 20)+Math.sin(pulse*tau)*3+12*response,'#55ffecca');
    dot(c,x,y,i%3 ? 1.8 : 2.9,'#d0ffff');
    if (i%3 === 0) {
      c.beginPath(); c.arc(x,y,4+pulse*10,0,tau); c.globalAlpha *= 1-pulse;
      c.strokeStyle = '#81fff3'; c.lineWidth=1.1; c.stroke();
    }
  });
  c.globalAlpha=1;
  const fade = c.createLinearGradient(0,100,0,300);
  fade.addColorStop(0,'#07132100'); fade.addColorStop(.62,'#06122144'); fade.addColorStop(1,'#06121e');
  c.fillStyle=fade; c.fillRect(0,100,402,200);
}
