import { connectionLook, photoOptions } from '../utils/windowPhoto';
import { flightPath } from '../renderer/appearance/flight';
import { grip, wingCue } from '../renderer/appearance/wingCue';
import { defaultAppearance } from '../types/appearance';
import { ambientTime, createDrive, platterAngle, tonearm, tonearmPose, type LinkState } from '../renderer/appearance/linkMotion';
import { controlCenter, controlX } from '../renderer/appearance/mounts';
import { formatSpeed } from '../renderer/overview/format';
import { firstCopy, viewport } from '../renderer/appearance/scenes/drawing';
import { Database } from '../main/db/Database';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buttonPaint, contrast, createPalette, emblemFor, getScene, hasEarpiece, mix, normalizeAppearance,
  presetIcons, saveScene, scenes, themeVariables,
} from '../utils/appearance';

test('Both trips leave the perch, operate the latch, then settle back on it', () => {
  const logo = {x:35,y:33}, status = {x:210,y:18};
  for (const disconnect of [false,true]) {
    const {frames}=flightPath(logo,status,disconnect)!;
    assert.deepEqual(frames[0],{x:0,y:0,scale:1,angle:0,offset:0});
    assert.deepEqual(frames.at(-1),{...frames[0],offset:1});
    const pose=(t:number)=>frames.find(frame=>frame.offset===t)!;
    assert.ok(Math.abs(pose(.38).y+logo.y-status.y)<1);
    assert.equal(pose(.42).x>pose(.38).x,!disconnect,'push to close, pull to open');
    assert.ok(pose(.82).y < -8 && pose(.91).y>0,'flare above the perch before landing');
    for (let i=1;i<frames.length;i++) {
      const a=frames[i-1],b=frames[i];
      assert.ok(b.offset>a.offset && b.scale>.4);
      assert.ok(Math.hypot(b.x-a.x,b.y-a.y)<18,'no position jump');
    }
  }
});

test('The header path rejects a reflowed page and bounds the effect duration', () => {
  const logo = {x:35,y:33}, status = {x:210,y:18};
  assert.equal(flightPath(logo,{x:57,y:44},false),undefined);
  assert.equal(flightPath(logo,{x:212,y:192},false),undefined);
  assert.equal(flightPath(logo,{x:NaN,y:11},false),undefined);
  assert.ok(flightPath(logo,status,false,10)!.duration <= 1740);
  assert.ok(flightPath(logo,status,false,.01)!.duration >= 1060);
});

test('The scene settles at contact, waits for the result and reverses the wave on disconnect', () => {
  for (const t of [0,grip,grip+1e-8,grip-1e-8,.96,1,NaN]) assert.equal(wingCue(t),undefined);
  assert.equal(wingCue(.225)?.gust,1);
  assert.equal(wingCue(.56)?.reply,1);
  assert.equal(wingCue(.73)?.follow,1);
  let sweep=0;
  for (let i=1; i<100; i++) {
    const t=i/100;
    const cue=wingCue(t);
    if (!cue) continue;
    const back=wingCue(t,true)!;
    for (const amplitude of Object.values(cue)) assert.ok(amplitude>=0 && amplitude<=1);
    if (t<grip) assert.equal(cue.reply+cue.follow,0);
    assert.ok(cue.sweep>=sweep);
    assert.equal(cue.sweep+back.sweep,1);
    sweep=cue.sweep;
  }
});

test('The preview keeps the lamp state and only taps the existing jaw', () => {
  for (const live of [true,false]) {
    const route=flightPath({x:35,y:28},{x:208,y:18},live,1,{menuTop:80,titleRight:146,preview:true})!;
    assert.equal(route.clasp.from,route.clasp.to);
    assert.equal(route.clasp.grip,route.clasp.from);
    assert.ok(route.frames[43].x>route.frames[37].x);
  }
  // Insufficient clearance: play the small gesture on the perch instead.
  assert.equal(flightPath({x:35,y:28},{x:208,y:18},false,1,{menuTop:68,titleRight:146}),undefined);
  assert.equal(flightPath({x:35,y:28},{x:208,y:18},false,1,{menuTop:105,titleRight:178}),undefined);
});

