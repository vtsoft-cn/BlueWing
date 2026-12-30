// Real compiled renderer, preload and offline rule matcher. Test actions never alter the host's network.
const assert = require('node:assert/strict');
const path = require('node:path');
const {setTimeout:wait} = require('node:timers/promises');
const {PolicyHistory} = require('../dist/main/core/PolicyHistory');
const {lookupRules} = require('../dist/main/net/LocalRules');

module.exports=async ({ipcMain,values,page,win,capture,js,tab,ready,press,click,fill,geometry,policy})=>{
  const settings=values['settings:get'],nodes=values['nodes:getAll'];
  const names=Object.fromEntries(nodes.map(n=>[n.id,n.name]));
  const history=new PolicyHistory();
  const handle=(name,fn)=>{ipcMain.removeHandler(name);ipcMain.handle(name,fn);};
  const has=(css,text)=>ready('document.querySelector('+JSON.stringify(css)+')?.innerText.includes('+JSON.stringify(text)+')');
  const shot=async name=>{
    await wait(220);
    const g=await geometry();
    assert.ok(g.over<2,JSON.stringify(g));
    const overflow=await js(`[...document.querySelectorAll('.bw-route-preview,.bw-care-dialog,.bw-restore,.bw-quality,.bw-report,.bw-import-review')]
      .filter(e=>e.scrollWidth>e.clientWidth+1 || e.getBoundingClientRect().right>innerWidth+1 || e.getBoundingClientRect().left<-1)
      .map(e=>[e.className,e.scrollWidth,e.clientWidth])`);
    assert.deepEqual(overflow,[]);
    await capture('public-'+name);
  };
  handle('routing:policy',()=>({live:policy(),saved:policy(),previous:history.read(policy()),hasProxy:true,names}));
  handle('routing:lookup',(_,host)=>lookupRules(path.resolve(__dirname,'../bin/sing-box.exe'),host));
  handle('settings:save',async (_,patch)=>{
    const before=policy();
    await wait(220);
    Object.assign(settings,patch);
    history.remember(before,policy());
    return true;
  });
  handle('routing:undo',(_,id)=>{
    const previous=history.read(policy());
    assert.equal(id,previous.id);
    settings.routingMode=previous.before.mode;
    history.clear();
    page.send('settings:changed',settings);
    return true;
  });

  const pinsKey='bluewing.diagnostics.pinnedOrigins';
  const address='[aria-label="网站或 IP 地址"]';
  const origin='https://work.example.org:8443';
  const saved=()=>js('localStorage.getItem('+JSON.stringify(pinsKey)+')');
  await tab('连接诊断');
  await fill(address,'https://user:password@example.org');
  assert.equal(await js('document.querySelector(".bw-pin-target").disabled'),true);
  for (const host of ['http://intranet.corp','https://127.0.0.1','https://work.example.org:80']) {
    await fill(address,host);
    await press('检查');
    await ready('document.querySelector(".bw-report-columns article:nth-child(2) b").innerText !== "正在匹配"');
    assert.equal(await js('!!document.querySelector(".bw-report-columns article:nth-child(2) button")'),false);
  }
  await fill(address,origin+'/signed/resource?token=sensitive#test');
  assert.equal(await saved(),null);
  await click('.bw-pin-target');
  assert.equal(await saved(),JSON.stringify([origin]));
  await click('.bw-report-presets button:first-child');
  assert.equal(await js('document.querySelector(".bw-report-address input").value'),origin);
  const originalVpn=values['vpn:snapshot'];
  const dual=(state,trafficProtected)=>{
    const vpn=values['vpn:snapshot']={...originalVpn,
      profiles:originalVpn.profiles.map((p,i)=>({...p,routingPriority:i?10:50})),
      states:{...originalVpn.states,office1:{...originalVpn.states.office1,state,trafficProtected}}};
    page.send('vpn:state',vpn.states.office1);
  };
  const predicted='.bw-report-columns article:nth-child(2)';
  const preferred='.bw-match-list [data-first-match]';
  dual('connected',true);
  await has(predicted,'企业 VPN · 研发中心');
  await has(preferred,'优先级 10');
  assert.equal(await js('document.querySelector(".bw-send select").value'), 'office1');
  dual('reconnect_wait',true);
  await has(predicted,'地址保护 · 研发中心');
  await has(preferred,'保护中');
  assert.equal(await js('!!document.querySelector(".bw-report-columns article:nth-child(2) button")'),false);
  dual('idle',false);
  await has(predicted,'企业 VPN · 总部办公');
  await has(preferred,'优先级 50');
  values['vpn:snapshot']=originalVpn;
  page.send('vpn:state',originalVpn.state);
  await ready('!document.querySelector(".bw-match-list [data-first-match]") || document.querySelector(".bw-match-list [data-first-match]").textContent.includes("优先级 100")');
  console.log('PASS enterprise precedence, protected disconnect and explicit release');
  await tab('网站分流');
  await click('.bw-site-modes button:nth-of-type(2)');
  await click('.bw-route-preview summary');
  await click('.bw-route-targets button:first-child');
  assert.equal(await js('document.querySelector(".bw-route-query input").value'), 'work.example.org:8443');
  await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"k",ctrlKey:true}))');
  assert.equal(await js('!!document.querySelector(".bw-outlets")'), false,'Never cover a change confirmation');
  await click('.bw-route-targets button:last-child');
  await has('.bw-route-preview [aria-live]','直连 → 当前代理');
  await shot('preview');
  await click('.bw-care-dialog footer .bw-button');
  await ready('!document.querySelector(".bw-care-dialog")');
  assert.equal(settings.routingMode,'rule');
  await click('.bw-site-modes button:nth-of-type(2)');
  await click('.bw-care-dialog footer .bw-primary');
  await click('.bw-policy-undo button');
  assert.equal(settings.routingMode,'global');
  await has('.bw-route-preview','撤销后');
  await shot('undo');
  await click('.bw-care-dialog footer .bw-primary');
  await ready('!document.querySelector(".bw-policy-undo")');
  assert.equal(settings.routingMode,'rule');
  console.log('PASS preview, real offline rule lookup, cancel, delayed apply, conditional undo');

  let file,decision;
  handle('backup:reviewTransfer',(_,target)=>({target,revision:target+'-1',nodes:4,pairs:target==='desktop'?1:0,
    groups:target==='web'?0:2,unsupported:['伦敦 · 01'],notes:['3 条应用规则需要在新设备上重新选择应用。']}));
  handle('backup:saveFile',(_,kind,target,revision)=>{file={kind,target,revision};return true;});
  handle('backup:quickImport',(_,content,answer)=>{
    assert.equal(content,'{"nodes":[]}');
    if(answer==='review')return {state:'preview',message:'检查导入内容',counts:{nodes:1,groups:1,corporateVpn:0,rules:0,appRules:0},
      revision:'pair1',duplicate:1,skipped:0,pairs:[{id:'pair',primary:nodes[0].name,backup:'东京 · UDP'}],notes:['保留本地节点名称。']};
    decision=answer;
    return {state:'done',message:'导入完成',notes:[],subscriptions:[]};
  });
  await tab('备份');
  await require('./sync-ui.cjs').test({handle,js,page,click,ready,shot,press});
  await press('导出配置');
  await has('[aria-label=换机检查]','1 组主备');
  await press('Android');
  await has('[aria-label=换机检查]','0 组主备');
  await press('Linux 网页端');
  await has('[aria-label=换机检查]','0 个订阅');
  assert.equal(file,undefined);
  await shot('transfer');
  await press('确认导出');
  assert.deepEqual(file,{kind:'transfer',target:'web',revision:'web-1'});
  await press('手动粘贴');
  await fill('.bw-import-text textarea','{"nodes":[]}');
  await click('.bw-import-text .bw-primary');
  await has('.bw-import-review','东京 · UDP');
  await click('.bw-import-review input');
  await has('.bw-import-review','保留原配对并导入');
  assert.equal(decision,undefined);
  await click('.bw-import-review input');
  await shot('pair');
  await press('确认导入并补配对');
  assert.deepEqual(decision,{revision:'pair1',pairIds:['pair']});
  console.log('PASS destination-specific transfer, review and explicit selection of existing pairs');

  let job;
  handle('quality:start',(_,{kind,ids})=>{
    assert.equal(kind,'download');
    assert.equal(ids.length,3);
    return job={id:'test',startedAt:Date.now(),kind,rows:ids.map(id=>({id,name:names[id],samples:[],running:true}))};
  });
  handle('quality:read',()=>({...job,endedAt:Date.now(),rows:job.rows.map((row,i)=>({...row,running:false,
    samples:[0,1].map(n=>({stage:'done',bytes:1048576,ms:(i===1?100:200+i*70)+n*9}))}))}));
  await tab('测速');
  await press('视频下载');
  await press('开始对比');
  await has('.bw-quality-result','推荐 · '+names.line1);
  await press('使用推荐节点');
  await has('.bw-quality-result','确认切换');
  await js('document.querySelector(".bw-quality-result").scrollIntoView({block:"center"})');
  await shot('quality');
  await click('.bw-quality-result .bw-link');
  assert.equal(values['nodes:getActiveId'],'line0');
  console.log('PASS measurements, cautious recommendation and cancel without changing active node');

  const writes=[], probes=[];
  handle('nodes:ping',(_,host)=>{probes.push(host);return {time:22};});
  handle('speedtest:latency',(_,url,id)=>id==='line5'?{via:'proxy-probe',latency:73}:
    {via:'proxy-probe',latency:-1,reason:'TLS 握手失败'});
  handle('speedtest:download',(_,url,id)=>id==='line5'?16000000:0);
  handle('nodes:bulkUpdateFields',(_,rows)=>{writes.push(rows);return rows.length;});
  const search='input[placeholder^="搜索节点名称"]';
  await ready('document.querySelector(\'[aria-label="测速类型"] button[aria-pressed="true"]\')?.textContent.includes("HTTP")');
  await press('综合测速');
  await fill(search,'edge0.');
  await press('开始测速');
  await has('main','代理测试未通过');
  assert.deepEqual(writes[0].map(r=>r.id),['line0']);
  assert.equal(writes[0][0].expected.server,nodes[0].server);
  assert.equal(writes[0][0].patch.ping,22);
  assert.equal(writes[0][0].patch.httpLatency,-1);
  await fill(search,'hysteria2');
  await press('开始测速');
  await has('main','代理测试通过');
  assert.deepEqual(writes[1].map(r=>r.id),['line5']);
  assert.ok(!('ping' in writes[1][0].patch));
  assert.deepEqual(probes,[nodes[0].server]);
  await fill(search,'');
  await js('document.querySelector(\'input[placeholder^="搜索节点名称"]\').scrollIntoView({block:"start"})');
  await shot('speed-cards');
  await press('列表');
  await has('main','代理测试未通过');
  await has('main','代理测试通过');
  await shot('speed-table');
  page.send('nodes:changed',nodes.map(n=>n.id==='line5'?{...n,password:'changed'}:n));
  await ready('!document.querySelector("main").innerText.includes("代理测试通过")');
  await has('main','代理测试未通过');
  page.send('nodes:changed',nodes);
  await press('卡片');
  console.log('PASS filtered measurements, UDP proxy reachability, both views and edited identities');

  await tab('节点');
  await fill('input[aria-label="搜索节点"]','hysteria2');
  await press('测试延迟');
  assert.deepEqual(writes[2].map(r=>r.id),['line5']);
  assert.equal(writes[2][0].patch.httpLatency,73);
  await click('[title="清空当前列表的延迟记录"]');
  assert.deepEqual(writes[3].map(r=>r.id),['line5']);
  assert.equal(writes[3][0].patch.httpLatency,undefined);
  assert.deepEqual(probes,[nodes[0].server]);
  await fill('input[aria-label="搜索节点"]','');
  await shot('node-speed');
  console.log('PASS HTTP quick batch and clear limited to the filtered UDP node');

  let retried=0;
  handle('care:retryNetwork',()=>{retried++;return true;});
  win.setContentSize(960,640);
  const stats={downloadSpeed:8192,uploadSpeed:0,totalDownload:1e8,totalUpload:1e3};
  page.send('core:traffic',{applications:[{...stats,name:'codex.exe',recentDownload:1024,recentUpload:10,
    paths:[{...stats,tag:'node-line0',active:2,matched:true}]}],...stats,uptime:40,latency:51,applicationStatus:'ready',activeConnections:2});
  await tab('流量路径');
  await click('.bw-usage-title .bw-link');
  await has('.bw-report-columns article:first-child',names.line0);
  await press('国内网站');
  await has('.bw-report-columns article:nth-child(2)','直连');
  await js('document.querySelector(".bw-report").scrollIntoView({block:"start"})');
  await shot('report');
  const field='document.querySelector("[aria-label=排查应用]")';
  const menu=await js(`(()=>{
    const s=${field}, b=s.getBoundingClientRect();
    const center=el=>{const r=el.getBoundingClientRect();return r.y+r.height/2};
    return {x:Math.round(b.right-16),y:Math.round(center(s)),value:s.value,
      offsets:[s.querySelector("selectedcontent"),s.querySelector("svg"),document.querySelector(".bw-report-address")].map(el=>center(el)-center(s))};
  })()`);
  assert.ok(menu.offsets.every(n=>Math.abs(n)<1),'The application label, arrow and address field should share a center line');
  const point={x:menu.x,y:menu.y,button:'left',clickCount:1};
  page.sendInputEvent({...point,type:'mouseDown'});
  page.sendInputEvent({...point,type:'mouseUp'});
  await ready(field+'.matches(":open")');
  const options=()=>js('[...'+field+'.options].map(o=>o.value)');
  const before=await options();
  const key=keyCode=>{
    page.sendInputEvent({type:'keyDown',keyCode});
    page.sendInputEvent({type:'keyUp',keyCode});
  };
  key('Down');
  await ready('document.activeElement.tagName==="OPTION" && document.activeElement.value!==' + JSON.stringify(menu.value));
  const aimed=await js('document.activeElement.value');
  page.send('core:traffic',{applications:[
    {...stats,name:'blender.exe',recentDownload:24,recentUpload:8,paths:[]},
    {...stats,name:'codex.exe',recentDownload:2048,recentUpload:16,
      paths:[{...stats,tag:'node-line0',active:4,matched:true}]}
  ],...stats,uptime:41,latency:51,applicationStatus:'ready',activeConnections:4});
  await has('.bw-report-columns article:first-child','活动连接 4');
  assert.deepEqual(await options(),before);
  assert.equal(await js('document.activeElement.value'),aimed);
  key('Escape');
  await ready('!'+field+'.matches(":open")');
  assert.equal(await js(field+'.value'),menu.value);
  await ready('[...'+field+'.options].some(o=>o.value==="blender.exe")');
  console.log('PASS aligned native picker, stable keyboard target through traffic refresh and Escape');
  await js('(()=>{const s=document.querySelector("[aria-label=排查应用]");s.value="firefox";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
  await has('.bw-report-columns article:first-child','未观察到');
  const currentApp=()=>js('document.querySelector("[aria-label=排查应用]").value');
  await click('.bw-report-presets button:first-child');
  assert.equal(await js('document.querySelector(".bw-pin-target").ariaPressed'),'true');
  await click('.bw-pin-target');
  assert.equal(await saved(),null);
  await press('Codex');
  assert.equal(await currentApp(),'firefox');
  await js('(()=>{const s=document.querySelector("[aria-label=排查应用]");s.value="";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
  await press('Codex');
  assert.match(await currentApp(),/^codex(\.exe)?$/i);
  await press('GitHub');
  assert.equal(await currentApp(),'');
  await press('Codex');
  await fill('[aria-label="网站或 IP 地址"]','www.baidu.com');
  assert.equal(await currentApp(),'');
  await press('国内网站');
  await press('复查网络和节点');
  assert.equal(retried,1);
  await click('.bw-report-columns article:nth-child(2) button');
  await ready('document.querySelector("main").dataset.page==="website"');
  console.log('PASS traffic drill-down, observed vs predicted, manual recheck and independent site test');
};
