import { tonearm } from './linkMotion';
import { controlCenter, sceneOrigin, viewHeight, viewWidth } from './mounts';
import type { SceneFrame } from './matrix';
import type { Illustration } from './scenes/drawing';
import { aero, abyss, paper } from './scenes/nature';
import { vinyl } from './scenes/design';
import { alpine } from './scenes/alpine';
import { letter } from './scenes/letter';
import { warp } from './scenes/warp';

const illustrations = new Map<string, Illustration>(Object.entries({aero, abyss, paper, alpine, vinyl, warp, letter}));

type Ctx = CanvasRenderingContext2D;
const tau = 2*Math.PI;
const rand = (n:number) => ((Math.sin(n*84.692+4)*15431.952)%1+1)%1;

function stops(gradient:CanvasGradient, colors:string[]) {
  for(let i=0;i<colors.length;i++)gradient.addColorStop(i/(colors.length-1),colors[i]);
  return gradient;
}
function halo(c:Ctx,x:number,y:number,w:number,h:number,color:string) {
  c.save();c.translate(x,y);c.scale(w,h);
  const gradient=c.createRadialGradient(0,0,0,0,0,1);
  gradient.addColorStop(0,color);
  gradient.addColorStop(1,color.slice(0,7)+'00');
  c.fillStyle=gradient;c.fillRect(-1,-1,2,2);c.restore();
}
function dot(c:Ctx,x:number,y:number,r:number,tone:string|CanvasGradient) {
  c.beginPath();c.arc(x,y,r,0,tau);c.fillStyle=tone;c.fill();
}
function field(c:Ctx,speed:number) {
  for(let i=1;i<=240;i++){
    const x=(rand(i*9)-.5)*665;
    const y=(rand(i*5)-.5)*254;
    c.globalAlpha=.48+.42*Math.cos(i*3.41+speed);
    c.fillStyle=i%3?'#fdedda':'#a7b6f6';
    const w=.4+rand(i)*1.05;
    c.fillRect(x,y,w,w);
    if(i%17===0)halo(c,x,y,3*w,3*w,'#fff8d672');
  }
  c.globalAlpha=1;
}