test('Flights default to on, including missing preferences and a first run', () => {
  assert.equal(defaultAppearance().flight,true);
  for (const raw of [undefined, null, {}, {ambient:false}, {scene:'minimal'}, {flight:'false'}]) {
    assert.equal(normalizeAppearance(raw).flight,true);
  }
  assert.equal(normalizeAppearance({reducedMotion:true}).flight,true);
});

test('The flight opt-out is independent of the selected theme and other motion', () => {
  const pref=normalizeAppearance({flight:false,scene:'orbit'});
  assert.equal(pref.reducedMotion,false);
  assert.equal(normalizeAppearance({...pref,scene:'alpine'}).flight,false);
  assert.equal(normalizeAppearance({...pref,flight:true}).flight,true);
  assert.equal(normalizeAppearance(saveScene(pref,'light','雾蓝')).flight,false);
});

test('Traffic rates remain readable for fractional bytes per second between samples', () => {
  assert.equal(formatSpeed(0), '0 B/s');
  assert.equal(formatSpeed(0.75), '0.8 B/s');
  assert.equal(formatSpeed(1024), '1.0 KB/s');
});

test('Each preset has its own button and valid light and dark artwork settings', () => {
  const unique = new Set<string>();
  assert.equal(getScene(undefined, false).id, 'letter');
  assert.equal(getScene(undefined, true).id, 'letter');
  for (const scene of scenes) {
    assert.ok(!unique.has(scene.button.icon), scene.id);
    unique.add(scene.button.icon);
    assert.ok(scene.button.frame.endsWith('Z'));
    for (const path of [scene.button.frame,scene.button.icon,scene.button.detail]) {
      assert.match(path, /^M[MLQCZ\d. -]+$/);
    }
    for (const dark of [true, false]) {
      const pref = normalizeAppearance({scene:scene.id});
      assert.equal(emblemFor(pref, dark).id, scene.id);
      const fills=new Set<string>();
      for (const state of ['offline','pending','online'] as const) {
        const {face,glyph}=buttonPaint(pref, dark, state);
        assert.ok(contrast(face,glyph)>=4.5,scene.id+' '+state);
        fills.add(face);
      }
      assert.equal(fills.size,3);
    }
  }
});

test('The default preset starts with the headset, without changing saved user choices', () => {
  const fresh=normalizeAppearance(undefined);
  assert.equal(fresh.scene,'letter');
  assert.equal(fresh.scene,scenes[0].id);
  assert.equal(scenes.at(-1)?.id,'minimal');
  assert.ok(hasEarpiece(fresh));
  assert.equal(hasEarpiece({...fresh,intensity:0}),false);
  for(const dark of [false,true]) assert.equal(emblemFor(fresh,dark).id,'letter');
  const saved=normalizeAppearance({scene:'minimal',details:{emblem:'matrix'}});
  assert.equal(saved.scene,'minimal');
  assert.equal(hasEarpiece(saved),false);
  assert.equal(emblemFor(saved,true).id,'matrix');
});

test('The icon brings its own silhouette and keeps the current mount and state colors', () => {
  for (const scene of scenes) for (const dark of [true,false]) {
    const base=normalizeAppearance({scene:scene.id});
    for (const phase of ['online','pending','offline'] as const) {
      const {emblem:original, ...surface}=buttonPaint(base,dark,phase);
      assert.equal(original.id,scene.id);
      for (const symbol of scenes) {
        const {emblem, ...changed}=buttonPaint({...base,details:{emblem:symbol.id}},dark,phase);
        assert.equal(emblem.id,symbol.id);
        assert.equal(emblem.button.frame,symbol.button.frame);
        assert.deepEqual(changed,surface);
      }
    }
  }
  const custom=normalizeAppearance({scene:'letter',details:{
    skin:'paper',emblem:'abyss',buttons:{online:'#7ecb54'},
  }});
  const painted=buttonPaint(custom,false,'online');
  assert.equal(painted.shell.id,'letter');
  assert.equal(painted.emblem.id,'abyss');
  assert.equal(painted.raw,'#7ecb54');
  assert.equal(buttonPaint({...custom,scene:'alpine'},false,'online').shell.id,'paper');
});

