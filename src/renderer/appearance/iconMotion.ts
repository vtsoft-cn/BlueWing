import { reduceMotion } from '../hooks/motion';

// Motion lives on Lucide's individual strokes. The outer SVG remains available
// for layout, expanded/collapsed state, theme colour and loading spinners.
const controls = 'button, a[href], summary, label, [role="button"], [role="switch"], [role="option"], [role="tab"]';
const iconSelector = 'svg.lucide:not(.animate-spin):not(.lucide-loader-circle), svg.bw-emblem';
const disabled = ':disabled, [aria-disabled="true"], [inert]';

function choreograph(icon: SVGSVGElement, speed: number, easing: string): Animation[] {
  const face = icon.matches('.bw-emblem') ? icon.closest<HTMLElement>('.bw-power-face') : null;
  const parts = face ? Array.from(icon.querySelectorAll<SVGGeometryElement>('.bw-symbol-main,.bw-symbol-detail'))
    : Array.from(icon.children).filter((p): p is SVGGeometryElement => p instanceof SVGGeometryElement);
  const name = Array.from(icon.classList).find(s => s.startsWith('lucide-'))?.slice(7);
  const result: Animation[] = [];
  const play = (i: number, frames: PropertyIndexedKeyframes, duration = 520, delay = 0) => {
    if (!parts[i]) return;
    result.push(parts[i].animate(frames, {
      duration: duration * speed, delay: delay * speed, easing,
    }));
  };
  const move = (i: number, x: number, y: number, delay = 0) =>
    play(i, { transform: ['none', `translate(${x}px,${y}px)`, 'none'] }, 460, delay);
  const pivot = (i: number, origin: string, ...steps: string[]) =>
    play(i, { transformOrigin: [origin, origin], transform: ['none', ...steps, 'none'] }, 640);
  const pulse = (i: number, origin: string, delay = 0) =>
    play(i, { transformOrigin: [origin, origin], transform: ['none','scale(.72)','scale(1.24)','none'],
      strokeWidth: ['2','2','2.65','2'] }, 410, delay);
  const draw = (i: number, delay = 0, reverse = false) => {
    const length = parts[i]?.pathLength.baseVal || parts[i]?.getTotalLength();
    if (!length || length < 2) { play(i, {strokeWidth:['2','4','2']},360,delay); return; }
    const arc = (length + 1) * (reverse ? -1 : 1);
    play(i, { strokeDasharray: [String(length + 1), String(length + 1)],
      strokeDashoffset: [0, arc, arc * 2] }, 580, delay);
  };
  const sweep = (indices: number[], x: number, y: number) => indices.forEach(i => move(i, x, y));
  const wave = (indices: number[]) => indices.forEach((i, n) => draw(i, n * 60));
  const all = parts.map((_, i) => i);

  // Only the illustration's glyph moves. Its host and hit target stay put.
  if (face) {
    const bend = (i:number, ...steps:string[]) => pivot(i,'16px 16px', ...steps);
    // In the artwork, light, ink and bearings move about a fixed centre.
    // The independent swatches below have room to travel.
    if (face.closest('.bw-control-point')) {
      const shine=(i:number,delay=0)=>play(i,{strokeWidth:['2.25','3.4','2.25']},540,delay);
      switch(face.dataset.symbol) {
        case 'letter':
          shine(0);
          play(1,{scale:['1','1 .65','1 1.32','1']},650);
          break;
        case 'vinyl':
        case 'orbit':
          // Compose with the existing disc rotation rather than restarting it.
          shine(0);
          play(1,{rotate:['0deg','360deg']},820);
          break;
        case 'matrix':
          for(const i of all) bend(i,'rotate(26deg)','rotate(-6deg)');
          break;
        case 'warp':
          shine(0);shine(1,135);
          break;
        case 'city':
          draw(0);shine(1,100);
          break;
        case 'eclipse':
          play(0,{fill:['transparent','var(--glyph)','transparent']},640);
          shine(1);
          break;
        case 'alpine':
          shine(0);play(1,{opacity:[1,.16,1]},540);
          break;
        case 'minimal':
          shine(0);
          break;
        default:
          for(const i of all) bend(i,'rotate(-15deg)','rotate(8deg)');
      }
      return result;
    }
    switch (face.dataset.symbol) {
      case 'letter':
        draw(0);
        play(1,{transformOrigin:['16px 19px','16px 19px'],transform:['none','scaleY(.5)','scaleY(1.28)','scaleY(.7)','none']},790);
        break;
      case 'alpine':
        play(0,{transformOrigin:['16px 24px','16px 24px'],transform:['none','scaleY(.58)','scaleY(1.13)','none']},730);
        pivot(1,'23.5px 5px','rotate(95deg) scale(1.8)','rotate(180deg)');
        break;
      case 'aero':
        bend(0,'translate(-3px,3px) rotate(-10deg)','translate(4px,-4px) rotate(7deg)');
        draw(1,120);break;
      case 'paper':
        pivot(0,'5px 27px','rotate(-19deg)','rotate(8deg)');draw(1,75);break;
      case 'matrix':
        bend(0,'rotate(30deg) scale(.85)','rotate(97deg)','rotate(125deg)');
        play(1,{opacity:[1,0,0,1]},620);break;
      case 'orbit':
        play(1,{transformOrigin:['16px 16px','16px 16px'],transform:['rotate(0deg)','rotate(360deg)']},820);break;
      case 'warp': move(0,7,0);move(1,7,0,140);break;
      case 'abyss':
        pivot(0,'16px 25px','translateY(4px) rotate(-17deg)','translateY(-2px) rotate(14deg)');
        draw(1,160);break;
      case 'city': draw(0);bend(1,'scale(.7)','scale(1.1)');break;
      case 'eclipse':
        play(0,{transform:['none','translate(3px,-3px)','translate(-3px,3px)','none'],fill:['transparent','var(--glyph)','transparent']},620);
        draw(1,80);break;
      case 'vinyl':
        play(1,{transformOrigin:['16px 16px','16px 16px'],transform:['rotate(0deg)','rotate(360deg)']},860);break;
      default: draw(0);
    }
    return result;
  }

  switch (name) {
    case 'house':
      // Swing the door on its left hinge. The house itself stays grounded.
      pivot(0, '9px 21px', 'scaleX(.1) skewY(-12deg)', 'scaleX(.1)', 'scaleX(1.06)');
      play(1, { strokeWidth: ['2','2.55','2'] }, 480, 85);
      break;
    case 'server':
      // Two status lights race in opposite stages of the same rack scan.
      [2,3].forEach((i,n) => play(i, { transform:['none','translateX(11px)','translateX(11px)','none'],
        strokeWidth:['2.4','3.5','3.5','2.4'] }, 530, n*150));
      break;
    case 'network':
      pulse(2, '12px 5px');
      draw(4, 60); draw(3, 125, true);
      pulse(1, '5px 19px', 240); pulse(0, '19px 19px', 325);
      break;
    case 'split-route':
      // Every end stays physically attached while the two lanes diverge.
      pulse(4,'12px 19px');
      [-1,1].forEach((side,i) => {
        const x = 12 + side*7, delay = i*52;
        const spread = [0,-3.3,.9,0].map(n => side*n);
        play(i,{d:spread.map(dx => 'path("M12 16 C12 11 '+(x+dx)+' 14 '+(x+dx)+' 8")')},510,delay);
        play(2+i,{transform:spread.map(dx => 'translateX('+dx+'px)')},510,delay);
      });
      break;
    case 'split-apps':
      // An assigned app departs from the group, then locks into its slot.
      [[6.5,6.5],[17.5,6.5],[6.5,17.5],[17.5,17.5]].forEach(([x,y],i) => {
        const home = x+'px '+y+'px';
        const dx = x < 12 ? -1 : 1, dy = y < 12 ? -1 : 1;
        const rest = i===3 ? 'rotate(45deg)' : 'none';
        play(i,{transformOrigin:[home,home],transform:[rest,'translate('+(-1.6*dx)+'px,'+(-1.6*dy)+'px) scale(.9)',
          'translate('+dx+'px,'+dy+'px) scale(.83) rotate('+(i===3 ? 64 : 0)+'deg)',rest]},485,i*27);
      });
      break;
    case 'speed-dial':
      pivot(2,'12px 14px','rotate(-98deg)','rotate(33deg)','rotate(-6deg)');
      play(1,{opacity:[1,.3,1]},360,115);
      break;
    case 'waypoints':
      wave([1,3,5]);
      [0,2,4,6].forEach((i,n)=>pulse(i, parts[i].getAttribute('cx')+'px '+parts[i].getAttribute('cy')+'px', n*110));
      break;
    case 'rss': case 'radio':
      parts.forEach((p, i) => {
        const centre = name === 'rss' ? '4px 20px' : '12px 12px';
        const outer = name === 'rss' ? i === 1 : i === 0 || i === 4;
        if (p.localName !== 'circle') play(i, { transformOrigin: [centre, centre],
          transform: ['none', 'scale(.3)', 'scale(1.06)', 'none'], opacity: [1, .2, 1, 1] }, 540, outer ? 100 : 0);
      });
      break;
    case 'layout-grid':
      // Pass the four tiles around the centre. Shrinking at the corners
      // keeps them separated, then a half-turn restores the original colours.
      all.forEach(i=>play(i,{
        transformOrigin:['12px 12px','12px 12px'],
        transform:['rotate(0deg)','rotate(42deg) scale(.7)','rotate(90deg) scale(1.05)',
          'rotate(138deg) scale(.7)','rotate(180deg)'],
      },800));
      break;
    case 'globe':
      // Same closed contour at both ends, with the two meridians rolling past one another.
      play(1, { d: [5.4, 12, -12, -5.4].map(w =>
        `path("M12 2 C${12-w} 7 ${12-w} 17 12 22 C${12+w} 17 ${12+w} 7 12 2 Z")`) }, 760);
      draw(2,80);
      break;
    case 'earth': draw(1); draw(2, 80); break;
    case 'activity':
      play(0, { d: [1, .08, 1, .2, 1].map(n =>
        `path("M22 12 H19 L16 ${12 + 9*n} L10 ${12 - 9*n} L7 12 H2")`) }, 740);
      break;
    case 'terminal':
      draw(0);
      play(1, { transformOrigin: ['12px 19px','12px 19px'],
        transform: ['none','scaleX(.05)','scaleX(.6)','scaleX(.6)','none'], opacity:[1,0,1,0,1] }, 695, 70);
      break;
    case 'settings':
      play(0, { transformOrigin: ['12px 12px','12px 12px'], transform: ['rotate(0deg)','rotate(128deg)','rotate(180deg)'] }, 730);
      pivot(1,'12px 12px','scale(.4)','scale(1.35)');
      break;
    case 'clock3': case 'history':
      play(parts.length - 1, { transformOrigin: ['12px 12px','12px 12px'],
        transform: ['rotate(0deg)', name === 'history' ? 'rotate(-360deg)' : 'rotate(360deg)'] }, 690);
      break;
    case 'arrow-right-left': sweep([0,1], 3, 0); sweep([2,3], -3, 0); break;
    case 'arrow-up-down': sweep([0,1], 0, 3); sweep([2,3], 0, -3); break;
    case 'arrow-up-to-line': sweep([1,2], 0, -3); break;
    case 'arrow-up-right': sweep(all, 3, -3); break;
    case 'arrow-right': case 'chevron-right': case 'clipboard-paste':
      sweep(name === 'clipboard-paste' ? [2] : all, 3, 0); break;
    case 'arrow-up': case 'file-up': sweep(name === 'file-up' ? [2,3] : all, 0, -3); break;
    case 'arrow-down': case 'chevron-down': sweep(all, 0, 3); break;
    case 'download': sweep([1,2], 0, 4); pivot(0, '12px 21px', 'scaleY(.65)', 'scaleY(1.1)'); break;
    case 'cloud-download': sweep([0,1], 0, 2.8); break;
    case 'signal':
      all.forEach(i => play(i, { transformOrigin: ['0 20px','0 20px'], transform: ['none','scaleY(.12)','none'] }, 420, i*50));
      break;
    case 'layers': move(0, 0, -2); move(2, 0, 2); break;
    case 'copy':
      play(0,{ transform:['none', 'translate(-5px,-5px)', 'translate(-5px,-5px)', 'none'],
        opacity:[1,.4,.8,1] }, 620);
      break;
    case 'hard-drive': move(2, 6, 0); move(3, 6, 0, 50); break;
    case 'save': move(1, 0, -4); draw(2); break;
    case 'trash2':
      [0,2].forEach(i => pivot(i, '19px 6px', 'rotate(17deg)', 'rotate(12deg)'));
      break;
    case 'settings2': move(2,-7,0); move(3,7,0); break;
    case 'sliders-horizontal': move(6,-6,0); move(7,6,0,60); move(8,-6,0,120); break;
    case 'eye': case 'eye-off':
      all.forEach(i => pivot(i, '12px 12px', 'scaleY(.09)', 'scaleY(1.07)')); break;
    case 'lock-keyhole': pivot(2, '7px 10px', 'translateY(-2px) scaleX(.45)'); break;
    case 'pen': case 'pencil':
      all.forEach(i => pivot(i, '4px 19px', 'rotate(-17deg)', 'rotate(4deg)', 'rotate(-10deg)'));
      break;
    case 'pipette':
      pivot(0, '5px 19px', 'rotate(-12deg)'); draw(1); break;
    case 'search':
      pivot(0, '11px 11px', 'scale(1.18)', 'scale(.91)');
      pivot(1, '17px 17px', 'rotate(28deg)', 'rotate(-10deg)');
      break;
    case 'building2': wave([6,5,4,3]); break;
    case 'list': case 'list-ordered': wave(name === 'list' ? [5,3,4] : [2,0,1]); break;
    case 'grip-vertical': [1,4,0,3,2,5].forEach((i,n) => move(i, 0, -3, n*35)); break;
    case 'plug': sweep([1,2,3], 0, 3); break;
    case 'unplug': sweep([1,2,3,4], 2, -2); sweep([0,5], -2, 2); break;
    case 'image-plus':
      [0,1].forEach(i => pivot(i,'19px 5px','rotate(90deg)'));
      draw(3); pulse(4,'9px 9px',140);
      break;
    case 'refresh-cw': case 'rotate-ccw': case 'rotate-cw':
      all.forEach(i => play(i, { transformOrigin: ['12px 12px','12px 12px'],
        transform: ['rotate(0deg)',name === 'rotate-ccw' ? 'rotate(-360deg)' : 'rotate(360deg)'] }, 620));
      break;
    case 'circle-check': case 'circle-check-big': case 'shield-check': draw(1); break;
    case 'circle-alert': case 'triangle-alert': case 'info': move(1,0,-2); move(2,0,-2,50); break;
    case 'plus': case 'x': case 'circle-x':
      all.forEach(i => { if (parts[i].localName !== 'circle') pivot(i,'12px 12px',`rotate(${i%2 ? -45 : 45}deg)`); });
      break;
    case 'key-round': all.forEach(i => pivot(i, '6px 18px', 'rotate(-23deg)')); break;
    case 'sun': all.slice(1).forEach((i,n) => draw(i,n*22)); break;
    case 'folder-open': pivot(0, '12px 20px', 'skewX(-9deg) scaleY(.55)'); break;
    case 'app-window': draw(2); move(1, 6, 0); break;
    case 'monitor': draw(0); break;
    case 'book-open': pivot(1,'12px 12px','scaleX(.1)','scaleX(-.85)'); break;
    case 'arrow-down-wide-narrow':
      move(0,0,3); move(1,0,3); wave([2,3,4]); break;
    case 'check': draw(0,0,true); break;
    case 'play': pivot(0,'8px 12px','scaleX(.58)','scaleX(1.09)'); break;
    case 'pause': move(0,-2.6,0); move(1,2.6,0); break;
    case 'zap': play(0,{opacity:[1,.25,1,.42,1],strokeWidth:['2','3.5','2']},500); break;
    case 'circle-help': pivot(1,'12px 13px','rotate(-20deg)','rotate(14deg)'); move(2,0,2,130); break;
    case 'ban': pivot(1,'12px 12px','rotate(90deg)'); break;
    case 'bookmark-plus': [1,2].forEach(i=>pivot(i,'12px 10px','rotate(90deg)','rotate(180deg)')); break;
    case 'moon': pivot(0,'12px 12px','rotate(-32deg)','rotate(8deg)'); break;
    case 'minus': pivot(0,'12px 12px','scaleX(.18)'); break;
    case 'square': pivot(0,'12px 12px','scale(.6)','scale(1.05)'); break;
    case 'fingerprint': wave([0,1,6,8,3,5,2,4,7]); break;
    case 'undo2': draw(1,0,true); move(0,-2.5,0,100); break;
    case 'github': pivot(1,'9px 18px','rotate(38deg)','rotate(-15deg)','rotate(20deg)'); break;
    case 'tag': pivot(0,'7.5px 7.5px','rotate(14deg)','rotate(-9deg)'); break;
    case 'cloud': pivot(0,'12px 19px','scale(1.05,.67)','scale(.94,1.1)'); break;
    case 'star': pivot(0,'12px 12px','rotate(36deg) scale(.62)','rotate(72deg)'); break;
    case 'filter': pivot(0,'12px 21px','scale(.68,.78)','scale(1.04,1)'); break;
    case 'slash': draw(0); break;
    case 'code-xml': move(0,-3,0); move(1,3,0); draw(2,80); break;
    case 'file-key2': [3,4].forEach(i=>pivot(i,'4px 16px','rotate(32deg)','rotate(-6deg)')); break;
    default:
      // New icons get a stroke-by-stroke redraw without any extra markup.
      all.forEach(i => draw(i, Math.min(i, 5)*52));
  }
  return result;
}

