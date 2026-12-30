import { wingPoses } from '../components/BrandMark';
import type { claspMotion, Point } from './flight';

type Play = (part:Element, frames:Keyframe[]) => void;
type Pose = [number, string];

/** Balance on the left jaw until the core answers. Pivot around the tip of
 * the bill so a wingbeat never causes the two shapes to separate. */
export function hoverBird(bird:SVGGElement, speed:number) {
  const loop = {duration:Math.round(314 * speed),iterations:Infinity};
  const animations = (['back','wing','feather'] as const).map(key => {
    const part = bird.querySelector('[data-part='+key+']')!;
    return part.animate([{easing:'ease-in-out'},
      {d:'path("'+wingPoses[key][1]+'")',offset:key==='back' ? .39 : .5,easing:'ease-in-out'}, {}], loop);
  });
  // In the brand SVG the bird's transform origin is (52,56), the tip is (94,43).
  animations.push(bird.animate([{easing:'ease-in-out'},
    {transform:'translate(42px,-13px) rotate(6deg) translate(-42px,13px)',easing:'ease-in-out'}, {}],loop));
  return (resume:boolean) => animations.map(a => {
    if (!resume) return a.cancel();
    const target = (a.effect as KeyframeEffect).target!;
    const style = getComputedStyle(target);
    const pose = target === bird ? {transform:style.transform} : {d:style.getPropertyValue('d')};
    a.cancel();
    return target.animate([pose,{}],{duration:80,easing:'ease-out'});
  });
}

/** All bird outlines use absolute coordinate pairs in a 100 × 100 viewBox.
 * Interpolate through a front-facing body, never squash a sprite to turn. */
function left(path:string) {
  return path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_,x,y) => (100-Number(x))+' '+y);
}

const face = {
  back:'M54 50C72 28 89 36 103 13C105 41 88 62 60 62Z',
  bill:'M43 39L50 47L57 39Z',
  body:'M50 91C33 70 30 56 30 42C30 15 70 15 70 42C70 56 67 70 50 91Z',
  bib:'M50 86C34 71 32 41 50 41C68 41 66 71 50 86Z',
  wing:'M-3 13C13 31 33 28 44 46C51 59 37 67 12 60L23 57Q7 54 1 42L12 46Q0 37 -3 13Z',
  feather:'M1 42C17 51 31 41 38 55Q16 60 1 42Z',
};

// Decelerate with fanned primaries. Fold the near-side feathers over the
// body only after the feet touch, then open into the original silhouette.
const flare = {
  back:'M61 54C59 26 47 9 42 -6C18 7 20 38 38 54Z',
  wing:'M14 -8C23 20 56 20 55 48C54 67 36 79 10 87L25 69Q7 60 3 39L14 45Q2 22 14 -8Z',
  feather:'M3 39C15 51 34 47 41 63Q18 67 3 39Z',
};