test('Desktop icon choices can follow the palette or persist independently of the illustration', () => {
  for (const key of ['id','name'] as const) {
    assert.equal(new Set(scenes.map(scene=>scene[key])).size,scenes.length);
  }
  assert.deepEqual(new Set(scenes.map(scene=>presetIcons(scene.id))),new Set(['line','duo','soft','square']));
  for (const iconStyle of ['line','duo','soft','square']) {
    const active=normalizeAppearance({scene:'aero',details:{skin:'vinyl',emblem:'warp',iconStyle}});
    const copy=normalizeAppearance(JSON.parse(JSON.stringify(saveScene(active,'dark','自选'))));
    assert.equal(copy.details?.iconStyle,iconStyle);
    assert.equal(copy.saved[0].details?.iconStyle,iconStyle);
    assert.equal(copy.saved[0].details?.skin,'vinyl');
    assert.equal(emblemFor(copy,false).id,'warp');
  }
  for (const iconStyle of ['missing','__proto__','constructor',{},null,1]) {
    assert.equal(normalizeAppearance({details:{iconStyle}}).details?.iconStyle,undefined);
  }
});

test('Presets and extreme custom colors keep labels, icon and status colors readable', () => {
  for(const dark of [false,true]) for(const scene of scenes) {
    for(const sample of [undefined,'#ffffff','#000000','#808080','#ff11ff','#00878c']) {
      const colors={icon:sample,highlight:sample,panel:sample,background:sample,upload:sample};
      const options=normalizeAppearance({scene:scene.id,accent:sample,details:{light:colors,dark:colors}});
      const p=createPalette(options,dark);
      for(const bg of [p.base,p.surface,p.tint]) for(const ink of [p.accent,p.ink,p.muted,p.secondary,p.icon,p.highlight,p.positive,p.warning,p.danger]) {
        assert.ok(contrast(ink,bg)>=4.5,[scene.id,sample,ink,bg].join(' '));
      }
      assert.ok(contrast(p.onAccent,p.accent)>=4.5,scene.id);
      assert.ok(!JSON.stringify(themeVariables(options,dark)).includes('NaN'));
    }
  }
});

test('Retired artwork stays out of the desktop catalog and saved looks retain edits', () => {
  const ids=['letter','alpine','aero','paper','matrix','orbit','warp','abyss','city','eclipse','vinyl','minimal'];
  assert.deepEqual(scenes.map(s=>s.id),ids);
  for (const [old,current] of [['heritage','minimal'],['terminal','warp'],['gate','matrix'],['sakura','city'],['mist','paper'],['lagoon','abyss'],['atlas','orbit']]) {
    const look={scene:old,details:{skin:old,emblem:old,effect:old,radius:7,iconStyle:'soft'},accent:'#4789df'};
    const saved=normalizeAppearance({ ...look,saved:[{...look,name:'办公',mode:'dark'}] });
    for(const item of [saved, saved.saved[0]]) {
      assert.equal(item.scene,current);
      assert.equal(item.details?.emblem,current);
      assert.equal(item.details?.effect,current);
      assert.equal(item.details?.skin,current);
      assert.equal(item.details?.radius,7);
      assert.equal(item.accent,'#4789df');
    }
  }
});

test('Named presets round-trip independent button, skin, icon colors, speed and animation choices', () => {
  let current=normalizeAppearance({
    scene:'alpine',ambient:false,intensity:75,reducedMotion:true,
    details:{skin:'aero',emblem:'matrix',effect:'paper',pulse:false,radius:0,thickness:0,
      light:{icon:'#142233'},dark:{highlight:'#abcdef'},buttons:{offline:'#334455',online:'#ca8811'}},
  });
  current=saveScene(current,'system','  我的外观  ');
  const loaded=normalizeAppearance(JSON.parse(JSON.stringify(current)));
  assert.deepEqual(loaded,current);
  assert.equal(loaded.saved[0].name,'我的外观');
  assert.deepEqual(loaded.saved[0].details,current.details);
  assert.equal(buttonPaint(loaded.saved[0],true,'online').raw,'#ca8811');
  assert.equal(emblemFor(loaded.saved[0],true).id,'matrix');
  assert.equal(createPalette(loaded.saved[0],true).skin.id,'aero');
  assert.equal(createPalette(loaded.saved[0],true).scene.id,'alpine');
  const overwritten=saveScene({...loaded,intensity:0},'dark','我的外观');
  assert.equal(overwritten.saved.length,1);
  assert.equal(overwritten.saved[0].intensity,0);
  assert.equal(overwritten.saved[0].mode,'dark');
  assert.equal(loaded.saved[0].intensity,75);
  assert.throws(()=>saveScene(current,'system',' '));
});

