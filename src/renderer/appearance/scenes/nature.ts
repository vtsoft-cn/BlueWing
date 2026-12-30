import { controlX } from '../mounts';
import { type Illustration, type Pen, backdrop, disc, gradient, light, line, points, seed, shape, tau, firstCopy, viewport } from './drawing';

// Build overlapping banks, each closing well below the viewport. A cloud
// never ends with a hard edge, even on a tall or a narrow connection card.
function clouds(c:Pen,t:number,day:boolean,small:boolean) {
  const sunlit=day?['#fff9ee','#fff4eb','#fff9f4','#fffdf9']:['#ffd4c6','#a9acd0','#777faf','#4c5c8b'];
  const shade=day?['#ffdcbe','#eddef0','#b1cef6','#c1d9ff']:['#b07188','#707aaa','#3a507e','#1e3865'];
  for(let i=0;i<4;i++) {
    const base=26+i*26, period=744, drift=(t*(5+4*i))%period;
    const count=small?10:14, step=period/count;
    c.beginPath();
    for(let j=-count;j<=count*2;j++) {
      const x=j*step-drift;
      const index=(j+count)%count+16*i;
      const y=base+20*Math.sin(index%count*tau/count+i)+seed(index)*11;
      const h=15+seed(index+75)*24;
      c.moveTo(x-step,y);
      c.bezierCurveTo(x-step,y-h,x+.45*step,y-1.6*h,x+.65*step,y-5);
      c.quadraticCurveTo(x+step,y-4,x+step,y+6);
      c.lineTo(x+step,460);c.lineTo(x-step,460);c.closePath();
    }
    c.fillStyle=gradient(c,0,base-28,0,base+42,sunlit[i],shade[i]);c.fill();
  }
}

