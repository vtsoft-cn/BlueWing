import { nativeImage, type NativeImage } from 'electron';
import { resourcePath, trayIconPath } from '../branding';
import { createPalette, normalizeAppearance } from '../../utils/appearance';
import type { AppSettings } from '../../types';

export function windowPalette(settings: Pick<AppSettings,'theme'|'appearance'>, systemDark:boolean) {
  const night=settings.theme==='dark'||(settings.theme==='system'&&systemDark);
  return createPalette(normalizeAppearance(settings.appearance),night);
}

// Hue rotation retains the contrast between cyan highlights and blue wings.
// Mixing RGB directly would turn complementary warm presets grey.
function hue(b:number,g:number,r:number) {
  const hi=Math.max(b,g,r),lo=Math.min(b,g,r),d=hi-lo;
  if(!d)return 0;
  return hi===r ? (g-b)/d : hi===g ? 2+(b-r)/d : 4+(r-g)/d;
}

/** Keep the cyan highlights and feather separation at small sizes. Electron
 * stores premultiplied BGRA on Windows. Never recolour the status light. */
function tintBird(image:NativeImage, tint:string, active:boolean) {
  const {width,height}=image.getSize();
  const pixels=image.toBitmap();
  const color=[5,3,1].map(i=>parseInt(tint.slice(i,i+2),16)/255);
  const rotation=hue(color[0],color[1],color[2])-206/60;
  const strength=Math.min(1,(Math.max(...color)-Math.min(...color))/.26);
  // A monochrome custom palette must not turn the live tray bird grey.
  if(active && strength < .4)return image;
  for(let k=0;k<pixels.length;k+=4) {
    const alpha=pixels[k+3];
    if(!alpha)continue;
    const index=k/4;
    if(active && Math.hypot(index%width+.5-width*.84,Math.floor(index/width)+.5-height*.81)<width*.151) continue;
    const b=pixels[k],g=pixels[k+1],r=pixels[k+2];
    const hi=Math.max(b,g,r),lo=Math.min(b,g,r);
    const chroma=(hi-lo)*(.78+.19*strength);
    const h=hue(b,g,r)+rotation+12;
    for(let c=0;c<3;c++){
      const wave=Math.max(0,Math.min(1,Math.abs((h+2*(c+1))%6-3)-1));
      const value=(hi-chroma*(1-wave))*(1-.09*chroma/Math.max(1,hi));
      const grey=b*.16+g*.59+r*.25;
      const tone=strength<1 ? grey+(value-grey)*strength : value;
      pixels[k+c]=Math.min(alpha,Math.round(tone));
    }
  }
  return nativeImage.createFromBitmap(pixels,{width,height});
}

/** Rasterise every Windows scaling step directly from the optical master.
 * Upscaling a single 16px tray bitmap makes thin globe strokes disappear. */
export function traySizes(master:NativeImage) {
  const result=master.resize({width:16,height:16,quality:'best'});
  for(const width of [20,24,28,32,40,48,64]){
    const rep=master.resize({width,height:width,quality:'best'});
    result.addRepresentation({scaleFactor:width/16,buffer:rep.toPNG()});
  }
  return result;
}

type Mark = 'window' | 'online' | 'offline';

export class ThemeIcon {
  private readonly sources = new Map<Mark,NativeImage>();
  private previous='';
  private load(kind:Mark) {
    const cached=this.sources.get(kind);
    if(cached)return cached;
    const file=kind==='window' ? resourcePath('compact.png') : trayIconPath(kind==='online');
    if(!file)return;
    const mark=nativeImage.createFromPath(file);
    if(mark.isEmpty())return;
    this.sources.set(kind,mark);
    return mark;
  }
  update(tint:string,active:boolean,apply:(windowIcon:NativeImage,trayIcon:NativeImage)=>void) {
    const key=tint+active;
    if(key===this.previous)return;
    const mark=this.load('window'), tray=this.load(active?'online':'offline');
    if(!mark||!tray)return;
    const windowMark=tintBird(mark,tint,false);
    const trayMark=active?tintBird(tray,tint,true):tray;
    apply(windowMark.resize({width:64,height:64,quality:'best'}),traySizes(trayMark));
    this.previous=key;
  }
  reset(){this.previous='';}
}
