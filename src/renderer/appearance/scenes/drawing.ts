import type { SceneFrame } from '../matrix';

/** Coordinates share the projection used by the interactive foreground.
 * Thumbnails reduce detail, keeping the foreground aligned to its mount. */
export type Pen = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
export type Illustration = (c: Pen, t: number, day: boolean, small: boolean, signal: SceneFrame) => void;

export const tau = 2 * Math.PI;

/** The caller has applied the scene's uniform scale and translation.
 * Repeat in world space so a resize never changes the phase of a journey. */
export function viewport(c:Pen) {
  const {a,d,e,f}=c.getTransform();
  return {left:-e/a, right:(c.canvas.width-e)/a, top:-f/d, bottom:(c.canvas.height-f)/d};
}
export function firstCopy(position:number, start:number, spacing:number) {
  return position+Math.ceil((start-position)/spacing)*spacing;
}
export function gradient(c:Pen,x0:number,y0:number,x1:number,y1:number,...stops:string[]) {
  const paint=c.createLinearGradient(x0,y0,x1,y1);
  stops.forEach((color,i)=>paint.addColorStop(i/(stops.length-1),color));
  return paint;
}
export function backdrop(c:Pen,...colors:string[]){
  c.fillStyle=gradient(c,0,-110,0,110,...colors);
  c.fillRect(-1400,-410,2800,820);
}
export function disc(c:Pen,x:number,y:number,r:number,paint:Paint) {
  c.fillStyle=paint;c.beginPath();c.arc(x,y,r,0,tau);c.fill();
}
export function light(c:Pen,x:number,y:number,r:number,color:string) {
  const paint=c.createRadialGradient(x,y,0,x,y,r);
  paint.addColorStop(0,color);paint.addColorStop(1,color.slice(0,7)+'00');
  disc(c,x,y,r,paint);
}
export function line(c:Pen,d:string|Path2D,color:Paint,width=1) {
  c.strokeStyle=color;c.lineWidth=width;
  c.stroke(typeof d==='string'?new Path2D(d):d);
}
export function shape(c:Pen,d:string|Path2D,color:Paint) {
  c.fillStyle=color;c.fill(typeof d==='string'?new Path2D(d):d);
}
export function points(c:Pen,pairs:number[],color:Paint) {
  c.fillStyle=color;c.beginPath();c.moveTo(pairs[0],pairs[1]);
  for(let i=2;i<pairs.length;i+=2)c.lineTo(pairs[i],pairs[i+1]);
  c.closePath();c.fill();
}
/** Repeatable positions avoid jitter and per-frame random allocation. */
export function seed(index:number) {
  const n=Math.sin(index*15.396+12.6)*35761.454;
  return n-Math.floor(n);
}