export function jet(c:Pen, t:number, day:boolean) {
  const shade=day?'#678bc1':'#526991', ink=day?'#304f7b':'#162854';
  const top=day?'#fdfdff':'#c3dbf8';
  // The rear wing, nacelles and rudder sit behind the fuselage.
  shape(c,'M-28 -4 L-50 -51 Q-51 -54 -43 -53 L7 -9 L21 -5Z',gradient(c,-22,-54,-16,2,top,'#91b3e1',shade));
  shape(c,'M-49 -50 L-47 -58 L-41 -52 L-38 -48Z','#1b67bb');
  shape(c,'M-32 -31 l15 0 q6 6 0 11 h-15Z',gradient(c,0,-31,0,-20,top,shade,ink));
  shape(c,'M-66 -1 L-77 -31 Q-78 -33 -69 -33 L-42 -2Z',gradient(c,-64,-31,-64,0,'#1d81e2','#123f95'));
  shape(c,'M-69 -26 L-57 -20 L-65 -15 L-64 -20Z','#f4f9ff');
  shape(c,'M-53 -6 L-77 -16 L-84 -16 L-74 -5Z',shade);
  shape(c,'M-81 -4 Q-76 -9 -32 -9 L48 -9 C67 -9 66 -5 76 -1 C85 4 78 9 51 9 L-34 9 Q-68 6 -81 -4Z',
    gradient(c,0,-9,0,10,top,'#f3f8ff','#9dbce6',shade));
  shape(c,'M-76 -2 Q-32 6 76 2 Q72 7 48 8 L-41 8Z','#1461b4');
  line(c,'M-51 2 Q-18 5 63 3','#349cf9',1.3);
  shape(c,'M-76 -3 L-46 0 Q-57 6 -84 11 L-90 9Z',gradient(c,0,-4,0,11,'#e2efff','#4088d7'));
  shape(c,'M57 -6 L63 -6 L70 -2 L57 -2 Z',ink);
  line(c,'M63 -6 L64 -2','#e5efff',1.4);
  for(let i=-41;i<=51;i+=4.6)disc(c,i,-2.2,1,ink);
  shape(c,'M-28 4 L15 2 L-48 51 L-56 51 L-42 26Z',gradient(c,-30,2,-26,54,shade,top,'#d8edff'));
  shape(c,'M-52 45 L-48 51 L-58 48 L-60 43Z','#186fc5');
  line(c,'M-25 7 L-45 42 L-11 14',shade,.65);
  shape(c,'M-37 19 L-21 17 Q-14 22 -20 30 L-38 28Z',gradient(c,0,17,0,30,top,'#6f9fda',ink));
  c.fillStyle=ink;c.beginPath();c.ellipse(-20,23.5,2.6,5.9,0,0,tau);c.fill();
  disc(c,-59,44,1.35,'#ff5858');
  light(c,-59,44,3.8,'#ff4422aa');
  if(Math.cos(t*4)>.77)light(c,0,-9,6,'#fffbeaef');
}
export const aero:Illustration=(c,t,day,small,{drive,backgroundOnly,cue})=>{
  const climb=1-(1-drive.position)**2;
  backdrop(c,...(day?['#63b2f5','#a9d8fd','#ffe2bf','#fac6aa']:['#091934','#20497b','#6b79ad','#f29c84']));
  const sx=controlX(c), sy=0;
  light(c,sx,sy,102,day?'#ffeac7ee':'#ff957894');
  line(c,'M-240 -81 Q-40 -20 198 -66 M-250 -90 Q-43 -27 145 -66','#fffcf45c',1);
  clouds(c,t,day,small);
  {
    // A contrail curls around the sun and ends at the paper plane.
    c.save();c.translate(sx,0);
    light(c,0,0,74,day?'#fff2b6e0':'#ffd09391');
    disc(c,0,0,37,gradient(c,0,-38,0,38,'#ffffef','#fff4c8',day?'#ffc675':'#ffa167'));
    if(backgroundOnly){c.restore();return;}
    c.setLineDash([3,5]);c.lineDashOffset=-drive.travel*16;
    c.globalAlpha=.24+.76*climb;
    line(c,'M-170 68 C-126 40 -116 68 -80 49 C-40 27 -72 5 -78 26 C-86 51 -41 47 -14 14',
      day?'#3074b6':'#fff7d6',1.5);
    c.restore();
  }
  if(backgroundOnly)return;
  c.save();
  // A short bank with a trailing lift, not a change in cruise speed.
  if(cue) {
    c.translate(4*cue.reply,-6*cue.follow);
    c.rotate(-.09*cue.reply+.04*cue.follow);
  }
  c.translate(-46*(1-climb)+Math.sin(t*.47)*7,55-64*climb+Math.sin(t*.83)*4);
  c.rotate(-.21*climb-.21*Math.sin(climb*Math.PI)+.032*Math.cos(t*.73));
  const mist=gradient(c,-168,4,-13,4,'#ffffff10','#ffffffc9','#ffffff00');
  c.save();c.globalAlpha=climb;
  shape(c,'M-248 13 L-34 21 L-34 24 L-248 32Z M-248 -33 L-30 -27 L-30 -24 L-248 -13Z',mist);
  c.restore();c.scale(.74+.35*climb,.74+.35*climb);
  jet(c,t,day);
  c.restore();
};

