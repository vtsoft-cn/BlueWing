// Exercise the compiled renderer and preload. All actions, addresses, proxy
// data and traffic are fixtures. Never launch the application main process.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)],
    { env, cwd: root, windowsHide: true, timeout: 340000, stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} else {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const work = path.join(root, 'temp', 'desktop-ui');
  fs.mkdirSync(work, { recursive: true });
  app.setPath('userData', fs.mkdtempSync(path.join(work,'window-')));
  app.disableHardwareAcceleration();
  if(process.argv.includes('--public-tools')) require('./sync-ui.cjs').fakeCamera(app,work);
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  const { ProcessScanner } = require('../dist/main/system/ProcessScanner');
  const { appName } = require('../dist/utils/appNames');
  const { scenes: catalog } = require('../dist/utils/appearance');
  const settings = {
    theme: 'dark', appearance: {scene:'orbit',intensity:100,ambient:true},
    language:'zh-CN', routingMode:'rule', webdav:{ serverUrl:'',username:'',password:'',remotePath:'BlueWing', autoSync:false },
    systemProxyEnabled:true, systemProxyBypassLan:true, tunMtu:1500,tunStack:'system',tunAutoRoute:true,
    tunEnabled:false, mixedPort:2080,clashApiEnabled:true, clashApiPort:9090, logLevel:'info',
    testUrl:'https://example.invalid/ping', testTimeoutMs:5000, testConcurrent:6,
  };
  const nodes = ['东京 · 01','新加坡 · 02','中国香港 · 01','洛杉矶 · 01','东京 · 02','中国香港 · 02'].map((name,i) => ({
    id:'line'+i, name, type: i === 5 ? 'hysteria2' : 'vless', server:'edge'+i+'.example.org',
    groupId: i < 4 ? 's1':'s2', port:443, tls:true, reality:i<2, ping:[38,64,42,144,51,58][i],
  }));
  const subs = ['城市专线','备用线路'].map((name,i) => ({ id:'s'+(i+1), name,
    url:'https://provider'+i+'.example.org/sub',nodeCount: i ? 2:4, lastUpdate:Date.now()-1350000,autoUpdate:true,
    updateIntervalHours:i ? 12 : 24,status:'success',
    userInfo: { upload:8472538371,download:68202952021,total:i ? 214748364800 : 107374182400,expire:Math.floor(Date.now()/1000)+86400*38 } }));
  const profiles = ['总部办公','研发中心'].map((name,i) => ({ id:'office'+i, name, protocol:i?'atrust':'easyconnect',
    gateway:{host:'vpn'+i+'.example.org',port:443},username:'operator', authMethod:'auth/psw', loginDomain:'',
    authChoices:i?[{loginDomain:'',authType:'auth/psw',authName:'账号密码',supported:true}]:[],
    diagnosticMode:'full',trafficMode:'split',tls:{trustMode:'auto'},hosts:{},bindInterface:'',dnsPort:0,socksPort:0,
    rememberPassword:true,rememberSession:false, targets:[{domains:['work.example.org'],cidrs:['10.10.'+i+'.0/24']}] }));
  const states = { office0:{generation:1,profileId:'office0',state:'connected'}, office1:{generation:2,profileId:'office1',state:'idle'} };
  const snapshot = { profiles, state:states.office0, states, defaultProfileId:'office0',encryptionAvailable:true,passwordSaved:{office0:true} };
  const exchange = {startedAt:new Date().toISOString(),url:'https://vpn0.example.org:443/session/resources?scope=desktop',
    method:'POST',protocol:'HTTP/1.1',requestHeaders:{'User-Agent':['BlueWing'],'X-Request-Id':['demo-request']},
    requestBody:'client=desktop&scope=authorized',requestBytes:31,responseProtocol:'HTTP/1.1',status:502,statusText:'502 Bad Gateway',
    responseHeaders:{'Content-Type':['text/xml; charset=UTF-8'],'Server':['gateway'],'X-Request-Id':['demo-request']},
    responseBody:'<?xml version="1.0" encoding="utf-8"?>\n<Auth>\n  <Result>0</Result>\n  <ErrorCode>502</ErrorCode>\n  <Message><![CDATA[Resource server timeout]]></Message>\n</Auth>',
    durationMs:819,firstByteMs:802,remoteAddress:'192.0.2.1:443',responseBytes:161,responseEOF:true};
  const rules = [
    {id:'ex1',name:'*.example.com',domains:['*.example.com'],outbound:'direct'},
    {id:'ex2',name:'192.168.*',ip:['192.168.*'],outbound:'direct'},
    {id:'rule-lan',name:'局域网直连',ip:['geoip:private'],outbound:'direct'},
    {id:'dev',name:'开发工具',domains:['dev.example.org'],outbound:'line0'},
    {id:'video',name:'视频服务',domains:['video.example.org'],outbound:'line1'},
    {id:'rule-cn-domains',name:'国内网站直连',domains:['geosite:cn'],outbound:'direct'},
  ].map(r => ({...r,enabled:true}));
  const apps = ['chrome.exe','msedge.exe','pwsh.exe','xftp.exe','explorer.exe'];
  const values = {
    'care:get':{proxy:{condition:'ok', expectedPort:2080, checkedAt:Date.now()}, revision:0, events:[]},
    'care:inspect':{available:true,ticket:'empty',apps:[],count:0,pending:[]},
    'log:record':{status:'idle'},
    'updates:get':{phase:'idle'},
    'settings:get':settings, 'settings:credentialStatus':{mode:'normal',lockedRecords:0,lockedSettings:[],pendingChanges:false},
    'core:getState':'running','core:getVersion':'1.14.3','core:getRuleHealth':[],
    'nodes:getAll':nodes,'nodes:getActiveId':nodes[0].id,'subs:getAll':subs,'subs:update':true,
    'routing:getRules':rules, 'routing:getRunningApps':apps.map(exePath=>({ exePath, name:appName(exePath) })),
    'routing:getAppRules':apps.slice(0,3).map((exePath,i)=>({id:'app'+i,exePath,name:appName(exePath),action:i?'direct':'proxy',enabled:true})),
    'dns:get':{ mode:'standard',servers:[],hosts:[],remoteDns:'https://resolver.example.org/dns-query',directDns:'192.0.2.1',fakeIpRange:'198.18.0.0/15',enableDnsRouting:true },
    'vpn:snapshot':snapshot, 'evpn:getState':null,'evpn:getProfiles':[],
    'vpn:listHttp':[{name:'sample',status:502,method:'POST',attempt:'abc123abc456',generation:2,timestamp:exchange.startedAt,route:'/session/resources',durationMs:819}],
    'vpn:readHttp':exchange,'backup:getLatestLocalBackupInfo':{exists:false},'system:isAdmin':false,'system:getAppVersion':'1.1.0-preview.1',
    'log:read':{reset:true,entries:['开始连接 · 总部办公','网关已响应 · 186 ms','已收到 2 组资源','路由已生效','已连接 · 东京 · 01'].map((message,i)=>({
      id:String(i),timestamp:new Date(Date.now()-91500+i*785).toISOString(),level:'info',source:'net',message
    }))},
  };
  const calls = [];
  const policy=()=>({mode:settings.routingMode||'rule',sites:values['routing:getRules'],apps:values['routing:getAppRules'],
    adaptive:!!settings.adaptivePublicRouting,dns:values['dns:get']});
  ipcMain.handle('routing:policy',()=>({live:policy(),saved:policy(),hasProxy:true,names:Object.fromEntries(nodes.map(n=>[n.id,n.name]))}));
  ipcMain.handle('care:retryNetwork',()=>true);
  for (const key of Object.keys(values)) ipcMain.handle(key,()=>values[key]);
  const update={version:'1.1.0',notes:require('./github-release.cjs').releaseBody(require('../docs/versions/v1.1.0.json')).replaceAll('**',''),size:165200000};
  const publishUpdate=(sender,next)=>{
    values['updates:get']=next;
    sender.send('updates:changed', next);
  };
  let automaticChecks=0;
  ipcMain.handle('updates:check',({sender},mode)=>{
    if(mode==='auto'){automaticChecks++;return;}
    publishUpdate(sender,{...update,phase:'available'});
  });
  ipcMain.handle('updates:download',({sender})=>publishUpdate(sender,{...update,phase:'downloading',received:update.size/2}));
  ipcMain.handle('updates:cancel',({sender})=>publishUpdate(sender,{...update,phase:'available'}));
  ipcMain.handle('updates:install',({sender})=>publishUpdate(sender,{...update,phase:'opened'}));
  ipcMain.handle('routing:saveAppRules', (_, updated) => { values['routing:getAppRules'] = updated; return true; });
  ipcMain.handle('routing:chooseApp',()=> 'client.exe');
  ipcMain.handle('dns:save', (_, data)=>{values['dns:get']=data; return true;});
  ipcMain.handle('routing:saveRules', (_, updated) => { values['routing:getRules'] = updated; return true; });
  ipcMain.handle('settings:save',(_,patch)=>{Object.assign(settings,patch);return true;});
  ipcMain.handle('nodes:setActiveId', async (_,id)=>{
    await wait(140);
    values['nodes:getActiveId']=id;return true;
  });
  ipcMain.handle('subs:upsert',(_,draft)=>{ calls.push(draft.url); return { id:'s3',refresh:false }; });
  ipcMain.handle('backup:quickImport',(_,text)=>{ calls.push(text); return {state:'done',message:'已导入 1 个节点',notes:[],subscriptions:[]}; });
  let interruptIcon = true;
  ipcMain.handle('routing:identifyApps',async(_,names)=>{
    if (names.some(p=>p.startsWith('bw-fixture-'))) {
      return names.map(process=>{
        if(!/^bw-fixture-(editor|worker)\.exe$/.test(process)) return {process,label:appName(process),paths:[]};
        const item={process,label:'演示编辑器',applicationId:'example.editor',paths:['C:\\Apps\\Editor\\'+process]};
        // Only a child owns an icon, and the first native read timed out.
        if(process==='bw-fixture-worker.exe'){
          if (interruptIcon) { item.iconPending=true;interruptIcon=false; }
          else item.icon='data:image/png;base64,'+fs.readFileSync(path.join(root,'src/images/png/on.png'),'base64');
        }
        return item;
      });
    }
    // Optional read-only local icon check. Real paths never appear in saved fixtures.
    if (process.env.BLUEWING_CHECK_ICONS === '1') {
      const matches=await ProcessScanner.describe(names,async file=>(await app.getFileIcon(file,{size:'normal'})).toDataURL());
      return matches.map(row=>({...row, paths:[]}));
    }
    return names.map(process=>({process,label:appName(process),paths:[]}));
  });
  app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,width:1200,height:780,useContentSize:true,
      webPreferences:{preload:path.join(root,'dist/preload/index.js'),sandbox:true,nodeIntegration:false,
        contextIsolation:true,offscreen:true,backgroundThrottling:false}});
    const page=win.webContents;
    const errors=[];
    page.on('render-process-gone',(_event,details)=>{console.error('Desktop renderer stopped',details);app.exit(1);});
    const coldPages = new Set();
    const slowSections = new Set();
    page.session.webRequest.onBeforeRequest((d,cb)=>{
      const pane=d.url.startsWith('file:') && /\/(About|Backup)-[^/]+\.js$/.exec(d.url);
      if (pane && slowSections.delete(pane[1])) {
        setTimeout(()=>cb({cancel:false}),1400);
        return;
      }
      const chunk=process.argv.includes('--node-workflows') && d.url.startsWith('file:') &&
        /\/(Nodes|Subscriptions|Diagnostics)-[^/]+\.js$/.exec(d.url);
      if (chunk) {
        coldPages.add(chunk[1]);
        setTimeout(()=>cb({cancel:false}),320);
      } else cb({cancel:! /^(file:|data:|blob:)/.test(d.url)});
    });
    page.on('console-message', event=>{if(event.level==='error'||event.level===3){console.error(event.message);errors.push(event.message);}});
    const js=code=>page.executeJavaScript(code).catch(e=>{throw new Error(code.slice(0,100)+' '+e.message);});
    async function ready(code) {
      for(let i=0;i<260;i++){if(await js(code)) return; await wait(60);}
      throw Error('Missing '+code+' on '+(await js('document.body.innerText.slice(0,260)')));
    }
    const click=async selector=>{
      const ref='document.querySelector('+JSON.stringify(selector)+')';
      await ready(ref+' !== null');await js(ref+'.click()');await wait(90);
    };
    const press=async label=>{
      const ref='[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+')';
      await ready('!!'+ref);await js(ref+'.click()');await wait(110);
    };
    const fill=async (selector,value)=>{
      await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()');
      await wait(50);
    };
    async function capture(name) {
      await wait(130);
      const image=await page.capturePage();
      assert.ok(!image.isEmpty());
      fs.writeFileSync(path.join(work,name+'.png'),image.toPNG());
    }
    const geometry=()=>js('(()=>{const nav=document.querySelector(".bw-nav-marker").getBoundingClientRect(), target=document.querySelector("nav [aria-current=page]").getBoundingClientRect(), main=document.querySelector("main");return {y:nav.y,ty:target.y,w:nav.width,tw:target.width,top:main.getBoundingClientRect().top,over:main.scrollWidth-main.clientWidth,scroll:main.scrollHeight-main.clientHeight,tab:main.dataset.page}})()');
    async function checkFields(tabName) {
      const issues = await js(`(() => {
        const bad = [];
        for (const field of document.querySelectorAll('select, .bw-select')) {
          if (!field.checkVisibility()) continue;
          const label = field.querySelector('selectedcontent, :scope > span')?.getBoundingClientRect();
          const arrow = field.querySelector('svg:last-child')?.getBoundingClientRect();
          const box = field.getBoundingClientRect();
          const offset = r => Math.abs((r.top + r.bottom - box.top - box.bottom) / 2);
          if (!label || !arrow || offset(label) > 1 || offset(arrow) > 1 ||
              label.right > arrow.left + .5 || arrow.right > box.right || label.left < box.left ||
              field.scrollWidth > field.clientWidth + 1 || field.scrollHeight > field.clientHeight + 1) {
            bad.push(field.ariaLabel || field.className);
          }
        }
        for (const selector of ['.bw-report form > *', '.bw-node-tools > button']) {
          const heights = [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).map(el => el.offsetHeight);
          if (heights.length && Math.max(...heights) - Math.min(...heights) > 1) bad.push([selector, heights]);
        }
        return bad;
      })()`);
      assert.deepEqual(issues, [], 'Misaligned form controls on ' + tabName + ': ' + JSON.stringify(issues));
    }
    async function tab(label) {
      const sub = {'故障回看':'history','连接诊断':'diagnostics','网站实测':'website','流量路径':'paths','测速':'speedtest','备份':'backup','关于':'about','主题':'appearance','高级':'advanced','系统代理':'system-proxy','TUN':'tun'}[label];
      if (sub) {
        if (!await js('!!document.querySelector("[data-target='+sub+']")')) {
          await press(['diagnostics','speedtest','website','paths','history'].includes(sub)?'网络工具':'设置');
        }
        await click('[data-target='+sub+']');
      } else await press(label);
      // A subpage can share a stationary marker with its parent while React
      // is still committing the incoming view. Check that view before measuring.
      const target = sub || await js('[...document.querySelectorAll("nav [data-nav]")].find(b=>b.textContent.trim()===' +
        JSON.stringify(label) + ')?.dataset.nav');
      if (target) await ready('document.querySelector("main")?.dataset.page==='+JSON.stringify(target));
      // First paint and resize can replace a transition. Wait for the actual
      // marker position, including a retarget, before checking page layout.
      const deadline=Date.now()+2500;
      let g;
      do {
        await wait(45);
        g=await geometry();
      } while ((Math.abs(g.y-g.ty)>=1 || Math.abs(g.w-g.tw)>=1) && Date.now()<deadline);
      assert.ok(Math.abs(g.y-g.ty)<1&&Math.abs(g.w-g.tw)<1,JSON.stringify(g));
      assert.equal(g.top,36,JSON.stringify(g));
      assert.ok(g.over<2,JSON.stringify(g));
      return g;
    }
    await win.loadFile(path.join(root,'dist/renderer/index.html'));
    await ready('document.body.innerText.includes("东京 · 01")');
    // The offscreen renderer starts hidden. Simulate a visible window and
    // drive the very same Page Visibility handlers used when restoring it.
    await js('Object.defineProperty(document,"hidden",{value:false, configurable:true});document.dispatchEvent(new Event("visibilitychange"));void 0');
    if (process.argv.includes('--handoff')) {
      await require('./page-handoff-checks.cjs')({ipcMain,values,page,js,tab,ready,click});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--surfaces')) {
      await require('./surface-ui.cjs')({js,tab,click,press,ready,fill});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--activities')) {
      await require('./activity-ui.cjs')({ipcMain,page,win,js,ready,click,tab,press,capture});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--node-workflows')) {
      assert.equal(coldPages.size,0,'These views should not load during dashboard startup');
      await require('./node-workflows-checks.cjs')({ipcMain,values,page,win,js,tab,ready,click,press,fill,capture});
      assert.deepEqual([...coldPages].sort(),['Diagnostics','Nodes','Subscriptions']);
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--node-sources')) {
      await require('./node-source-checks.cjs')({ipcMain,values,page,win,js,tab,ready,click,press,fill,capture,geometry,checkFields});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--action-feedback')) {
      await require('./action-feedback-checks.cjs')({ipcMain,values,page,win,js,tab,ready,click,press,capture});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--wing-flight')) {
      await require('./wing-flight-checks.cjs')({ipcMain,values,page,win,js,tab,ready,click});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--public-tools')) {
      await require('./public-tools-ui.cjs')({ipcMain,values,page,win,capture,js,tab,ready,press,click,fill,geometry,policy});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--website')) {
      await require('./website-ui.cjs')({ipcMain,values,win,capture,js,tab,ready,press,click,fill,geometry});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    if (process.argv.includes('--network-care')) {
      await require('./network-care-ui.cjs')({ipcMain,values,page,win,capture,js,tab,ready,press,click,fill,geometry});
      assert.deepEqual(errors, []);
      return app.exit(0);
    }
    await js('window.normalClock=Date.now;window.sampleTime=Date.now()-61000; Date.now=()=>window.sampleTime;void 0');
    let lastTraffic;
    const totals=apps.map(()=>({up:0,down:0}));
    for (let i=0; i<=60; i++) {
      await js('window.sampleTime+=1000');
      const applications=apps.map((name,k)=>{
        const rate=(1 + Math.sin(i*.46+k)*.21 + Math.cos(i*2.72)*.099 + (Math.exp(-((i-26)**2)/4)+Math.exp(-((i-47)**2)/6))*.98);
        const downloadSpeed=Math.round([3850000,2070000,1380000,730000,250000][k]*rate);
        const uploadSpeed=Math.round([122000,96000,47000,420000,22000][k]*(1.46+.51*Math.sin(i*.91)+.22*Math.cos(i*3.4)));
        const totalDownload=totals[k].down+=downloadSpeed,totalUpload=totals[k].up+=uploadSpeed;
        return {name,downloadSpeed,uploadSpeed,totalDownload,totalUpload,recentDownload:totalDownload,recentUpload:totalUpload,
          paths:[{tag:k===3?'corp-out-office0':'node-line0',downloadSpeed,uploadSpeed,totalDownload,totalUpload,active:3,matched:true}]};
      });
      const sum=key=>applications.reduce((n,a)=>n+a[key],0);
      lastTraffic={applications,downloadSpeed:sum('downloadSpeed'),uploadSpeed:sum('uploadSpeed'),
        totalDownload:sum('totalDownload'),totalUpload:sum('totalUpload'),uptime:1878+i,latency:38,applicationStatus:'ready',activeConnections:15};
      page.send('core:traffic',lastTraffic);
      await wait(3);
    }
    await js('Date.now=window.normalClock;void 0');
    await ready('document.body.innerText.includes("Google Chrome")');
    async function pointAt(name) {
      const point=await js('(()=>{const b=document.querySelector("[data-nav='+name+']").getBoundingClientRect();return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()');
      page.sendInputEvent({type:'mouseMove',...point});
      await waitForHover(name,true);
    }
    function waitForHover(name,hover) {
      // Input delivery and animation clocks can lag behind the test process.
      // Compare final paint only after Chromium has finished the actual fade.
      return ready(`(()=>{
        const row=document.querySelector('[data-nav=${name}]');
        return row.matches(':hover')===${hover} && !row.getAnimations().some(a=>
          a instanceof CSSTransition && (a.pending||a.playState==='running'));
      })()`);
    }
    const railPaint = () => js('Array.from(document.querySelectorAll(".bw-sidebar button"),b=>[b.dataset.nav,b.getAttribute("aria-current"),getComputedStyle(b).backgroundColor,getComputedStyle(b).borderRadius,getComputedStyle(b).boxShadow])');
    async function checkMenuPreview(scene) {
      const beforeHover=await geometry();
      await pointAt('nodes');
      const rows=await railPaint();
      const hovered=rows.find(row=>row[0]==='nodes');
      const idle=rows.find(row=>row[0]!=='nodes'&&!row[1]);
      const paneRadius=await js('getComputedStyle(document.querySelector(".bw-nav-marker")).borderRadius');
      assert.equal(rows[0][1],'page',scene+' home should stay selected');
      assert.equal(hovered[3],paneRadius,scene+' preview shape');
      assert.notEqual(hovered[2],idle[2],scene+' preview tint');
      assert.notEqual(hovered[4],'none',scene+' preview edge');
      assert.ok(await js(`['none','normal'].includes(getComputedStyle(document.querySelector('[data-nav=nodes]'),'::after').content)`),
        scene+' preview should not add an arrow');
      assert.deepEqual(await geometry(),beforeHover,scene+' preview should not shift the selection');
      page.sendInputEvent({type:'mouseMove',x:550,y:34});
      await waitForHover('nodes',false);
      assert.equal((await railPaint()).find(row=>row[0]==='nodes')[2],idle[2],scene+' pointer exit');
    }
    await checkMenuPreview('initial');
    async function checkBrandFlight(parent) {
      const ref = 'document.querySelector("'+parent+' .bw-brand-mark")';
      const wing = ref+'.querySelector("[data-part=wing]")';
      const flying = wing+'.getAnimations().some(a=>a.effect.getTiming().iterations===Infinity)';
      // A lazy panel starts its own entrance transition after the menu is
      // already in place. Compare exact screen coordinates only once it settles.
      await ready('!!'+ref);
      await js(`(async () => {
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const transitions=[];
        for (let el=${ref};el;el=el.parentElement) {
          for (const a of el.getAnimations()) if (a instanceof CSSTransition) transitions.push(a.finished);
        }
        await Promise.allSettled(transitions);
      })()`);
      const position=await js(ref+'.getBoundingClientRect().toJSON()');
      const globe = ref+'.querySelector("[data-part=globe] circle")';
      const rim = await js(globe+'.getBoundingClientRect().toJSON()');
      const idle = await js('getComputedStyle('+wing+').getPropertyValue("d")');
      assert.ok(idle.startsWith('path(') && !await js(flying), 'Brand must start at rest');
      const hover=()=>page.sendInputEvent({type:'mouseMove',x:Math.round(position.x+position.width/2),y:Math.round(position.y+position.height/2)});
      const leave=()=>page.sendInputEvent({type:'mouseMove',x:550,y:38});
      hover();
      await ready(flying);
      const frames=await js(`(()=>{
        const logo=${ref}, wing=${wing}, globe=${globe};
        const all=logo.getAnimations({subtree:true});
        const beat=wing.getAnimations()[0].effect.getTiming().duration;
        all.forEach(a=>a.pause());
        return [.2,.76,.97,.53].map(t=>{
          all.forEach(a=>a.currentTime=t*beat);
          const {cx,cy,r}=globe;
          const complete=Array.from({length:64},(_,i)=>Math.PI*i/32).every(angle=>
            globe.isPointInStroke(new DOMPoint(cx.baseVal.value+r.baseVal.value*Math.cos(angle),
              cy.baseVal.value+r.baseVal.value*Math.sin(angle))));
          return {complete,rim:globe.getBoundingClientRect().toJSON(),wing:getComputedStyle(wing).d};
        });
      })()`);
      for(const frame of frames) {
        assert.ok(frame.complete,'The globe must continue behind the lowered wing');
        assert.deepEqual(frame.rim,rim,'The globe stays fixed while the bird flies');
        assert.notEqual(frame.wing,idle,'The actual wing outline should change on hover');
      }
      assert.equal(new Set(frames.map(f=>f.wing)).size,frames.length);
      assert.deepEqual(await js(ref+'.getBoundingClientRect().toJSON()'),position,'Stationary logo frame');
      const reentry=await js(`(()=>{
        const logo=${ref},wing=${wing};
        logo.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}));
        logo.getAnimations({subtree:true}).forEach(a=>{a.pause();a.currentTime=40;});
        const landing=getComputedStyle(wing).d;
        logo.dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}));
        return [landing,getComputedStyle(wing).d];
      })()`);
      assert.notEqual(reentry[0],idle,'Leave should ease the wings back to rest');
      assert.equal(reentry[1],reentry[0],'A quick re-entry must resume from the visible pose');
      leave();
      await ready('!'+ref+'.querySelector("svg").getAnimations({subtree:true}).length');
      assert.equal(await js('getComputedStyle('+wing+').getPropertyValue("d")'),idle);
      hover();await ready(flying);
      await js('document.documentElement.setAttribute("data-reduce-motion","true")');
      await ready('!'+flying);
      leave();await ready('!'+ref+'.matches(":hover")');
      hover();await ready(ref+'.matches(":hover")');
      assert.equal(await js(flying),false,'Reduced motion must suppress logo animation');
      leave();await ready('!'+ref+'.matches(":hover")');
      await js('document.documentElement.removeAttribute("data-reduce-motion")');
    }
    await checkBrandFlight('.bw-brand');
    console.log('PASS logo wing movement on hover, stable layout, return and reduced motion');
    console.log('PASS pointer preview and exit with stationary current page');
    const exerciseIcons = () => js(`[...document.querySelectorAll(".bw-nav-list button")].map(button => {
      button.dispatchEvent(new PointerEvent('pointerover', {bubbles:true, pointerType:'mouse'}));
      const svg = button.querySelector('svg');
      if (svg.getAnimations().some(a=>a instanceof CSSAnimation)) throw Error('Whole-icon animation on '+button.dataset.nav);
      const strokes = [...svg.children].flatMap(part=>part.getAnimations());
      return {name:button.dataset.nav, moving: strokes.some(a=>a.effect.getKeyframes().some(k=>
        'd' in k || 'transform' in k || 'strokeDashoffset' in k))};
    })`);
    const iconCheck = await exerciseIcons();
    assert.equal(iconCheck.length, 10);
    assert.deepEqual(iconCheck.filter(i=>!i.moving), [], 'All ten menu icons should animate their own strokes');
    await ready('!document.querySelector(".bw-nav-list [data-bw-motion]")');
    assert.ok(await js(`(() => {
      const button = document.querySelector('.bw-head-actions button');
      button.dispatchEvent(new PointerEvent('pointerover', {bubbles:true,pointerType:'mouse'}));
      return !!button.querySelector('svg[data-bw-motion]');
    })()`));
    assert.ok(await js(`(() => {
      const button = document.querySelector('.bw-head-actions button');
      button.dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerType:'mouse',relatedTarget:document.body}));
      const home = document.querySelector('[data-nav=dashboard]');
      home.focus();
      home.click();
      return !document.querySelector('svg[data-bw-motion]') &&
        ![...button.querySelectorAll('svg > *')].some(part=>part.getAnimations().length);
    })()`), 'Mouse exit must stop motion, focus and click must not start it');
    console.log('PASS hover stroke motion, exit, same-page click and keyboard focus');
    if (process.env.BLUEWING_CHECK_ICONS === '1') {
      await wait(2000); await capture('icons');
      await ready('document.querySelectorAll(".bw-leaders img").length>=1');
    }
    await wait(250);
    assert.ok(await js('![...document.querySelectorAll(".bw-leaders strong")].some(n=>/\\.exe$/i.test(n.textContent))'));
    assert.ok(await js('!document.body.innerText.includes("换了电脑") && !document.body.innerText.includes("查看日志")'));
    const sample=()=>js('document.querySelector(".bw-gateway canvas").toDataURL()');
    const frame=await sample();
    await capture('dashboard'); await wait(260);
    assert.ok(frame !== await sample(),'Background did not advance');
    await click('.bw-company-footer');
    await ready('document.querySelector(".bw-company-filter input")?.checked');
    assert.equal(await js('document.querySelectorAll(".bw-app-list button").length'), 1);
    await tab('首页');
    console.log('PASS header, app names, live scene and dashboard');
    async function applyPreview(){
      await ready('!!document.querySelector(".bw-care-dialog .bw-route-preview")');
      await click('.bw-care-dialog footer .bw-primary');
      await ready('!document.querySelector(".bw-care-dialog")');
    }
    async function glide(label, index=1) {
      const frames=await js(`new Promise(resolve=>{
        const group=document.querySelector('[aria-label="'+${JSON.stringify(label)}+'"].bw-sliding');
        const start=performance.now(), frames=[];
        let confirmed=false;
        function frame(){
          const style=getComputedStyle(group,"::before");
          frames.push([parseFloat(style.left),parseFloat(style.width)]);
          if(frames.length===1) group.querySelectorAll('button')[${index}].click();
          const dialog=document.querySelector('.bw-care-dialog[aria-label=分流预览] footer .bw-primary');
          if(dialog&&!confirmed){confirmed=true;dialog.click();}
          if (performance.now()-start<650) requestAnimationFrame(frame); else resolve(frames);
        }
        frame();
      })`);
      const x0=frames[0][0], x1=frames.at(-1)[0];
      assert.ok(Math.abs(x1-x0)>15 && frames.some(([x])=>x>Math.min(x0,x1)+1 && x<Math.max(x0,x1)-1),label+' did not slide');
      console.log('PASS sliding',label,frames.length,'frames');
    }
    await glide('图表范围'); await glide('排行方向');
    await click('.bw-rates button:first-child');
    await ready('!!document.querySelector("[aria-label=统计时段]")');
    await wait(270); await glide('统计时段');
    await click('[aria-labelledby=traffic-title] [aria-label=关闭]');await wait(250);

    // Offscreen windows do not normally move focus when clicked. Exercise
    // real field blur and native pointer capture, including the first press.
    page.debugger.attach('1.3');
    try {
      await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
      await require('./desktop-motion-checks.cjs')({ipcMain,settings,page,js,ready,click,press,fill,tab,geometry,apps,applyPreview,slowSections});
    } finally { page.debugger.detach(); }
    page.send('core:traffic',lastTraffic);
    await tab('首页');
    await ready('document.body.innerText.includes("Google Chrome")');

    for(const label of ['节点','订阅','网站分流','应用分流','DNS','流量路径','测速','连接诊断','故障回看','日志','备份','设置','系统代理','TUN','高级','关于','VPN 接入','主题']) {
      const g=await tab(label); await capture(g.tab); await checkFields(label);
      if (g.tab === 'about') {
        await checkBrandFlight('.bw-about');
        assert.ok(automaticChecks>0,'Opening About checks for a newer release');
        assert.equal(await js('!!document.querySelector(".bw-update-badge")'), false);
        await press('检查更新');
        await ready('document.querySelector(".bw-update-badge")?.title.startsWith("新版本")');
        assert.equal(await js('document.querySelector(".bw-update-badge").textContent'), '');
        await tab('设置');
        assert.equal(await js('!!document.querySelector("[data-target=about] .bw-update-dot")'),true);
        await tab('首页');
        await click('.bw-update-badge');
        await ready('document.querySelector("main").dataset.page==="about" && document.body.innerText.includes("新版本 v1.1.0")');
        await ready('Math.abs(document.querySelector(".bw-nav-marker").getBoundingClientRect().top-document.querySelector("[data-nav=settings]").getBoundingClientRect().top)<1');
        assert.ok(await js('!!document.querySelector("[data-target=about][aria-current] .bw-update-dot")'));
        await capture('about-update');
        const checkUpdateLayout=async()=>assert.ok(await js(`(()=>{
          const summary=document.querySelector('.bw-update-summary');
          const buttons=[...summary.querySelectorAll('.bw-update-actions button')];
          if(buttons.length!==2||buttons[0].ariaLabel!=='重新检查'||buttons[1].ariaLabel!=='下载更新')return false;
          const [refresh,download]=buttons.map(el=>el.getBoundingClientRect());
          const meta=summary.querySelector('.bw-update-meta').getBoundingClientRect();
          return buttons.every(el=>el.title&&el.querySelector('svg')&&!el.textContent.trim())&&
            refresh.width===download.width&&refresh.height===download.height&&refresh.y===download.y&&
            refresh.width>=32&&refresh.width<=40&&download.left-refresh.right>=6&&
            meta.top>=summary.querySelector('h3').getBoundingClientRect().bottom&&meta.right<refresh.left&&
            download.right<=summary.getBoundingClientRect().right+1&&summary.scrollWidth<=summary.clientWidth+1;
        })()`),'Version info above details, two named icon buttons together on the right');
        await checkUpdateLayout();
        assert.equal(await js('!!document.querySelector(".bw-update-notes")'),false);
        await press('更新详情');
        await ready('document.querySelector(".bw-update-notes")?.innerText.includes("EasyConnect")');
        await wait(210);await capture('about-notes');
        assert.equal(await js('document.querySelector(".bw-update-dialog").getBoundingClientRect().height<=window.innerHeight*.82+1'),true);
        await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
        await ready('!document.querySelector(".bw-update-dialog")');
        assert.equal(await js('document.activeElement.innerText'), '更新详情');
        const longNotes = update.notes.repeat(15) + '末尾文本';
        publishUpdate(page,{...update,notes:longNotes,phase:'available'});
        await press('更新详情');
        await ready('document.querySelector(".bw-update-notes")?.textContent.includes("末尾文本")');
        assert.ok(await js('(()=>{const el=document.querySelector(".bw-update-notes");return el.scrollHeight>el.clientHeight})()'));
        await click('.bw-update-dialog [aria-label=下载更新]');
        assert.equal(await js('document.querySelector(".bw-update-dialog progress").position'),.5);
        assert.equal(await js('document.querySelector(".bw-update-dialog .bw-update-percent").innerText'),'50%');
        await wait(210);await capture('about-notes-progress');
        await js('document.querySelector(".bw-update-dialog").parentElement.click()');
        await ready('!document.querySelector(".bw-update-dialog")');
        assert.equal(await js('document.querySelector("progress").position'),.5);
        assert.equal(await js('[...document.querySelectorAll(".bw-update-ring circle:last-child")].filter(c=>c.getAttribute("stroke-dashoffset")==="50").length'),2);
        await capture('about-progress');
        const detailsX = () => js('document.querySelector(".bw-update-summary .bw-link").getBoundingClientRect().left');
        const startX = await detailsX();
        for (const percentage of [4, 99, 100]) {
          publishUpdate(page,{...update,phase:'downloading',received:update.size*percentage/100});
          await ready('document.querySelector(".bw-update-percent")?.textContent === "' + percentage + '%"');
          assert.equal(await detailsX(),startX,'Live byte counts must not move the update details link');
        }
        await click('.bw-update-action[aria-label=取消下载]');
        await click('.bw-update-actions [aria-label=下载更新]');
        await tab('首页');
        assert.ok(await js('!!document.querySelector(".bw-update-badge .bw-update-ring")'));
        publishUpdate(page,{...update,phase:'ready'});
        await ready('document.querySelector(".bw-update-badge")?.title.startsWith("待安装")');
        const beforeOpen=automaticChecks;
        await click('.bw-update-badge');
        assert.ok(automaticChecks>beforeOpen,'Refresh even if an installer is ready');
        await click('.bw-update-action[aria-label=安装更新]');
        assert.equal(values['updates:get'].phase,'opened');
        await click('[aria-label=自动检查更新]');assert.equal(settings.autoCheckUpdates,false);
        const disabledChecks=automaticChecks;
        await tab('首页');await click('.bw-update-badge');
        assert.equal(automaticChecks,disabledChecks);
        Object.assign(update,{version:'1.2.0',size:170376230,
          notes:require('./github-release.cjs').releaseBody(require('../docs/versions/v1.2.0.json')).replaceAll('**','')});
        await click('.bw-update-actions [aria-label=重新检查]');
        await ready('document.body.innerText.includes("新版本 v1.2.0") && !!document.querySelector("[aria-label=下载更新]")');
        assert.equal(await js('!!document.querySelector("[aria-label=安装更新]")'),false);
        await click('[aria-label=自动检查更新]');assert.equal(settings.autoCheckUpdates,true);
        await checkUpdateLayout();
        await capture('about-newer-release');
        await press('更新详情');
        await ready('document.querySelector(".bw-update-notes")?.textContent.includes("扫码同步")');
        publishUpdate(page,{phase:'current'});
        await ready('!document.querySelector(".bw-update-dialog")');
        publishUpdate(page,{...update,phase:'available'});
        await ready('document.body.innerText.includes("新版本 v1.2.0")');
        assert.equal(await js('!!document.querySelector(".bw-update-dialog")'),false,'Do not reopen a dismissed update');
        publishUpdate(page,{phase:'current'});
        await ready('document.body.innerText.includes("已是最新版本") && !document.querySelector(".bw-update-badge")');
      }
      if (g.tab === 'routing') {
        await glide('网站处理方式',2);
        await ready('!!document.querySelector("[aria-label=指定出口节点]")');
        await glide('网站处理方式',0);
      }
      if (g.tab === 'speedtest') {
        assert.equal(await js('document.querySelector(\'[aria-label="测速类型"] [aria-pressed=true]\').textContent'), 'HTTP 延迟');
        await glide('测速类型',0);
        await glide('测速类型',1);
      }
      if (g.tab === 'logs') {
        const gap=await js(`(()=>{
          const main=document.querySelector('main'), panel=main.querySelector('.bw-log-panel');
          return main.getBoundingClientRect().bottom-parseFloat(getComputedStyle(main).paddingBottom)-panel.getBoundingClientRect().bottom;
        })()`);
        assert.ok(Math.abs(gap)<2 && g.scroll<2,'Log panel should use available height, gap '+gap);
        await glide('记录类型');
      }
      if (g.tab === 'dns') {
        await glide('解析模式');
        assert.equal(values['dns:get'].mode,'fakeip');
        await click('[aria-label="国内域名使用直连 DNS"]');await applyPreview();
        assert.equal(values['dns:get'].enableDnsRouting,false);
        await fill('[aria-label="直连 DNS"]','udp://1.1.1.1:0');
        await js('document.querySelector(\'[aria-label="直连 DNS"]\').dispatchEvent(new FocusEvent("focusout",{bubbles:true}))');
        await ready('!!document.querySelector(".bw-dns [role=alert]")');
        assert.equal(values['dns:get'].directDns,'192.0.2.1');
        await fill('[aria-label="直连 DNS"]','local');
        await js('document.querySelector(\'[aria-label="直连 DNS"]\').dispatchEvent(new FocusEvent("focusout",{bubbles:true}))');
        await applyPreview();
        await ready('!document.querySelector(".bw-dns [role=alert]")');
        assert.equal(values['dns:get'].directDns,'local');
        await fill('[aria-label=映射域名]','intranet.example');
        await fill('[aria-label="映射 IP"]','192.0.2.111');
        await click('.bw-dns .bw-dns-form .bw-primary');await applyPreview();
        assert.equal(values['dns:get'].hosts[0].domain,'intranet.example');
        await fill('[aria-label=映射域名]','*.ExAmPlE.');
        await fill('[aria-label="映射 IP"]','192.0.2.112');
        await click('.bw-dns .bw-dns-form .bw-primary');await applyPreview();
        assert.equal(values['dns:get'].hosts[0].domain,'*.example');
        await fill('[aria-label=测试域名]','intranet.example');
        assert.match(await js('document.querySelector(".bw-dns-match").innerText'), /192\.0\.2\.111/);
        await fill('[aria-label=测试域名]','test.dev.example');
        assert.match(await js('document.querySelector(".bw-dns-match").innerText'), /\*\.example.+192\.0\.2\.112/);
        await capture('dns-mapped');
        await click('.bw-host [role=switch]');await applyPreview();
        assert.equal(await js('!!document.querySelector(".bw-dns-match")'), false);
        await click('.bw-host .bw-rule-button');await applyPreview();
        await click('.bw-host [role=switch]');await applyPreview();
        assert.equal(values['dns:get'].hosts[0].enabled,false);
        await click('.bw-host .bw-rule-button');await applyPreview();
        assert.equal(values['dns:get'].hosts.length,0);
      }
      if (g.tab === 'app-routing') {
        const movement = await js(`new Promise(resolve=>{
          const group=document.querySelector(".bw-app-policy .bw-policy"), frames=[];
          const start=performance.now();
          let approved=false;
          const frame=()=>{
            const dialog=document.querySelector('.bw-care-dialog[aria-label=分流预览] footer .bw-primary');
            if(dialog&&!approved){approved=true;dialog.click();}
            const style=getComputedStyle(group,"::before");
            frames.push([parseFloat(style.left),parseFloat(style.width)]);
            if (frames.length===1) group.children[1].click();
            if (performance.now()-start<550) requestAnimationFrame(frame); else resolve(frames);
          }; frame();
        })`);
        const [origin, width] = movement[0];
        const [target] = movement.at(-1);
        assert.ok(target>origin+40 && movement.some(([x,w])=>x>origin && x<target && w>width+2),
          'The policy pill did not glide and stretch: '+JSON.stringify(movement));
        assert.ok(Math.abs(width-movement.at(-1)[1])<1);
        console.log('PASS application policy slide', movement.length, 'frames');
        assert.equal(values['routing:getAppRules'][0].action,'direct');
        await press('添加应用');
        await ready('!!document.querySelector(".bw-choose-list button")');
        await wait(180); await capture('app-chooser');
        await press('选择文件');
        await ready('document.querySelector(".bw-choose-list button")?.innerText.includes("client.exe")');
        await click('.bw-choose-list button');await applyPreview();await wait(250);
        assert.equal(values['routing:getAppRules'].at(-1).exePath,'client.exe');
        await click('.bw-app-policy:last-child .bw-app-delete');await applyPreview();
        assert.equal(values['routing:getAppRules'].length,3);
      }
      if (g.tab==='tun') {
        await click('[aria-label=协议栈]');
        await ready('!!document.querySelector(".bw-select-list[data-open=true]")');
        await capture('tun-select');
        await js('document.querySelector(".bw-select").dispatchEvent(new KeyboardEvent("keydown",{key:"End",bubbles:true}))');
        await wait(60);
        await js('document.querySelector(".bw-select").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');
        await wait(200);
        assert.equal(settings.tunStack,'mixed');
        assert.ok(await js('!document.querySelector(".bw-select-list")'));
      }
      if (g.tab === 'settings') {
        assert.ok(!await js('document.querySelector("main").innerText.includes("保存设置")'));
        await click('[role=switch][aria-label=启动时最小化]'); assert.equal(settings.startMinimized, true);
        const h=await js('document.querySelector(".bw-pref-row").getBoundingClientRect().height');
        assert.ok(h<68, 'Setting row is too tall');
      }
      if (g.tab === 'system-proxy') {
        await fill('[aria-label=本地监听端口]', '65536');
        await js('document.querySelector("[aria-label=本地监听端口]").dispatchEvent(new FocusEvent("focusout",{bubbles:true}))');
        await ready('!!document.querySelector(".bw-pref-field [role=alert]")');
        assert.equal(settings.mixedPort,2080);
        await fill('[aria-label=本地监听端口]', '3080');
        await js('document.querySelector("[aria-label=本地监听端口]").dispatchEvent(new FocusEvent("focusout",{bubbles:true}))');
        await wait(100);assert.equal(settings.mixedPort,3080);
      }
      console.log('Layout',g.tab,g.scroll);
    }
    for (const [w,h] of [[1440,900],[980,680],[1200,780]]) {
      win.setContentSize(w,h);
      await ready('innerWidth==='+w+'&&innerHeight==='+h);
      await wait(310);
      const { over,scroll }=await geometry();
      assert.equal(over,0);
      assert.ok(scroll<2, 'Preset gallery should fit at '+w+'×'+h);
      const tiles=await js(`[...document.querySelectorAll('.bw-presets [data-preset]')].map(tile=>{
        const face=tile.querySelector('.bw-power-face');
        const art=tile.querySelector('.bw-listener img')?.getBoundingClientRect();
        const box=tile.querySelector('.bw-preview-thumb').getBoundingClientRect();
        const icon=face.getBoundingClientRect(),x=icon.x+icon.width/2,y=icon.y+icon.height/2;
        return {
          id:tile.dataset.preset, symbol:face.dataset.symbol,
          visible:icon.width>8 && x>box.left && x<box.right && y>box.top && y<box.bottom,
          drift:art?Math.hypot(x-art.x-art.width*765/1254,y-art.y-art.height*471/1254):null,
        };
      })`);
      assert.equal(tiles.length,12);
      for(const tile of tiles) {
        assert.ok(tile.symbol===tile.id && tile.visible,'Missing or mismatched connection symbol '+JSON.stringify(tile));
        if(tile.id==='letter')assert.ok(tile.drift!==null && tile.drift<1,'Earpiece alignment '+JSON.stringify(tile));
      }
      assert.equal(await js(`[...document.querySelectorAll('.bw-swatch-name')].filter(label=>
        label.scrollWidth>label.clientWidth+1 || label.getBoundingClientRect().bottom>innerHeight).length`),0);
    }
    // A theme may change the artwork, never the reading order or the
    // location of the primary controls on the dashboard.
    const sameLayout = () => js(`(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const proxy = box('.bw-gateway'), vpn = box('.bw-vpn-summary');
      const chart = box('.bw-traffic'), apps = box('.bw-leaders');
      const marker = document.querySelector('.bw-nav-marker');
      const artwork = document.querySelector('.bw-rail-art');
      const rail = box('.bw-sidebar'), brand = box('.bw-brand h1'), mark = box('.bw-brand-mark');
      const flat = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)').matches;
      return {
        brand: mark.left >= rail.left && brand.left >= mark.right + 6 && brand.right <= rail.right - 6,
        artwork: document.documentElement.dataset.scene === 'minimal' ? !artwork :
          !!artwork && artwork.querySelectorAll('svg:not(:empty)').length === 2 &&
          Math.abs(artwork.getBoundingClientRect().right - rail.right) <= 1 &&
          getComputedStyle(artwork).pointerEvents === 'none',
        top: proxy.right < vpn.left && proxy.y === vpn.y,
        bottom: chart.y > proxy.bottom && chart.x === proxy.x && apps.x === vpn.x && apps.y === chart.y,
        switches: box('.bw-gateway-tools').y >= box('.bw-gateway-main').bottom - 1,
        aperture: getComputedStyle(marker).backdropFilter === 'none' &&
          getComputedStyle(marker).backgroundImage === 'none' &&
          (flat || document.querySelector('.bw-wallpaper').dataset.wall === 'minimal' ||
            getComputedStyle(marker).backgroundColor === 'rgba(0, 0, 0, 0)'),
      };
    })()`);
    const targetBox=()=>js(`(()=>{
      const b=document.querySelector('.bw-power'),r=b.getBoundingClientRect();
      const icon=b.querySelector('.bw-emblem > svg');
      const middle=new DOMPoint(16,16).matrixTransform(icon.getScreenCTM());
      return [r.x+r.width/2,r.y+r.height/2,r.width,r.height,middle.x,middle.y];
    })()`);
    const targetBySize=new Map();
    const checkTarget=async label=>{
      const size=win.getContentSize().join('x');
      const box=await targetBox();
      const [x,y,width,height,ix,iy]=box;
      assert.ok(Math.hypot(x-ix,y-iy)<.5 && Math.min(width,height)>=44,
        label+' misaligned or too small at '+size+' '+JSON.stringify(box));
      const reference=targetBySize.get(size)??box;
      targetBySize.set(size,reference);
      assert.ok(box.every((v,i)=>Math.abs(v-reference[i])<.5),
        label+' moved the button at '+size+' '+JSON.stringify({expected:reference,actual:box}));
    };
    const checkReceiver=async()=>{
      await ready('document.querySelector(".bw-listener img")?.naturalWidth>0');
      const dial=await js(`(()=>{
        const button=document.querySelector('.bw-control-layer[data-headset] .bw-control-point .bw-power');
        const art=document.querySelector('.bw-listener img').getBoundingClientRect();
        const ring=button.querySelector('.bw-power-face').getBoundingClientRect();
        const x=art.x+art.width*765/1254, y=art.y+art.height*471/1254;
        return {
          drift:Math.hypot(x-ring.x-ring.width/2,y-ring.y-ring.height/2),
          size:button.getBoundingClientRect().width,hit:document.elementFromPoint(x,y)?.closest('button')===button,
          name:button.getAttribute('aria-label'),text:button.textContent.trim(),hint:button.title,
        };
      })()`);
      assert.ok(dial.drift<1 && dial.size>=44 && dial.hit,JSON.stringify(dial));
      assert.equal(dial.name,'断开代理');
      assert.equal(dial.hint,dial.name);
      assert.equal(dial.text,'');
    };
    for (const scene of catalog) {
      await click('[data-preset='+scene.id+']');
      await ready('document.querySelector(".bw-preview .bw-scene").dataset.art==='+JSON.stringify(scene.id));
      await wait(210);
      await capture('theme-'+scene.id);
      assert.equal(settings.appearance.scene,scene.id);
      await tab('首页'); await capture('home-'+scene.id);
      assert.equal(await js('document.documentElement.dataset.scene'),scene.id);
      assert.deepEqual(await sameLayout(),{brand:true,artwork:true,top:true,bottom:true,switches:true,aperture:true},scene.id+' navigation and dashboard');
      await checkMenuPreview(scene.id);
      assert.equal(await js('document.querySelector(".bw-power-face").dataset.symbol'),scene.id);
      assert.equal(await js('document.querySelector(".bw-power-face").dataset.shell'),scene.id);
      await checkTarget(scene.id);
      const action=await js(`(()=>{
        const button=document.querySelector('.bw-power');
        const {x,y,width,height}=button.getBoundingClientRect();
        return {
          hit:document.elementFromPoint(x+width/2,y+height/2)?.closest('button')===button,
          accessible:Math.min(width,height)>=44 && button.getAttribute('aria-label')==='断开代理' &&
            button.title==='断开代理' && !button.textContent.trim(),
          rim:button.querySelector('.bw-emblem-rim')?.getAttribute('d')??null,
        };
      })()`);
      assert.deepEqual(action,{hit:true,accessible:true,rim:scene.id==='minimal'?scene.button.frame:null},scene.id);
      if(scene.id==='letter')await checkReceiver();
      // An extra line in the node summary used to introduce a scrollbar,
      // changing both axes of the control only in the compact layout.
      win.setContentSize(960,660);await ready('innerWidth===960 && innerHeight===660');await wait(220);
      await checkTarget(scene.id);
      if(scene.id==='letter')await checkReceiver();
      assert.ok(await js('(()=>{const m=document.querySelector("main");return m.scrollHeight<=m.clientHeight+1;})()'),
        scene.id+' unexpected compact dashboard scrollbar');
      win.setContentSize(1200,780);await ready('innerWidth===1200 && innerHeight===780');await wait(220);
      assert.equal(await js('document.documentElement.dataset.effect'),scene.id);
      assert.equal(await js('!!document.querySelector(".bw-gateway canvas")'),scene.id!=='minimal');
      if (scene.id !== 'minimal') {
        const activeFrame=await sample();
        await wait(220);
        assert.notEqual(activeFrame === await sample(),true,scene.id+' illustration should animate');
      }
      if (scene.id === 'vinyl') {
        const mode=async (state,phase)=>{
          page.send('core:stateChange',state);
          await ready('document.querySelector(".bw-power").dataset.state==='+JSON.stringify(phase));
        };
        await mode('stopping','pending');
        await checkTarget('stopping');
        // Use the end event so we don't have to sample a particular frame.
        await js(`(()=>{
          const trace = document.querySelector('.bw-power .bw-rest-trace');
          trace.addEventListener('transitionend', event => {
            if (event.propertyName === 'stroke-dashoffset') trace.dataset.swept = 'true';
          }, { once: true });
        })()`);
        await wait(270);await mode('stopped','offline');
        await wait(2500);
        await checkTarget('stopped');
        const idleGlow=()=>js(`document.querySelector('.bw-power .bw-symbol-ink')
          .getAnimations().some(a=>a.animationName==='bw-standby-light' && a.playState==='running')`);
        assert.ok(await js('!!document.querySelector(".bw-power .bw-rest-trace[data-swept]")'),
          'Disconnect completion must finish the icon highlight');
        assert.ok(await idleGlow(), 'The disconnected icon should retain its gentle idle light');
        // The exposed sleeve and grooves still catch light after the motor
        // stops. Compare only the label and the cartridge, not the backdrop.
        const mechanism=()=>js(`(()=>{
          const canvas=document.querySelector('.bw-gateway canvas');
          const {width:w,height:h}=canvas,unit=Math.min(w/642,h/236);
          const pivot=w-Math.min(w*.15,h*.44);
          const strip=document.createElement('canvas');strip.width=64;strip.height=44;
          const g=strip.getContext('2d');
          const patch=(x,y,r,left)=>{
            g.drawImage(canvas,Math.round(pivot+(x-r)*unit),Math.round(h/2+(y-r)*unit),
              Math.round(2*r*unit),Math.round(2*r*unit),left,0,2*r,2*r);
          };
          patch(-174,0,22,0);
          patch(-62,83,10,44);
          return strip.toDataURL();
        })()`);
        const stopped=await sample(),parked=await mechanism();
        await wait(430);
        assert.ok(stopped!==await sample(),'The deck lighting should continue at rest');
        assert.ok(parked===await mechanism(),'The label and stylus must be still at rest');
        await mode('starting','pending');
        await wait(460);
        await checkTarget('connecting');
        assert.equal(await idleGlow(),false,'Connecting must stop the idle icon light');
        assert.ok(parked!==await mechanism(),'A stopped record should resume on reconnect');
        await mode('running','online');
        await wait(1650);
        await checkTarget('playing');
        const playing=await mechanism();
        await js(`document.querySelector('.bw-power').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}))`);
        await wait(125);
        await checkTarget('hover');
        await js(`document.querySelector('.bw-power').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerType:'mouse',relatedTarget:document.body}))`);
        await wait(335);
        assert.ok(playing!==await mechanism(),'The record should keep turning after the arm settles');
        console.log('PASS vinyl coast, parked stylus, ambient reflections, restart and continuous rotation');
      }
      if (scene.id === 'matrix') {
        await tab('主题'); await press('浅色'); await tab('首页');
        assert.equal(await js('document.documentElement.classList.contains("dark")'),false);
        await capture('home-matrix-light');
        await tab('主题'); await click('[aria-label="减少动态效果"]'); await tab('首页');
        const idle=await sample();
        await wait(220);
        assert.equal(idle === await sample(),true,'Matrix must respect reduced motion');
        await tab('主题'); await click('[aria-label="减少动态效果"]');
      } else await tab('主题');
    }
    await click('[data-preset="letter"]');await press('连接按钮');
    const dialStyle=()=>js(`(()=>{
      const face=document.querySelector('.bw-preview .bw-control-layer[data-headset] .bw-control-point .bw-power-face');
      return [face.dataset.shell,
        getComputedStyle(face).getPropertyValue('--ring'),face.getBoundingClientRect().width];
    })()`);
    console.log('PASS fixed action and glyph centre across connection states and all themes');
    const expected=await dialStyle();
    const stillIcons=await js(`[...document.querySelectorAll(".bw-symbol-list [data-design]")].filter(button=>{
      button.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
      const animated=[...button.querySelectorAll('.bw-symbol-main,.bw-symbol-detail')].some(stroke=>
        stroke.getAnimations().some(a=>a.effect.getKeyframes().some(k=>'d' in k||'transform' in k||'strokeDashoffset' in k)));
      button.dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerType:'mouse',relatedTarget:document.body}));
      return !animated;
    }).map(button=>button.dataset.design)`);
    assert.deepEqual(stillIcons,[], 'All glyphs must move on hover');
    for(const symbol of catalog){
      await click('[data-design='+symbol.id+']');
      assert.equal(await js('document.querySelector(".bw-preview .bw-control-layer[data-headset] .bw-control-point .bw-power-face").dataset.symbol'),symbol.id);
      for (const selector of ['.bw-preview .bw-control-layer[data-headset] .bw-control-point', '[data-design='+symbol.id+']']) {
        const target='document.querySelector('+JSON.stringify(selector)+')';
        assert.equal(await js(target+'.querySelector(".bw-symbol-main").getAttribute("d")'),symbol.button.icon);
        assert.ok(await js('!'+target+'.querySelector(".bw-emblem-plate,.bw-emblem-rim,.bw-power-check,.bw-satellite")'));
      }
      assert.deepEqual(await dialStyle(),expected);
    }
    await capture('listener-symbols');
    await tab('首页');await checkReceiver();await tab('主题');
    console.log('PASS original theme shapes and 12 unframed earpiece symbols, LED color and hit target');
    await click('[data-preset="orbit"]');
    await press('保存为我的主题');
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'主题名称');
    assert.equal(settings.appearance.scene,'orbit');
    assert.equal(settings.appearance.saved.length,0);
    await fill('[aria-label="主题名称"]','办公');
    await press('保存');
    assert.equal(settings.appearance.saved[0].name,'办公');
    await press('保存为我的主题');
    await click('[aria-label=取消保存]');
    assert.equal(settings.appearance.saved.length,1);
    console.log('PASS dashboard consistency, transparent moving selection and custom theme creation');
    const toggleMotionInPlace = () => js(`new Promise(resolve => {
      const view = document.querySelector('.bw-theme-page'), main = document.querySelector('main');
      const basic = document.querySelector('.bw-basic-look');
      const panel = document.querySelector('.bw-content'), scene = view.querySelector('.bw-preview .bw-scene');
      const canvas = scene.querySelector('canvas');
      const origin = main.scrollTop;
      document.querySelector('[aria-label="减少动态效果"]').click();
      let still = true;
      const start = performance.now();
      function check(now) {
        still &&= main === document.querySelector('main') && main.scrollTop === origin &&
          view === document.querySelector('.bw-theme-page') && scene.querySelector('canvas') === canvas &&
          [panel, view, basic, scene].every(el => parseFloat(getComputedStyle(el).opacity) > .99 &&
            !el.getAnimations().some(a => a.animationName === 'bw-page-in' ||
            a.transitionProperty === 'translate' || a.transitionProperty === 'opacity'));
        if (now - start < 360) requestAnimationFrame(check); else resolve(still);
      }
      requestAnimationFrame(check);
    })`);
    await wait(300);
    assert.ok(await toggleMotionInPlace(), 'Disabling motion should not remount or animate settings');
    assert.ok((await exerciseIcons()).every(i=>!i.moving), 'Motion reduction must cover all icons');
    await tab('首页');
    const fixed=await sample(); await wait(270);
    assert.ok((await sample()) === fixed,'Reduced motion still running');
    await tab('主题');
    assert.ok(await toggleMotionInPlace(), 'Re-enabling motion should not replay page or background entrances');
    await click('.bw-presets button:first-child');
    assert.deepEqual(await js('[...document.querySelectorAll("[data-preset]")].map(b=>b.dataset.preset)'),
      catalog.map(s=>s.id));
    for (const style of ['duo','soft','square','line']) {
      await click('.bw-icon-samples button[data-icons='+style+']');
      assert.equal(settings.appearance.details.iconStyle,style);
      assert.equal(await js('document.documentElement.dataset.icons'),style);
    }
    // Each sample reflects its actual treatment even when the root has
    // a different one. Changing frame size must not hide the last row.
    const samples=await js(`[...document.querySelectorAll('.bw-icon-samples button')].map(button=>{
      const shape=getComputedStyle(button.querySelector('.lucide-server rect'));
      return [shape.strokeWidth,shape.strokeLinejoin,shape.fill,
        getComputedStyle(button.querySelector('.lucide-server rect:nth-child(2)')).stroke].join(' ');
    })`);
    assert.equal(new Set(samples).size,4);
    await click('.bw-icon-choices .bw-link');
    assert.equal(settings.appearance.details.iconStyle,undefined);
    console.log('PASS theme catalog, icon styles, gallery resizing, custom save and reduced motion');
    await click('[data-preset="minimal"]');
    await tab('主题');
    await press('连接按钮');
    await wait(250);
    for (const symbol of catalog) {
      const selector='[data-design='+symbol.id+'] .bw-emblem-rim';
      assert.equal(await js('document.querySelector('+JSON.stringify(selector)+').getAttribute("d")'),symbol.button.frame);
    }
    await click('[data-preset="matrix"]');
    await press('连接按钮');
    await wait(240);
    await capture('connection-studio');
    await click('[aria-label="预览未连接"]');
    assert.equal(await js('document.querySelector(".bw-preview .bw-power-face").dataset.phase'),'offline');
    await click('[aria-label="预览连接中"]');
    assert.equal(await js('document.querySelector(".bw-preview .bw-power-face").dataset.phase'),'pending');
    await click('[aria-label="预览已连接"]');
    await click('[data-design=abyss]');
    assert.equal(settings.appearance.details.emblem,'abyss');
    await press('跟随界面');
    assert.equal(settings.appearance.details?.emblem,undefined);
    assert.equal(await js('document.querySelector(".bw-preview .bw-power-face").dataset.symbol'),'matrix');
    assert.equal(await js('document.querySelectorAll(".bw-symbol-list [aria-pressed=true]").length'),1);
    await click('[data-design=abyss]');
    await fill('[aria-label="已连接颜色"]','#ccb245');
    await js('document.querySelector(\'[aria-label="已连接颜色"]\').dispatchEvent(new Event("change",{bubbles:true}))');
    await wait(200);
    assert.equal(settings.appearance.details.buttons.online,'#ccb245');
    await click('[aria-label="按钮动效"]');
    assert.equal(settings.appearance.details.pulse,false);
    await tab('首页');
    assert.equal(await js('document.querySelector(".bw-power-face").dataset.symbol'),'abyss');
    assert.equal(await js('document.querySelector(".bw-power-face").dataset.shell'),'matrix');
    assert.equal(await js('document.querySelector(".bw-power-face").dataset.animated'),'false');
    await tab('主题');await press('恢复预设');
    assert.equal(settings.appearance.details,undefined);
    console.log('PASS independent emblem, isolated state previews, button color and motion');
    await tab('主题');
    await press('样式细节');
    await require('./desktop-appearance-smoke.cjs')({js, ready, click, press, fill, tab, page, lastTraffic});
    await click('[aria-label="图标动效"]');
    await click('.bw-select-list [role=option]:last-child');
    await wait(295);
    assert.equal(settings.appearance.details.effect,'none');
    assert.equal(await js('document.documentElement.dataset.effect'),'none');
    assert.ok((await exerciseIcons()).every(i=>!i.moving), 'Static icons should override the theme');
    await click('[aria-label="界面风格"]');
    const optionIndex=catalog.findIndex(s=>s.id==='paper')+2;
    await click('.bw-select-list [role=option]:nth-child('+optionIndex+')');
    await wait(260);
    assert.equal(settings.appearance.details.skin,'paper');
    for (const [key,n] of [['卡片圆角',16],['边框粗细',2],['卡片阴影',50],['动效速度',125]]){
      await fill('[aria-label="'+key+'"]', String(n));
      await js('document.querySelector(\'[aria-label="'+key+'"]\').dispatchEvent(new Event("pointerup",{bubbles:true}))');
      await wait(115);
    }
    await fill('[aria-label="边框颜色"]','#3c6699');
    await js('document.querySelector(\'[aria-label="边框颜色"]\').dispatchEvent(new Event("change",{bubbles:true}))');
    await wait(200);
    await capture('custom-style');
    assert.equal(settings.appearance.details.radius,16);
    assert.equal(settings.appearance.details.thickness,2);
    assert.equal(settings.appearance.details.speed,125);
    assert.equal(settings.appearance.details.dark.border, '#3c6699');
    await press('保存为我的主题');await fill('[aria-label="主题名称"]','极光实验室');await press('保存');
    await click('.bw-presets button:first-child');
    assert.equal(settings.appearance.details,undefined);
    await press('极光实验室');await wait(260);
    assert.equal(settings.appearance.details.thickness,2);
    assert.equal(settings.appearance.details.dark.border,'#3c6699');
    await tab('首页');
    assert.equal(await js('getComputedStyle(document.querySelector(".bw-gateway")).borderTopWidth'),'2px');
    await capture('customized');
    await tab('主题');await click('[data-preset=paper]');await press('样式细节');
    await press('恢复预设');
    assert.equal(settings.appearance.details,undefined);
    console.log('PASS customized theme, color, border, geometry, motion, saved scene and reset');
    await click('[data-preset="alpine"]');
    await tab('首页');
    await js('window.menuTrack=[]; window.measureMarker=()=>{const n=document.querySelector(".bw-nav-marker").getBoundingClientRect(),sky=document.querySelector(".bw-wallpaper");window.menuTrack.push([n.y,n.width,n.height,sky.getBoundingClientRect().y]);if(window.menuTrack.length<36) requestAnimationFrame(window.measureMarker)};window.measureMarker();void 0');
    await press('日志');
    assert.deepEqual(await js('[...document.querySelectorAll("svg[data-bw-motion]")].map(s=>s.closest("button").dataset.nav)'),
      ['logs'], 'Only the selected navigation icon should move on a page change');
    await wait(120);await press('网站分流');await press('设置');
    // The settings gear alone runs for 730 * 1.12 ms from the first
    // compositor frame. Observe the real animations even on busy builders.
    const gear=await js(`(async()=>{
      const icons=[...document.querySelectorAll('svg[data-bw-motion]')];
      const effects=icons.flatMap(icon=>icon.getAnimations({subtree:true}));
      const duration=Math.max(0,...effects.map(a=>a.effect.getComputedTiming().endTime));
      const start=performance.now();
      let timeout;
      try {
        await Promise.race([
          Promise.allSettled(effects.map(a=>a.finished)),
          new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Settings icon did not settle')),2000)})
        ]);
      } finally { clearTimeout(timeout); }
      return {nav:icons.map(icon=>icon.closest('[data-nav]')?.dataset.nav),duration,elapsed:performance.now()-start};
    })()`);
    assert.deepEqual(gear.nav, ['settings'], 'The previous page icon must stop on retargeting');
    assert.ok(gear.duration>0 && gear.duration<1100, 'Settings icon must have a short, finite transition');
    assert.equal(await js('document.querySelectorAll("[data-bw-motion]").length'),0);
    console.log('PASS settings icon settled', Math.round(gear.duration), 'ms, observed tail', Math.round(gear.elapsed), 'ms');
    const report=await geometry();
    assert.equal(report.tab,'settings');
    assert.ok(Math.abs(report.y-report.ty)<1);
    const track = await js('window.menuTrack');
    assert.ok(track.length>1 && track.some(([y])=>y>track[0][0]+10 && y<report.ty-10),'No intermediate frames across sections');
    assert.ok(track.every(([,w,h])=>Math.abs(w-report.tw)<1 && Math.abs(h-track[0][2])<1), 'Marker resized while crossing a section title');
    assert.ok(track.every(t=>Math.abs(t[3]-track[0][3])<1.5), 'Workspace backdrop moved with the selection');
    console.log('PASS stationary panorama, full-width marker, cross-group and rapid re-targeting');
    await tab('日志');
    await press('HTTP 收发');
    await ready('!!document.querySelector(".bw-http-raw")');
    assert.equal(await js('document.querySelector(".bw-http-raw pre").textContent'),exchange.responseBody);
    await capture('http');
    await press('请求');
    assert.ok(await js('document.querySelector(".bw-http-raw").innerText.includes("X-Request-Id: demo-request")'));
    await press('响应头');
    assert.ok(await js('document.querySelector(".bw-http-raw").innerText.includes("502 Bad Gateway")'));
    await click('.bw-http [aria-label="关闭"]');await wait(280);
    await tab('备份');await press('手动粘贴');
    const link='https://import.example.org/config';
    await fill('[aria-label="待导入内容"]',link);await click('.bw-import-text button');
    assert.ok(calls.includes(link));
    await tab('订阅');await press('添加订阅');
    const sub='https://new.example.org/feed';
    await fill('.bw-sub-edit [type=url]',sub);
    await press('保存并获取节点');assert.ok(calls.includes(sub));
    await ready('!document.querySelector(".bw-sub-edit")');
    await tab('首页');await click('button.bw-select-outlet');
    await click('.bw-outlet-list button:nth-child(3)');
    await ready('document.querySelector(".bw-select-outlet").innerText.includes("新加坡")');
    await press('切回');
    await ready('document.querySelector(".bw-select-outlet").innerText.includes("东京")');
    console.log('PASS precise menu landing, raw HTTP, quick import, subscriptions and switch undo');
    win.setContentSize(960,660); await wait(250);
    for (const label of ['首页','网站分流','测速','节点','VPN 接入','主题','设置','应用分流','日志','订阅','备份','DNS','连接诊断','流量路径']) {
      const g=await tab(label);await capture(g.tab+'-compact');await checkFields(label+' (compact)');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS desktop navigation and compact layouts');
    await require('./desktop-interactions.cjs')({ipcMain, page, js, ready, click, press, tab, fill, vpn:snapshot});

    // Exercise actual serialized settings with a cold window and no renderer
    // storage. All data is confined to this smoke run's temporary directory.
    const {ThemeIcon,windowPalette}=require('../dist/main/tray/ThemeIcon');
    const icons=new ThemeIcon();
    const bitmaps=[];
    const trays=[];
    for (const scene of catalog) {
      const p=windowPalette({theme:scene.mode,appearance:{scene:scene.id}},false);
      const resting=new Map();
      const apply=(windowImage,trayImage)=>{
        assert.equal(windowImage.getSize().height,64);
        assert.equal(trayImage.getSize().width,16);
        for(const scale of [1,1.25,1.5,1.75,2,2.5,3,4]){
          assert.ok(trayImage.getScaleFactors().includes(scale));
          const size=16*scale;
          const data=trayImage.toBitmap({scaleFactor:scale});
          assert.equal(data.length,size*size*4);
          let coverage=0;
          for(let i=3;i<data.length;i+=4)coverage+=data[i]/255;
          assert.ok(coverage>size*size*.46,'Logo has too much empty padding');
          const off=resting.get(size);
          if (!off) resting.set(size,data);
          else {
            // Ignore the whole status-light corner. A change in hue or
            // only that light must not pass the silhouette check.
            let shape=0;
            for(let y=0;y<size;y++) for(let x=0;x<size*.65;x++){
              const alpha=(y*size+x)*4+3;
              shape+=Math.abs(data[alpha]-off[alpha])/255;
            }
            assert.ok(shape>size*size*.06,'Tray wing silhouette at '+size+'px');
          }
        }
        assert.equal(windowImage.toBitmap()[3],0);
        bitmaps.push(windowImage.toBitmap());trays.push(trayImage.toBitmap());
      };
      icons.update(p.icon,false,apply);
      icons.update(p.icon,true,apply);
      icons.update(p.icon,true,()=>assert.fail('identical tray should not be refreshed'));
      assert.ok(!trays.at(-1).equals(trays.at(-2)));
      assert.ok(bitmaps.at(-1).equals(bitmaps.at(-2)),'The window icon must stay in colour when disconnected');
    }
    assert.ok(!bitmaps[0].equals(bitmaps[2]));
    console.log('PASS native window and tray icons, transparent corners and distinct connection states');
    const {Database}=require('../dist/main/db/Database');
    const dir=path.join(app.getPath('userData'),'theme-fixture');
    let db=Database.getInstance(dir);
    ipcMain.removeHandler('settings:get');
    ipcMain.removeHandler('settings:save');
    ipcMain.handle('settings:get',()=>db.getSettings());
    ipcMain.handle('settings:save',(_,patch)=>{db.saveSettings(patch);return true;});
    const fresh=async partition=>{
      const testWindow=new BrowserWindow({show:false,width:1200,height:780,useContentSize:true,
        webPreferences:{partition,preload:path.join(root,'dist/preload/index.js'),sandbox:true,
          nodeIntegration:false,contextIsolation:true,offscreen:true,backgroundThrottling:false}});
      const p=testWindow.webContents;
      p.session.webRequest.onBeforeRequest((d,cb)=>cb({cancel:! /^(file:|data:|blob:)/.test(d.url)}));
      p.on('console-message',e=>{if(e.level==='error'||e.level===3)errors.push(e.message);});
      const exec=code=>p.executeJavaScript(code);
      const until=async code=>{
        for(let i=0;i<120;i++){if(await exec(code))return;await wait(50);}
        throw Error('Cold-start condition failed '+code);
      };
      const choose=async s=>{
        const ref='document.querySelector('+JSON.stringify(s)+')';
        await until('!!'+ref);await exec(ref+'.click()');await wait(150);
      };
      await testWindow.loadFile(path.join(root,'dist/renderer/index.html'));
      await until('document.body.innerText.includes("东京 · 01")');
      return {exec,until,choose,close:()=>testWindow.destroy()};
    };
    assert.equal(db.getSettings().appearance.scene,'letter');
    assert.equal(db.getSettings().theme,'system');
    const first=await fresh('cold-start');
    await first.until('document.querySelector(".bw-control-layer[data-headset] .bw-control-point .bw-power-face")?.dataset.symbol==="letter"');
    assert.equal(await first.exec('document.documentElement.dataset.scene'),'letter');
    assert.equal(await first.exec('document.querySelector(".bw-control-layer[data-headset] .bw-control-point .bw-power").innerText.trim()'),'');
    assert.equal(await first.exec('!!document.querySelector(".bw-control-layer[data-headset] .bw-control-point .bw-emblem-plate")'),false);
    await first.choose('[data-nav=settings]');
    await first.choose('[data-target=appearance]');
    await first.until('document.querySelector(".bw-presets button:first-child")?.dataset.preset==="letter"');
    assert.equal(await first.exec('document.querySelector(".bw-presets button:last-child").dataset.preset'),'minimal');
    await first.choose('[data-preset=warp]');
    await first.choose('.bw-custom-head .bw-segment button:nth-child(3)');
    await first.choose('[data-design=orbit]');
    await first.choose('[aria-label="按钮动效"]');
    await first.until('window.electronAPI.settings.get().then(s=>s.appearance.details?.pulse===false)');
    first.close();
    Database.resetInstance(); db=Database.getInstance(dir);
    const second=await fresh('cold-restart');
    await second.until('document.documentElement.dataset.scene==="warp" && document.querySelector(".bw-power-face")?.dataset.symbol==="orbit"');
    assert.equal(await second.exec('document.documentElement.classList.contains("dark")'),true);
    assert.equal(await second.exec('document.querySelector(".bw-power-face").dataset.animated'),'false');
    assert.equal(db.getSettings().appearance.saved.length,0);
    second.close();Database.resetInstance();
    assert.deepEqual(errors,[]);
    console.log('PASS first-run headset, preset order and cold restart with independently persisted skin, button, motion and mode');
    app.exit(0);
  }).catch(err=>{ console.error(err); app.exit(1); });
}