test('Only local symbols, complete hex colors and bounded settings can enter styles', () => {
  const raw='url(https://invalid.example/asset)';
  const loaded=normalizeAppearance({scene:raw,accent:raw,saved:[{name:'A'},{name:' A '},null],
    details:{skin:raw,effect:raw,emblem:raw,light:{icon:raw,panel:'blue'},buttons:{online:raw},
      speed:300,radius:-10,thickness:100,shadow:NaN}});
  assert.equal(loaded.saved.length,1);
  assert.equal(loaded.details?.speed,200);
  assert.equal(loaded.details?.radius,0);
  assert.equal(loaded.details?.thickness,3);
  assert.equal(loaded.details?.shadow,undefined);
  assert.ok(!JSON.stringify(loaded).includes(raw));
  assert.ok(!JSON.stringify(themeVariables(loaded,false)).includes(raw));
  assert.equal(normalizeAppearance({details:{effect:'none'}}).details?.effect,'none');
});

test('The saved selection survives a full database restart independently of named looks', t => {
  const dir=mkdtempSync(join(tmpdir(),'bluewing-appearance-'));
  Database.resetInstance();
  t.after(()=>{Database.resetInstance();rmSync(dir,{recursive:true,force:true});});
  const db=Database.getInstance(dir);
  assert.equal(db.getSettings().appearance?.scene,'letter');
  const look=normalizeAppearance({scene:'alpine',details:{emblem:'matrix',effect:'orbit',pulse:true,
      buttons:{online:'#1abc90'},light:{icon:'#1889ff'},radius:17}});
  db.saveSettings({theme:'light',appearance:look});
  db.saveSettings({startMinimized:true});
  Database.resetInstance();
  const next=Database.getInstance(dir);
  assert.deepEqual(normalizeAppearance(next.getSettings().appearance),look);
  assert.equal(next.getSettings().theme,'light');
  assert.equal(next.resetSettings().appearance?.scene,'letter');
});

test('The vinyl pivot and other painted controls share the CSS anchor at every canvas scale', () => {
  for(const [width,height] of [[402,154],[538,206],[742,189],[912,321]]){
    const expected=width-Math.min(width*.15,height*.44);
    for(const dpi of [1,1.25,1.5,2]){
      const canvas={width:Math.round(width*dpi),height:Math.round(height*dpi)};
      const k=Math.min(canvas.width/642,canvas.height/236);
      const origin=controlCenter(canvas.width,canvas.height)-k*tonearm.pivot;
      const c={canvas,getTransform:()=>({a:k,e:origin})} as CanvasRenderingContext2D;
      assert.ok(Math.abs(controlX(c)-tonearm.pivot)<1e-8);
      assert.ok(Math.abs((origin+k*tonearm.pivot)*width/canvas.width-expected)<.5);
    }
  }
});

test('A returning cabin stays in the crop until its trailing edge clears the viewport', () => {
  for (const [width,height] of [[112,74],[538,206],[940,187]]) {
    const scale=Math.min(width/515,height/222);
    const c={canvas:{width,height},getTransform:()=>({a:scale,d:scale,e:width*.6,f:height/2})} as CanvasRenderingContext2D;
    const {left,right}=viewport(c);
    // Exercise a wrap on both sides, including crops wider than one period.
    for (const offset of [-25,-1,0,1,25]) {
      const before=right+offset;
      const start=firstCopy(before+496*6,left-27,496);
      assert.ok(start>=left-27 && start<left-27+496);
      const visible=[];
      for(let x=start;x<right+27;x+=496)visible.push(x);
      assert.ok(visible.some(x=>Math.abs(x-before)<1e-6));
    }
  }
});