function iconAt(target: EventTarget | null): SVGSVGElement | null {
  if (!(target instanceof Element) || target.closest(disabled)) return null;
  const control = target.closest(controls);
  const svg = control?.querySelector<SVGSVGElement>('svg.bw-emblem') ??
    target.closest<SVGSVGElement>(iconSelector) ?? control?.querySelector<SVGSVGElement>(iconSelector);
  if (!svg || svg.closest(disabled) || svg.closest('[data-animated="false"]')) return null;
  return svg;
}

/** Play on mouse entry and on a real navigation change, never on initial
 * mount or a data refresh. One gesture at a time, including modal portals. */
export function listenForIconMotion(navigation: HTMLElement) {
  const system = matchMedia('(prefers-reduced-motion: reduce)');
  const off = () => reduceMotion() || document.documentElement.dataset.effect === 'none';
  let hovered: SVGSVGElement | null = null;
  let current: Animation[] = [];
  let selecting = false;
  const leave = () => {
    hovered?.removeAttribute('data-bw-motion');
    hovered = null;
    selecting = false;
    for (const animation of current) animation.cancel();
    current = [];
  };
  const preferences = () => { if (off()) leave(); };
  const play = (icon: SVGSVGElement | null, selected = false) => {
    if (off() || (!icon && selecting)) return;
    if (icon === hovered) {
      if (!selected) return;
      // Keep a quick click continuous, but let the selection finish even
      // when the pointer immediately leaves the sidebar for the next page.
      if (current.length && Number(current[0].currentTime)<200) {
        selecting=true;
        return;
      }
    }
    leave();
    if (!icon) return;
    hovered = icon;
    const style = getComputedStyle(icon);
    const speed = Number(style.getPropertyValue('--bw-icon-speed')) || 1;
    const easing = style.getPropertyValue('--bw-stroke-ease').trim() || 'ease-in-out';
    selecting = selected;
    const animations = current = choreograph(icon, speed * (icon.closest('[data-nav]') ? 1.12 : 1), easing);
    if (!animations.length) { selecting=false; return; }
    // Wait for the moving highlight to approach, keeping the original finish
    // time and relative timing of the moving parts. Direct hovers start now.
    if (selected && !icon.closest('[data-nav]:hover')) {
      const marker = navigation.querySelector<HTMLElement>('.bw-nav-marker');
      const travel = parseFloat(marker?.style.getPropertyValue('--travel') || '0');
      if (travel > 0) {
        const end = Math.max(...animations.map(a => Number(a.effect!.getComputedTiming().endTime)));
        const lead = Math.min(travel * .38, end * .22);
        const pace = 1 - lead / end;
        for (const animation of animations) {
          const effect = animation.effect!;
          const {delay, duration} = effect.getComputedTiming();
          effect.updateTiming({delay:lead + (delay ?? 0)*pace, duration:Number(duration)*pace});
        }
      }
    }
    icon.dataset.bwMotion = '';
    void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (current !== animations) return;
      icon.removeAttribute('data-bw-motion');
      current = [];
      selecting=false;
    });
  };
  const enter = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && !event.buttons) play(iconAt(event.target));
  };
  const exit = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && !selecting && hovered && iconAt(event.target) === hovered && iconAt(event.relatedTarget) !== hovered) leave();
  };
  const observer = new MutationObserver(changes => {
    preferences();
    for (const change of changes) {
      if (change.attributeName === 'aria-current' && change.target instanceof Element &&
          change.target.matches('[data-nav][aria-current="page"]')) play(iconAt(change.target), true);
    }
  });
  observer.observe(navigation, { subtree:true, attributes:true, attributeFilter:['aria-current'] });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduce-motion','data-effect'] });
  system.addEventListener('change', preferences);
  document.addEventListener('pointerover', enter, true);
  document.addEventListener('pointerout', exit, true);
  document.addEventListener('pointercancel', leave, true);
  document.addEventListener('visibilitychange', leave);
  window.addEventListener('blur', leave);
  return () => {
    observer.disconnect();
    system.removeEventListener('change', preferences);
    document.removeEventListener('pointerover', enter, true);
    document.removeEventListener('pointerout', exit, true);
    document.removeEventListener('pointercancel', leave, true);
    document.removeEventListener('visibilitychange', leave);
    window.removeEventListener('blur', leave);
    leave();
  };
}
