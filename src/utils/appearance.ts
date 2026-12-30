import type { Appearance, ConnectionPhase, Details, SurfaceColors, SavedScene, SceneOptions, SurfaceMode } from '../types/appearance';
import { DEFAULT_SCENE, iconStyles, type IconStyle } from '../types/appearance';
import shared from '../renderer/appearance/artwork/themes.json';
import desktop from '../renderer/appearance/desktopThemes.json';

// This is also the source of the native Android catalog and illustration layers.
// Regenerate those resources with node scripts/render-android.cjs.
const order = [
  DEFAULT_SCENE,'alpine','aero','paper',
  'matrix','orbit','warp','abyss',
  'city','eclipse','vinyl','minimal',
];
const presets = [...shared, ...desktop];
export const scenes = order.map(id => {
  const theme = presets.find(s => s.id === id)!;
  if (id === 'minimal') return {...theme,effect:'原生笔画'};
  if (id === 'alpine') return {...theme,motion:'雪峰、缆车与飞鸟'};
  if (id !== 'city') return theme;
  return {...theme, light:'#b14234', dark:'#ffa58d', paper:'#fff2f1', night:'#0d1628', panel:'#19253b',
    edge:'#8f7898', altLight:'#006994',altDark:'#70dbff',
    button:{...theme.button,day:'#b43b38',night:'#ffad95'}};
});

// Only the recipe changes when a saved background is retired. Preserve the
// user's name, appearance mode, colours, button overrides and motion settings.
const replacements = new Map<string,string>([
  ['heritage','minimal'],['terminal','warp'],['lagoon','abyss'],['aurora','orbit'],['dunes','aero'],['mist','paper'],['bamboo','paper'],
  ['sakura','city'],['gate','matrix'],['silk','minimal'],['prism','matrix'],['origami','paper'],['atlas','orbit'],
]);
function presetFor(id: unknown) {
  if(typeof id !== 'string') return undefined;
  const key = replacements.get(id) ?? id;
  return scenes.find(theme => theme.id === key);
}
export function presetIcons(id: string): IconStyle {
  if (['matrix','city','eclipse'].includes(id)) return 'square';
  if (['alpine','abyss','letter'].includes(id)) return 'soft';
  if (['minimal','paper','vinyl'].includes(id)) return 'line';
  return 'duo';
}
export const swatches = [
  ['松绿', '#047759', '#4dd59c'], ['紫藤', '#7841c6', '#bba1ff'],
  ['暖橙', '#b44811', '#ffad75'], ['玫红', '#a42a61', '#fa97bf'],
] as const;

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// Backups can predate the theme library or come from later versions. Never
// interpolate saved CSS, URLs or arbitrary filenames from a backup.
const bounded = (v:unknown,low:number,high:number) =>
  typeof v==='number' && Number.isFinite(v) ? Math.max(low,Math.min(high,Math.round(v))) : undefined;
const validColor = (v:unknown) => typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined;
const known = (id:unknown) => presetFor(id)?.id;
function colors(v:unknown): SurfaceColors | undefined {
  return record(v) ? {
    background:validColor(v.background), panel:validColor(v.panel),
    border:validColor(v.border), upload:validColor(v.upload),
    icon:validColor(v.icon), highlight:validColor(v.highlight),
  } : undefined;
}
export const menuGlass = { strength: 10, blur: 3, maxStrength: 50, maxBlur: 16 } as const;

function details(v:unknown): Details | undefined {
  if(!record(v))return undefined;
  return {
    glass:record(v.glass) ? {
      tint:v.glass.tint==='custom'||v.glass.tint==='none' ? v.glass.tint : 'theme',
      color:validColor(v.glass.color),
      strength:bounded(v.glass.strength,0,menuGlass.maxStrength),
      blur:bounded(v.glass.blur,0,menuGlass.maxBlur),
    } : undefined,
    iconStyle:typeof v.iconStyle==='string' && Object.hasOwn(iconStyles,v.iconStyle)
      ? v.iconStyle as IconStyle : undefined,
    emblem:known(v.emblem),pulse:v.pulse!==false,effect:v.effect==='none'?'none':known(v.effect),
    buttons:record(v.buttons)?{
      offline:validColor(v.buttons.offline),pending:validColor(v.buttons.pending),online:validColor(v.buttons.online),
    }:undefined,
    skin:known(v.skin),light:colors(v.light),dark:colors(v.dark),
    radius:bounded(v.radius,0,28), thickness:bounded(v.thickness,0,3),
    shadow:bounded(v.shadow,0,100), speed:bounded(v.speed,25,200),
    decoration:v.decoration!==false,
  };
}
function sceneOptions(v: Record<string, unknown>): SceneOptions {
  return {
    scene:known(v.scene)??DEFAULT_SCENE,accent:validColor(v.accent),
    intensity:bounded(v.intensity,0,100)??100,ambient:v.ambient!==false,
    details:details(v.details),
  };
}