export function animateBird(bird:SVGGElement, play:Play) {
  const part = (name:string) => bird.querySelector<SVGElement>('[data-part='+name+']')!;
  const outline = (name:string, poses:Pose[]) => play(part(name),poses.map(([time,d]) => ({
    offset:time/100, d:'path("'+d+'")', easing:'ease-in-out',
  })));
  // At the frontal pose the contours are symmetric. Change their winding
  // at that instant to avoid folding a curve through itself when heading left.
  const bill = part('bill');
  const billNext = bill.nextSibling;
  bird.append(bill);
  for (const key of ['body','bib','bill'] as const) {
    const rest = key==='bill' ? 'M81 39L94 43L79 50Z' : part(key).getAttribute('d')!;
    outline(key,[[0,rest],[47,rest],[52,face[key]],[52,left(face[key])],
      [57,left(rest)],[77,left(rest)],[82,left(face[key])],[82,face[key]],
      [86,rest],[100,rest]]);
  }
  play(bill,[0,28,36,44,51,100].map(time=>({
    offset:time/100,fill:time===36 || time===44 ? '#20cfea' : '#144bb9',
  })));
  // Lean into the pin, then lift the head in recoil before banking.
  // Keep the bill anchored until the jaw releases it.
  play(bird,[[0,0],[34,0],[37,0],[41,5],[45,0],[48,-5],[52,0],[100,0]].map(([time,angle]) => ({
    offset:time/100, transform:'translate(42px,-13px) rotate('+angle+'deg) translate(-42px,13px)',
    easing:'ease-in-out',
  })));
  const otherEye = part('eye').cloneNode(true) as SVGElement;
  otherEye.removeAttribute('data-part');
  bird.append(otherEye);
  const gaze = (eye:Element, poses:number[][]) => play(eye,poses.map(([time,x,y,size=1])=>({
    offset:time/100,transform:'translate('+x+'px,'+y+'px) scale('+size+')',easing:'ease-in-out',
  })));
  gaze(part('eye'), [[0,0,0],[47,0,0],[52,-12,-4],[52,-28,-4],[57,-40,0],[77,-40,0],
    [82,-28,-4],[82,-12,-4],[86,0,0],[90,0,1],[94,0,0],[100,0,0]]);
  gaze(otherEye,[[0,0,0,0],[49,-33,-4,0],[52,-28,-4],[52,-12,-4],[55,-7,-4,0],
    [79,-7,-4,0],[82,-12,-4],[82,-28,-4],[85,-33,-4,0],[100,0,0,0]]);
  for (const key of ['back','wing','feather'] as const) {
    const rest = part(key).getAttribute('d')!;
    const [up,down,tuck] = wingPoses[key];
    // The far wing leads by a fraction of a beat. Faster, shorter strokes
    // keep the beak still while working the latch.
    const lead = key==='back' ? 1.1 : 0;
    const strokes:Pose[] = [
      // Two broad power strokes, then a short brake at the clasp.
      [0,rest],[2.5,tuck],[6-lead,flare[key]],[12-lead,down],[18-lead,up],
      [24-lead,tuck],[28-lead,down],[34-lead,up],[37,up],
      [41-lead,down],[46-lead,up],[49-lead,tuck],
      [52,face[key]],[52,left(face[key])],[56-lead,left(flare[key])],
      [61-lead,left(down)],[67-lead,left(up)],[71-lead,left(tuck)],
      [75-lead,left(down)],[79-lead,left(up)],
      [82,left(face[key])],[82,face[key]],[86,flare[key]],[89,up],[93-lead,tuck],[97,rest],[100,rest],
    ];
    if (key==='back') {
      // Fold behind the head while turning, never stretch across the forehead.
      const folded = 'M59 53C70 47 70 39 60 34C49 34 43 42 42 54Z';
      strokes.push([49,folded],[54,left(folded)],[80,left(folded)],[84,folded]);
      strokes.sort((a,b)=>a[0]-b[0]);
    }
    outline(key,strokes);
  }
  const feet = document.createElementNS('http://www.w3.org/2000/svg','path');
  feet.setAttribute('fill','none');
  feet.setAttribute('stroke','#1998eb');
  feet.setAttribute('stroke-width','4.5');
  feet.setAttribute('stroke-linecap','round');
  bird.prepend(feet);
  const fold = 'M42 68L43 69L44 69M54 63L55 64L56 64';
  const reach = 'M42 68L45 91L52 89M54 63L58 87L65 84';
  play(feet,[[0,fold],[81,fold],[87,reach],[89,reach],[95,fold],[100,fold]].map(([time,d])=>({
    offset:Number(time)/100, d:'path("'+d+'")',
  })));
  return () => {
    bird.insertBefore(bill,billNext);
    otherEye.remove();
    feet.remove();
  };
}

export function animatePerch(mark:SVGSVGElement, play:Play) {
  const run = (key:string,frames:Keyframe[]) => play(mark.querySelector('[data-part='+key+']')!,frames);
  const away = (from:Keyframe, to:Keyframe) => [
    {...from,offset:0},{...from,offset:.04,easing:'ease-out'},
    {...to,offset:.18},{...to,offset:.69,easing:'ease-in-out'},
    {...from,offset:.885},{...from,offset:1},
  ];
  // Bring the small original globe to the middle of the mark while the bird
  // is away. The ocean grows from its centre, and the lower latitudes draw on.
  const sphere = (x:number,y:number,angle:number,scale:number) => ({
    transform:'translate('+x+'px,'+y+'px) rotate('+angle+'deg) scale('+scale+') translate(-63px,-35px)',
  });
  run('globe',away(sphere(63,35,0,1),sphere(47,44,-17,1.24)));
  run('sea',away({transform:'scale(0)'},{transform:'scale(1)'}));
  run('rim',away({strokeWidth:5.9},{strokeWidth:2.7}));
  run('latitudes',away({strokeDashoffset:101},{strokeDashoffset:0}));
  run('grid',away({stroke:'#27b7ff',strokeWidth:5.9},{stroke:'#9eeaff',strokeWidth:3.3}));
  run('signal',away({transform:'none'},{transform:'translate(-9px,-12px)'}));
  const orbit = mark.querySelector('[data-part=orbit]')!.getAttribute('d')!;
  const open = 'M11 49C-13 90 26 89 66 72C109 54 110 25 81 36C52 41 24 36 11 49Z';
  const load = 'M16 76C-8 105 25 114 68 91C110 68 101 42 67 56C45 65 26 65 16 76Z';
  const spring = 'M16 76C-8 99 25 101 68 83C110 66 101 42 67 56C45 65 26 65 16 76Z';
  const bend = [[0,orbit],[3,load],[6,spring],[18,open],[69,open],[89,orbit],
    [91,load],[95,spring],[100,orbit]].map(([time,d])=>({
      offset:Number(time)/100,d:'path("'+d+'")',easing:'ease-in-out',
    }));
  run('orbit',bend);
  run('near',bend);
  // Chromium's <use> shadow doesn't follow an animated d on the source.
  // Give the moving highlight the same contours as the ring.
  run('trail',bend);
  // One orbit glint marks the handoff; it rests while awaiting the core.
  run('trail',[[0,0,0],[6,0,0],[13,-18,.96],[26,-58,.78],[34,-93,0],
    [69,0,0],[81,-31,.94],[89,-68,.9],[96,-99,0],[100,-100,0]]
    .map(([time,dash,opacity])=>({offset:time/100,strokeDashoffset:String(dash),opacity})));
}

