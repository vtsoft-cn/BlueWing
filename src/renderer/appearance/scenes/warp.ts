import { controlX } from '../mounts';
import { type Illustration, type Pen, backdrop, gradient, light, line, seed } from './drawing';

const rays = Array.from({length:96}, (_,i) => {
  const angle = seed(i+4) * Math.PI * 2;
  return {x:Math.cos(angle), y:Math.sin(angle)*.54,
    offset:seed(i+82), length:3+seed(i+13)*34, rate:.08+seed(i+36)*.2};
});

// Local origin is the vanishing point. At z=1 the three corners are
// (0,-108), (100,42), (-100,42). The lower edge meets the road.
function beam(c:Pen,x:number,y:number,u:number,v:number,color:string,width:number) {
  c.beginPath(); c.moveTo(x,y); c.lineTo(u,v);
  c.lineWidth=width; c.strokeStyle=color; c.stroke();
}
function halo(c:Pen,x:number,y:number,rx:number,ry:number,color:string) {
  c.save(); c.translate(x,y); c.scale(1,ry/rx); light(c,0,0,rx,color); c.restore();
}

function arch(c:Pen,shape:Path2D,scale:number,day:boolean,hero:boolean) {
  c.save(); c.scale(scale,scale);
  const rail=gradient(c,-99,0,99,0,'#2adfff','#8256ff','#eb72ff','#ff4eb7');
  line(c,shape,rail,hero?25:10);
  line(c,shape,day?'#3c3382':'#180d49',hero?22:7);
  line(c,shape,gradient(c,-72,-53,78,20,'#a8e7ff','#5a54c9','#361c81','#cb67ff'),hero?17:4);
  line(c,shape,'#100b40',hero?13:3);
  if (hero) {
    c.setLineDash([24,2,7,2,3,2,40,5]);
    line(c,shape,'#958ff5',10);
    c.setLineDash([]); line(c,shape,'#100936',8);
  }
  line(c,shape,rail,hero?6:3);
  line(c,shape,'#fff7ff',hero?2.6:1.45);
  c.restore();
}