// Humpback. The tail stock changes curvature with the fluke, while the
// near pectoral fin pivots independently from the torso.
function whale(c:Pen, t:number, kick:number, glide:number) {
  const stroke='#94ecf3', deep='#092448';
  // A single fluke stroke propagates from the tail stock to the fin.
  const lift=14*Math.sin(t*.97)+14*kick-6*glide;
  c.save();c.translate(3*glide,-5*glide);
  c.rotate(-.15+Math.sin(t*.8)*.044-.058*glide);
  c.translate(Math.sin(t*.33)*6,Math.sin(t*.76)*5);
  shape(c,'M35 8 Q26 46 -3 55 Q6 45 9 7Z','#062347');
  c.save();c.translate(-79,9+lift);c.rotate(.34*Math.cos(t*.97)+.21-.24*kick+.18*glide);
  shape(c,'M8 1 C-2 -5 -5 -30 -38 -22 Q-23 -15 -20 -3 Q-18 4 -24 14 Q-23 22 -35 32 Q-6 25 1 7Z',gradient(c,0,-24,-8,20,'#59bbd8','#175680',deep));
  line(c,'M7 1 Q-10 -30 -37 -22',stroke,1.15);
  c.restore();
  const body=`M-80 ${5+lift} C-54 ${6+lift} -46 -20 -14 -23 C8 -30 42 -30 74 -17 Q95 -8 100 4 C102 15 74 27 46 27 Q15 29 -9 14 C-45 -4 -56 ${17+lift} -80 ${13+lift}Z`;
  shape(c,body,gradient(c,0,-28,4,26,'#a0feef','#3197c3','#186999','#082354','#84d1e3'));
  shape(c,'M-35 -14 Q-41 -23 -44 -24 Q-36 -27 -19 -20Z','#3286a9');
  shape(c,'M6 12 C42 18 85 15 100 4 C99 16 75 27 46 27 Q15 29 6 12Z',gradient(c,0,11,1,28,'#aee4e2','#4889ac'));
  for(let i=0;i<5;i++)line(c,`M${21+i*6} ${14-i} Q56 ${21+i*4} 96 ${8+i}`,'#23557d94',.85);
  line(c,`M-78 ${6+lift} C-54 ${6+lift} -46 -20 -14 -23 C8 -30 42 -30 74 -17 Q95 -8 100 4`,stroke,1.35);
  line(c,'M40 9 Q68 18 99 4',deep,1.7);
  disc(c,53,4,2.35,deep);disc(c,53.7,3.3,.77,'#f0ffff');
  for(let i=0;i<30;i++)disc(c,-16+98*seed(i),-15+14*seed(i+42),seed(i+15)*1.15,'#91d6dd92');
  c.save();c.translate(20,6);c.rotate(Math.sin(t*.76-.9)*.15+.19*glide);
  shape(c,'M7 -2 C-12 3 -37 38 -58 50 C-40 55 -2 39 12 9 Q17 1 7 -2Z',gradient(c,-24,6,0,28,'#3798b7','#063359','#092a50'));
  line(c,'M-58 50 C-35 57 -2 36 12 9','#9edbd7',1.7);
  c.restore();c.restore();
}
export const abyss:Illustration=(c,t,day,small,{drive,backgroundOnly,cue})=>{
  const depth=1-drive.position;
  backdrop(c,...(day?['#b9faef','#50c0d3','#137ea2','#153869']:['#10688a','#064569','#072e51','#061629']));
  light(c,14,-107,174,day?'#fffcddcd':'#36dce7b0');
  for(let i=0;i<10;i++){
    const x=-140+34*i+Math.sin(t*.32+i)*9;
    points(c,[x,-119,x+seed(i)*20+5,-119,x-66,106,x-118,106],gradient(c,-30,-110,-47,60,'#c5fffc30','#a3eeff00'));
  }
  for(let i=0;i<10;i++){
    c.beginPath();
    for(let j=0;j<=96;j++){
      const x=j*10-480;
      c.lineTo(x,-106+i*2.75+Math.sin(j*.85+i*2+t*.53)*3+Math.sin(j*.23+t*.7+i)*4);
    }
    c.lineWidth=1.1;c.strokeStyle='#a6fbff36';c.stroke();
  }
  const {left,right,top,bottom}=viewport(c);
  for(let i=0;i<(small?32:96);i++){
    const x=-290+seed(i)*570+Math.sin(i+t*.31)*5, y=firstCopy(128-seed(i+75)*260-t*(3+seed(i)*9),top-3,bottom-top+6);
    disc(c,x,y,.38+seed(i+12)*1.25,i%4?'#b8fbff70':'#8bcad954');
  }
  for(let i=0;i<14;i++){
    const y=57+seed(77+i)*33+Math.cos(i+t)*3;
    for(let x=firstCopy(240-i*15-t*9,left-16,500);x<right+2;x+=500)
      shape(c,`M${x} ${y} q5 -4 10 0 l4 -2 -1 5 -3 -2 q-5 3 -10 -1Z`,'#041d3e7a');
  }
  if(backgroundOnly){airPocket(c,controlX(c),t,drive.position);return;}
  c.save();
  if(!small) {
    c.translate(-9-depth*31,depth*57);c.rotate(-depth*.18);
    c.scale(1-depth*.23,1-depth*.23);
  }
  light(c,-22,1,106,day?'#bafae988':'#23ccec96');
  whale(c,t,cue?.reply ?? 0,cue?.follow ?? 0);
  c.restore();
  c.save();c.globalAlpha=drive.position;
  for(let i=0;i<(small?3:12);i++){
    const age=(t*.19+seed(i+25))%1;
    c.globalAlpha=drive.position*Math.min(1,age*10,(1-age)*7);
    const x=60+age*33+Math.sin(t+3*i)*7, y=-29-116*age;
    c.beginPath();c.arc(x,y,1+seed(i)*2.9,0,tau);c.strokeStyle='#bcffff99';c.lineWidth=.9;c.stroke();
    disc(c,x-.5,y-.9,.62,'#e5ffff');
  }
  c.restore();
  airPocket(c,controlX(c),t,drive.position);
};

