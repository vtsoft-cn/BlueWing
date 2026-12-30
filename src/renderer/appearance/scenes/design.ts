import { platterAngle, smooth, tonearm, tonearmPose, type Drive } from '../linkMotion';
import { type Illustration, type Pen, disc, gradient, light, line, seed, shape, tau } from './drawing';

function ring(c:Pen,r:number,color:string|CanvasGradient,width=1,from=0,to=tau) {
  c.beginPath(); c.arc(0,0,r,from,to);
  c.strokeStyle=color; c.lineWidth=width; c.stroke();
}

function metal(c:Pen,start:number,end:number) {
  return gradient(c,start,0,end,0,'#302929','#918477','#faf2da','#fdf9f3','#998d80','#48454a','#b8ac95');
}

function placeSleeve(c:Pen,reveal:number) {
  c.translate(-62-21*reveal,-1);c.rotate(-.035-.1*reveal);
  c.scale(.972,.972);
}

// The plinth, grooves and jacket are independent of the turning label.
function plinth(c:Pen,day:boolean,position:number) {
  const tone=day?['#f2cfaa','#fff0d5','#e9c096','#bd8970']:['#1d1820','#563039','#834536','#301f24'];
  c.fillStyle=gradient(c,-220,-40,150,120,...tone);
  c.fillRect(-1200,-420,2400,840);
  light(c,78,-138,229,day?'#fff6d9':'#ffb373a1');
  c.save();
  // Pull out the sleeve first. On shutdown the arm clears the grooves
  // before the illustrated sleeve slides back under the record.
  const reveal=smooth(position,0,.72);
  placeSleeve(c,reveal);
  c.fillStyle='#0e06162b';c.fillRect(-95,-86,185,187);
  c.fillStyle='#ffc491';c.fillRect(-93,-93,186,186);
  c.fillStyle=gradient(c,0,-93,0,93,'#211832','#9e395a','#ff7752','#ffbe7c','#381e3b');
  c.beginPath();c.rect(-92,-92,184,184);c.fill();c.clip();
  for(let i=1;i<44;i++)disc(c,-91+seed(i)*93,-86+seed(33*i)*67,.21+seed(13*i)*.65,'#ffdec0');
  const sand=gradient(c,-47,-42,-47,20,'#fff4b0','#ffcf66','#ff6749');
  c.save();disc(c,-45,-11,31,sand);c.clip();
  for(let i=1;i<=6;i++){
    c.fillStyle='#ef6649';c.fillRect(-76,-13+6*i,64,.55+i*.46);
  }
  c.restore();
  shape(c,'M-96 -24 L-85 -18 L-79 -19 L-64 -4 L-57 -4 L-48 4 L-30 8 L-18 14 H-96Z','#a23a4a');
  shape(c,'M-94 -12 L-87 -9 L-80 -10 L-64 3 L-57 4 L-54 8 L-39 13 H-94Z','#3d203a');
  c.fillStyle=gradient(c,0,12,0,86,'#ffb165','#d44f4d','#6b2540','#2d1d36');c.fillRect(-94,12,192,81);
  for(let i=1;i<68;i++){
    const span=seed(11*i)*23+2;
    c.fillStyle=i%3?'#ffcd75af':'#e95549b5';
    c.fillRect(-45-span/2+21*(seed(i)-.5),12+seed(i*9)*50,span,.36+seed(i+2)*1.48);
  }
  shape(c,'M-95 14 L-84 20 L-79 22 L-71 22 L-50 38 L-53 44 L-23 65 L0 99 H-94Z','#271c33');
  shape(c,'M-36 94 L-42 81 L-76 56 L-95 55 V94Z','#191523');
  for(let i=0;i<8;i++){
    const x=-90+i*3,y=25+i*1.7;
    const h=11+seed(i+88)*29;
    shape(c,`M${x} ${y-h} l-2 ${h*.48} h1 l-3 ${h*.3} h1 l-3 ${h*.3} h12 l-3 ${-h*.3} h1 l-3 ${-h*.3} h1Z`,'#25192d');
  }
  for (let i=0;i<3;i++){
    const x=-52+i*11,y=-55-Math.sin(i*2.1)*6;
    line(c,`M${x} ${y} q3 -1 5 2 q2 -3 5 -3`,'#2e1830',1.1);
  }
  c.fillStyle='rgba(27,18,36,'+(.14*(1-reveal))+')';
  c.fillRect(-93,-93,186,186);
  c.restore();
}

