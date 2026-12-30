import { controlX } from '../mounts';
import { type Illustration, type Pen, backdrop, disc, gradient, light, line, points, seed, shape, firstCopy, viewport } from './drawing';

function pine(c:Pen,x:number,y:number,h:number,color:string) {
  c.save();c.translate(x,y);c.scale(h/100,h/100);
  shape(c,'M0 -100 L-14 -64 L-7 -66 L-21 -39 L-10 -42 L-27 -13 H-3 V0 H3 V-13 H27 L10 -42 L21 -39 L7 -66 L14 -64Z',color);
  c.restore();
}

// The large cabin's windshield is centred at (12,53) relative to the grip.
const cabinScale=1.5;
const gripX=(c:Pen)=>controlX(c)-12*cabinScale;
const gripY=-53*cabinScale;
// The front window doubles as the control. Keep the foreground grip steady
// while the sheaves turn and the return car crosses behind the cabin.
export function cableCar(c:Pen,t:number,day:boolean,small:boolean,power:number) {
  const metal=day?'#122f57':'#172642';
  // Draw about the rear car's grip or the front cabin's window. Both
  // anchors are shared with the Android texture renderer.
  c.save();
  if(!small){c.translate(-12*cabinScale,gripY);c.scale(cabinScale,cabinScale);}
  c.save();c.rotate(Math.atan(.19));
  line(c,'M-19 1 H19 L15 6 H-13Z',metal,3.5);
  for (const side of [-1,1]) {
    disc(c,side*11,0,4.9,metal);
    disc(c,side*11,0,2.2,'#9fc5dd');
    c.save();c.translate(side*11,0);c.rotate(2.2*t);line(c,'M-2 0 H2','#315470',.9);c.restore();
  }
  c.restore();
  if(small)c.rotate(Math.sin(t*1.52)*.025);
  line(c,'M2 6 H-6 L-16 19 L-14 29 H0',metal,5);
  line(c,'M2 6 H-6 L-16 19 L-14 29 H0','#668fae',1.2);
  c.translate(0,27);
  const red=gradient(c,0,0,0,62,'#ff8654','#eb4533','#be1c29','#701236');
  shape(c,'M-43 8 L-17 -2 L32 3 L39 8 L44 42 Q44 53 31 59 L-21 64 L-41 54 Q-52 49 -43 8Z',red);
  shape(c,'M-43 8 L-17 -2 L-16 63 L-41 54 Q-52 49 -43 8Z','#a91d32');
  shape(c,'M-45 8 L-26 -3 L-16 -5 L32 0 L41 7 L-16 4Z','#0e284a');
  line(c,'M-44 7 L-16 -2 L33 2','#547796',2);
  shape(c,'M-41 14 L-20 9 L-20 43 L-45 39Z','#102a46');
  const glass=gradient(c,-10,6,8,47,'#2771a3','#0b375a','#082847');
  shape(c,'M-14 8 L35 9 L39 41 L-14 44Z',glass);
  shape(c,'M-13 10 L6 10 L-13 29Z M32 21 L37 36 L27 40 L16 41Z','#9becff2e');
  if(small)line(c,'M-2 9 V43 M18 10 L20 41',metal,3);
  line(c,'M-32 12 L-34 42',metal,3);
  if(!small) {
    c.save();c.globalAlpha=power;
    light(c,12,26,19,'#128ed786');
    c.restore();
  }
  line(c,'M-16 8 L35 9 L39 41 L-15 44Z','#ffd4b3',1.3);
  line(c,'M-16 49 L39 45','#ffdbb9',2.6);
  shape(c,'M-24 63 L36 57 L29 63 L-18 68Z',metal);
  for(const px of [-8,32]) {
    disc(c,px,54-px*.08,2,power>.3?'#fff8d9':'#85403b');
    light(c,px,54-px*.08,2+power*(day?8:12),'#ffc463ee');
  }
  c.restore();
}

