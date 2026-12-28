// Loaded only by the isolated offscreen Electron harness. Feed the real
// timeline, task inspection and raw-log reader from deterministic fixtures.
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { NetworkCare } = require('../dist/main/core/NetworkCare');
const { taskList } = require('../dist/main/core/TaskInspection');
const { SessionLog } = require('../dist/main/log/SessionLog');

module.exports = async function testNetworkCare({ipcMain,values,page,win,capture,js,tab,ready,press,click,fill,geometry}) {
  const replace = (channel, action) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, action);
  };
  let now = Date.now() - 240000;
  const logs = new SessionLog();
  let i = 0;
  const add = (message,level = 'debug') => {
    const id='r'+(++i);
    logs.add({id, message, source:'net', level,
      timeFormatted:new Date(now).toLocaleTimeString('zh-CN', {hour12:false}), timestamp:new Date(now).toISOString()});
    return id;
  };
  const start = now - 350000;
  const sample = (name, id, host, tag, age) => ({id, start:new Date(start - age).toISOString(), chains:[tag,'proxy'],
    upload:15557,download:100238,rule:'domain_suffix=' + host,metadata:{type:'mixed',network:'tcp',destinationPort:'443',
      sourceIP:'127.0.0.1',sourcePort:'51122',destinationIP:'192.0.2.45',dnsMode:'normal',host,
      processPath:'C:\\Demo\\' + name + '.exe'}});
  const data = [
    sample('Codex','codex-first','chat.example.org','line-tcp',490000),
    sample('Codex','codex-next','api.example.org','line-tcp',490000),
    sample('git','git-only','git.example.org','line-tcp',0),
    sample('Figma','figma-only','design.example.org','line-udp',12000),
  ];
  let batch = data, external = true, reclaimed = 0, saved = [], exported, chosen;
  const care = new NetworkCare({
    now:()=>now, detail:add, tasks:async(_port,map)=>taskList(batch,map),
    publish:state=>page.send('care:changed',state),
    proxy:async expectedPort=>external ? {condition:'other',localPort:7890,expectedPort} : {condition:'ok',expectedPort},
  });
  const originalDns = values['dns:get'];
  let appChoice, levelChoice;
  const opts = {...values['settings:get']};
  replace('settings:save',(_,patch,choice)=>{
    if (patch.logLevel) {
      levelChoice=choice;
      if(choice?.when==='continue') care.defer(['dns','apps','logLevel'],choice);
    }
    return true;
  });
  replace('care:get',()=>care.snapshot());
  replace('care:inspect',()=>care.inspect());
  replace('care:clear',()=>care.clear());
  replace('care:mark',()=>care.mark());
  replace('care:check',()=>care.checkProxy());
  replace('care:reclaim',async()=>{ reclaimed++; external=false; await care.checkProxy(); return true; });
  replace('care:pending',(_,action)=>{
    if(action === 'discard') {
      page.send('dns:changed',originalDns);
      page.send('settings:changed',opts);
      page.send('apprules:changed',values['routing:getAppRules']);
    }
    care.finish(action==='discard'?'discarded':'applied');
    return true;
  });
  replace('routing:saveAppRules',(_,apps,choice)=>{
    appChoice=choice;
    if(choice.when==='continue')care.defer(['dns','apps'],choice);
    return true;
  });
  replace('dns:save',(_,dns,choice)=>{ saved.push({dns,choice}); if(choice.when!=='now') care.defer(['dns'],choice);return true; });
  replace('log:read',(_,cursor,raw,at,query,focus)=>raw ? logs.read(cursor,at,query,focus) : values['log:read']);
  replace('log:export',(_,ids,raw,scope)=>{ exported={ids,raw,scope};return {success:true}; });
  let captureStatus = { status:'idle' };
  replace('log:record',(_,action)=>{
    if(action==='start'||action==='stop'){
      captureStatus={status:action==='start'?'recording':'stopped',file:'C:\\Demo\\local-only.log'};
      page.send('log:recording',captureStatus);
    }
    return captureStatus;
  });
  const opened = '!!document.querySelector(".bw-care-dialog")';
  const alert = '!!document.querySelector("[role=alertdialog]")';
  const confirm = async yes => {
    await ready(alert);
    const button = '[role=alertdialog] button:'+(yes?'last-child':'first-child');
    await wait(190);
    const center = await js('(()=>{const b=document.querySelector('+JSON.stringify(button)+');'+
      'const r=b.getBoundingClientRect(), x=Math.floor(r.x+r.width/2), y=Math.floor(r.y+r.height/2);'+
      'return b.contains(document.elementFromPoint(x,y)) ? {x,y} : null;})()');
    assert.ok(center,'confirmation button must be reachable with the pointer');
    for (const type of ['mouseDown','mouseUp']) page.sendInputEvent({type,...center,button:'left',clickCount:1});
    await ready('!('+alert+')');
  };
  const shot = async name=>{
    await js('document.querySelectorAll(".pointer-events-auto > div > button.shrink-0").forEach(button=>button.click())');
    await wait(250);
    assert.ok((await geometry()).over<2,name+' horizontal overflow');
    assert.ok(await js('[...document.querySelectorAll(".bw-care-dialog, .bw-care-dialog footer")].every(el=>el.getBoundingClientRect().bottom<=innerHeight && el.scrollWidth<=el.clientWidth+1)'), name+' clipped');
    await capture('care-'+name);
  };
  now-=60000;
  add('EARLIER_MATCH · Codex.exe · historical.example.org');
  for(let j=0;j<1200;j++)add('earlier-'+j);
  now+=60000;
  care.state('starting');
  add('已加载 2 个企业接入配置','info');
  now+=1000;
  care.state('running');
  care.configured({experimental:{clash_api:{external_controller:'127.0.0.1:9090',secret:'fixture'}},
    outbounds:[{tag:'line-tcp',type:'vless'},{tag:'line-udp',type:'hysteria2'}]});
  now+=22000;
  await care.inspect();
  now+=57000; care.routes([{ruleId:'dev',reason:'slow'}]);
  add('持续慢上传 · rule-path-1 · 实际传输 35522 B/s','warn');
  now+=8000; care.routes([{ruleId:'dev',reason:'udp-active'}]);
  add('备选线路验证 · line-udp · 实测 165240 B/s · 阈值 65536 B/s · 准备切换新连接','info');
  now+=61000;
  care.expectProxy(2080);
  await care.checkProxy();
  add('Windows 代理检查 · 预期=127.0.0.1:2080 · 实际=127.0.0.1:7890','warn');
  await ready('document.body.innerText.includes("7890")');
  await shot('banner');
  await press('故障回看');
  await ready('!!document.querySelector(".bw-chronicle")');
  await shot('history');
  await care.inspect(false);
  await press('标记卡顿');
  await press('标记卡顿');
  await ready('document.querySelector(".bw-bookmark")?.innerText.includes("4 条长连接")');
  await press('我的标记');
  assert.equal(await js('document.querySelectorAll(".bw-chronicle li").length'),1);
  assert.ok(await js('document.querySelector(".bw-bookmark").innerText.includes("7890")'));
  assert.equal(reclaimed,0);
  await shot('bookmark');
  await click('.bw-chronicle li button');
  await ready('document.querySelector(".bw-log-line[aria-current=true]")?.innerText.includes("手动标记卡顿")');
  assert.ok(await js('document.body.innerText.includes("前后 30 秒")'));
  await press('返回故障回看');
  await press('全部事件');
  console.log('PASS bookmark double click, incident context, raw logs and no proxy changes');
  await press('查看最近异常');
  await ready('document.querySelector(".bw-log-line[aria-current=true]")?.innerText.includes("代理设置与预期不一致")');
  await press('返回故障回看');
  await press('异常与切线');
  assert.equal(await js('document.querySelectorAll(".bw-chronicle li").length'),3);
  await press('重新接管'); await confirm(false);
  assert.equal(reclaimed,0);
  await press('重新接管'); await confirm(true);
  assert.equal(reclaimed,1);
  await ready('document.body.innerText.includes("指向 BlueWing")');
  await press('长连接');
  await js('(()=>{const el=document.querySelector(".bw-history-tools select");el.value="Codex.exe";el.dispatchEvent(new Event("change",{bubbles:true}));})()');
  assert.equal(await js('document.querySelectorAll(".bw-chronicle li").length'),1);
  await click('.bw-chronicle li button');
  await ready('document.querySelector(".bw-log-lines")?.innerText.includes("chat.example.org")');
  await ready('document.querySelector(".bw-log-line[aria-current=true]")?.innerText.includes("chat.example.org")');
  assert.equal(await js('document.body.innerText.includes("实际传输 35522")'),false);
  await shot('logs');
  await fill('[aria-label=搜索日志]','api.example.org');
  await ready('document.querySelectorAll(".bw-log-line").length===1');
  await press('导出这段日志');
  assert.equal(exported.raw,true);
  assert.equal(exported.ids,undefined);
  assert.equal(exported.scope.query.term,'api.example.org');
  assert.equal(logs.snapshot(exported.scope).length,1);
  assert.ok(Number.isFinite(exported.scope.at));
  await click('[aria-label=暂停刷新]');
  await ready('!!document.querySelector("[aria-label=继续刷新]")');
  await press('导出这段日志');
  assert.equal(exported.ids.length,1);
  assert.equal(exported.scope,undefined);
  await press('历史日志');
  await ready('document.querySelector(".bw-log-lines")?.innerText.includes("总部办公")');
  await press('原始日志');
  await ready('document.querySelector(".bw-log-lines")?.innerText.includes("35522")');
  await fill('[aria-label=搜索日志]','codex historical.example.org');
  await ready('document.querySelector(".bw-log-lines")?.innerText.includes("EARLIER_MATCH")');
  await fill('[aria-label=搜索日志]','');
  await ready('document.querySelector(".bw-log-lines")?.innerText.includes("35522")');
  await press('录制原始日志');
  await ready('!!document.querySelector(".bw-log-recording")');
  await tab('首页');
  await ready('!!document.querySelector(".bw-log-recording")');
  await tab('日志'); await shot('recording'); await press('停止录制');
  await ready('!document.querySelector(".bw-log-recording")');
  console.log('PASS proxy conflict, cancel/reclaim, timeline filter, event time window and raw log export');

  await tab('系统代理');
  await click('[aria-label=允许局域网连接]');
  await confirm(false);
  assert.notEqual(await js('document.querySelector("[aria-label=允许局域网连接]").getAttribute("aria-checked")'),'true');
  const chooseDebug=async()=>{
    await click('[aria-label=核心日志级别]');
    await ready('!!document.querySelector(".bw-select-list[data-open=true]")');
    await press('调试');
  };
  await tab('高级');
  await chooseDebug();await ready(opened);await shot('protect-logs');
  await click('.bw-care-dialog footer .bw-button');await ready('!('+opened+')');
  assert.equal(levelChoice,undefined);
  await tab('网站分流');
  await press('全局代理');await ready(opened);
  await ready('document.querySelector(".bw-route-preview")?.innerText.includes("全局代理")');
  await shot('mode-review');
  await click('.bw-care-dialog footer .bw-button');await ready('!('+opened+')');
  assert.equal(await js('document.querySelector("[aria-label=分流模式] [aria-pressed=true]").innerText.trim()'),'规则分流');
  const rule = '[aria-label^=启用规则]';
  const before = await js('document.querySelector("[aria-label^=启用规则]").getAttribute("aria-checked")');
  await click(rule);await ready(opened);
  await click('.bw-care-dialog footer .bw-button');await ready('!('+opened+')');
  assert.equal(await js('document.querySelector("[aria-label^=启用规则]").getAttribute("aria-checked")'),before);
  await tab('应用分流');
  await click('.bw-app-policy .bw-policy button:nth-child(2)');await ready(opened);
  await click('.bw-care-dialog footer .bw-button');await ready('!('+opened+')');
  assert.equal(values['routing:getAppRules'][0].action,'proxy');
  console.log('PASS cancel public mode switch, website and app rule changes with protected tasks');
  await tab('DNS');
  await press('FakeIP'); await ready(opened);
  await shot('protection');
  assert.ok(await js('document.activeElement.matches(".bw-care-dialog input[value=remind]")'));
  await js('document.querySelector(".bw-care-dialog footer .bw-primary").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}))');
  assert.ok(await js('document.activeElement.matches(".bw-care-dialog header button")'));
  await click('.bw-care-dialog footer .bw-button');
  await ready('!('+opened+')');
  assert.equal(saved.length,0);
  await press('FakeIP'); await ready(opened); await press('保存并提醒我');
  assert.equal(saved[0].choice.when,'remind');
  assert.equal(care.snapshot().pending.remaining,4);
  await ready('!!document.querySelector("[aria-label=待应用配置]")');
  await tab('应用分流');
  await click('.bw-app-policy .bw-policy button:nth-child(2)');
  await ready(opened);
  assert.equal(appChoice,undefined);
  await press('继续暂存');
  assert.equal(appChoice.when,'continue');
  await tab('高级');
  await chooseDebug();
  await ready('document.querySelector("[aria-label=待应用配置]")?.innerText.includes("核心日志级别")');
  assert.equal(levelChoice.when,'continue');
  assert.equal(care.snapshot().pending.remaining,4);
  assert.equal(await js(opened),false);
  await tab('DNS');
  await ready('document.querySelector("[aria-label=待应用配置]")?.innerText.includes("应用分流")');
  now+=4000;
  batch=[sample('Codex','new-socket','chat.example.org','line-udp',0)];
  await care.inspect();
  await ready('document.body.innerText.includes("原连接已结束")');
  await click('.bw-care-notice .bw-link');
  await confirm(true);
  assert.equal(care.snapshot().pending,undefined);
  await ready('document.querySelector("[aria-label=解析模式] button[aria-pressed=true]")?.innerText==="标准"');
  await press('FakeIP'); await ready(opened);
  await click('.bw-care-dialog input[value=next]'); await press('保存到下次启动');
  assert.equal(saved.at(-1).choice.when,'next');
  await click('.bw-care-notice .bw-button');
  await confirm(true);
  assert.equal(care.snapshot().pending,undefined);
  await press('标准'); await ready(opened); await click('.bw-care-dialog input[value=now]');
  await click('.bw-care-dialog footer .bw-primary');
  assert.equal(saved.at(-1).choice.when,'now');
  console.log('PASS running DNS edits: cancel, wait for original sockets, undo, next start, apply now');

  const subs=values['subs:getAll'];
  const nodes=values['nodes:getAll'].map((node,index)=>index?node:{...node,starred:true,smuxMode:'parallel'});
  page.send('nodes:changed',nodes);
  let blocked=true, benign=true;
  replace('subs:update',(_,id,preview)=>{
    if (benign && !preview) { benign=false; return true; }
    assert.equal(id,'s1');
    const review={token:'fixture-review',added:2,retained:3,removed:1,renamed:1,favorites:1,paired:0,multiplex:1,
      protectedIds:['line0'],removedIds:['line1'],blockedIds:blocked?['line1']:[],activeRemoved:false,
      binding:blocked ? {node:'line1',origin:'rule',owner:'代码仓库'} : undefined,
      replacedIds:blocked?['line1']:[],changes:[
        {id:'line0',name:'东京 · 新线路',type:'vless',server:'edge0.example.org',port:443},
        {name:'新加坡 · 03',type:'vless',server:'edge1.example.org',port:443},
        {name:'新加坡 · 04',type:'vless',server:'edge7.example.org',port:443},
      ]};
    page.send('subs:changed',[{...subs[0],review},subs[1]]);
    return 'review';
  });
  replace('subs:resolve',(_,id,token,choice)=>{
    assert.equal(id,'s1');assert.equal(token,'fixture-review');chosen=choice;
    page.send('subs:changed',subs);
    return choice==='cancel'?'cancelled':'applied';
  });
  let removal='bound',deleteCount=0;
  replace('nodes:inspectRemoval',(_,target)=>({...target,label:target.kind==='node'?'东京 · 01':'城市专线',nodeIds:['line0'],source:'s1',
    ...(removal==='bound'?{binding:{node:'line0',origin:'rule',owner:'工作资料'},blockedName:'东京 · 01'}:{}),
    ...(removal==='active'?{active:'东京 · 01'}:{})}));
  replace('nodes:remove',()=>{deleteCount++;return 'changed';});
  await tab('订阅');
  await click('[aria-label=删除订阅]');
  await ready('document.querySelector("[role=alertdialog]")?.innerText.includes("工作资料")');
  await shot('delete-bound');await confirm(true);
  await ready('!!document.querySelector(".bw-sites")');
  removal='active';
  await tab('节点');
  let direct=0,edits=0,invalid=true;
  replace('nodes:selectDirect',(_,confirmed)=>{if(confirmed)direct++;return confirmed?true:'confirm';});
  replace('nodes:updateFull',(_,edited,opened,confirmed)=>{
    assert.equal(edited.server,'changed.example.org');
    assert.notEqual(opened.server,edited.server);
    if(confirmed && invalid)return 'invalidConfig';
    if(confirmed)edits++;
    return confirmed?true:'confirm';
  });
  await js('[...document.querySelectorAll("button")].find(b=>b.innerText.includes("选择直连")).click()');
  await confirm(false);
  assert.equal(direct,0);
  await click('[title=编辑节点配置]');
  const serverInput='input[placeholder="域名或 IP 地址"]';
  await fill(serverInput,'changed.example.org');
  await press('保存节点');await ready(alert);
  await shot('protect-node');
  assert.ok(await js(`[document.querySelector('form button[type=submit]'),document.querySelector('[role=alertdialog] button:last-child')].every(button=>{
    const {color,backgroundColor}=getComputedStyle(button);
    const luminance=value=>value.match(/\\d+/g).slice(0,3).map(Number).reduce((sum,n,i)=>{
      const v=n/255;
      return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    },0);
    const a=luminance(color),b=luminance(backgroundColor);
    return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>4.5;
  })`),'node save and confirmation text must contrast with the active accent color');
  await confirm(false);
  assert.equal(edits,0);
  assert.equal(await js('document.querySelector(\'input[placeholder="域名或 IP 地址"]\').value'),'changed.example.org');
  await press('保存节点');await confirm(true);
  await ready('document.querySelector("form [role=alert]")?.innerText.includes("保留原线路")');
  assert.equal(edits,0);
  await shot('invalid-node');
  assert.ok(await js(`(()=>{
    const form=document.querySelector('form[aria-busy]'), box=form.querySelector('fieldset').parentElement;
    const alert=form.querySelector('[role=alert]'), save=form.querySelector('[type=submit]');
    return box.getBoundingClientRect().bottom<=alert.getBoundingClientRect().top+1 &&
      alert.getBoundingClientRect().bottom<=save.getBoundingClientRect().top &&
      save.getBoundingClientRect().bottom<innerHeight && box.scrollHeight>box.clientHeight &&
      getComputedStyle(box).overflowY==='auto' && form.scrollHeight<=form.clientHeight+1;
  })()`),'editor fields must be scrollable and must not overlap errors or actions');
  invalid=false;
  await press('保存节点');await confirm(true);
  await ready('!document.querySelector(\'input[placeholder="域名或 IP 地址"]\')');
  assert.equal(edits,1);
  console.log('PASS active node edits and direct mode ask first, keep input on cancel, save once on approval');
  await click('[title=删除节点]');
  await ready('document.querySelector("[role=alertdialog]")?.innerText.includes("本机直连")');
  await confirm(false);
  assert.equal(deleteCount,0);
  removal='stale';
  await click('[title=删除节点]');await confirm(true);
  await ready('document.body.innerText.includes("本次未删除")');
  assert.equal(deleteCount,1);
  console.log('PASS active exit and bound source deletion blocked, stale delete leaves the list intact');
  await tab('订阅');
  await click('[aria-label=立即更新订阅]');
  await ready('document.body.innerText.includes("订阅已更新")');
  assert.equal(await js(opened),false);
  await click('[aria-label=预览订阅更新]');
  await ready(opened);
  assert.equal(await js('document.querySelector(".bw-care-dialog .bw-primary").innerText'),'去网站分流');
  assert.ok(await js('document.querySelector(".bw-review-warning").innerText.includes("代码仓库")'));
  await shot('review-blocked');
  await press('去网站分流');
  await ready('!!document.querySelector(".bw-sites")');
  assert.equal(chosen,undefined);
  await tab('订阅'); await press('查看变更');await ready(opened);
  await press('放弃更新'); assert.equal(chosen,'cancel');
  blocked=false;
  await click('[aria-label=立即更新订阅]');await ready(opened);
  await press('稍后处理');await ready('!('+opened+')');
  await press('查看变更');await ready(opened);
  await shot('review-simple');
  await click('.bw-review-diff summary');
  await ready('document.body.innerText.includes("东京 · 01 → 东京 · 新线路")');
  await shot('review');
  await press('确认更新');assert.equal(chosen,'keep');
  await ready('!('+opened+')');
  console.log('PASS subscription blocked removal, reject, postpone, inspect and retain');

  await tab('主题'); await press('浅色');
  await ready('!document.documentElement.classList.contains("dark")');
  win.setContentSize(960,640);await ready('innerWidth===960 && innerHeight===640');
  await tab('故障回看');
  assert.equal(await js('document.querySelector(".bw-history-tools select")?.value'),'Codex.exe');
  await press('全部事件');
  await shot('light');
  await js('(()=>{const el=document.querySelector(".bw-history-tools select");el.value="Codex.exe";el.dispatchEvent(new Event("change",{bubbles:true}));})()');
  await ready('document.querySelector(".bw-history-context p")?.innerText.includes("时间接近")');
  await shot('incident');
  await click('.bw-history-context button');
  await ready('document.querySelector(".bw-log-line[aria-current=true]")?.innerText.includes("Codex.exe")');
  await press('返回故障回看');
  await click('[aria-label=清空故障回看]');await confirm(true);
  assert.equal(care.snapshot().events.length,0);
  assert.ok(logs.select().length>0);
  await tab('DNS');await press('FakeIP');await ready(opened);await shot('compact');
  console.log('PASS narrow light theme, timeline clear retains logs and active sessions');
};