export function normalizeAppearance(raw: unknown): Appearance {
  const source = record(raw) ? raw : {};
  const saved: SavedScene[] = [];
  const names = new Set<string>();
  if (Array.isArray(source.saved)) {
    for (const item of source.saved) {
      if (!record(item) || typeof item.name !== 'string') continue;
      const name = Array.from(item.name.trim()).slice(0, 32).join('');
      if (!name || names.has(name)) continue;
      names.add(name);
      saved.push({ ...sceneOptions(item), name,
        mode: item.mode === 'light' || item.mode === 'dark' ? item.mode : 'system' });
    }
  }
  return { ...sceneOptions(source), reducedMotion: source.reducedMotion === true,
    flight: source.flight !== false, saved };
}

export function saveScene(preferences: Appearance, mode: SurfaceMode, title: string): Appearance {
  const name = title.trim();
  if (!name || Array.from(name).length > 32) throw new Error('请填写不超过 32 个字的主题名称');
  const item = { name, mode, ...sceneOptions({ ...preferences }) };
  return { ...preferences, saved: [item, ...preferences.saved.filter(s => s.name !== name)] };
}

const defaultPreset = scenes.find(item => item.id === DEFAULT_SCENE)!;
export const getScene = (scene: string | undefined, _dark?: boolean) =>
  presetFor(scene) ?? defaultPreset;

