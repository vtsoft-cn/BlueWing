/** The artwork is laid out around the button, never the other way round.
 * CSS and canvas both use the shorter of these two insets, even at high DPI. */
const edgeWidth=15,edgeHeight=44;
export const controlInset=`min(${edgeWidth}cqw,${edgeHeight}cqh)`;
export const controlCenter=(width:number,height:number)=>
  width-Math.min(width*edgeWidth,height*edgeHeight)/100;

/** Map the control into a scene's current (translated, scaled) drawing space. */
export function controlX(c:CanvasRenderingContext2D) {
  const {a,e}=c.getTransform();
  return (controlCenter(c.canvas.width,c.canvas.height)-e)/a;
}
const subject: Record<string,number> = {
  alpine:.6, aero:.552, paper:.56, matrix:.573, warp:.56,
  abyss:.565, letter:.568,
};
// Small cards have no text column. Keep the same control anchor but allow
// more room to the left of it for the scene's main subject.
export const sceneOrigin=(id:string,thumbnail=false)=>thumbnail ? (id==='alpine'?.49:.435) : subject[id] ?? .56;
export const viewHeight=(id:string)=>id==='matrix'?209:id==='vinyl'?236:222;
export const viewWidth=(id:string,thumbnail=false)=>thumbnail ? (id==='vinyl'?420:374) : id==='vinyl'?642:515;
export const sceneUnit=(id:string,thumbnail=false)=>`min(100cqw / ${viewWidth(id,thumbnail)},100cqh / ${viewHeight(id)})`;