function airPocket(c:Pen,x:number,t:number,on:number) {
  c.save();c.translate(x,0);
  light(c,0,0,38+on*22,'#6affe98c');
  const bubble=c.createRadialGradient(-5,-6,4,0,0,36);
  for(const [at,tone] of [[0,'#063554'],[.68,'#074562'],[.91,'#0b8199'],[1,'#a5ffff']] as const)
    bubble.addColorStop(at,tone);
  disc(c,0,0,35.5,bubble);
  c.rotate(Math.sin(t*.85)*.16);
  line(c,'M-26 -15 Q-20 -26 -8 -29 M29 7 Q27 18 18 24','#c3ffffcf',2.6);
  line(c,'M-26 17 Q-15 34 8 30 M6 -30 L14 -27','#74e2ffb7',1.3);
  for(let i=0;i<7;i++) {
    const h=(t*(.11+i*.008)+seed(57+i))%1;
    const px=19+25*seed(i)+8*Math.sin(i+h*5),py=-34-110*h;
    c.globalAlpha=on*Math.sin(h*Math.PI);
    c.beginPath();c.arc(px,py,1.8+seed(i)*4,0,tau);c.strokeStyle='#abffff';c.lineWidth=1.1;c.stroke();
    disc(c,px-1,py-1.4,.8,'#ecffff');
  }
  c.restore();
}

// A red-crowned crane in profile. The flexible neck and head move together,
// and the folded primaries overlap the tail like a fan.
function crane(c:Pen,t:number,day:boolean,look:number) {
  const ink=day?'#192933':'#091620',n=Math.sin(t*.85)*2-3*look;
  c.save();c.translate(-11,10);
  const plumage=gradient(c,-6,-40,13,33,'#fffef2','#fff7dd','#b0c0b4');
  line(c,'M-9 24 L-6 47 L-19 67 L-21 81 M6 22 L8 48 L9 78',ink,2.9);
  disc(c,-6,47,2.6,ink);disc(c,8,48,2.7,ink);
  line(c,'M-29 81 H-17 M2 78 H15',ink,2);
  shape(c,'M-43 -7 Q-10 -2 59 20 L28 17 L51 29 L6 18Z',ink);
  shape(c,'M-30 -3 Q-2 -34 41 9 Q6 21 -5 33 Q-32 28 -30 -3Z',plumage);
  shape(c,'M-19 -5 Q6 -24 35 -2 L62 17 L48 15 L59 24 L36 18 L45 27 L9 18Z',ink);
  shape(c,'M-23 -7 Q6 -29 37 1 L20 -3 L32 5 L12 2 L24 9 L4 6 L12 11 Q-19 16 -23 -7Z',plumage);
  for(let i=0;i<4;i++) line(c,`M${-15+i*5} -7 q7 5 14 7`,'#acafa787',.8);
  shape(c,`M-26 18 C-44 8 -40 -20 -26 -37 Q-17 -49 ${-35+n} -61 L${-30+n} -68 Q-4 -56 -15 -30 Q-30 -6 -16 10Z`,'#fffcec');
  shape(c,`M-30 2 Q-40 -20 -26 -39 Q-20 -52 ${-36+n} -60 L${-29+n} -67 Q-10 -55 -23 -32 Q-32 -19 -30 2Z`,ink);
  c.save();c.translate(-34+n,-65);c.rotate(Math.sin(t*.85)*.054+.34*look);
  shape(c,'M-5 -6 C3 -13 13 -6 12 4 Q-5 9 -11 1Z',ink);
  shape(c,'M-10 0 L-38 7 L-9 5 L-3 3Z','#bc7541');
  line(c,'M-38 7 L-7 2','#573f33',1);
  shape(c,'M-11 0 C-9 -9 4 -12 9 -5 Q-3 -5 -11 0Z','#cf351f');
  disc(c,-4,-1,1.6,'#ffc55a');disc(c,-4,-1,.9,ink);c.restore();
  shape(c,'M-84 117 L-45 86 L-8 76 L40 77 L71 88 L110 122Z',gradient(c,0,79,0,113,'#57675b',ink));
  line(c,'M-55 101 L-14 81 L35 79','#95a58b',1.6);
  c.restore();
}

