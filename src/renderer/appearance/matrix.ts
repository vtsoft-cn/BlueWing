/** A small orthographic scene for the Matrix theme. The board is cached at
 * device resolution. Only the prism, its lighting and traffic are animated. */
import type { Drive, LinkState } from './linkMotion';
import type { WingCue } from './wingCue';
import { controlX, sceneOrigin, viewHeight, viewWidth } from './mounts';
type Ctx = CanvasRenderingContext2D;
type Point = [number,number];
type Paint = string | CanvasGradient;
export type CoreState = { state?: LinkState; down?: number; up?: number; daylight?: boolean };
// Native clients animate independent foregrounds above a pre-rendered background.
export type SceneFrame = CoreState & {drive:Drive; backgroundOnly?:boolean; cue?:WingCue};

const TAU = 2*Math.PI;
const horizontal = .405;
const vertical = Math.sqrt(1-horizontal**2);
const hash = (n:number) => (Math.sin(n*123.789)*43758.54%1+1)%1;
const aqua = '#48edff', blue = '#408bff', violet = '#9471ff';

function path(c:Ctx, pts:Point[], fill?:Paint, stroke?:Paint, width=1, closed=true) {
  c.beginPath();
  for (const [x,y] of pts) c.lineTo(x,y);
  if(closed)c.closePath();
  if(fill){c.fillStyle=fill;c.fill();}
  if(stroke){c.lineWidth=width;c.strokeStyle=stroke;c.stroke();}
}
function line(c:Ctx,pts:Point[],stroke:Paint,width=1){path(c,pts,undefined,stroke,width,false);}
function grad(c:Ctx,x0:number,y0:number,x1:number,y1:number,...colors:string[]) {
  const g=c.createLinearGradient(x0,y0,x1,y1);
  colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
  return g;
}
function glow(c:Ctx,x:number,y:number,r:number,ry:number,tone:string) {
  c.save();
  c.translate(x,y);c.scale(r,ry);
  const g=c.createRadialGradient(0,0,0,0,0,1);
  g.addColorStop(0,tone);g.addColorStop(1,tone.slice(0,7)+'00');
  c.fillStyle=g;c.fillRect(-1,-1,2,2);
  c.restore();
}
function arc(c:Ctx,r:number,y:number,start:number,sweep:number,color:string,width=1,ratio=horizontal) {
  c.beginPath();
  c.ellipse(0,y,r,r*ratio,0,start,start+sweep);
  c.lineWidth=width;c.strokeStyle=color;c.stroke();
}
function point(x:number,z:number,y=0):Point{return [x,z*horizontal-y*vertical];}
function boardPoint(x:number,z:number):Point{return point((x-z)*.707,(x+z)*.707);}
function circle(c:Ctx,[x,y]:Point,r:number,fill:Paint){
  c.beginPath();c.arc(x,y,r,0,TAU);c.fillStyle=fill;c.fill();
}
function light(c:Ctx,[x,y]:Point,r:number,tone:string){
  glow(c,x,y,r*6,r*6,tone+'8a');
  circle(c,[x,y],r,'#efffff');
}
function face(c:Ctx,r:number,angle:number,height:number,depth:number,edge:string,fill:Paint,glass=false) {
  const corners=Array.from({length:4},(_,i)=>{
    const a=i*Math.PI/2+angle;
    return [r*Math.cos(a),r*Math.sin(a)] as Point;
  });
  const vertices=(h:number)=>corners.map(([x,z])=>point(x,z,h));
  const top=vertices(height),base=vertices(height-depth);
  const sides=[0,1,2,3].sort((i,j)=>corners[i][1]+corners[(i+1)%4][1]-corners[j][1]-corners[(j+1)%4][1]);
  for(const i of sides) {
    const j=(i+1)%4;
    if(corners[i][1]+corners[j][1]<-.001){
      if(glass)line(c,[top[i],base[i],base[j]],edge+'51',.7);
      continue;
    }
    const ice=edge==='#2466ce';
    const color=top[i][0]+top[j][0]<0 ? (ice?'#149eff':aqua) : (ice?'#4942e9':violet);
    const side=glass
      ? grad(c,...top[i],...base[j],color+'b4',blue+'38',color+'08',blue+'41',color+'ac')
      : grad(c,...top[i],...base[j],'#142f64','#0f1b3a','#101838','#24457e');
    path(c,[top[i],top[j],base[j],base[i]],side,edge+(glass?'bf':'81'),.85);
    if(glass){
      line(c,[top[i],base[i]],color,1.4);
      for(let layer=1;layer<=4;layer++){
        const dy=depth*vertical*layer/5;
        line(c,[[top[i][0],top[i][1]+dy],[top[j][0],top[j][1]+dy]],color+'5f',.45);
      }
    }
  }
  path(c,top,fill,edge,glass?1.35:.9);
  return top;
}

