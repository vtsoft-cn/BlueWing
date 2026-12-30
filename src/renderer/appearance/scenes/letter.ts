import { type Illustration, type Pen, backdrop, disc, gradient, light, line, points, seed, shape, tau } from './drawing';

// Independent cloud banks, ordered from the horizon to the foreground.
function clouds(c:Pen,x:number,y:number,k:number,day:boolean) {
  c.save(); c.translate(x,y); c.scale(k,k);
  // Soft underbellies overlap the next bank; no straight cut at the horizon.
  shape(c,'M-153 32 Q-105 13 -96 -4 Q-83 -24 -65 -19 Q-63 -38 -45 -37 C-39 -71 19 -79 29 -34 Q53 -39 60 -14 Q72 -22 83 -8 Q102 -8 111 9 Q146 10 157 57 Q72 112 -102 108 Z',
    gradient(c,0,-62,0,83,...(day?['#fffef7','#fff7ed','#d4eaff','#d6efff00']:['#ffdbdd','#cbb3ed','#858adc','#7e8aea00'])));
  shape(c,'M-131 36 Q-98 14 -81 -4 Q-68 -10 -60 -3 Q-45 -24 -30 -15 Q-25 -49 10 -42 C-3 -36 -8 -14 15 -17 Q29 -27 41 -4 Q33 -13 19 2 Q36 -1 37 10 Q69 -9 81 8 Q121 9 139 55 Q80 126 -112 83 Z',
    gradient(c,0,-40,0,62,...(day?['#8fc9ff9f','#b2dfff89','#c1e7ff00']:['#655cbc9e','#585bbba0','#48549e00'])));
  shape(c,'M-83 36 Q-33 17 -23 6 Q-11 -9 0 6 Q-3 1 6 1 Q21 0 26 14 Q47 21 58 20 Q97 7 122 38 Q101 95 -77 86 Z',
    gradient(c,0,0,0,65,...(day?['#fffdf4df','#ceefff00']:['#cbb8eea0','#747ccc00'])));
  c.restore();
}

function mail(c:Pen,x:number,y:number,t:number,day:boolean) {
  c.save();c.translate(x,y);c.rotate(-.25+Math.sin(.83*t)*.09);
  // The two creases tilt independently as the paper glides past.
  const wing=9+Math.sin(t*1.3)*4;
  line(c,`M-19 ${-wing} L18 -6 L1 ${wing} L-8 3 L-10 1 Z`,'#4165c071',1.65);
  points(c,[18,-6,-19,-wing,-10,1], '#fffdf1');
  points(c,[18,-6,-10,1,-7,11],day?'#386add':'#6978e6');
  points(c,[18,-6,-7,11,-5,4], '#ea623f');
  points(c,[18,-6,-8,3,1,wing], '#ffffff');
  c.restore();
}

export const letter: Illustration=(c,t,day,small,{drive,backgroundOnly,cue})=>{
  const open=drive.position;
  backdrop(c,...(day?['#3d93f3','#8ddaff','#fff1d7']:['#16235d','#6166c4','#ff9e9c']));
  light(c,-60,-47,107,day?'#fffcd5d9':'#f4beff91');
  disc(c,-61,-53,day?20:16,day?'#fff9d5':'#fff1d4');
  if(!day)for(let i=1;i<=28;i++) {
    c.globalAlpha=.6+.35*Math.sin(i+t*.72);
    disc(c,seed(i+3)*465-210,-8-seed(i+11)*112,i%5===0?1.05:.68,'#fff4df');
  }
  c.globalAlpha=1;
  for (let i=0;i<3;i++) {
    c.save(); c.translate(165,-103+i*6);c.rotate(-.25);
    c.fillStyle=gradient(c,-362,0,35,0,'#ffffff00','#ffffffa0','#ffffff00');
    c.fillRect(-362,0,440,i===0?2:.8);c.restore();
  }
  c.save();c.globalAlpha=.7;
  for(let i=0;i<8;i++)clouds(c,((i+1)*180-t*3.5%180)-750,18,.78,day);
  c.restore();
  for(let i=0;i<7;i++)clouds(c,(i+1)*254-t*7%254-964,82,1.2,day);
  c.save();c.globalAlpha=.93;
  for (let i=0;i<5;i++)clouds(c,(i+1)*397-t*12%397-1095,147,1.75,day);
  c.restore();
  if(backgroundOnly)return;
  if(!small){
    // The plane glides in the open sky, to the left of the portrait.
    const u=1-(1-open)**2;
    // The leading fold catches the updraft first. As the bird banks for
    // home the paper plane glides forward, then levels out below the sun.
    const lift=cue ? 3*cue.gust + 12*cue.reply + 5*cue.follow : 0;
    const x=-116+48*u+9*open*Math.sin(t*.64)+(cue ? 10*cue.follow : 0);
    const y=60-67*u-21*Math.sin(u*Math.PI)+6*open*Math.cos(t*1.23)-lift;
    c.save();c.globalAlpha=u;c.setLineDash([2,4]);c.lineDashOffset=-t*7;
    line(c,`M-174 55 C-147 39 -114 37 ${x-15} ${y+8}`,day?'#467dcfa1':'#ffffffae',1.4);c.restore();
    c.save();c.globalAlpha=.3+.7*open+(cue?.reply ?? 0)*.3*(1-open);
    c.translate(x,y);c.rotate((1-open)*.63+(cue ? .13*cue.follow-.21*cue.reply : 0));mail(c,0,0,t,day);
    c.restore();
  }
  for(let i=1;i<=(small?10:31);i++) {
    const life=(seed(i)+t*(.044+seed(i+35)*.048))%1;
    const u=274-life*559, v=seed(i+7)*240-120+11*Math.sin(life*tau+i);
    if(u>0)continue;
    c.globalAlpha=open*Math.min(1,-u/36,(1-life)*9)*(.62+.32*Math.sin(i+t*2));
    if(i%3===0){
      c.save();c.translate(u,v);c.rotate(i+life*6);
      shape(c,'M-5 0 Q0 -4 6 1 Q1 3 -5 0',i%2?'#fffce9':'#ff9975');c.restore();
    }else disc(c,u,v,i%2?1:1.65,'#ffffff');
  }
  c.globalAlpha=1;
};
