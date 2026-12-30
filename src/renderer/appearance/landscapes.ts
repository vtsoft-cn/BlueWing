import type { WingCue } from './wingCue';

// All artwork uses the same 402×300 design coordinates, including cropped cards.
type Brush = CanvasRenderingContext2D;
const tau = 2 * Math.PI;
const wave = Math.sin;

function glow(c: Brush, x: number, y: number, w: number, h: number, color: string, opacity: number) {
  c.save(); c.translate(x, y); c.scale(w, h);
  const gradient = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, color); gradient.addColorStop(1, color + '00');
  c.fillStyle = gradient; c.globalAlpha = opacity;
  c.fillRect(-1,-1,2,2); c.restore();
}

function water(c: Brush, time: number, start: number, depth: number, horizon: number, color: string) {
  c.save(); c.fillStyle = color;
  for (let i=1; i<=53; i++) {
    const t = (time * (.15 + .019 * (i%5)) + i*.618) % 1;
    const p = ((i*i*13.821)%97)/97;
    const x = 219 + (i*107.79 % 2-1) * horizon * (1-.58*p) + (t-.5)*15;
    const y = start + depth*p + t*1.6;
    c.globalAlpha = Math.sin(t*Math.PI) * (i%3 === 0 ? .64 : .34);
    c.beginPath(); c.ellipse(x,y,1.5 + (i%8 + p*5)*Math.sin(t*Math.PI), .37 + .65*p, -.021,0,tau); c.fill();
  }
  c.restore();
}

function stars(c: Brush, time: number) {
  c.save(); c.fillStyle='#ecfaff';
  for (let i=0; i<63; i++) {
    const x = i * 93.127 % 402, y = i*i*91.485 % 137;
    c.globalAlpha = .38 + .35*wave(i*74.2 + time*(.9 + i%3*.47));
    c.beginPath(); c.arc(x,y,i%8 ? .54 : .98,0,tau); c.fill();
  }
  c.restore();
}

function city(c: Brush, time: number,power:number,cue?:WingCue) {
  const t = (time * .17) % 1;
  c.save();
  c.fillStyle='rgba(12,10,49,'+String(.54*(1-power))+')'; c.fillRect(0,0,402,300);
  glow(c,92,85,13,13,'#b5a6ff',power*(.56+.44*wave(time*2.4)));
  c.fillStyle='#ffdcaf';
  for (let i=0; i<78; i++) {
    const x = (i*118.97)%403;
    const y = (i*69.38)%40 + 181;
    // The street lights turn on one block at a time from left to right.
    c.globalAlpha = Math.min(1,Math.max(0,power*6-5*x/402)) * (.56 + .41*wave(time*.86 + i*439));
    if (cue) {
      const block=Math.max(0,1-Math.abs(x-402*cue.sweep)/68);
      c.globalAlpha=Math.min(1,c.globalAlpha+.86*block*(cue.reply+cue.follow));
      if (block>0) glow(c,x+1,y+1,6,5,'#ffbd7f',.56*block*(cue.reply+cue.follow));
    }
    c.fillRect(x,y,1.7,2.4);
  }
  c.restore();
  water(c,time,231,65,185,'#f9bdda');
  c.save();
  c.globalAlpha=power;
  c.lineWidth = 10.8; c.strokeStyle = '#251636';
  c.beginPath(); c.moveTo(-4,279); c.quadraticCurveTo(203,199,408,264); c.stroke();
  for (let i=0; i<5; i++) {
    const end = t*1.28 - i*.055;
    const segment = Math.min(1, end);
    if (end<0 || end > 1.05) continue;
    c.beginPath(); c.strokeStyle = i===0?'#ffe0d1':'#ff9ac7'; c.lineWidth=2.8;
    const begin = Math.max(0,end-.047);
    for (let q=begin; q<=segment; q+=.004) c.lineTo(-4+414*q-2*q*q,276-160*q+145*q*q);
    c.stroke();
  }
  c.restore();
}

export function paintCity(c: Brush, t: number,power=1,cue?:WingCue) {
  c.clearRect(0,0,402,300);
  stars(c,t);
  city(c,t,power,cue);
}