type Trace={ points:Point[]; lengths:number[]; length:number; hue:string; out:boolean; seed:number };
function makeTraces(){
  const traces:Trace[]=[];
  for(let side=0;side<4;side++){
    const a=side*Math.PI/2+Math.PI/4;
    const cos=Math.cos(a),sin=Math.sin(a);
    for(let i=0;i<13;i++){
      const seed=hash(side*33+i+8);
      const offset=(i-6)*7;
      const d=80+Math.abs(i-6)*4+seed*9;
      const drift=offset*.97;
      const tail=148+196*hash(i+side*7);
      const coords:Point[]=[[47,offset],[d,offset],[d+Math.abs(drift),offset+drift],[tail,offset+drift],[tail+55,offset+drift+55*(i%2?1:-1)],[tail+130,offset+drift+55*(i%2?1:-1)]];
      const points=coords.map(([x,z])=>point(x*cos-z*sin,x*sin+z*cos));
      const lengths=points.slice(1).map(([x,y],i)=>Math.hypot(points[i][0]-x,points[i][1]-y));
      traces.push({points,lengths,length:lengths.reduce((s,v)=>s+v,0),hue:i%3===0?violet:i%2?aqua:blue,out:(i+side)%2===0,seed});
    }
  }
  return traces;
}
function position(track:Trace,distance:number):Point{
  let d=Math.max(distance,0);
  for(let i=0;i<track.lengths.length;i++){
    const length=track.lengths[i];
    if(d<=length&&length>0){
      const [x,y]=track.points[i], [u,v]=track.points[i+1];
      return [x+(u-x)*d/length,y+(v-y)*d/length];
    }
    d-=length;
  }
  return track.points[track.points.length-1];
}
function drawBoard(c:Ctx,tracks:Trace[],day:boolean){
  c.fillStyle=day?'#e9f5ff':'#050c20';c.fillRect(-1200,-600,2400,1200);
  glow(c,-60,8,370,160,day?'#57c6ff85':'#0744957a');
  glow(c,102,42,280,153,day?'#8077ff4f':'#4329b34c');
  for(let axis=-25;axis<=25;axis++){
    const x=axis*24;
    line(c,[boardPoint(-660,x),boardPoint(660,x)],'#4b89ff24',.65);
    line(c,[boardPoint(x,-660),boardPoint(x,660)],'#4b89ff24',.65);
  }
  for(let i=0;i<440;i++){
    const [x,y]=boardPoint((Math.floor(hash(2*i)*31)-15)*24,(Math.floor(hash(2*i+1)*31)-15)*24);
    c.fillStyle='#79b9ff5e';c.fillRect(x-.7,y-.5,1.4,1);
  }
  for(const t of tracks){
    line(c,t.points,(day?(t.out?'#5949b4':'#0766d1'):t.hue)+(t.seed>.57?'73':'38'),.5+t.seed*.46);
    const joint=t.points[1+t.points.length%3];
    circle(c,joint,1.1,t.hue+'b0');
    circle(c,t.points[3],1.7,t.hue+'82');
    circle(c,t.points[3],.85,day?'#ffffff':'#071937');
  }
  for(let i=0;i<85;i++){
    const x=(hash(i+8)-.5)*580,y=(hash(i+127)-.5)*228;
    if(Math.abs(x)<70||Math.abs(x)>270)continue;
    const r=1+hash(i)*2;
    path(c,[[x-r,y],[x,y-r*.45],[x+r,y],[x,y+r*.45]],i%3?'#5d90f070':'#83e9ff88');
  }
  for(let i=0;i<96;i++){
    const a=i*TAU/96,r=117;
    const k=i%4===0?7:2.7;
    line(c,[point(r*Math.cos(a),r*Math.sin(a)),point((r+k)*Math.cos(a),(r+k)*Math.sin(a))],'#69ccff88',.78);
  }
  arc(c,112,0,0,TAU,'#72c7ff53',.8);
  arc(c,135,0,0,TAU,'#3881dd5b',.6);
}