export function base(c:Pen,day:boolean,position:number) {
  plinth(c,day,position);
  c.save();c.translate(-4,6);
  const shadow=c.createRadialGradient(0,0,95,0,0,124);
  shadow.addColorStop(0,'#100603ee');shadow.addColorStop(.36,'#0e030059');shadow.addColorStop(1,'#19090000');
  disc(c,0,0,131,shadow);c.restore();
  disc(c,0,4,105,'#0f0b0b');
  disc(c,0,1,104.5,gradient(c,-90,75,76,-77,'#4c4040','#b49476','#2f2524','#d2c2ae','#311c19','#ffeed1'));
  disc(c,0,0,102.3,'#141314');
  ring(c,101.2,'#fff0d66b',.65);
  disc(c,0,0,99,'#010208');
  const sheen=c.createConicGradient(-.81,0,0);
  const colors=['#737689','#2a2b36','#101118','#121218','#131319','#07080c','#0c0c0f','#131114','#231f1e','#403931','#2b2726','#121013','#0e0d11','#08080d','#101019','#212431'];
  colors.forEach((color,i)=>sheen.addColorStop(i/colors.length,color));
  sheen.addColorStop(1,colors[0]);
  disc(c,0,0,98.2,sheen);
  for (const a of [-.81,2.32]) {
    ring(c,69,'#fff5d81c',55,a-.12,a+.091);
    ring(c,69,'#fffbe119',55,a-.071,a+.03);
  }
  for(let i=0;i<105;i++){
    const r=96.5-i*.536;
    ring(c,r,i%2?'#03020655':'rgba(255,248,233,'+(.052+.11*seed(i))+')',.32+seed(91+i)*.24);
  }
  for(const r of [41,54,66,73,85,95]){
    ring(c,r,'#00000a7a',1.15);
    ring(c,r+.92,'#ffffea41',.45);
  }
  ring(c,98.3,'#fffbe345',.65);ring(c,39.4,'#06040782',3);
}

// Cache the sleeve, fixed reflections and grooves while the disc spins.
const layers=new WeakMap<Pen,{day:boolean,position:number,surface:HTMLCanvasElement}>();
function drawBase(c:Pen,day:boolean,position:number) {
  if(position>0 && position<1) {base(c,day,position);return;}
  const {width,height}=c.canvas;
  let cache=layers.get(c);
  if(!cache || cache.surface.width!==width || cache.surface.height!==height || cache.day!==day || cache.position!==position) {
    const surface=document.createElement('canvas');
    surface.width=width;surface.height=height;
    const pen=surface.getContext('2d');
    if(!pen){base(c,day,position);return;}
    pen.setTransform(c.getTransform());base(pen,day,position);
    cache={day,position,surface};layers.set(c,cache);
  }
  c.save();c.resetTransform();c.drawImage(cache.surface,0,0);c.restore();
}

/** Light keeps moving after the motor stops. Leave the label, stylus and
 * bearing untouched so an idle deck can never look like it is playing. */
function reflections(c:Pen,t:number,position:number,tilt:number) {
  c.save();
  c.globalCompositeOperation='screen';
  const idle=1-position;
  // A broad reflection rocks in the light. It cannot make a full revolution.
  const wash=c.createConicGradient(-1.37+.36*Math.sin(t*1.67)+tilt,0,0);
  for(const offset of [0,.5]) {
    wash.addColorStop(offset,'#fff2d000');
    wash.addColorStop(offset+.046,'#ffe4ba23');
    wash.addColorStop(offset+.067,'#fff4e069');
    wash.addColorStop(offset+.075,'#f1f6ff2a');
    wash.addColorStop(offset+.118,'#f0f7ff00');
  }
  c.globalAlpha=Math.min(1,.25+.62*idle+.45*Math.abs(tilt));
  ring(c,69,wash,57);

  // Only the water on the exposed part of the record sleeve shimmers.
  c.beginPath();c.rect(-220,-140,380,280);c.moveTo(106,0);c.arc(0,0,106,0,tau);
  c.clip('evenodd');
  placeSleeve(c,smooth(position,0,.72));
  c.clip(new Path2D('M-91 12 H-27 V53 L-50 38 L-71 22 L-83 20 L-91 15Z'));
  c.globalAlpha=.32+.25*Math.sin(t*3);
  light(c,-49,19,26,'#ffd88f');
  for(let i=0;i<18;i++){
    const life=(t*(.52+.55*seed(i+12))+seed(i+18))%1;
    const x=-53+seed(i*7)*32+4*Math.sin(i+life*4);
    c.globalAlpha=Math.sin(life*Math.PI)**2*.87;
    c.fillStyle=i%3?'#ffe396':'#fff8d5';
    c.fillRect(x-10,12+seed(i+47)*31+life*3,3+13*seed(i+13),.65+seed(2*i));
  }
  c.restore();
}

function label(c:Pen) {
  disc(c,0,0,36.5,'#180d0c');
  disc(c,0,0,35.5,gradient(c,-31,16,32,-24,'#e47558','#ffd48f','#ffe6a6'));
  c.save();c.clip();
  shape(c,'M-38 21 Q-9 34 7 21 T42 -18 L42 45 H-45Z','#c52e18');
  for (let i=0;i<4;i++){
    line(c,'M-38 18 Q-9 31 8 18 T42 -21',i===0?'#9d291c':'#ffeab4',1.6);
    c.translate(2,2.7);
  }
  c.restore();
  ring(c,31,'#6d180e',1.1,3.25,4.72);
  disc(c,11,-27,3.8,'#a42014');
  disc(c,-28,-1,1.5,'#fff7d7');
}