/** The actual chain leans out to meet the beak. Only the acknowledgement
 * moves the pin. A preview can nudge the jaw but cannot change the pin. */
export function animateLatch(link: SVGSVGElement, motion: ReturnType<typeof claspMotion>, play: Play) {
  const { from, to, grip, press, zoom, preview } = motion;
  const opening = from===0;
  const pose = (time:number,angle:number,size:number) => ({
    offset:time/100,transformOrigin:'12px 12px',transform:'rotate('+angle+'deg) scale('+size+')',
    easing:'ease-in-out',
  });
  play(link.querySelector('g')!,[pose(0,-40,1),pose(21,-12,1.13),pose(36,0,zoom),
    pose(45,0,zoom),pose(49,opening ? -9 : 5,1.17),pose(57,-43,1),pose(62,-40,1),pose(100,-40,1)]);
  const jaw = (side:string, direction:number) => {
    const touch = direction<0 ? grip : from;
    const shift = direction<0 ? press : to;
    play(link.querySelector('.bw-coupler-'+side)!,[[0,from],[28,from],[37,touch],
      [43,shift],[45,shift],[49,to],[100,to]].map(([time,delta]) => ({
        offset:time/100, transform:'translateX('+direction*delta+'px)',
        // Smoothstep is exactly the zero-tangent cubic used by the bill.
        easing:time===37 ? 'cubic-bezier(.333333,0,.666667,1)' : 'ease-in-out',
      })));
  };
  jaw('left',-1);
  jaw('right',1);
  if (preview) return;
  const before = Number(opening), after = 1-before;
  const pin = [[0,before],[37,before],[44,after],[100,after]];
  play(link.querySelector('.bw-coupler-pin')!,pin.map(([time,k])=>({
    offset:time/100,transformOrigin:'8px 12px',transform:'scaleX('+k+')',opacity:1,
  })));
  play(link.querySelector('.bw-coupler-gap')!,pin.map(([time,k])=>({offset:time/100,opacity:1-k})));
  // A single point of light follows the closing pin or leaves with the bill.
  const contact = opening ? 3-press : 3-grip;
  const fromX = opening ? 17 : contact, toX = opening ? contact : 17;
  play(link.querySelector('.bw-coupler-contact')!,[[0,fromX,0],[37,fromX,0],[39,fromX,1],
    [45,toX,1],[49,toX,0],[100,toX,0]].map(([time,x,opacity]) => ({
      offset:time/100,transform:'translateX('+x+'px)',opacity,easing:'ease-in-out',
    })));
}

/** A short slipstream, built from the previous few positions rather than a
 * fixed route. It tapers to zero when the bird slows, including at the latch. */
export function animateWake(layer: HTMLElement, origin: Point, frames: Point[], play: Play, artwork:string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const ribbon = document.createElementNS(svg.namespaceURI,'path');
  svg.dataset.art=artwork;
  svg.append(ribbon);
  layer.prepend(svg);
  const xy = (x:number,y:number) => (origin.x+x).toFixed(2)+' '+(origin.y+y+2).toFixed(2);
  // Borrow the marks already present in the illustration. The same short
  // path is used for the letter's dotted line and the circuit's dashes.
  const dashed = ['letter','matrix','orbit'].includes(artwork);
  const strokes = frames.map((p,i) => {
    const tail = frames[Math.max(0,i-5)], mid = frames[Math.max(0,i-2)];
    const dx = p.x-tail.x, dy = p.y-tail.y;
    const length = Math.hypot(dx,dy);
    const width = Math.min(.048, 1.45 / (length || 1));
    let d:string;
    if (artwork==='abyss') {
      // Three air pockets in the wake, drifting up as the tail recedes.
      d=[5,3,2].map((age,j)=>{
        const q=frames[Math.max(0,i-age)];
        const r=1.55-j*.38;
        return 'M'+xy(q.x-r,q.y-age*.57)+'a'+r+' '+r+' 0 1 0 '+(2*r)+' 0a'+r+' '+r+' 0 1 0 '+(-2*r)+' 0Z';
      }).join('');
    } else if (dashed) {
      d='M'+xy(tail.x,tail.y)+'Q'+xy(mid.x,mid.y)+' '+xy(p.x,p.y);
    } else {
      d='M'+xy(tail.x,tail.y)+'Q'+xy(mid.x-dy*width,mid.y+dx*width)+' '+xy(p.x,p.y)
        +'Q'+xy(mid.x+dy*width,mid.y-dx*width)+' '+xy(tail.x,tail.y)+'Z';
    }
    const speed = Math.max(0,Math.min(1,(length-13)/20));
    // Let go before the jaw or orbit. At low speed a persistent tapered
    // line reads as a tether attached to the bird.
    const strength = speed*Math.max(0, Math.min(1, ((i<48 ? 35 : 78)-i)/4));
    return {d:'path("'+d+'")',opacity:strength};
  });
  play(ribbon,strokes);
}