function leaves(c:Pen,x:number,y:number,turn:number,size:number,color:string) {
  c.save();c.translate(x,y);c.rotate(turn);c.scale(size,size);
  line(c,'M0 0 Q21 -8 65 -9',color,1.12);
  for (let i=0;i<7;i++) {
    c.save();c.translate(i*7.8+9,-1.75*i-2);
    c.rotate(i===6?.1:i%2?.85-i*.049:-.99+i*.093);
    shape(c,'M0 0 Q7 -6 32 2 Q14 6 0 0Z',color);c.restore();
  }
  c.restore();
}
// A carved cinnabar pendant. The loose silk swings under a fixed knot;
// the leaf is printed on the pendant by the shared interactive layer.
function pendant(c:Pen,x:number,t:number,level:number) {
  c.save();c.translate(x,0);
  // Suspend the silk from a visible, jointed stem even on a wide banner.
  line(c,'M-102 -81 Q-41 -82 0 -70 Q21 -65 46 -70','#335d42',3.1);
  line(c,'M-32 -81 L-34 -73 M10 -72 L8 -64','#35644a',2);
  shape(c,'M-31 -78 Q-12 -100 10 -99 Q-14 -84 -31 -78 M9 -68 Q31 -65 43 -46 Q27 -51 9 -68Z','#346348');
  line(c,'M-1 -71 V-32 M1 -71 V-32','#76301c',1.1);
  c.save();c.translate(0,29);c.rotate(Math.sin(t*1.4)*(.09+level*.13));
  line(c,'M0 0 V16','#83201d',2);
  disc(c,0,11,4.4,'#ce4824');
  shape(c,'M-3 15 Q-4 30 -8 41 Q0 44 8 41 Q4 30 3 15Z',gradient(c,-7,19,6,18,'#811517','#ee4b1a','#a81f14'));
  line(c,'M-1 21 L-4 41 M2 20 L4 38','#ff915c9c',1);
  line(c,'M-4 16 H4','#ffce80',3);c.restore();
  c.save();c.rotate(.038);
  const cut='M-24 -31 H22 Q24 -24 31 -23 V23 Q24 24 22 31 H-22 Q-23 25 -31 23 V-23 Q-24 -23 -24 -31Z';
  c.translate(-1,2);shape(c,cut,'#5a240f5e');c.translate(1,-2);
  shape(c,cut,gradient(c,-25,-29,22,27,'#d7562f','#a52c1a','#821f12','#b3351a'));
  c.scale(.906,.906);line(c,cut,'#ffd39da3',1);c.restore();
  c.save();c.globalAlpha=level;light(c,0,0,29,'#ee652d42');c.restore();
  disc(c,0,-33,4.4,'#9b2717');disc(c,0,-33,2.6,'#fdd98b');
  c.restore();
}