test('The record spins up, waits for a connection before lowering the stylus, and coasts to a stop', () => {
  const advance=createDrive();
  let clock=0;
  function tick(state:LinkState,frames:number) {
    for(let n=0;n<frames;n++) advance(clock+=1/30,state);
    return {...advance(clock,state)};
  }
  const idle=tick('offline',30);
  assert.deepEqual(idle,{speed:0,position:0,travel:0});
  const waiting=tick('connecting',60);
  assert.ok(waiting.speed>0 && waiting.speed<1);
  assert.equal(tonearmPose(waiting.position).lift,1);
  const playing=tick('online',60);
  assert.equal(playing.speed,1);
  assert.equal(playing.position,1);
  assert.equal(tonearmPose(playing.position).lift,0);
  const next=tick('online',54);
  assert.ok(Math.abs(platterAngle(next.travel)-platterAngle(playing.travel)-2*Math.PI)<1e-8);
  const lifted=tick('disconnecting',6);
  assert.equal(tonearmPose(lifted.position).lift,1);
  assert.equal(lifted.speed,1);
  const parked=tick('offline',33);
  assert.equal(parked.position,0);
  assert.ok(parked.speed>0 && parked.speed<1);
  const stopped=tick('offline',60);
  assert.equal(stopped.speed,0);
  assert.deepEqual(tick('offline',20),stopped);
});

test('Instant disconnect keeps the environment alive after the deck comes to rest', () => {
  const frame=createDrive();
  frame(0,'online');
  const releasing={...frame(1/30,'offline')};
  assert.ok(releasing.speed>0 && releasing.position>0 && releasing.position<1);
  let clock=1/30;
  for(let i=0;i<90;i++) frame(clock+=1/30,'offline');
  const rest={...frame(clock,'offline')};
  const light=ambientTime(clock,rest);
  assert.equal(rest.speed,0);
  assert.equal(rest.position,0);
  for(let i=0;i<60;i++) frame(clock+=1/15,'offline');
  const later={...frame(clock,'offline')};
  assert.deepEqual(later,rest);
  assert.ok(ambientTime(clock,later)>light);
  assert.equal(ambientTime(clock,frame(clock,'online')),ambientTime(clock,later));
});

test('The tonearm reverses without jumping and reduced motion settles in the requested state', () => {
  const advance=createDrive();
  advance(0,'online');
  const going={...advance(.2,'disconnecting')};
  assert.ok(going.position<1 && going.position>0);
  assert.deepEqual(advance(.2,'connecting'),going);
  const back={...advance(.25,'online')};
  assert.ok(back.position>going.position && back.position<1);
  assert.ok(back.travel>going.travel);
  assert.deepEqual(advance(2,'offline',false),{speed:0,position:0,travel:back.travel});
  assert.deepEqual(advance(3,'online',false),{speed:1,position:1,travel:back.travel});
  assert.equal(advance(4,'online',false).travel,back.travel);
  const tipRadius=(position:number)=>{
    const {angle}=tonearmPose(position);
    const {pivot,tipX,tipY}=tonearm;
    return Math.hypot(pivot+tipX*Math.cos(angle)-tipY*Math.sin(angle),tipX*Math.sin(angle)+tipY*Math.cos(angle));
  };
  assert.ok(tipRadius(0)>105);
  // The arm must be lifted before crossing the rim, including after an
  // interrupted or reversed connection attempt.
  for(let n=0;n<=100;n++){
    const r=tipRadius(n/100);
    if(r>=95 && r<=105) assert.equal(tonearmPose(n/100).lift,1);
  }
  assert.ok(tipRadius(1)>40 && tipRadius(1)<95);
});

test('Compact glass selections keep labels and secondary text readable in every palette', () => {
  for (const scene of scenes) {
    for (const dark of [true,false]) {
      for (const glass of [undefined,{tint:'none'},...['#ffffff','#000000','#ff2277'].map(color=>({tint:'custom',color,strength:50}))]) {
        const options=normalizeAppearance({scene:scene.id,details:{glass}});
        const vars=themeVariables(options,dark);
        const fill=vars['--bw-choice'];
        assert.ok(contrast(vars['--bw-ink'],fill)>=7,scene.id);
        for (const key of ['--bw-muted','--bw-accent']) assert.ok(contrast(vars[key],fill)>=4.5,scene.id+' '+key);
        if (glass?.tint==='none') assert.equal(fill,vars['--bw-tint']);
      }
    }
  }
});