function drawPrism(c:Ctx,t:number,power:number,scanning:boolean,day:boolean) {
  const angle=.18+t*.36;
  const top=105+Math.sin(t*1.28)*3+power*5;
  const center=top-34;
  glow(c,0,-6,136,44,'#147bfd94');
  for(let i=0;i<4;i++){
    const start=i*Math.PI/2-t*.13;
    arc(c,104,0,start,1.04,i%2?'#6584ed':'#45cfff',1.2);
    arc(c,126,0,-start,.35,i%2?'#906eff':'#3fb9f8',.72);
    arc(c,109,0,start+.1,.12,'#9eeaff',2);
  }
  const platform=day ? grad(c,-80,-6,67,32,'#639fea','#d6ffff','#77a9ff','#1c4ed4') : grad(c,-80,-6,67,32,'#2261a0','#092044','#070f26','#273281');
  face(c,89,.065,0,8,blue,platform);
  face(c,84,.065,6,4,aqua,platform);
  face(c,76,.065,12,5,'#78ccfc',platform);
  glow(c,0,-11,76,30,'#0692ff');
  arc(c,52,-12,0,TAU,'#2776d2',2.5);
  arc(c,45,-12,0,TAU,'#7de9ff',1.15);
  arc(c,38,-12,0,TAU,'#efffff',.45);
  glow(c,0,-12,36,14,'#8bffff');
  c.save();
  c.globalAlpha=.21+.79*power;
  if(!day)c.globalCompositeOperation='lighter';
  path(c,[[-32,-12],[-59,-147],[59,-147],[32,-12]],grad(c,0,0,0,-126,'#1b9bffb7','#317aff31','#553aff00'));
  for(let i=0;i<32;i++) {
    const x=(hash(i*17)-.5)*99,y=-21-((t*(.09+.12*hash(i+4))+hash(i+1))%1)*131;
    line(c,[[x,-11],[x*1.32,-170]],grad(c,0,-11,0,-170,i%3?'#12bfff21':'#6131fb44','#008aff00'),.68);
    circle(c,[x*1.1,y],hash(i)*1.13,i%2?'#5fceff':'#b499ff');
  }
  glow(c,0,-center,98,92,day?'#166dffa8':'#2244b7aa');
  c.restore();
  arc(c,77,-center*.87,Math.PI,Math.PI,'#6590fd8e',.82);
  arc(c,77,-center*.87,Math.PI+(t*.83)%2.3,.6,'#9e8cff',1.25);
  const y=-center*vertical;
  c.save();
  c.globalAlpha=.25+.75*power;
  glow(c,0,y,65,57,'#138aff');
  const inner=face(c,24,-angle*1.3,center+16,32,aqua,grad(c,-19,y,21,y,'#49dcffab','#bfbaffb0'),true);
  glow(c,1,y,35,34,'#1c7bfc');
  for(const v of inner)light(c,v,1.3,aqua);
  c.restore();
  const topFace=day ? grad(c,-38,y-26,48,y-48,'#d7ffffda','#5ee1ff90','#1b66ff93','#b9b6ffe3') : grad(c,-38,y-26,48,y-48,'#92ffffb5','#2cb6fe67','#6579ffa0','#caa3ffe3');
  const corners=face(c,49,angle,top,68,day?'#2466ce':'#9eefff',topFace,true);
  const ring=corners.map(([x,z]):Point=>[x*.83,(z+top*vertical)*.83-top*vertical]);
  path(c,ring,undefined,'#d2fffff2',.8);
  for(const [x,v] of corners) {
    light(c,[x,v],1.65,aqua);
    if(v>-top*vertical)light(c,[x,v+68*vertical],1.4,violet);
  }
  // A projection on the translucent prism, illuminated by the circuit board.
  glow(c,0,-68,37,39,day?'#143588eb':'#071654e8');
  arc(c,77,-center*.87,0,Math.PI,'#6cbbffa3',.72);
  for (let i=0;i<3;i++) {
    const a=(t*.64+i*TAU/3)%TAU;
    if(a>Math.PI)continue;
    const x=77*Math.cos(a),z=77*horizontal*Math.sin(a)-center*.87;
    arc(c,77,-center*.87,a-.41,.41,'#6bedff',1.05);
    light(c,[x,z],2.4,aqua);
    glow(c,x,z,17,2.1,'#bbeeff');
  }
  if(scanning) {
    const height=top-68*(.5+.5*Math.sin(t*4.2));
    const scan=corners.map(([x,v]):Point=>[x*1.09,(v+top*vertical)*1.09-height*vertical]);
    path(c,scan,'#b2fcff59','#e1fcff',1.5);
    glow(c,0,-height*vertical,80,9,'#36edff7e');
  }
}
const energy=(speed=0)=>Math.min(1,Math.log1p(Math.max(0,speed)/16384)/7);
// Traces from the edge connector physically meet the prism's platform.
function connector(c:Ctx,t:number,level:number,day:boolean,cue?:WingCue) {
  const x=controlX(c),y=-41;
  const cyan=day?'#007ec9':'#47e8ff';
  c.save();
  for(let i=-1;i<=1;i++) {
    const start:Point=[x-30,y+i*7],bend:Point=[x-52+i*6,y+i*7],end:Point=[63+i*6,-6+i*5];
    line(c,[start,bend,end],day?'#a5cae7':'#0c1a46',2.6);
    line(c,[start,bend,end],i?cyan:'#a284fa',.98);
    if(cue && i===0 && cue.sweep>0 && cue.sweep<1) {
      const u=cue.sweep;
      const p:Point=[end[0]+(bend[0]-end[0])*u,end[1]+(bend[1]-end[1])*u];
      c.globalAlpha=Math.sin(u*Math.PI);light(c,p,3.25,violet);c.globalAlpha=1;
    }
    if(level>0) {
      const u=(t*.71+i*.26+1)%1;
      const pulse:Point=[bend[0]+(end[0]-bend[0])*u,bend[1]+(end[1]-bend[1])*u];
      c.globalAlpha=level;light(c,pulse,1.52,cyan);c.globalAlpha=1;
    }
  }
  c.translate(x,y);glow(c,0,0,65,49,'#1181ef99');
  for(let i=0;i<4;i++){
    for(let j=-2;j<=2;j++){
      const u=j*7;
      line(c,[[u,30],[u,38]],'#0c2146',4);
      line(c,[[u,30],[u,37]],level>.25?'#77d5fa':'#7d96b5',1.8);
    }
    c.rotate(Math.PI/2);
  }
  const die:Point[]=[[-32,-19],[-19,-32],[24,-32],[32,-24],[32,19],[19,32],[-24,32],[-32,24]];
  path(c,die,grad(c,0,-32,0,33,'#163461','#071632','#081021'),day?'#235693':'#72cffd',1.4);
  c.scale(.87,.87);path(c,die,undefined,'#557ab5',.8);
  c.globalAlpha=level;
  line(c,[[-32,-19],[-19,-32],[-5,-32]],aqua,2.4);
  line(c,[[32,19],[19,32],[5,32]],violet,2.4);
  glow(c,0,0,34,36,'#1675a964');c.restore();
}

