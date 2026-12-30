// Called by desktop-ui-smoke.cjs in its isolated renderer. Exercise Chromium
// pointer capture and compositor animations with real input events.
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

module.exports = async function checkTrafficMotion({ipcMain, settings, page, js, ready, click, press, fill, tab, geometry, apps, applyPreview, slowSections}) {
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
  const blur = () => js('window.dispatchEvent(new Event("blur"));void 0');
  // Chromium registers an empty feImage as a request for an invalid URL,
  // even while the filter is hidden and before the first press.
  assert.ok(await js(`[...document.querySelectorAll('#bw-control-edge feImage')].every(image => image.getAttribute('href'))`));
  const key = async keyCode => {
    page.sendInputEvent({type:'keyDown',keyCode});
    page.sendInputEvent({type:'keyUp',keyCode});
    await wait(60);
  };
  const header = await locationOf('header.bw-window');
  const moves=[];
  const begin=()=>moves.push('start'), finish=()=>moves.push('end');
  ipcMain.on('window:drag-begin',begin);
  ipcMain.on('window:drag-end',finish);
  try {
    for (const interrupt of [blur,()=>key('Escape')]) {
      await pointer('mouseMove',header);
      await pointer('mouseDown',header,true);
      await interrupt();
      await wait(80);
      assert.equal(moves.at(-1),'end','title drag must stop on interruption, before mouseup');
      await pointer('mouseUp',header);
    }
    assert.deepEqual(moves,['start','end','start','end']);
  } finally {
    ipcMain.removeListener('window:drag-begin',begin);
    ipcMain.removeListener('window:drag-end',finish);
  }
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
          pos=knob ? parseFloat(s.translate) : vertical ? m.m42+parseFloat(s.height)/2 : parseFloat(s.left)+m.m41+parseFloat(s.width)/2;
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

  // Probe the painted glass, not just data attributes. Press must lift it
  // before capture and release must ease it back without resizing the label.
  async function expectLift(selector,held) {
    await ready(`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)});
      const tab=el.querySelector(':scope.bw-section-tabs > span');
      const css=getComputedStyle(tab || el, tab ? null : el.matches('.bw-switch') ? '::after' : '::before');
      const [x,y=x]=css.scale==='none'?[1]:css.scale.split(' ').map(Number);
      return css.transitionProperty.includes('scale') && (${held}
        ? x>1 && y>1.03 && Math.max(x,y)<=1.15
        : x===1 && y===1);
    })()`);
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
    if(axis==='x') await expectLift(track,true);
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
    if(axis==='x') await expectLift(track,false);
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
  await pointer('mouseDown',at(.37),true);
  await pointer('mouseMove',at(.15),true);
  await blur();
  await pointer('mouseMove',at(.31),true);
  await pointer('mouseUp',at(.31));
  assert.equal((await measure()).time,picked.time,'window blur rolls back the held sample');
  assert.equal((await measure()).held,false);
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
  await scrub('.bw-select-list','button:nth-child(2)','button:nth-child(3)');
  await ready('!document.querySelector(".bw-select-list")');
  assert.equal(await readEffect(),target);
  await click(effect);
  await wait(290);
  await scrub('.bw-select-list','button:nth-child(3)','button:first-child');
  await ready('!document.querySelector(".bw-select-list")');
  assert.equal(await readEffect(),original);
  const radius='[aria-label=卡片圆角]';
  await js('document.querySelector("[aria-label=卡片圆角]").scrollIntoView({block:"center"})');
  await wait(250);
  const point=await locationOf(radius);
  const originalRadius = await js('document.querySelector("[aria-label=卡片圆角]").value');
  const saved = settings.appearance.details?.radius;
  for (const interrupt of [()=>key('Escape'),blur]) {
    await pointer('mouseMove',point);
    await pointer('mouseDown',point,true);
    await pointer('mouseMove',{...point,x:point.x-48},true);
    await key('Shift');
    assert.equal(settings.appearance.details?.radius,saved,'unrelated keyup must not save');
    await interrupt();
    await pointer('mouseMove',{...point,x:point.x+50},true);
    await pointer('mouseUp',{...point,x:point.x+50},false,180);
    assert.equal(await js('document.querySelector("[aria-label=卡片圆角]").value'),originalRadius);
    assert.equal(settings.appearance.details?.radius,saved,'cancelled native slider committed');
  }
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
  await js('document.querySelector("[aria-label=搜索应用]").focus()');
  await scrub('.bw-app-list','button:nth-child(3)','button:nth-child(5)',{grab:7,gap:4});
  assert.equal(await chosen(),first[0]);

  // Escape before the drag threshold cancels even an inactive press.
  const range='[aria-label=路径统计时段]';
  const inactive=await locationOf(range+' button:last-child');
  await pointer('mouseMove',inactive);
  await pointer('mouseDown',inactive,true);
  await expectLift(range,true);
  assert.deepEqual(await locationOf(range+' button:last-child'),inactive,'pressed text should stay still');
  await key('Escape');
  await pointer('mouseUp',inactive);
  await expectLift(range,false);
  assert.equal(await js('document.querySelector("[aria-label=路径统计时段] button").ariaPressed'),'true');

  // Shared hit testing across lists, tabs, policies and switches.
  await scrub('[aria-label=路径统计时段]','button:first-child','button:last-child',{outside:true});
  assert.equal(await js('document.querySelector("[aria-label=路径统计时段] button").ariaPressed'),'true');
  await scrub('[aria-label=路径统计时段]','button:first-child','button:last-child');
  await wait(390);
  assert.deepEqual(await order(),first);
  await scrub('.bw-section-tabs','[data-target=paths]','[data-target=diagnostics]',{reverse:true});
  assert.equal((await geometry()).tab,'paths');
  await scrub('.bw-section-tabs','[data-target=website]','[data-target=diagnostics]',{gap:9});
  assert.equal((await geometry()).tab,'diagnostics');

  // Park the two edges inside adjacent words. Use contrasting test inks so
  // a whole-button highlight, or a missing label, cannot pass on either skin.
  await tab('设置');
  const section='.bw-section-tabs';
  const theme=await locationOf(section+' [data-target=appearance]');
  const proxy=await locationOf(section+' [data-target=system-proxy]');
  const between={x:Math.round((theme.x+proxy.x)/2),y:theme.y};
  await js(`(()=>{
    const bar=document.querySelector('.bw-section-tabs');
    bar.style.setProperty('--bw-accent','#20ff45');
    bar.style.setProperty('--bw-muted','#ff3030');
  })()`);
  await pointer('mouseMove',theme);
  await pointer('mouseDown',theme,true);
  await expectLift(section,true);
  await pointer('mouseMove',between,true,170);
  assert.ok(await js(`(() => {
    const maps=document.querySelectorAll('#bw-control-edge feImage');
    return maps.length===1 && maps[0].getAttribute('href')?.startsWith('data:image/png') && maps[0].width.baseVal.value>0;
  })()`));
  assert.equal((await geometry()).tab,'settings');
  for (const [at,firstLit] of [[theme,false],[proxy,true]]) {
    const img=await page.capturePage({x:at.x-14,y:at.y-8,width:28,height:16});
    const {width,height}=img.getSize(), pixels=img.toBitmap();
    const colors=[0,0];
    for(let y=0;y<height;y++) for(let x=0;x<width;x++){
      if(Math.abs(x-width/2)<width/10) continue;
      const i=4*(y*width+x);
      const contrast=pixels[i+1]-pixels[i+2];
      if(Math.abs(contrast)>65) colors[Number(x>=width/2)]+=Math.sign(contrast);
    }
    assert.ok(colors.every((n,i)=>(firstLit!==!!i ? n : -n)>2),'ink must follow both glass edges '+JSON.stringify(colors));
  }
  await key('Escape');
  await pointer('mouseUp',between);
  await ready('!document.querySelector("[data-scrub]")');
  await js(`(()=>{
    const bar=document.querySelector('.bw-section-tabs');
    bar.style.removeProperty('--bw-accent');
    bar.style.removeProperty('--bw-muted');
    // A real click releases capture before React commits the next page.
    // Make that interval visible even on fast build machines.
    const option=bar.querySelector('[data-target=appearance]');
    option.addEventListener('click',e=>{
      e.preventDefault();e.stopPropagation();
      setTimeout(()=>option.click(),235);
    },{once:true});
  })()`);
  await pointer('mouseMove',theme);
  await pointer('mouseDown',theme,true,270);
  const verifyPress=await watchLanding(section);
  await pointer('mouseUp',theme);
  await ready('document.querySelector("main[data-page=appearance]") && !document.querySelector("[data-scrub]")');
  await verifyPress();
  const landed=await locationOf(section+' > span');
  assert.ok(Math.hypot(landed.x-theme.x,landed.y-theme.y)<=1,'theme switch must stay centred');
  // Slow local chunks must not pull the marker back after the ordinary
  // rollback deadline. A second click on the visible page cancels the first.
  const slowPage=async name=>{
    slowSections.add(name);
    const point=await locationOf(section+' [data-target='+name.toLowerCase()+']');
    await pointer('mouseMove',point);
    await pointer('mouseDown',point,true,250);
    await pointer('mouseUp',point);
    await ready('document.querySelector(".bw-section-tabs").ariaBusy==="true"');
  };
  await slowPage('About');
  await pointer('mouseMove',theme);
  await pointer('mouseDown',theme,true);
  await pointer('mouseUp',theme);
  await ready('!document.querySelector(".bw-section-tabs[aria-busy=true],[data-scrub]")');
  assert.equal((await geometry()).tab,'appearance');
  await slowPage('Backup');
  const verifyCold=await watchLanding(section);
  await ready('document.querySelector("main[data-page=backup]") && !document.querySelector("[data-scrub]")');
  await verifyCold();
  assert.equal(slowSections.size,0);
  await tab('连接诊断');
  console.log('PASS local ink on adjacent labels and delayed native page selection');
  // Pressing an inactive item leaves the page alone until intentional drag
  // and release. A cancelled drag returns to the active page, not the origin.
  const start=await locationOf('[data-nav=nodes]');
  const goal=await locationOf('[data-nav=vpn-access]');
  await pointer('mouseMove',start);
  await pointer('mouseDown',start,true);
  await pointer('mouseMove',{x:start.x,y:start.y+2},true);
  assert.equal(await js('document.querySelector(".bw-nav-list").hasAttribute("data-scrub")'),false);
  await pointer('mouseMove',goal,true);
  assert.equal(await js('document.querySelector(".bw-nav-list [data-aim]")?.dataset.nav'),'vpn-access');
  assert.equal((await geometry()).tab,'diagnostics');
  await key('Escape');
  await pointer('mouseUp',goal);
  await ready('!document.querySelector("[data-scrub],[data-aim]")');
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
  // Once a menu row is grabbed, only y matters. Cover both a horizontal
  // exit before the first vertical move and the opposite order. Releasing
  // over the content must not click through or return to the old page.
  const dns=await locationOf('[data-nav=dns]');
  for (const [from,to,sidewaysFirst,id] of [[source,dns,true,'dns'],[dns,source,false,'paths']]) {
    const outside={x:from.x+260,y:to.y};
    await pointer('mouseMove',from);
    await pointer('mouseDown',from,true);
    await pointer('mouseMove',sidewaysFirst ? {...outside,y:from.y} : to,true);
    await pointer('mouseMove',outside,true);
    assert.equal(await js('document.querySelector(".bw-nav-list [data-aim]")?.dataset.nav'),id);
    assert.notEqual((await geometry()).tab,id);
    const verify=await watchLanding('.bw-nav-list');
    await pointer('mouseUp',outside);
    await ready('!document.querySelector("[data-scrub],[data-aim]")');
    await verify();
    assert.equal((await geometry()).tab,id);
  }
  console.log('PASS sidebar projection and release over page content in either drag order');
  await scrub('.bw-nav-list','[data-nav=nodes]','[data-nav=app-routing]',{grab:8,gap:6});
  assert.equal((await geometry()).tab,'app-routing');
  const policies=()=>js('document.querySelector(".bw-policy")?.getAttribute("data-action")');
  const old=await policies();
  await scrub('.bw-policy','button:first-child','button:nth-child(3)',{reverse:true});
  assert.equal(await policies(),old,'preview must not commit');
  await scrub('.bw-policy','button:nth-child(2)','button:nth-child(3)',{escape:true});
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
  await expectLift(sw+' .bw-switch',true);
  await pointer('mouseMove',side(-7),true);
  assert.equal(await state(),'true','switch preview should not commit');
  await pointer('mouseMove',side(8),true);
  await pointer('mouseUp',side(8),false,230);
  await expectLift(sw+' .bw-switch',false);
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
  // A multi-process app occupies one rank. Its individual processes must
  // still be searchable, inspectable, and selectable for diagnostics.
  await sendRates([100,50,110],['bw-fixture-editor.exe','bw-fixture-worker.exe','bw-fixture-browser.exe']);
  await ready('document.querySelectorAll(".bw-app-list button").length===2 && document.querySelector(".bw-app-list").innerText.includes("演示编辑器")');
  await fill('.bw-inspect-list input[type=search]','bw-fixture-worker.exe');
  await ready('document.querySelectorAll(".bw-app-list button").length===1');
  await click('.bw-app-list button');
  assert.equal(await chosen(),'演示编辑器');
  const beforeTitle=await locationOf('.bw-usage-title h3');
  await click('.bw-usage-title summary');
  await ready('document.querySelector(".bw-usage-title details")?.open');
  assert.deepEqual(await locationOf('.bw-usage-title h3'),beforeTitle,'disclosure must not move the app name');
  assert.equal(await js('document.querySelectorAll(".bw-process-entry").length'),2);
  await ready('document.querySelector(".bw-usage-title .bw-appmark img")?.naturalWidth > 0');
  assert.ok(await js('!!document.querySelector(".bw-app-list [aria-pressed=true] .bw-appmark img")'),
    'the sibling icon must replace the fallback after an interrupted lookup');
  assert.equal(await js('document.querySelector(".bw-usage-metrics strong").textContent'),'150.0 KB/s');
  assert.equal(await js('document.querySelector(".bw-usage tbody td:last-child").textContent'),'4');
  await click('.bw-process-entry button[aria-label="排查 bw-fixture-worker.exe"]');
  await ready('document.querySelector("select[aria-label=排查应用]")?.value==="bw-fixture-worker.exe"');
  await tab('应用分流');
  await ready('document.querySelector(".bw-recent-apps")?.innerText.includes("演示编辑器 · bw-fixture-editor.exe")');
  assert.ok(await js('document.querySelector(".bw-recent-apps").innerText.includes("演示编辑器 · bw-fixture-worker.exe")'),
    'process-specific routing actions must remain distinguishable');
  await tab('首页');
  await ready('document.querySelectorAll(".bw-leaders li").length===2');
  assert.equal(await js('document.querySelector(".bw-leaders li strong").textContent'),'演示编辑器');
  assert.ok(await js('!!document.querySelector(".bw-leaders li:first-child img")'));
  assert.equal(await js('document.querySelector(".bw-leaders li b").textContent'),'150.0 KB/s');
  await click('.bw-rates button:first-child');
  await ready('document.querySelectorAll(".bw-rank-table tbody tr").length===2');
  assert.equal(await js('document.querySelector(".bw-rank-table tbody td:nth-child(2)").textContent'),'150.0 KB/s');
  await click('[aria-label=统计时段] button:nth-child(2)');
  assert.equal(await js('document.querySelectorAll(".bw-rank-table tbody tr").length'),2);
  await click('[aria-labelledby=traffic-title] [aria-label=关闭]');
  await ready('!document.querySelector(".bw-rank-table")');
  console.log('PASS grouped dashboard, rank dialog, path totals, process search and diagnostic selection');
  console.log('PASS first hover, continuous marker release, off-centre grip, group gaps and delayed selection');
  console.log('PASS long ranking, viewport budget and reduced motion');
  console.log('PASS live ordering, hold, hover preview, locked detail and pointer drag release/cancel');
};