test('Menu glass follows the selected palette and supports clear or custom glass after saving', () => {
  for (const scene of scenes) {
    for (const dark of [true, false]) {
      const look = normalizeAppearance({ scene: scene.id });
      const css = themeVariables(look, dark);
      assert.equal(css['--bw-glass'], createPalette(look, dark).accent);
      assert.equal(css['--bw-glass-mix'], '10%');
      assert.equal(css['--bw-glass-blur'], '3px');
      for (const color of ['#ffffff','#000000','#ff2277']) {
        const detail = normalizeAppearance({scene:scene.id, details:{glass:{tint:'custom',color,strength:50}}});
        const vars = themeVariables(detail,dark);
        assert.ok(contrast(vars['--bw-glass-ink'],mix(vars['--bw-base'],color,.5)) >= 4.5);
      }
    }
  }
  const glass = { tint:'custom', color:'#24aa7f', strength:26, blur:8 };
  const saved = saveScene(normalizeAppearance({ details:{ glass } }), 'dark', '试用');
  const restored = normalizeAppearance(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored.saved[0].details?.glass, glass);
  const css = themeVariables(restored.saved[0], false);
  assert.equal(css['--bw-glass'], glass.color);
  assert.equal(css['--bw-glass-mix'], '26%');
  assert.equal(css['--bw-glass-blur'], '8px');
  const clear = normalizeAppearance({ details:{ glass:{ ...glass, tint:'none', blur:0 } } });
  assert.equal(themeVariables(clear, true)['--bw-glass-mix'], '0%');
  assert.equal(themeVariables(clear, true)['--bw-glass-blur'], '0px');
  assert.equal(clear.details?.glass?.strength, 26);
});

test('Menu effects from a backup are bounded and do not accept arbitrary CSS', () => {
  const invalid = normalizeAppearance({ details:{ glass:{
    tint:'custom', color:'url(file:///bad)', blur:9999, strength:-4,
  } } });
  const css = themeVariables(invalid, true);
  assert.equal(css['--bw-glass'], createPalette(invalid, true).accent);
  assert.equal(css['--bw-glass-blur'], '16px');
  assert.equal(css['--bw-glass-mix'], '0%');
  const high = normalizeAppearance({ details:{glass:{tint:'something', blur:null, strength:100}} });
  assert.equal(high.details?.glass?.tint,'theme');
  assert.equal(themeVariables(high, false)['--bw-glass-mix'], '50%');
  assert.equal(themeVariables(high, false)['--bw-glass-blur'], '3px');
});

test('A local picture never replaces the saved illustration or leaks into the saved theme', () => {
  const defaults = photoOptions();
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.illustrated, false);
  const opts = photoOptions({ enabled:false, illustrated:true, glass:{
    page:400, rail:-2, cards:12.6, gateway:'90%', leaders:Infinity, url:'file:///private',
  } });
  assert.deepEqual(opts, { enabled:false, illustrated:true, glass:{...defaults.glass,page:100,rail:0,cards:13} });
  const saved = normalizeAppearance({scene:'letter', intensity:73, ...opts});
  const hidden = connectionLook(saved, true);
  assert.equal(hidden.intensity, 0);
  assert.equal(hasEarpiece(hidden), false);
  assert.equal(hasEarpiece(saved), true);
  assert.equal(connectionLook(saved,false),saved);
  assert.equal(saved.intensity, 73);
  assert.ok(!('glass' in saved));
});

test('Android presets match desktop order, palette, connections and moving layers', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const { scenes, buttonPaint, presetIcons, createPalette } = await import('../utils/appearance');
  const dir='android/app/src/main/assets/scenes/';
  const native=JSON.parse(readFileSync(dir+'themes.json','utf8'));
  assert.deepEqual(native.map((theme:{id:string})=>theme.id),scenes.map(t=>t.id));
  for(const [index,theme] of scenes.entries()){
    const row=native[index];
    assert.deepEqual(row.button, theme.button);
    assert.equal(row.icons,presetIcons(theme.id));
    for(const dark of [false,true]){
      const pref={scene:theme.id,intensity:100,ambient:true};
      const {scene,skin,...palette}=createPalette(pref,dark);
      const states=(['offline','pending','online'] as const).map(phase=>{
        const {ring,face,glyph}=buttonPaint(pref,dark,phase);
        return {ring,face,glyph};
      });
      assert.deepEqual(row[dark?'nightMode':'day'],{...palette,states},
        'Run node scripts/render-android.cjs after updating '+theme.id);
      if(theme.id==='minimal') continue;
      const variant=dark&&!['city','eclipse','orbit'].includes(theme.id)?'night':'day';
      const name=theme.id+'-'+variant;
      assert.ok(existsSync(dir+'thumb-'+name+'.webp'));
      if(theme.id!=='orbit')assert.ok(existsSync(dir+name+'.webp'));
    }
  }
});
