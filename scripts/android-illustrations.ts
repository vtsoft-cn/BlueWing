// Export the desktop's actual Canvas backgrounds. Android owns the live
// foreground motion and touch targets. This tool never runs on a phone.
import { createPalette, buttonPaint, presetIcons, scenes } from '../src/utils/appearance';
import { createGalleryScene } from '../src/renderer/appearance/gallery';
import { createMatrix } from '../src/renderer/appearance/matrix';
import { sceneOrigin,viewWidth,viewHeight,controlCenter } from '../src/renderer/appearance/mounts';
import { paintGlobe } from '../src/renderer/appearance/globe';
import { base, saddle, record, pickup, bearing } from '../src/renderer/appearance/scenes/design';
import { cableCar } from '../src/renderer/appearance/scenes/alpine';
import { jet } from '../src/renderer/appearance/scenes/nature';
import { tonearm } from '../src/renderer/appearance/linkMotion';
import { paintCity } from '../src/renderer/appearance/landscapes';
import city from '../src/renderer/appearance/artwork/city.webp';
import listener from '../src/renderer/appearance/desktop-art/listener.png';

const width=540,height=258,cx=controlCenter(width,height),cy=height/2;
const projection = (id:string)=>{
  const scale=Math.min(width/viewWidth(id),height/viewHeight(id))*(id==='eclipse'?1.13:1);
  const x=id==='vinyl'?cx-scale*tonearm.pivot:id==='eclipse'?cx-scale*81:width*sceneOrigin(id);
  return {x,scale};
};

export function mobileCatalog() {
  return scenes.map(theme=>{
    const colors=(dark:boolean)=>{
      const pref={scene:theme.id,intensity:100,ambient:true};
      const {scene,skin,...palette}=createPalette(pref,dark);
      const states=(['offline','pending','online'] as const).map(phase=>{
        const {ring,face,glyph}=buttonPaint(pref,dark,phase);
        return {ring,face,glyph};
      });
      return {...palette,states};
    };
    return {...theme,icons:presetIcons(theme.id),mount:projection(theme.id),day:colors(false),nightMode:colors(true)};
  });
}

type Brush=CanvasRenderingContext2D;
function canvas(w:number,h:number) {
  const el=document.createElement('canvas');
  el.width=w;el.height=h;
  return el.getContext('2d')!;
}
async function image(url:string) {
  const img=new Image();
  img.src=url;
  await img.decode();
  return img;
}

export async function draw() {
  const files:Record<string,string>={};
  const portrait=await image(listener), skyline=await image(city);
  function store(key:string,c:Brush,quality=.944) {
    files[key]=c.canvas.toDataURL('image/webp',quality).split(',')[1];
  }
  function sprite(key:string,w:number,h:number,paint:(c:Brush)=>void) {
    const c=canvas(w*2,h*2);
    c.setTransform(2,0,0,2,w,h);
    paint(c);
    store(key,c,.982);
  }
  // Mechanical parts pivot about their optical centres. Do not bake in the current pose.
  sprite('disc',206,206,c=>record(c,{position:1,travel:0,speed:1},false));
  sprite('arm',54,240,c=>pickup(c,0,0));
  sprite('cap',84,84,c=>bearing(c,1,tonearm.park));
  for(const daylight of [true,false]){
    const variant=daylight?'day':'night';
    sprite('plane-'+variant,266,144,c=>jet(c,0,daylight));
    sprite('car-'+variant,112,116,c=>{c.translate(0,-48);cableCar(c,0,daylight,true,1);});
    sprite('cabin-'+variant,200,200,c=>cableCar(c,0,daylight,false,0));
    for(const theme of scenes){
      const id=theme.id;
      if(id==='minimal')continue;
      const key=id+'-'+variant;
      const {x,scale}=projection(id);
      const paint=(backgroundOnly:boolean,level=1)=>{
        const c=canvas(width*2,height*2);
        const signal={state:level===1?'online' as const:'offline' as const,drive:{position:level,travel:2.3,speed:level},backgroundOnly,daylight};
        if(id==='city'||id==='orbit'){
          const k=width*2/402;
          c.setTransform(k,0,0,k,0,cy*2-150*k);
          if(id==='city'){
            c.drawImage(skyline,0,0,402,300);
            // paintCity clears its own transparent surface.
            const overlay=canvas(804,600);overlay.scale(2,2);
            paintCity(overlay,2.1,level);
            c.drawImage(overlay.canvas,0,0,402,300);
          }else paintGlobe(c,1.4,level);
        }else if(id==='vinyl'&&backgroundOnly){
          c.setTransform(2*scale,0,0,2*scale,x*2,cy*2);
          base(c,daylight,1);c.translate(tonearm.pivot,0);saddle(c);
        }else if(id==='matrix'){
          createMatrix(c,false)(2.1,signal);
        }else{
          createGalleryScene(c,id,false)(2.1,signal);
        }
        return c;
      };
      if(id!=='orbit'){
        if(daylight||!['eclipse','city'].includes(id))store(key,paint(true));
        if(['matrix','warp','eclipse'].includes(id)&&(daylight||id!=='eclipse'))store(key+'-off',paint(true,0));
      }
      const thumb=canvas(360,172);
      thumb.scale(2/3,2/3);
      thumb.drawImage(paint(false).canvas,0,0,width,height);
      if(id==='letter'){
        const size=width*.6;
        thumb.drawImage(portrait,cx-size*.61,cy-size*.3756,size,size);
        // The live emblem is painted by LinkStage, including custom shapes and colours.
      }
      if(daylight||!['eclipse','city','orbit'].includes(id)) store('thumb-'+key,thumb,.91);
    }
  }
  return files;
}