const flareDistance=81;
function eclipse(c:Ctx,t:number,level:number,glint:number) {
  c.fillStyle='#100f13';c.fillRect(-840,-360,1680,720);
  const r=67;
  c.save();
  c.rotate(-.22);
  c.globalAlpha=.26+.74*level;
  halo(c,0,0,327,100,'#c34e192f');
  halo(c,8,-4,240,40,'#e9792533');
  field(c,t);
  c.globalAlpha=.12+.88*level;
  halo(c,0,0,182,155,'#fb450597');
  const rim=c.createRadialGradient(0,0,r-1,0,0,r+57);
  for(const [at,tone] of [[0,'#fffadf'],[.045,'#ffda79'],[.12,'#ffa036c9'],[.35,'#f262106e'],[1,'#ed570000']] as const)
    rim.addColorStop(at,tone);
  dot(c,0,0,r+57,rim);
  // Fine tangential rays are a cached surface. Rotation is independent of
  // the flares so the corona does not move like a single flat bitmap.
  c.globalCompositeOperation='lighter';
  for(let i=0;i<3;i++){
    c.save(); c.rotate(t*(i===0?.041:-.022)+i*1.1);
    const rays=coronaRays()[i];
    c.strokeStyle=i===0?'#ffd38c63':i===1?'#ffa64846':'#ff8b2128';
    c.lineWidth=i===2?.7:.42;c.stroke(rays);c.restore();
  }
  for(let i=0;i<24;i++){
    const a=rand(i)*tau+Math.sin(t*.2+i)*.08;
    const amplitude=(.5+.5*Math.sin(t*.64+i*9.1))**2;
    const h=3+amplitude*(i%3===0?32:15);
    c.save();c.rotate(a);c.translate(r-3,0);
    c.beginPath();c.moveTo(0,-6);
    c.bezierCurveTo(h*.4,-3,h*1.4,-22,h,-7);
    c.bezierCurveTo(h*.6,-2,h*.6,10,-1,12);
    c.lineWidth=.78;c.strokeStyle='#ffa85075';c.stroke();c.restore();
  }
  const azimuth=.22+Math.sin(t*.21)*.045+(1-level)*1.28;
  const x=Math.cos(azimuth)*r,y=Math.sin(azimuth)*r;
  halo(c,x,y,43,35,'#ffa531b7');
  halo(c,x,y,75,2.8,'#ffbb3385');
  c.globalCompositeOperation='source-over';
  c.globalAlpha=1;
  const shadow=c.createRadialGradient(-7,8,16,0,0,r);
  stops(shadow,['#090a0f','#100f14','#121116','#1d1513','#311f19']);
  dot(c,0,0,r,shadow);
  c.globalAlpha=.24+.76*level;
  c.lineWidth=1.55;
  c.strokeStyle=stops(c.createLinearGradient(-r,r,r,-r),['#ffa530','#ff9241','#fff5bf','#ffffff']);
  c.stroke();
  c.globalCompositeOperation='lighter';
  c.lineWidth=1.1;c.strokeStyle='#ffc55e';
  c.beginPath();c.arc(0,0,r+1.5,azimuth-.66,azimuth+.66);c.stroke();
  const flare=(.88+.09*Math.cos(t*2.4))*(.65+level*.45)+glint*.65;
  halo(c,x,y,15*flare,13*flare,'#fff1c5');
  halo(c,x,y,28*flare,4*flare,'#ffb66b');
  halo(c,x,y,6*flare,23*flare,'#ff9d4c');
  dot(c,x,y,2.7*flare,'#ffffff');
  halo(c,-x,-y,11,11,'#fb9229a8');
  c.restore();
  // The diamond-ring flare sits on the fixed switch. As the eclipse opens
  // its leading edge sweeps up to the bolt and lights the surrounding gas.
  const reach=flareDistance;
  c.save();c.translate(reach,0);
  const energy=level*(.94+.06*Math.sin(t*2.6));
  c.globalCompositeOperation='lighter';
  c.globalAlpha=energy;
  halo(c,0,0,118,44,'#fc5b1587');
  halo(c,0,0,190,1.3,'#ffce659c');
  for(let i=0;i<15;i++){
    const a=(i-7)*.15+.04*Math.sin(t+i);
    c.save();c.rotate(a);
    halo(c,36,0,49+rand(i)*55,1.2,'#ff86294c');
    c.restore();
  }
  c.globalCompositeOperation='source-over';c.globalAlpha=1;
  const sun=c.createRadialGradient(-5,0,5,0,0,40+energy*12);
  sun.addColorStop(0,level>.4?'#fffbe6':'#f9d994');
  sun.addColorStop(.34,'#ffdb91');sun.addColorStop(.66,'#ff95203a');sun.addColorStop(1,'#ff862000');
  c.fillStyle=sun;c.fillRect(-56,-56,112,112);
  c.restore();
}
let corona:Path2D[] | undefined;
function coronaRays(){
  return corona ??= [0,1,2].map(ring=>{
  const rays=new Path2D();
  for(let i=0;i<600;i++){
    const a=tau*rand(i+ring*211),l=69+rand(i*2+ring)**3*(9+ring*9);
    const factor=ring===0?.015:.05;
    const bend=Math.sin(a*18)*factor;
    rays.moveTo(66*Math.cos(a),66*Math.sin(a));
    rays.quadraticCurveTo(69*Math.cos(a+bend*.3),69*Math.sin(a+bend*.3),l*Math.cos(a+bend),l*Math.sin(a+bend));
  }
  return rays;
  });
}

export const procedural=(id:string)=>illustrations.has(id)||id==='matrix'||id==='eclipse';
export function createGalleryScene(c:Ctx,id:string,thumbnail:boolean) {
  const draw = illustrations.get(id);
  return (clock:number,signal:SceneFrame)=>{
    const {width,height}=c.canvas;
    const k=Math.min(height/viewHeight(id),width/viewWidth(id,thumbnail));
    const zoom=id==='eclipse' ? k*1.13 : k;
    const offset=id==='vinyl' ? tonearm.pivot : id==='eclipse' ? flareDistance : 0;
    const centre=offset
      ? controlCenter(width,height)-zoom*offset : width*sceneOrigin(id,thumbnail);
    c.save();c.setTransform(zoom,0,0,zoom,centre,height/2);
    const power=signal.drive.position;
    if(draw) draw(c,clock,signal.daylight!==false,thumbnail,signal);
    else if(id==='eclipse')eclipse(c,clock,power,signal.cue?.reply ?? 0);
    c.restore();
  };
}
