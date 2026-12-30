// Runs in the existing offline desktop harness. Pause only the transient
// drawing so we can inspect its actual compositor geometry without sleeping.
const assert = require('node:assert/strict');
const {setTimeout: wait} = require('node:timers/promises');

module.exports = async function checkFlight({ipcMain,values,page,win,js,tab,ready,click}) {
  const power = '.bw-dashboard .bw-power';
  const idle = '!document.querySelector(".bw-flight")';
  const mark = '.bw-brand .bw-brand-mark';
  const eye = mark+' [data-part=eye]';
  const shield = '.bw-kind[data-link] .lucide-shield-check > :last-child';
  const shieldIs = async (phase, opacity) => {
    await ready('document.querySelector(".bw-kind")?.dataset.link==='+JSON.stringify(phase)+
      '&& Number(getComputedStyle(document.querySelector("'+shield+'")).opacity)==='+opacity);
  };
  await js('window.trips=[];window.departures=[];window.hold=true;'+
    'window.original=document.querySelector(".bw-brand [data-part=bird]");'+
    'window.parts=()=>[...document.querySelectorAll(".bw-flight,.bw-brand-mark,[data-core-status]")]'+
      '.flatMap(part=>part.getAnimations({subtree:true})).filter(a=>!(a instanceof CSSTransition));'+
    'new MutationObserver(changes=>{for(const c of changes)for(const n of c.addedNodes){'+
    'if(!n.matches?.(".bw-flight"))continue;trips.push(n.dataset.flight);'+
    'departures.push([document.querySelector(".bw-power")?.dataset.state,document.querySelector("[data-core-status]").dataset.coreStatus]);'+
    'if(hold)parts().forEach(a=>a.pause());'+
    '}}).observe(document.body,{childList:true});void 0');
  const show = async kind => {
    await ready('document.querySelector(".bw-flight")?.dataset.flight==='+JSON.stringify(kind));
    assert.equal(await js('document.querySelectorAll(".bw-flight").length'),1);
    assert.equal(await js('original===document.querySelector(".bw-flight [data-part=bird]")'),true);
    assert.equal(await js('document.querySelectorAll("[data-part=bird]").length'),1);
    assert.equal(await js('getComputedStyle(document.querySelector(".bw-flight")).pointerEvents'),'none');
  };
  const reachClasp = async () => {
    await js('parts().forEach(a=>a.finish())');
    await ready('document.querySelector(".bw-flight")?.dataset.stage==="release"');
    await js('parts().forEach(a=>a.pause())');
  };
  // Read the real compositor clock. CPU load cannot change this budget.
  const approachMs = () => js('(()=>{const a=document.querySelector(".bw-flight span").getAnimations()[0];'+
    'return a.effect.getComputedTiming().endTime / a.playbackRate;})()');
  const frame = fraction => js('(()=>{'+
    'const root=document.querySelector(".bw-flight"), bird=root.querySelector("span");'+
    'const ms=bird.getAnimations()[0].effect.getTiming().duration * '+fraction+';'+
    'parts().forEach(a=>a.currentTime=ms);'+
    'const rect=bird.getBoundingClientRect();return {x:rect.x+rect.width/2,y:rect.y+rect.height/2,'+
    'bill:bird.querySelector("[data-part=bill]").getBoundingClientRect().right,'+
    'jaw:document.querySelector(".bw-coupler-left").getBoundingClientRect().left,'+
    'rim:document.querySelector(".bw-brand [data-part=rim]").getBoundingClientRect().width,'+
    'pin:document.querySelector(".bw-coupler-pin").getBoundingClientRect().width,'+
    'wing:getComputedStyle(bird.querySelector("[data-part=wing]")).d};})()');
  const center = selector => js('(()=>{const box=document.querySelector('+JSON.stringify(selector)+
    ').getBoundingClientRect();return {x:box.x+box.width/2,y:box.y+box.height/2}})()');
  const near = (p,q) => assert.ok(Math.hypot(p.x-q.x,p.y-q.y)<2,JSON.stringify({p,q}));
  const finish = async () => {
    await js('parts().forEach(a=>a.finish())');
    await ready(idle);
    assert.equal(await js('original===document.querySelector(".bw-brand [data-part=bird]")'),true);
    assert.equal(await js('!!document.querySelector("[data-coupling]")'),false);
  };
  const journey = async disconnect => {
    // Let the frozen outbound leg reach the clasp after a fast response.
    assert.ok(await approachMs()<=240,'Fast approach must fit within the power button transition');
    await reachClasp();
    const home=await center(mark);
    const first=await frame(0);
    near(first,home);
    const wake = '.bw-flight > svg';
    const artwork = await js('document.querySelector(".bw-dashboard .bw-scene")?.dataset.art');
    assert.ok(artwork);
    assert.equal(await js('document.querySelector("'+wake+'")?.dataset.art'),artwork);
    // A short mark in free flight. No line tying the bill to the clasp,
    // or hanging off the orbit during landing.
    for (const t of [.2,.37,.68,.95]) {
      await frame(t);
      const visible = await js('Number(getComputedStyle(document.querySelector("'+wake+' path")).opacity) > 0');
      assert.equal(visible,t===.2||t===.68,'Wake at '+t);
    }
    const before=await frame(.37), after=await frame(.45);
    assert.ok(before.rim>first.rim+3,'The globe fills the space left by the bird');
    assert.notEqual(first.wing,before.wing);
    // The glint and both arcs share the moving ring, including the landing.
    for (const t of [.16,.34,.76,.9]) {
      await frame(t);
      assert.equal(await js('new Set(["orbit","near","trail"].map(key=>'+
        'getComputedStyle(document.querySelector(".bw-brand-mark [data-part="+key+"]")).d)).size'),1);
    }
    for (const t of [.385,.40,.415,.44]) {
      await frame(t);
      const distance=await js('(()=>{const point=(svg,x,y)=>new DOMPoint(x,y).matrixTransform(document.querySelector(svg).getScreenCTM());'+
        'const bill=point("[data-part=bill]",94,43),jaw=point(".bw-coupler-left",3,12);return Math.hypot(bill.x-jaw.x,bill.y-jaw.y)})()');
      assert.ok(distance<.15,'Keep gripping the moving jaw at '+t+' (gap '+distance+' px)');
    }
    assert.ok(Math.abs(before.bill-before.jaw)<2.5,JSON.stringify(before));
    assert.ok(Math.abs(after.bill-after.jaw)<2.5,JSON.stringify(after));
    assert.equal(after.jaw<before.jaw,disconnect);
    assert.equal(after.pin<before.pin,disconnect);
    // A flipped outline can otherwise disappear for a single frame.
    for (const t of [.50,.52,.54,.80,.82,.84]) {
      await frame(t);
      assert.equal(await js('original.querySelector("[data-part=body]").getBoundingClientRect().width>7'+
        '&&getComputedStyle(original).opacity==="1"&&getComputedStyle(document.querySelector(".bw-flight span")).opacity==="1"'),true);
    }
    assert.ok((await frame(.82)).y<home.y-5);
    assert.ok((await frame(.91)).y>home.y+1);
    near(await frame(1),home);
    const landing=await center('.bw-flight [data-part=eye]');
    await finish();
    near(landing,await center(eye));
  };
  const state = async value => {
    values['core:getState']=value;
    page.send('core:stateChange',value);
    await ready('document.querySelector("[data-core-status]")?.dataset.coreStatus==='+JSON.stringify(value));
    const text = await js('[document.querySelector("[data-core-status]+span").textContent,'+
      'document.querySelector(".bw-kind [role=status]")?.textContent]');
    assert.equal(text[0],text[1],'Dashboard and title bar must report the same state');
  };
  let ok=false, early=false, deferStart=true, previousStart;
  let operations=0;
  ipcMain.handle('core:stop',async({sender})=>{
    operations++;
    if(!ok)return false;
    sender.send('core:stopAccepted');
    await ready('document.querySelector(".bw-power")?.dataset.state==="pending"');
    if (previousStart) {
      // The previous command's proxy work finished late, during this stop.
      previousStart(false);
      previousStart=undefined;
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      assert.equal(await js('document.querySelector("[data-core-status]").dataset.coreStatus'),'stopping');
      assert.equal(await js('document.querySelector(".bw-flight")?.dataset.flight'),'return');
    }
    await state('stopping');
    if (!early) await state('stopped');
    return true;
  });
  ipcMain.handle('core:start',async()=>{
    operations++;
    await state('starting');await state('running');
    if (deferStart) {
      deferStart=false;
      return new Promise(resolve=>{previousStart=resolve;});
    }
    return true;
  });
  await tab('节点');await tab('首页');
  await shieldIs('online',1);
  await click(power); // cancelled disconnect
  await state('stopped');await state('running'); // background restart
  assert.deepEqual(await js('trips'),[]);
  ok=true;
  await click(power);await show('return');
  await shieldIs('offline',0);
  await journey(true);
  await click(power);await show('connect');
  await shieldIs('online',1);
  await journey(false);
  assert.deepEqual(await js('departures'),[['pending','stopping'],['pending','starting']]);
  early=true;
  await click(power);
  await ready('document.querySelector("[data-core-status]").dataset.coreStatus==="stopping"');
  await shieldIs('pending',0);
  await show('return');
  assert.ok(await approachMs()<=370,'A slow connection must not delay take-off');
  const departure=await frame(.20);
  assert.ok(departure.x>(await center(mark)).x+30,'Take off during the pending phase');
  assert.ok(await js('Math.abs(new DOMMatrix(getComputedStyle(document.querySelector("[data-core-status] g")).transform).b)<.45'),
    'The link turns toward the bird during the approach');
  await js('parts().forEach(a=>a.finish())');
  await ready('document.querySelector(".bw-flight")?.dataset.stage==="hover"');
  assert.equal(await js('original.querySelector("[data-part=wing]").getAnimations().some(a=>'+
    'a.effect.getTiming().iterations===Infinity)'),true,'Keep flapping on a slow operation');
  assert.ok(await js('document.querySelector(".bw-coupler-pin").getBoundingClientRect().width>4'),
    'Do not detach the pin until the real disconnect');
  assert.ok(await js('Math.abs(original.querySelector("[data-part=bill]").getBoundingClientRect().right-'+
    'document.querySelector(".bw-coupler-left").getBoundingClientRect().left)<2.5'),
    'Hover in contact with the clasp');
  await state('stopped');
  await ready('document.querySelector(".bw-flight")?.dataset.stage==="release"');
  await js('parts().forEach(a=>a.pause())');
  assert.equal(await js('document.querySelector(".bw-flight").getBoundingClientRect().bottom<='+
    'document.querySelector("[data-nav=dashboard]").getBoundingClientRect().top+.1'),true);
  const midair=await frame(.53);
  await tab('节点');
  near(midair,await frame(.53));
  await finish();
  await tab('首页');
  await state('running');
  // A sheet may have opened while waiting for the core to finish stopping.
  await click(power);
  await frame(.23);
  await js('document.body.append(document.createElement("dialog"));document.querySelector("dialog").showModal()');
  await state('stopped');
  await shieldIs('offline',0);
  await ready('document.querySelector(".bw-flight")?.dataset.stage==="cancel"');
  assert.equal(await js('!!document.querySelector("[data-coupling]")'),false);
  await finish();
  await js('document.querySelector("dialog").remove()');
  await state('running');
  await click(power);await show('return');
  await frame(.23);
  await state('error');
  await ready('document.querySelector(".bw-flight")?.dataset.stage==="cancel"');
  await finish();
  assert.equal(await js('document.querySelector(".bw-kind [role=status]").textContent'),'连接失败');
  await state('crashed');
  assert.equal(await js('document.querySelector(".bw-kind [role=status]").textContent'),'连接中断');
  await ready('(()=>{const card=getComputedStyle(document.querySelector(".bw-kind [role=status]"));'+
    'const color=getComputedStyle(document.querySelector("[data-core-status]")).color;'+
    'return !!card.getPropertyValue("--bw-danger") && card.color===color;})()');
  await state('running');
  early=false;
  for (const [index,icon,dest] of [[1,'split-route','routing'],[2,'split-apps','app-routing'],[3,'speed-dial','speedtest']]) {
    const selector = '.bw-quick-actions button:nth-child('+index+')';
    assert.ok(await js('(()=>{const b=document.querySelector("'+selector+'");'+
      'b.dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"mouse"}));'+
      'return b.querySelector("svg.lucide-'+icon+'").getAnimations({subtree:true}).length;})()'));
    await click(selector);
    await ready('document.querySelector("main").dataset.page==="'+dest+'"');
    assert.equal(await js(idle),true,'Never overlay the next page with a shortcut icon');
    if (dest==='speedtest') await checkTestControls(ipcMain,js,ready,click);
    await tab('首页');
  }
  await js('document.documentElement.toggleAttribute("data-reduce-motion",true)');
  await click(power);
  await ready('document.querySelector("[data-core-status]").dataset.coreStatus==="stopped"');
  await js('document.documentElement.removeAttribute("data-reduce-motion")');
  await tab('主题');
  await click('[aria-label="飞鸟转场"]');
  await ready('document.querySelector("[aria-label=飞鸟转场]").getAttribute("aria-checked")==="false"');
  assert.equal(values['settings:get'].appearance.flight,false);
  await tab('首页');await click(power);await wait(100);
  assert.deepEqual(await js('trips'),['return','connect','return','return','return']);
  await tab('主题');await click('[aria-label="飞鸟转场"]');await tab('首页');
  win.setContentSize(1024,680);
  await ready('window.innerWidth===1024&&window.innerHeight===680');
  await click(power);await show('return');
  await reachClasp();
  near(await frame(1),await center('.bw-brand-mark'));
  await js('document.dispatchEvent(new Event("visibilitychange"))');
  await ready(idle);
  // A rapid reversal must release the link for real status changes without
  // teleporting the existing bird or introducing a second one.
  win.setContentSize(980,600);
  await ready('innerHeight===600');
  await click(power);await show('connect');
  await reachClasp();
  const atLatch=await frame(.4);
  await click(power);await shieldIs('offline',0);
  near(atLatch,await frame(.4));
  assert.equal(await js('!!document.querySelector("[data-coupling]")'),false);
  await finish();
  await js('window.hold=false');
  await click(power);
  await ready('trips.length===8');await ready(idle);
  assert.equal(await js('original===document.querySelector(".bw-brand [data-part=bird]")'),true);
  assert.equal(await js('document.querySelector(".bw-brand-mark").getAnimations({subtree:true}).length'),0);
  await js('document.querySelector(".bw-brand-mark").addEventListener("bw-flutter",()=>{'+
    'window.fluttered=document.querySelector(".bw-brand-mark [data-part=wing]").getAnimations().some(a=>'+
    'a.effect.getTiming().iterations===1);},{once:true})');
  win.setContentSize(980,540);
  await ready('innerHeight===540');
  await click(power);await shieldIs('offline',0);
  assert.equal(await js('trips.length'),8,'Skip flights when the first menu row fills the header gap');
  assert.equal(await js('window.fluttered'),true,'The compact fallback is a finite flutter');
  win.setContentSize(1200,780);
  await ready('innerHeight===780');
  await tab('主题');
  await ready('document.querySelector(".bw-brand-mark").getAnimations({subtree:true}).length===0');
  await js('window.hold=true');
  const preview='[aria-label="预览飞鸟转场"]';
  const toggle='[aria-label="飞鸟转场"]';
  const beforePreview=operations;
  // Clicking preview must never activate the full-row switch, change the
  // core, start a second trip or temporarily display the other state.
  for (const status of ['stopped','running']) {
    if (status==='running') {
      values['core:getState']=status;
      page.send('core:stateChange',status);
      await ready('document.querySelector("[data-core-status]").dataset.coreStatus==="running"');
      await click(toggle);
    }
    const value=values['settings:get'].appearance.flight;
    await click(preview);await show('preview');
    await click(preview);await show('preview');
    await reachClasp();
    const touched=await frame(.37), nudged=await frame(.43);
    assert.ok(nudged.jaw>touched.jaw);
    assert.equal(touched.pin,nudged.pin);
    assert.equal(touched.pin>1,status==='running');
    assert.equal(operations,beforePreview);
    await finish();
    assert.equal(values['settings:get'].appearance.flight,value);
  }
  assert.equal(await js('trips.filter(t=>t==="preview").length'),2);
  // A manual preview remains available after opting out of automatic
  // trips. Turning motion off during that preview must still put it away.
  await click(preview);await show('preview');
  await click('[aria-label="减少动态效果"]');
  await ready('document.querySelector(".bw-flight-preview").disabled');
  await ready(idle);
  assert.equal(await js('original===document.querySelector(".bw-brand [data-part=bird]")'),true);
  await click(preview);
  assert.equal(await js(idle),true);
  console.log('PASS flight geometry, landing, wings, state acknowledgement, quiet navigation, test progress, interruption, preview, settings and compact window');
};