export function createMatrix(c:Ctx,thumbnail:boolean) {
  const traces=makeTraces();
  const board=document.createElement('canvas');
  const layer=board.getContext('2d',{alpha:false});
  let prev=-1,up=0,down=0,wasDay=false;
  return (now:number, input:SceneFrame)=>{
    const state=input.state??'online',day=input.daylight===true;
    const scanning=state==='connecting';
    const intensity=input.drive.position;
    const delta=prev<0?0:Math.max(0,Math.min(.12,now-prev));
    prev=now;
    down+=delta*(.15+.66*energy(input.down));
    up+=delta*(.16+.65*energy(input.up));
    const {width:w,height:h}=c.canvas;
    const k=Math.min(h/viewHeight('matrix'),w/viewWidth('matrix',thumbnail));
    const x=w*sceneOrigin('matrix',thumbnail),y=h*.5+41*k;
    if(layer&&(w!==board.width||h!==board.height||day!==wasDay)){
      wasDay=day;
      board.width=w;board.height=h;
      layer.setTransform(k,0,0,k,x,y);
      drawBoard(layer,traces,day);
    }
    c.resetTransform();
    c.fillStyle=day?'#e8f5fe':'#050c20';c.fillRect(0,0,w,h);
    c.save();
    c.globalAlpha=.52+.48*intensity;
    if(layer)c.drawImage(board,0,0);
    c.setTransform(k,0,0,k,x,y);
    c.lineJoin='round';c.lineCap='round';
    if(intensity>.01) {
      c.globalAlpha=intensity;
      for(const trace of traces){
        if(trace.seed<.37)continue;
        const t=trace.seed+(trace.out?up:down)*(.5+trace.seed*.6);
        const d=trace.length*(trace.out?t%1:1-t%1);
        const end=position(trace,d);
        const start=position(trace,d+(trace.out?-1:1)*(12+trace.seed*39));
        const color=day?(trace.out?'#623bdf':'#0773dc'):(trace.out?'#ac87ff':'#5feeff');
        if(Math.hypot(end[0]-start[0],end[1]-start[1])>1){
          const pts:Point[]=[];
          let s=0;
          for(let index=0;index<trace.lengths.length;index++){
            s+=trace.lengths[index];
            if(trace.out?s<d&&s>d-(12+trace.seed*39):s>d&&s<d+(12+trace.seed*39))
              pts.push(trace.points[index+1]);
          }
          line(c,[start,...(trace.out?pts:pts.reverse()),end],
            grad(c,...start,...end,color+'00',color),1.35);
          light(c,end,1.34,color);
        }
      }
    }
    c.globalAlpha=1;
    connector(c,input.drive.travel,intensity,day,input.cue);
    drawPrism(c,now,intensity,scanning,day);
    c.restore();
  };
}
