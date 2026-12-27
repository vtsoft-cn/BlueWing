// Called by desktop-ui-smoke.cjs in its isolated renderer. Exercise Chromium
// pointer capture and compositor animations with real input events.
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

module.exports = async function checkTrafficMotion({page, js, ready, click, press, tab, geometry, apps, applyPreview}) {
  const locationOf = async selector => js(`(()=>{
    const bounds=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x:Math.round(bounds.left+bounds.width/2),y:Math.round(bounds.top+bounds.height/2)};
  })()`);
  // Electron queues input to Chromium. Wait for the held move itself before
  // measuring the marker, even if a busy renderer takes longer than one frame.
  await js(`window.dragProbe=e=>{window.dragPoint=e.clientX+','+e.clientY};
    window.addEventListener('pointermove',window.dragProbe,true)`);
  const pointer=async(type,pt,hold=false,delay=48)=>{
    page.sendInputEvent({type,...pt,...(hold||type!=='mouseMove'?{button:'left'}:{}),
      modifiers:hold?['leftButtonDown']:[],clickCount:type==='mouseMove'?0:1});
    if (hold && type==='mouseMove') await ready(`window.dragPoint==='${pt.x},${pt.y}'`);
    await wait(delay);
  };
  // Read the painted transform (not just the requested CSS variable). A
  // stale frame between blur, click and React's selection commit is visible.
  async function watchLanding(selector) {
    await js(`(()=>{
      const track=document.querySelector(${JSON.stringify(selector)});
      const knob=track.matches('.bw-switch');
      const marker=track.querySelector(':scope > .bw-nav-marker,:scope.bw-section-tabs > span');
      const vertical=track.matches('.bw-nav-list,.bw-app-list,.vpn-profile-items');
      window.releaseFrames=[];
      const read=()=>{
        if(!track.isConnected) return;
        let pos;
        if (marker) {
          const rect=marker.getBoundingClientRect();
          pos=vertical ? rect.y+rect.height/2 : rect.x+rect.width/2;
        } else {
          const s=getComputedStyle(track,knob?'::after':'::before');
          const m=s.transform==='none'?new DOMMatrixReadOnly():new DOMMatrixReadOnly(s.transform);
          pos=knob ? m.m41 : vertical ? m.m42+parseFloat(s.height)/2 : parseFloat(s.left)+m.m41+parseFloat(s.width)/2;
        }
        window.releaseFrames.push(Math.round(pos*10)/10);
        window.releaseFrame=requestAnimationFrame(read);
      };
      read();
    })()`);
    return async () => {
      const samples=await js('cancelAnimationFrame(window.releaseFrame);window.releaseFrames');
      const start=samples[0], end=samples.at(-1);
      const detail=selector+' skipped backwards on release '+JSON.stringify(samples);
      assert.ok(samples.length>=3 && samples.every(Number.isFinite),detail);
      assert.ok(samples.every(n=>n>=Math.min(start,end)-1.5&&n<=Math.max(start,end)+1.5),detail);
      assert.ok(samples.every((n,i)=>!i || (n-samples[i-1])*Math.sign(end-start)>=-1.5),detail);
    };
  }

  async function scrub(track,start,dest,{outside=false,reverse=false,escape=false,grab=0,gap=0}={}) {
    const a=await locationOf(track+' '+start);
    const b=await locationOf(track+' '+dest);
    const axis=Math.abs(a.x-b.x)>Math.abs(a.y-b.y)?'x':'y';
    a[axis]+=grab;
    b[axis]+=grab-gap*Math.sign(b[axis]-a[axis]);
    const between={x:Math.round(a.x*.44+b.x*.56),y:Math.round(a.y*.44+b.y*.56)};
    await pointer('mouseMove',a);
    await pointer('mouseDown',a,true);
    await pointer('mouseMove',between,true);
    const read = () => js(`(()=>{
      const bar=document.querySelector(${JSON.stringify(track)});
      const aim=bar.querySelector('[data-aim]');
      return [bar.querySelector('[aria-current=page],[aria-pressed=true],[aria-selected=true]')?.textContent,
        aim?.textContent, bar.hasAttribute('data-scrub'), parseFloat(bar.style.getPropertyValue('--scrub-start'))];
    })()`);
    const during = await read();
    assert.ok(during[2],track+' no pointer capture '+JSON.stringify(during));
    await pointer('mouseMove',b,true);
    const end=await read();
    assert.ok(end[2] && Math.abs(end[3]-during[3])>4,track+' marker should follow the pointer '+JSON.stringify({during,end,a,b}));
    assert.ok(await js(`document.querySelector(${JSON.stringify(track+' '+dest)}).hasAttribute('data-aim')`),
      track+' should highlight the destination before release');
    assert.equal(during[0],end[0],track+' must wait for release');
    if(escape){
      page.sendInputEvent({type:'keyDown',keyCode:'Escape'});
      page.sendInputEvent({type:'keyUp',keyCode:'Escape'});
      await wait(50);
    }
    const release = outside ? {...b,y:b.y+100} : reverse ? a : b;
    if(reverse||outside) await pointer('mouseMove',release,true);
    const verify=!outside&&!reverse&&!escape&&track!=='.bw-select-list' ? await watchLanding(track) : null;
    await pointer('mouseUp',release,false,155);
    if (verify && track === '.bw-policy') await applyPreview();
    await ready('!document.querySelector("[data-scrub],[data-aim]")');
    if(verify) { await wait(210); await verify(); }
  }
  const sendRates=async (numbers, names=apps)=>{
    const applications=names.map((name,i)=>({
      name, downloadSpeed:numbers[i]*1024,uploadSpeed:0, totalDownload:(names.length-i)*1e8,totalUpload:0,
      recentDownload:(names.length-i)*1e7,recentUpload:0,
      paths:[{tag:i===3?'corp-out-office0':'node-line0',downloadSpeed:numbers[i]*1024,uploadSpeed:0,totalDownload:1e8,totalUpload:0,active:2,matched:true}]
    }));
    page.send('core:traffic',{applications,downloadSpeed:numbers.reduce((l,r)=>l+r,0)*1024,uploadSpeed:0,
      totalDownload:1.5e9,totalUpload:0,uptime:2100,latency:38,applicationStatus:'ready',activeConnections:10});
  };

  // Drag and release can choose only a sampled time. A cancelled gesture
  // returns to the previous time (or live mode), including when interrupted.
  await click('[aria-label=图表范围] button:first-child');
  const rect=await js('document.querySelector(".bw-chart-plot").getBoundingClientRect().toJSON()');
  const at=(part,outside=false)=>({x:Math.round(rect.x+part*rect.width), y:Math.round(rect.y+(outside?-12:rect.height/2))});
  const measure=()=>js(`(()=>{
    const plot=document.querySelector('.bw-chart-plot');
    const marker=plot.querySelector('.bw-graph-marker');
    return {time:plot.ariaValueText,held:plot.hasAttribute('data-tracing'),
      x:marker.getBoundingClientRect().left,picked:marker.dataset.picked};
  })()`);
  assert.equal((await measure()).picked,'false');
  await pointer('mouseMove',at(.26));
  await pointer('mouseDown',at(.26),true);
  await pointer('mouseMove',at(.732),true);
  const moved=await measure();
  assert.ok(moved.held && moved.picked==='true' && Math.abs(moved.x-at(.732).x)<2,'graph tracks pointer');
  await pointer('mouseUp',at(.732),false,290);
  const picked=await measure();
  assert.ok(!picked.held && picked.time===moved.time && picked.picked==='true','release keeps the sample');
  await pointer('mouseDown',at(.44),true);
  await pointer('mouseMove',at(.28),true);
  assert.notEqual((await measure()).time,picked.time);
  await pointer('mouseMove',at(.3,true),true);
  await pointer('mouseUp',at(.3,true));
  assert.equal((await measure()).time,picked.time,'leaving the graph cancels');
  await pointer('mouseMove',at(.52));
  await pointer('mouseDown',at(.52),true);
  await pointer('mouseMove',at(.37),true);
  page.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  page.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await pointer('mouseUp',at(.37));
  assert.equal((await measure()).time,picked.time,'Escape cancels');
  await click('.bw-replay');
  assert.equal((await measure()).picked,'false');
  console.log('PASS graph tracking, sample confirmation and cancel');

  await tab('VPN 接入');
  const profile=()=>js('document.querySelector(".vpn-profile-item[aria-pressed=true] strong")?.textContent');
  assert.equal(await profile(),'总部办公');
  await scrub('.vpn-profile-items','.vpn-profile-item:first-child','.vpn-profile-item:nth-child(2)');
  assert.equal(await profile(),'研发中心');
  await scrub('.vpn-profile-items','.vpn-profile-item:nth-child(2)','.vpn-profile-item:first-child');
  assert.equal(await profile(),'总部办公');
  assert.equal(await js('document.querySelectorAll(".vpn-profile-item").length'),2);

  await tab('主题');
  await press('样式细节');
  const effect='[aria-label=图标动效][role=combobox]';
  const readEffect=()=>js('document.querySelector("'+effect+'").textContent');
  const original=await readEffect();
  await click(effect);
  await wait(290);
  const target=await js('document.querySelector(".bw-select-list button:nth-child(3)").textContent');
  await scrub('.bw-select-list','button:first-child','button:nth-child(3)');
  await ready('!document.querySelector(".bw-select-list")');
  assert.equal(await readEffect(),target);
  await click(effect);
  await wait(290);
  await scrub('.bw-select-list','button:nth-child(3)','button:first-child');
  await ready('!document.querySelector(".bw-select-list")');
  assert.equal(await readEffect(),original);
  await press('配色动效');
  console.log('PASS profile and dropdown dragging with independent actions');

  // Changing data reorders rows, without changing which application we inspect.
  await tab('流量路径');
  await ready('document.querySelectorAll(".bw-app-list button").length===5');
  await pointer('mouseMove',{x:710,y:216});
  const order=()=>js('[...document.querySelectorAll(".bw-app-list button")].map(b=>b.children[1].textContent)');
  const chosen=()=>js('document.querySelector(".bw-usage-title h3")?.textContent');
  const held=()=>js('document.querySelector(".bw-app-list [aria-pressed=true] > span:nth-child(2)")?.textContent');
  await sendRates([512,410,301,210,150]);
  await ready('document.querySelector(".bw-app-list button:first-child > small").textContent.includes("512")');
  await wait(360);
  const first=await order();
  // Switching applications should update existing content, without
  // replaying an entrance transition over the entire detail pane.
  await js(`window.usageSurface = [...document.querySelectorAll(
    '.bw-app-detail,.bw-usage-metrics,.bw-usage-title,.bw-paths table')]; void 0`);
  await click('.bw-app-list button:nth-child(4)');
  const keep=await chosen();
  assert.equal(first[3],keep);
  assert.ok(await js(`window.usageSurface.length===4 && window.usageSurface.every(el=>{
    const style=getComputedStyle(el);
    return el.isConnected && style.opacity==='1' && style.translate==='none';
  })`),'Switching apps must keep the visible path detail in place');
  await js('delete window.usageSurface');
  await wait(360);
  await js(`window.checkMove=[]; window.checkY=()=>{
    const row=document.querySelector(".bw-app-list button[aria-pressed=true]");
    if (row && row.getAnimations().some(a=>!a.transitionProperty)) {
      window.checkMove.push(row.getBoundingClientRect().top);
    }
    if(window.watchSorting) requestAnimationFrame(window.checkY);
  }; window.watchSorting=true; window.checkY();void 0`);
  await sendRates([512,410,301,810,150]);
  await ready('document.querySelector(".bw-app-list button:first-child")?.ariaPressed==="true"');
  await wait(405);
  assert.ok(await js('window.watchSorting=false;new Set(window.checkMove).size>=2'), 'rank should glide');
  assert.equal((await order())[0],keep);
  assert.equal(await chosen(),keep);
  assert.equal(await held(),keep);
  const before=await order();

  // Freeze while pointing at a row. A drag selects only at release.
  const pt1=await locationOf('.bw-app-list button:nth-child(2)');
  const pt2=await locationOf('.bw-app-list button:nth-child(5)');
  // First entry should fade in at the hovered row. Only travel between
  // visible rows. Leave and re-enter elsewhere to catch stale positions.
  async function enterAt(point,index) {
    await js(`(()=>{
      window.firstHover=[];
      const list=document.querySelector('.bw-app-list');
      const sample=()=>{
        const s=getComputedStyle(list,'::after');
        if (s.content!=='none'&&s.transform!=='none') window.firstHover.push(new DOMMatrixReadOnly(s.transform).m42);
        window.hoverFrame=requestAnimationFrame(sample);
      };
      sample();
    })()`);
    await pointer('mouseMove',point,false,285);
    const positions=await js('cancelAnimationFrame(window.hoverFrame);window.firstHover');
    const wanted=await js(`document.querySelector(".bw-app-list button:nth-child(${index})").offsetTop`);
    assert.ok(positions.length>=2 && positions.every(y=>Math.abs(y-wanted)<1),'first entry flew from another row '+positions);
  }
  await enterAt(pt2,5);
  await pointer('mouseMove',{x:750,y:256},false,100);
  await enterAt(pt1,2);
  const hoverY=()=>js('new DOMMatrixReadOnly(getComputedStyle(document.querySelector(".bw-app-list"),"::after").transform).m42');
  const y0=await hoverY();
  await js(`window.hoverOffsets=[];window.observeHover=()=>{
    const track=document.querySelector(".bw-app-list");
    const matrix=getComputedStyle(track,"::after").transform;
    if (matrix!=="none") window.hoverOffsets.push(new DOMMatrixReadOnly(matrix).m42);
    if (window.monitorHover) requestAnimationFrame(window.observeHover);
  };window.monitorHover=true;window.observeHover();void 0`);
  await pointer('mouseMove',pt2,false,330);
  const y1=await hoverY();
  const mids=await js('window.monitorHover=false;window.hoverOffsets');
  assert.ok(y0>0 && mids.some(y=>y>y0+.2 && y<y1-.2),'hover should slide '+[y0,mids,y1]);
  await sendRates([931,410,301,211,150]);
  await ready('document.querySelector(".bw-app-list button:nth-child(2) > small")?.textContent.includes("931")');
  assert.deepEqual(await order(),before);
  assert.equal(await chosen(),keep);
  await pointer('mouseMove',{x:750,y:256},false,410);
  assert.deepEqual(await order(),first);
  await click('.bw-auto-order');
  await sendRates([111,222,333,444,555]);
  await ready('document.querySelector(".bw-app-list button:first-child > small").textContent.includes("111")');
  assert.deepEqual(await order(),first);
  await click('.bw-auto-order');
  await wait(365);
  assert.deepEqual(await order(),first.slice().reverse());
  await scrub('.bw-app-list','button:nth-child(2)','button:nth-child(5)',{grab:7,gap:4});
  assert.equal(await chosen(),first[0]);

  // Shared hit testing across lists, tabs, policies and switches.
  await scrub('[aria-label=路径统计时段]','button:first-child','button:last-child',{outside:true});
  assert.equal(await js('document.querySelector("[aria-label=路径统计时段] button").ariaPressed'),'true');
  await scrub('[aria-label=路径统计时段]','button:first-child','button:last-child');
  await wait(390);
  assert.deepEqual(await order(),first);
  await scrub('.bw-section-tabs','[data-target=paths]','[data-target=diagnostics]',{reverse:true});
  assert.equal((await geometry()).tab,'paths');
  await scrub('.bw-section-tabs','[data-target=paths]','[data-target=diagnostics]',{gap:9});
  assert.equal((await geometry()).tab,'diagnostics');
  // Hovering over an inactive item is still a preview. A press on that
  // item must never pick up the marker on the other side of the group.
  const start=await locationOf('[data-nav=nodes]');
  const goal=await locationOf('[data-nav=vpn-access]');
  await pointer('mouseMove',start);
  await pointer('mouseDown',start,true);
  await pointer('mouseMove',goal,true);
  assert.equal(await js('document.querySelector(".bw-nav-list").hasAttribute("data-scrub")'),false);
  await pointer('mouseUp',goal);
  assert.equal((await geometry()).tab,'diagnostics');
  const source=await locationOf('[data-nav=paths]');
  const heading=await locationOf('.bw-nav-list section:nth-child(3) h2');
  await pointer('mouseMove',source);
  await pointer('mouseDown',source,true);
  await pointer('mouseMove',heading,true);
  assert.equal(await js('!!document.querySelector(".bw-nav-list [data-aim]")'),false,'a group heading is not a choice');
  await pointer('mouseUp',heading);
  await ready('!document.querySelector("[data-scrub]")');
  assert.equal((await geometry()).tab,'diagnostics');
  await scrub('.bw-nav-list','[data-nav=paths]','[data-nav=app-routing]',{grab:8,gap:6});
  assert.equal((await geometry()).tab,'app-routing');
  const policies=()=>js('document.querySelector(".bw-policy")?.getAttribute("data-action")');
  const old=await policies();
  await scrub('.bw-policy','button:first-child','button:nth-child(3)',{reverse:true});
  assert.equal(await policies(),old,'preview must not commit');
  await scrub('.bw-policy','button:first-child','button:nth-child(3)',{escape:true});
  assert.equal(await policies(),old,'Escape must not commit');
  // Simulate a delayed state commit while the rest of the renderer is
  // painting. Even here, no frame may expose the previous position.
  await js(`(()=>{
    const option=document.querySelector('.bw-policy button:nth-child(2)');
    option.addEventListener('click',e=>{
      e.preventDefault();e.stopPropagation();
      setTimeout(()=>option.click(),285);
    },{once:true});
  })()`);
  await scrub('.bw-policy','button:first-child','button:nth-child(2)',{grab:-12,gap:6});
  await ready('document.querySelector(".bw-policy").dataset.action==="direct"');
  await scrub('.bw-policy','button:nth-child(2)','button:first-child');
  await ready('document.querySelector(".bw-policy").dataset.action==="proxy"');
  await ready('!document.querySelector(".bw-app-policy [role=switch]").disabled');
  const sw='.bw-app-policy [role=switch]';
  const knob=await locationOf(sw+' .bw-switch');
  const side=dx=>({...knob,x:knob.x+dx});
  const state=()=>js('document.querySelector(".bw-app-policy [role=switch]").ariaChecked');
  assert.equal(await state(),'true');
  await pointer('mouseMove',side(7));
  await pointer('mouseDown',side(7),true);
  await pointer('mouseMove',side(-7),true);
  assert.equal(await state(),'true','switch preview should not commit');
  await pointer('mouseMove',side(8),true);
  await pointer('mouseUp',side(8),false,230);
  assert.equal(await state(),'true','switch should stay checked after reversing');
  for (const dir of [1,-1]) {
    await pointer('mouseMove',side(dir*7));
    await pointer('mouseDown',side(dir*7),true);
    await pointer('mouseMove',side(-dir*7),true);
    const verify=await watchLanding(sw+' .bw-switch');
    await pointer('mouseUp',side(-dir*7),false,150);
    await applyPreview();
    await verify();
    assert.equal(await state(),String(dir<0),'switch drag');
  }
  await pointer('mouseMove',{x:710,y:216});
  await tab('流量路径');

  // A full reversal is intentionally much larger than the viewport.
  const names = Array.from({length:72},(_,i)=>'demo-'+i+'.exe');
  const rates = names.map((n,i)=>200-i);
  await sendRates(rates,names);
  await ready('document.querySelectorAll(".bw-app-list button").length===72');
  await wait(380);
  await js('document.querySelector(".bw-app-list").scrollTop=489');
  await click('.bw-app-list button:nth-child(15)');
  const scrollTop=()=>js('document.querySelector(".bw-app-list").scrollTop');
  const anchor=await scrollTop(), inspecting=await chosen();
  assert.ok(anchor>0);
  await js(`window.maxAnimated=0;window.measureApps=()=>{
    const moving=document.querySelector(".bw-app-list")?.getAnimations({subtree:true})
      .filter(a=>!a.transitionProperty).length||0;
    window.maxAnimated=Math.max(moving,window.maxAnimated);
    if(window.watchApps)requestAnimationFrame(window.measureApps);
  };window.watchApps=true;window.measureApps();void 0`);
  await sendRates([...rates].reverse(),names);
  await ready('document.querySelector(".bw-app-list button:first-child").textContent.includes("demo-71")');
  await wait(390);
  const count=await js('window.watchApps=false;window.maxAnimated');
  assert.ok(count>0 && count<=24,'limit animation to the viewport, got '+count);
  assert.equal(await chosen(),inspecting);
  assert.equal(await scrollTop(),anchor,'refresh should not steal scroll');
  await js('document.documentElement.setAttribute("data-reduce-motion","");void 0');
  await sendRates(rates,names);
  await ready('document.querySelector(".bw-app-list button:first-child").textContent.includes("demo-0")');
  assert.equal(await js('document.querySelector(".bw-app-list").getAnimations({subtree:true}).length'),0);
  assert.equal(await scrollTop(),anchor);
  await js('document.documentElement.removeAttribute("data-reduce-motion");void 0');
  await js("window.removeEventListener('pointermove',window.dragProbe,true);delete window.dragProbe;delete window.dragPoint");
  console.log('PASS first hover, continuous marker release, off-centre grip, group gaps and delayed selection');
  console.log('PASS long ranking, viewport budget and reduced motion');
  console.log('PASS live ordering, hold, hover preview, locked detail and pointer drag release/cancel');
};