async function checkTestControls(ipcMain,js,ready,click) {
  const pending=[];
  ipcMain.handle('speedtest:latency',()=>new Promise(resolve=>pending.push(resolve)));
  ipcMain.handle('nodes:bulkUpdateFields',(_,rows)=>rows.length);
  const button='section[aria-label=节点测速] .bw-probe';
  const box=()=>js('(()=>{const r=document.querySelector("'+button+'").getBoundingClientRect();'+
    'return [r.x,r.width,r.height]})()');
  const meter='document.querySelector("[role=progressbar][aria-label=测速进度]")';
  const needle='getComputedStyle(document.querySelector(".bw-test-dial")).getPropertyValue("--dial-angle")';
  await ready('!!document.querySelector("'+button+'")');
  const before=await box();
  await click(button);
  await ready(meter+'?.getAttribute("aria-valuenow")==="0"');
  assert.deepEqual(await box(),before,'Starting a probe must not move the stop button');
  const start=await js(needle);
  const total=Number(await js(meter+'.getAttribute("aria-valuemax")'));
  assert.equal(total,6);
  for(let i=1;i<=total;i++){
    for(let n=0;!pending.length&&n<100;n++)await wait(20);
    assert.ok(pending.length,'Expected an offline test probe');
    pending.shift()({via:'proxy-probe',latency:30+i});
    if(i<total)await ready(meter+'?.getAttribute("aria-valuenow")==="'+i+'"');
    if(i===3)assert.notEqual(await js(needle),start);
  }
  await ready('!'+meter);
  assert.deepEqual(await box(),before);
}