export const warp:Illustration=(c,t,day,small,signal)=>{
  const idle=signal.state==='offline', charging=signal.state==='connecting';
  const power=signal.drive.position;
  const archPath=new Path2D('M-87 42 Q-100 42 -93 31 L-6 -99 Q0 -108 6 -99 L93 31 Q100 42 87 42 Z');
  backdrop(c,...(day?['#c6d4ff','#f3ebff','#8c8bf6']:['#080728','#261252','#070921']));
  c.translate(0,14);
  c.lineCap='round'; c.lineJoin='round';
  light(c,-32,-37,183,day?'#7a7add74':'#643bf680');
  light(c,62,4,157,day?'#ea90ff95':'#ce00ff5c');

  // Longitudinal ribs share the same projection as the stream of particles.
  for(let i=-7;i<=7;i++) {
    const x=i*15, y=-110+Math.abs(i)*21;
    for(const side of [-1,1]) {
      beam(c,x,y,x*5,y*5,day?'#61509a30':'#99a6fd30',.85);
      beam(c,x+side*3,y,x*5+side*15,y*5,day?'#ffffff60':'#9988ff18',.65);
    }
  }
  const ground=gradient(c,0,0,0,126,...(day?['#eeeaff','#b9c6ff','#6567cb']:['#5a3783','#130f41','#030819']));
  c.fillStyle=ground;c.fillRect(-980,0,1960,445);
  for(let i=-14;i<=14;i++)beam(c,0,0,i*43,145,day?'#5361ac62':'#878bff50',.8);
  for(let i=0;i<13;i++) {
    const y=132/(14-i-(t*.32)%1);
    beam(c,-600,y,600,y,day?'#ffffff83':'#9c90ff48',.72);
  }
  // Behind the main aperture each arch is equally spaced in world distance.
  for(let i=7;i>=1;i--){
    const s=(.52+.48*power)/(1+i*.57);
    const {cue}=signal;
    // One ripple travels from the vanishing point to the near frame.
    const wave=cue ? Math.max(0,1-Math.abs(8-i-cue.sweep*8)/1.7)*Math.sin(cue.sweep*Math.PI) : 0;
    c.globalAlpha=.2+s*.64+wave*.37;
    arch(c,archPath,s,day,false);
  }
  c.globalAlpha=1;
  const glowLeft=day?'#1888ff9e':'#105dffce',glowRight=day?'#f834ca95':'#e50effb4';
  halo(c,-68,44,87,16,glowLeft);halo(c,70,44,85,18,glowRight);
  // Reflected frame below the track. Keep these rails free of blown highlights.
  c.save();c.translate(0,84);c.scale(1,-1);c.globalAlpha=.3;
  line(c,archPath,gradient(c,-96,0,96,0,'#1ebfff','#9358ff','#ff5bfc'),7);
  line(c,archPath,'#f1caff',1.6);c.restore();
  c.globalAlpha=.44+.56*power;
  arch(c,archPath,.79+.21*power,day,true);
  c.globalAlpha=.39;
  arch(c,archPath,1.85,day,false);
  c.globalAlpha=1;

  // Near and far lanes move in opposite directions. Wrap past the viewport
  // so a new highlight never jumps across the central light source.
  for(const side of [-1,1]){
    const color=side<0?'#00dfff':'#ff49b9';
    for(const n of [0,1,2]){
      const x=side*(.49+n*.54);
      beam(c,0,1,130*x,131,'#281255',n===0?7:4);
      beam(c,0,1,130*x,131,color,n===0?3:1.8);
      beam(c,0,1,130*x,131,'#ffffffb6',.8);
      if(idle)continue;
      const travel=(t*(.35+n*.035)+n*.31)%1;
      const y=13/(1.07-(side<0?travel:1-travel));
      const opacity=Math.min(1,(y-11)/13);
      c.globalAlpha=opacity;
      beam(c,x*y,y+1,x*y*1.33,y*1.33+1,'#ffffff',.9+y*.029);
      halo(c,x*y,y+1,4+y*.13,2+y*.05,color+'ec');
      c.globalAlpha=1;
    }
  }
  const count=small?24:rays.length;
  for (let i=0;i<count;i++) {
    const ray=rays[i], z=(ray.offset+t*ray.rate)%1;
    const r=42/(.04+z);
    if(r>450)continue;
    c.globalAlpha=(1-z)*(.35+.56*power);
    const end=r+ray.length*(idle?.1:1);
    beam(c,ray.x*r,ray.y*r,ray.x*end,ray.y*end,
      i%4===0?'#ffffff':ray.x<0?'#82eaff':'#ffc6ff',i%8===0?1.2:.58);
  }
  c.globalAlpha=1;
  const energy=power*(.94+.06*Math.sin(t*2.4));
  halo(c,0,0,87,76,day?'#7841ffcf':'#7f26ffdb');
  halo(c,0,0,34+energy*31,17+energy*22,'#c52cffb0');
  halo(c,0,0,125,1+energy*3,'#ffd6ffef');
  halo(c,0,0,48,32,charging?'#ffcbe4':'#eab4ff');
  halo(c,0,0,25,energy*8+2,'#fff9fc');
  // The accelerator is a marking on the outward light lane.
  {
    const x=controlX(c),y=-14;
    c.save();
    for(const sign of [-1,1]){
      const track=y+sign*24;
      const lane=`M11 0 C68 ${track*.8} ${x-61} ${track} ${x} ${track} H${x+250}`;
      line(c,lane,day?'#8247cc65':'#8864cd66',1.8);
      line(c,lane,day?'#814ea5ab':'#dfd4ffb0',.7);
      c.save();c.globalAlpha=.85*energy;
      c.setLineDash([7,6,26,168]);c.lineDashOffset=-signal.drive.travel*78+sign*26;
      line(c,lane,sign<0?(day?'#3183ed':'#80f2ff'):'#ff59bd',2.25);
      c.restore();
    }
    halo(c,x,y,49,38,day?'#f1eaffff':'#21104dff');
    halo(c,x,y,32,28,day?'#faf5ff':'#291650');
    c.restore();
  }
  for(const [x,y,tone] of [[-92,39,'#4dffff'],[92,39,'#ff69e2'],[0,-101,'#ceaaff']] as const) {
    light(c,x,y,14+energy*8,tone+'bd');halo(c,x,y,13,2,'#ffffff');
  }
};