export const alpine:Illustration=(c,t,day,small,{drive,backgroundOnly,cue})=>{
  backdrop(c,...(day?['#3187e0','#a5daff','#ffe3c1','#9cd3ff']:['#07152e','#174376','#8d798e','#284b72']));
  const {left,right,top,bottom}=viewport(c);
  const snow=day?'#fff9e8':'#e6efff';
  light(c,47,-67,69,day?'#ffe7adb9':'#f6c18d62');
  disc(c,47,-67,23,snow);
  for(let i=0;i<12;i++){
    const start=305-t*5-seed(i+30)*640;
    const y=-82+seed(i+72)*85;
    for(let x=firstCopy(start,left-43,640);x<right+62;x+=640){
      c.save();c.translate(x,y);
      shape(c,'M-61 4 Q-40 -3 -22 1 Q-13 -9 10 -5 Q31 -3 42 4Z',day?'#ffffff68':'#c2d5ff25');
      c.restore();
    }
  }
  // Long ridgelines behind a warm face and a cold, shaded north slope.
  shape(c,'M-420 75 L-242 -14 L-195 7 L-134 -57 L-20 45 L51 -29 L75 -22 L128 -78 L171 -45 L194 -53 L405 38 V262 H-420Z',day?'#729ada':'#314880');
  shape(c,'M51 -29 L75 -22 L128 -78 L171 -45 L194 -53 L167 -29 L154 -40 L140 -27 L128 -57 L86 -9Z',day?'#f0f6ff':'#8ba1ca');
  const shade=day?'#517bb8':'#1b365c',ice=day?'#a4c5ed':'#6884b6';
  points(c,[-267,139,-141,3,-115,-12,-70,-91,-37,-48,-21,-40,13,2,55,39,132,148],gradient(c,-71,-92,-33,116,snow,ice,shade));
  points(c,[-70,-91,-37,-48,-21,-40,13,2,55,39,132,148,-6,64,-46,10,-58,-33],shade);
  points(c,[-70,-91,-37,-48,-23,-40,3,-8,-33,-29,-40,-25,-57,-57,-55,-30,-69,-45,-89,-20,-82,-48,-111,-16],snow);
  points(c,[-70,-91,-60,-60,-67,-65,-77,-47,-95,-29],day?'#ffd7ae':'#9ecbf5');
  points(c,[-60,-24,-28,22,-19,32,-44,17,-29,45,-52,16],ice);
  points(c,[-74,-35,-95,7,-161,75,-92,20,-53,-15,-61,-14],snow);
  for(let i=0;i<3;i++){
    const y=68+i*23;
    shape(c,`M-410 185 V${y} Q-201 ${y-78} -86 ${y-23} T127 ${y-40} T390 ${y-45} V210Z`,
      (day?['#5085c8','#3063a1','#123e72']:['#2a5081','#193763','#0c2443'])[i]);
  }
  for(let i=0;i<(small?14:48);i++){
    const x=-240+seed(i)*470;
    pine(c,x,126+seed(i+19)*17-Math.abs(x)*.15,24+seed(i+78)*29,day?'#143d6c':'#091e37');
  }
  // Both cables extend beyond the actual crop. The returning car passes
  // behind the anchored cabin and clears the far edge, lights and all.
  const cable=(level:number)=>`M${left-3} ${level+.19*(left-3)} L${right+3} ${level+.19*(right+3)}`;
  line(c,cable(-26),day?'#20497777':'#b1c6d895',1.3);
  if(!backgroundOnly){
    const spacing=496;
    for(let x=firstCopy(drive.travel*26-168,left-27,spacing);x<right+27;x+=spacing){
      c.save();c.translate(x,-26+.19*x);c.scale(.39,.39);c.globalAlpha=.86;
      cableCar(c,drive.travel,day,true,drive.position);
      c.restore();
    }
  }
  const level=gripY-.19*gripX(c);
  line(c,cable(level),day?'#193754':'#b1c6d8',2.8);
  line(c,cable(level-4),'#0c234693',1.1);
  if(backgroundOnly)return;
  c.save();c.translate(controlX(c),0);
  cableCar(c,drive.travel,day,false,drive.position);
  c.restore();
  for(let i=0;i<3;i++){
    // Let the distant flock echo the wingbeat in sequence. Neither the
    // front cabin nor the speed of the cable follows the bird.
    const flap=cue ? ((2-i)*cue.reply+i*cue.follow)/2 : 0;
    const y=-69+Math.cos(i*2.7+t*.5)*12-12*flap;
    const dy=4*Math.sin(t*3.1+i)-3*flap;
    for(let x=firstCopy(104-t*11-i*22,left-11,480);x<right+11;x+=480)
      line(c,`M${x-9} ${y-dy} q6 -1 9 ${dy+1} q4 -5 9 ${-dy}`,day?'#0b467c':'#d8ecff',1.55);
  }
  if(!small) for(let i=0;i<26;i++){
    const x=firstCopy(220-t*4.4-seed(i)*480,left-6,right-left+12);
    const y=firstCopy(-122+seed(i+7)*254+t*(4+seed(i)*8),top-3,bottom-top+6);
    disc(c,x+Math.cos(i+t*.74)*3,y,.55+seed(i+72)*1.3,'#ffffffbb');
  }
};