export function record(c:Pen,{travel,position}:Drive,small:boolean) {
  c.save();c.rotate(platterAngle(travel));
  // Quiet track breaks, lead-out highlights and an asymmetric label.
  for(let i=0;i<(small?3:15);i++){
    const a=seed(i*11)*tau;
    ring(c,44+seed(6*i+1)*50,'#eddac341',.65,a,a+.03+seed(i+33)*.21);
  }
  ring(c,98.6,'#ffeacf9b',1.2,.24,.46);
  ring(c,97.5,'#fffbdfa6',.7,.22,.55);
  if(!small){
    c.save();c.rotate(.48);c.font='600 4px Arial';c.fillStyle='#d4c5af';
    c.fillText('33 ⅓',-6,-39);c.restore();
  }
  label(c);
  disc(c,0,0,7.3,'#451b10');disc(c,0,0,5.4,metal(c,-6,6));disc(c,0,0,3,'#1c1314');
  if(position<1) {
    c.globalAlpha=.65*(1-position);
    disc(c,0,0,35.5,'#c4b6a1');
  }
  c.restore();
}

// These mechanical parts are also rendered independently for native Android.
export function saddle(c:Pen) {
  // This saddle stays put while the pickup swings out over the record.
  c.save();c.rotate(tonearm.park);c.translate(0,71);
  disc(c,-1,2,8,'#160e1799');
  disc(c,0,0,7.8,metal(c,-7,7));disc(c,0,0,6,'#29231e');
  line(c,'M-4 0 H4','#08060c',5);
  c.restore();
}

export function pickup(c:Pen,angle:number,lift:number) {
  c.save();c.rotate(angle);
  const shaft='M0 -47 V68 Q0 78 -5 85 L-13 108';
  c.save();c.translate(-2-5*lift,3+5*lift);
  line(c,shaft,'#09040a6f',7);
  line(c,'M-6 88 L-13 108','#08030783',13);
  c.restore();
  c.scale(1,1-.022*lift);
  line(c,shaft,'#131016',6.8);
  line(c,shaft,metal(c,-3,3),5.25);
  line(c,'M-1 -37 V70','#fff8d9',1);
  // Counterweight, grip and headshell are attached to the same rotating shaft.
  c.fillStyle=metal(c,-11,11);c.fillRect(-11,-56,22,17);
  c.fillStyle='#0c0c0e';c.fillRect(-11,-56,22,2);c.fillRect(-11,-44,22,3);
  for(let i=-10;i<=10;i+=2)c.fillRect(i,-47,.6,3);
  line(c,'M0 36 V43','#262229',7);
  line(c,'M-1 36 V43','#ecc584',2);
  c.translate(tonearm.tipX,tonearm.tipY);c.rotate(.35);c.translate(0,-23);
  line(c,'M4 6 L13 4 L18 6','#f7dbaf',1.7);
  c.fillStyle='#161417';c.fillRect(-6,-2,12,25);
  c.fillStyle=metal(c,-7,7);c.fillRect(-5,0,10,17);
  c.fillStyle='#231e20';c.fillRect(-3,2,6,13);
  c.fillStyle='#ed3d1f';c.fillRect(-4,17,8,6);
  c.fillStyle='#ffbe5a';c.fillRect(-4,17,1.6,6);
  c.restore();
}

export function bearing(c:Pen,position:number,angle:number) {
  // A stationary brass cap carries the transport symbol. The short engraved
  // index tracks the actual arm, never the pointer target or the artwork.
  disc(c,-2,4,36,'#120c1190');
  disc(c,0,0,35.6,gradient(c,-22,-30,26,22,'#ffeaca','#ab8359','#37241e','#eec390','#6c4940'));
  disc(c,0,0,33.4,'#161419');
  ring(c,31.7,'#dbb786',.85);
  disc(c,0,0,29.4,metal(c,-25,29));
  disc(c,0,0,27.5,gradient(c,-13,-26,11,24,'#413535','#18151a','#221d20'));
  c.save();c.globalAlpha=position;
  light(c,0,0,31,'#f5912750');c.restore();
  ring(c,30.4,'#fff3c7',2.6,angle+1.4,angle+1.74);
}

function arm(c:Pen,position:number) {
  const {angle,lift}=tonearmPose(position);
  c.save();c.translate(tonearm.pivot,0);
  saddle(c);pickup(c,angle,lift);bearing(c,position,angle);
  c.restore();
}

export const vinyl:Illustration=(c,t,day,small,{drive,cue})=>{
  drawBase(c,day,drive.position);
  // Only the studio light responds. Rotation, pickup and label remain
  // mechanically coupled to the real drive, even during a preview.
  const tilt=cue ? .44*cue.reply-.11*cue.follow : 0;
  if(!small)reflections(c,t,drive.position,tilt);
  record(c,drive,small);
  arm(c,drive.position);
};