const rgb = (value: string) => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
const color = (channels: number[]) => '#' + channels.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
export function mix(a: string, b: string, t: number) {
  const end = rgb(b);
  return color(rgb(a).map((x, i) => x + (end[i] - x) * t));
}
function luminance(value: string) {
  return rgb(value).reduce((total, channel, i) => {
    const v = channel / 255;
    return total + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
}
export function contrast(fg: string, bg: string) {
  const a = luminance(fg) + 0.05, b = luminance(bg) + 0.05;
  return Math.max(a / b, b / a);
}

function readable(src: string, surface: string, dark: boolean) {
  let value = src;
  for (let step = 1; step <= 40 && contrast(value, surface) < 4.6; step++)
    value = mix(src, dark ? '#ffffff' : '#000000', step / 40);
  return value;
}

export function emblemFor(pref:SceneOptions, dark:boolean) {
  return getScene(pref.details?.emblem||pref.details?.skin||pref.scene,dark);
}

/** A visible headset is itself the housing for the interactive symbol. */
export function hasEarpiece(pref:SceneOptions) {
  return pref.scene==='letter' && pref.intensity>0;
}

// The selected emblem owns its silhouette and drawing. The material, state
// colors and mounting point remain those of the current theme.
// Match the printed symbol to the surface immediately under it. Some
// materials (glass, metal and lacquer) stay dark even with the light UI.
const materials: Record<string, [surface:string, ink:string]> = {
  alpine:['#0c304f','#daf7ff'],aero:['#fff1c4','#1852a2'],
  paper:['#912a17','#fff3ce'],matrix:['#0b1c39','#59efff'],
  orbit:['#052c38','#62ffec'],abyss:['#073856','#7efff5'],
  city:['#201832','#ffab93'],eclipse:['#ffdf98','#762011'],
  vinyl:['#271e20','#ffce78'],
};
export function buttonPaint(pref:SceneOptions, dark:boolean, phase:ConnectionPhase) {
  const emblem=emblemFor(pref,dark);
  const shell=getScene(hasEarpiece(pref) ? pref.scene : (pref.details?.skin || pref.scene),dark);
  const natural=dark?shell.button.night:shell.button.day;
  if (hasEarpiece(pref)) {
    const face=phase==='online'?'#073568':phase==='pending'?'#352841':'#111d37';
    const raw=pref.details?.buttons?.[phase] || (phase==='online'?natural:phase==='pending'?'#ffd278':'#b3bed3');
    const ring=readable(raw,face,true);
    return {shell,emblem,raw,ring,face,glyph:mix(ring,'#ffffff',.6),trim:ring,paper:'#061334'};
  }
  if (pref.scene!=='minimal' && pref.intensity>0) {
    const [material,engraving]=materials[pref.scene ?? DEFAULT_SCENE] ?? [dark?'#221241':'#f7f1ff',natural];
    const darkSurface=contrast('#ffffff',material)>contrast('#000000',material);
    const face=mix(material,engraving,phase==='online'?.085:phase==='pending'?.04:0);
    const raw=pref.details?.buttons?.[phase] || (phase==='online'?engraving:
      phase==='pending'?(darkSurface?'#ffcf73':'#974609'):(darkSurface?'#a6b5c1':'#555f72'));
    const ring=readable(raw,face,darkSurface);
    return {shell,emblem,raw,ring,face,glyph:ring,trim:ring,paper:material};
  }
  const paper=dark?'#0b1627':'#ffffff';
  const fallback=phase==='online'?natural:phase==='pending'?(dark?'#ffd070':'#ac5006'):
    mix(dark?'#c7d4ee':'#3d536f',natural,.18);
  const raw=pref.details?.buttons?.[phase]||fallback;
  const ring=readable(raw,paper,dark);
  const face=phase==='online'?ring:mix(paper,ring,phase==='pending'?.15:.055);
  const glyph=phase==='online'?(contrast('#071425',face)>contrast('#ffffff',face)?'#071425':'#ffffff'):
    readable(ring,face,dark);
  const trim=phase==='online'?mix(ring,glyph,.42):mix(ring,paper,.35);
  return {shell,emblem,raw,ring,face,glyph,trim,paper};
}

export function createPalette(pref: SceneOptions, dark: boolean) {
  const scene=getScene(pref.scene,dark);
  const skin=getScene(pref.details?.skin||scene.id,dark);
  const scheme=dark?'dark':'light';
  const custom=pref.details?.[scheme];
  const raw=pref.accent||skin[scheme];
  // Keep form controls, statuses and native surfaces legible when the user
  // chooses a very light color in dark mode, or the reverse.
  const ink=dark?mix('#fafcff',skin.dark,.055):mix('#0d192a',skin.light,.11);
  function surfaceTone(col:string) {
    const end=dark?'#030916':'#ffffff';
    let adjusted=col;
    for (let step=1;step<=40 && contrast(adjusted,ink)<7;step++)adjusted=mix(col,end,step/40);
    return adjusted;
  }
  const paper=skin.id==='paper'?'#fcf8ee':'#ffffff';
  const surface=surfaceTone(custom?.panel|| (dark?skin.panel:paper));
  const base=surfaceTone(custom?.background|| (dark?skin.night:skin.paper));
  const tint=surfaceTone(mix(surface,raw,dark ? .115:.092));
  const hardest=(a:string,b:string)=> (luminance(a)>luminance(b))===dark?a:b;
  const behind=hardest(hardest(surface,base),tint);
  const accent=readable(raw,dark?hardest(behind,'#071322'):behind,dark);
  const muted=readable(mix(ink,behind,dark ? .32:.31),behind,dark);
  const alternative=skin[dark?'altDark':'altLight'];
  const distance=(tone:string)=>rgb(tone).reduce((sum,c,i)=>sum+(c-rgb(accent)[i])**2,0);
  const candidates=dark?['#ffbc72','#94aaff','#51eedc']:['#a8430c','#7433c0','#007765'];
  const secondary=readable(custom?.upload||(skin.id==='minimal'||distance(alternative)>7600?alternative:
    candidates.sort((a,b)=>distance(b)-distance(a))[0]),behind,dark);
  const icon=readable(custom?.icon||accent,behind,dark);
  const highlight=readable(custom?.highlight||mix(secondary,accent,.2),behind,dark);
  const positive=readable(mix(dark?'#59f6b7':'#006e48',accent,.18),behind,dark);
  const warning=readable(mix(dark?'#ffbd67':'#944108',secondary,.14),behind,dark);
  const danger=readable(dark?'#ff9da6':'#bb3042',behind,dark);
  const border=custom?.border||mix(surface,skin.edge,skin.id==='minimal'?(dark?.2:.35):skin.id==='paper'?.58:dark ? .34:.32);
  const radius=pref.details?.radius??skin.radius;
  const control=pref.details?.radius===undefined?skin.control:Math.min(16,Math.round(radius*.62));
  const thickness=pref.details?.thickness??1;
  const shadow=pref.details?.shadow??(['minimal','paper'].includes(skin.id)?0:30);
  return {
    scene,skin,accent,base,surface,tint,secondary,ink,muted,border,radius,control,thickness,shadow,
    icon,highlight,positive,warning,danger,
    onAccent:contrast('#071322',accent)>contrast('#ffffff',accent)?'#071322':'#ffffff',
  };
}

function hue(value:string){
  const [r,g,b]=rgb(value);
  const hi=Math.max(r,g,b),span=hi-Math.min(r,g,b);
  if(!span)return 0;
  return 60*(hi===r?(g-b)/span:hi===g?(b-r)/span+2:(r-g)/span+4);
}

export function themeVariables(preferences: SceneOptions, dark: boolean) {
  const p = createPalette(preferences, dark);
  const channels=rgb(p.icon);
  const chroma=Math.max(...channels)-Math.min(...channels);
  const glass = preferences.details?.glass;
  const tint = glass?.tint === 'custom' ? validColor(glass.color) ?? p.accent : p.accent;
  const opacity = glass?.tint === 'none' ? 0 : glass?.strength ?? menuGlass.strength;
  const pane = mix(p.base, tint, opacity / 100);
  const lightInk = contrast('#ffffff', pane) > contrast('#000000', pane);
  // Compact selections carry both accent labels and secondary text. Preserve
  // their colours and limit the local overlay independently of the larger lens.
  let choice=p.tint;
  if (preferences.details?.decoration !== false) {
    for (let strength=Math.min(18,opacity);strength>0;strength--) {
      const candidate=mix(p.tint,tint,strength/100);
      if (contrast(p.accent,candidate)>=4.5 && contrast(p.muted,candidate)>=4.5 && contrast(p.ink,candidate)>=7) {
        choice=candidate;
        break;
      }
    }
  }
  const result: Record<string, string> = {
    '--bw-choice': choice,
    '--bw-glass': tint,
    '--bw-glass-mix': opacity+'%',
    '--bw-glass-ink': readable(mix(p.ink,p.accent,.37), pane, lightInk),
    '--bw-glass-blur': (glass?.blur ?? menuGlass.blur)+'px',
    '--bw-icon':p.icon,'--bw-highlight':p.highlight,'--bw-positive':p.positive,'--bw-warn':p.warning,'--bw-danger':p.danger,
    '--bw-logo-hue':Math.round(hue(p.icon)-206)+'deg','--bw-logo-color':String(Math.min(1,chroma/60)),
    '--bw-icon-speed':String(100/(preferences.details?.speed||100)),
    '--bw-accent': p.accent, '--bw-base': p.base, '--bw-card': p.surface,
    '--bw-ink': p.ink, '--bw-muted': p.muted, '--bw-tint': p.tint,
    '--bw-line': p.border, '--bw-on': p.onAccent, '--bw-upload': p.secondary,
    '--bw-image': String(preferences.intensity / 100),
    '--bw-radius': p.radius+'px','--bw-control':p.control+'px',
    '--bw-outline': p.thickness+'px', '--bw-shadow':String(p.shadow/100),
    '--bw-edge':p.skin.edge, '--bw-scene-tint':p.skin[dark?'dark':'light'],
    '--bw-decor':preferences.details?.decoration===false?'0':'1',
  };
  // Map existing Tailwind UI elements to the same palette, while preserving
  // the separate green, red and amber connection/safety semantics.
  const blue = readable(p.accent, '#ffffff', false);
  const ramp = [0.055, 0.11, 0.26, 0.44, 0.66, 0.88, 1, 0.87, 0.73, 0.55, 0.36];
  const levels = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
  for (let i = 0; i < levels.length; i++) {
    let tone = mix(i < 6 ? '#ffffff' : '#000000', blue, ramp[i]);
    if (dark && i >= 3 && i <= 5) tone = mix(p.accent, '#ffffff', (5 - i) * .15);
    result['--bw-blue-' + levels[i]] = rgb(tone).join(' ');
  }
  const neutrals: Record<string, string> = dark
    ? { 950:p.base,900:p.surface,800:mix(p.surface,p.border,.59),700:p.border,
        600:mix(p.border,p.ink,.26),500:mix(p.muted,p.border,.22),400:p.muted,300:mix(p.muted,p.ink,.52),200:p.ink,100:p.ink }
    : { 50: p.base, 100: mix(p.base, p.accent, .035), 200: p.border, 300:mix(p.border,p.ink,.1),400:p.muted,500:p.muted,600:p.muted,700:mix(p.muted,p.ink,.65),800:p.ink,900:p.ink };
  for (const [level, tone] of Object.entries(neutrals)) result['--bw-slate-' + level] = rgb(tone).join(' ');
  return result;
}