export const paper:Illustration=(c,t,day,small,{drive,backgroundOnly,cue})=>{
  backdrop(c,...(day?['#eae4d6','#fff7de','#9fb5a7']:['#191f20','#3a493d','#5e634e']));
  const sx=small?-32:27,sy=small?-32:-49;
  light(c,sx,sy,44+drive.position*58,day?'#fff1cacc':'#eaa45649');
  disc(c,sx,sy,small?46:30,gradient(c,0,sy-30,0,sy+30,'#ffbb70','#f78744','#db5a35'));
  for(let i=0;i<4;i++){
    const tone=day?['#c1ccab','#a2bb98','#809d81','#597d6b']:['#375d48','#264b3c','#214238','#182e29'];
    const y=58+18*i;
    shape(c,`M-400 ${y} Q-250 ${y-55} -134 ${y-12} T15 ${y-18} T160 ${y-12} T420 ${y-38} L420 260 H-400Z`,tone[i]);
  }
  for(let i=0;i<5;i++){
    const near=i>=3, k=.65+i*.105, x=[-123,154,160,165,115][i]+(i>0?controlX(c)-123:0);
    const color=day?(near?'#2e553e':'#627b4c'):(near?'#8eaf80':'#78a57a');
    c.save();c.globalAlpha=near?.98:.23;c.translate(x,130);
    c.rotate(-.26+i*.019+Math.sin(t*.68+i)*.022);
    c.scale(k,k);
    for(let j=0;j<6;j++){
      c.translate(0,-47);
      shape(c,'M-3.6 45 Q-2.8 22 -3.7 0 H3.7 Q2.9 22 3.6 45Z',color);
      line(c,'M-4 1 H4',color,2.4);
      if(j<1)continue;
      const sway=Math.sin(t*1.26+j+i)*.084;
      if((i+j)%2){
        c.save();c.scale(-1,1);leaves(c,2,1,-.16+sway,j%2?.98:.8,color);c.restore();
      }else if(j>1) leaves(c,2,1,-.22+sway,.88,color);
    }
    c.restore();
  }
  // The crane looks up towards the header, then dips its bill once.
  const look=cue ? cue.reply-.26*cue.follow : 0;
  c.save();if(!small)c.translate(-17,0);crane(c,t,day,look);c.restore();
  if(!small) {
    c.save();c.globalAlpha=(1-drive.position)*.72;
    const y=5-34*(1-drive.position);
    shape(c,`M-300 126 V${y} Q-90 ${y-24} 18 ${y+13} T360 ${y+4} V133 Z`,gradient(c,0,y-26,0,120,day?'#fcf8e400':'#acc9d700',day?'#f9f7e2':'#49616a'));
    c.restore();
  }
  if(backgroundOnly){pendant(c,controlX(c),t,drive.position);return;}
  const {left,right,top,bottom}=viewport(c);
  const drift=55*(1-drive.position);
  c.save();c.globalAlpha=drive.position;c.translate(drift,35*(1-drive.position));
  for(let i=0;i<(small?2:4);i++){
    const y=-92+i*4+Math.sin(i+t*.7)*5;
    const wing=3.6*Math.sin(t*4.2+i);
    for(let x=firstCopy(55-t*10-i*24,left-drift-9,450);x<right-drift+9;x+=450)
      line(c,`M${x-6} ${y-wing} q5 -2 6 ${wing} q1 -4 7 ${-wing}`,day?'#364e38':'#fbe7b9',1.25);
  }
  c.restore();
  for(let i=0;i<9;i++) {
    const x=firstCopy(170-t*12-i*98,left-8,right-left+16);
    const y=firstCopy(-117+seed(i+27)*233+t*9,top-8,bottom-top+16);
    c.save();c.translate(x,y);c.rotate(Math.sin(t+i)*1.1);
    shape(c,'M-6 0 Q-2 -4 6 0 Q0 3 -6 0Z',i%2?'#cfa54b':'#6d994b');c.restore();
  }
  pendant(c,controlX(c),t,drive.position);
};
