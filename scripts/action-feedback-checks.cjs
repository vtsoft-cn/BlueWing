// Hold replies at the IPC boundary to test exactly what a slow operation
// shows, without a VPN, subscription server, or fixed-duration animation waits.
const assert = require('node:assert/strict');
const {setTimeout: wait} = require('node:timers/promises');

const {hold, take} = require('./desktop-ipc-hold.cjs');

module.exports = async function checkFeedback(env) {
  await checkExit(env);
  await checkSubscriptions(env);
  await checkMeasurements(env);
  await checkSingleNode(env);
  await checkLongLists(env);
  await checkVpn(env);
};

async function checkExit({ipcMain, values, page, win, js, tab, ready, click, press}) {
  const changes = hold(ipcMain, 'nodes:setActiveId');
  const state = value => ready('document.querySelector(".bw-switch-line")?.dataset.state==="' + value + '"');
  const stable = 'window.link === document.querySelector("[data-core-status]")';
  const labelWidth=()=>js('document.querySelector(".bw-select-outlet").getBoundingClientRect().width');
  const initialWidth=await labelWidth();
  await js('window.link=document.querySelector("[data-core-status]");void 0');
  await click('.bw-select-outlet');
  await click('.bw-outlet-list button:nth-child(3)');
  await state('switching');
  assert.equal(await js('document.querySelector(".bw-quick-outlet").disabled'), true);
  assert.equal(await labelWidth(),initialWidth,'The outlet should not change width while switching');
  assert.equal(await js(stable),true);
  assert.equal(await js('document.querySelector(".bw-power:disabled").dataset.state'),'online');
  assert.equal(await js('document.querySelector(".bw-select-outlet[aria-busy=true]").innerText.includes("东京")'),true);
  assert.equal(await js('!!document.querySelector(".bw-flight")'),false);
  await tab('节点');
  await ready('!!document.querySelector("[data-applying=true] h4")');
  assert.equal(await js('document.querySelector("[data-applying=true] h4").textContent'),'新加坡 · 02');
  assert.equal(changes.length,1);
  values['nodes:getActiveId']='line1';
  changes.shift().resolve(true);
  await state('applied');
  assert.equal(await js('document.querySelector("h4 [aria-pressed=true]").textContent'),'新加坡 · 02');
  await press('切回');
  assert.equal(changes[0].args[0],'line0');
  values['nodes:getActiveId']='line0';
  changes.shift().resolve(true);
  await state('applied');
  assert.equal(await js(stable),true);
  await click('h4 button[title^="洛杉矶"]');
  await state('switching');
  assert.equal(changes[0].args[0],'line3');
  changes.shift().resolve(false);
  await state('failed');
  assert.equal(await js('document.querySelector("h4 [aria-pressed=true]").textContent'),'东京 · 01');
  assert.equal(await js('!!document.querySelector(".bw-outlet-undo")'),false);
  await click('.bw-switch-line > span:last-of-type');
  await click('.bw-recent-outlets');
  assert.deepEqual(await js('[...document.querySelectorAll(".bw-outlet-track strong")].map(s=>s.textContent)'),
    ['东京 · 01', '新加坡 · 02'], 'An unsuccessful switch must not appear in recents');
  await click('.bw-outlets button[aria-label=关闭]');
  await ready('!document.querySelector(".bw-outlets")');
  win.setContentSize(980,680);
  await ready('innerWidth===980');
  await tab('首页');
  assert.equal(await js('document.querySelector(".bw-switch-line").getBoundingClientRect().right < '+
    'document.querySelector(".vpn-global-status").getBoundingClientRect().left'),true);
  assert.equal(await js(stable),true);
  // The header still accepts a power transition during a switch notice.
  const stops = hold(ipcMain,'core:stop');
  await click('.bw-power');
  page.send('core:stopAccepted');
  await ready('!!document.querySelector(".bw-flight[data-flight=return]")');
  page.send('core:stateChange','stopped');
  stops.shift().resolve(true);
  await ready('document.querySelector(".bw-power")?.dataset.state==="offline"');
  assert.equal(await js(stable),true);
  page.send('core:stateChange','running');
  win.setContentSize(1200,780);
  await ready('innerWidth===1200 && !document.querySelector(".bw-flight")');
  console.log('PASS live link during switch, undo, failure and immediate disconnect');
}

async function checkSubscriptions({ipcMain, values, page, js, tab, ready, click}) {
  const updates = hold(ipcMain, 'subs:update');
  const states = () => js('[...document.querySelectorAll(".bw-source-title [data-status]")].map(e=>e.dataset.status)');
  const subs = values['subs:getAll'];
  await tab('订阅');
  await click('.bw-refresh-all');
  assert.deepEqual(await states(),['updating','queued']);
  assert.equal(await js('document.querySelectorAll(".bw-source .animate-spin").length'),0);
  // The saved list remains readable during a refresh. Mutations stay locked.
  assert.equal(await js('document.querySelectorAll(".bw-source button:not(.bw-source-nodes):enabled").length'),0);
  assert.equal(await js('document.querySelectorAll(".bw-source .bw-source-nodes:enabled").length'),2);
  await tab('首页');
  await ready('document.querySelector(".bw-head-actions")?.innerText.includes("订阅更新 0/2")');
  assert.deepEqual(updates.map(job=>job.args),[['s1',false]]);
  updates.shift().resolve(true);
  await ready('document.querySelector(".bw-head-actions")?.innerText.includes("订阅更新 1/2")');
  await tab('订阅');
  assert.deepEqual(await states(),['success','updating']);
  assert.equal(await js('document.querySelector(".bw-refresh-all progress").value'),1);
  assert.deepEqual(updates.map(job=>job.args),[['s2',false]]);
  const failed = {...subs[1], status:'error', errorMessage:'offline fixture'};
  page.send('subs:changed',[subs[0],failed]);
  updates.shift().resolve(false);
  await ready('!!document.querySelector(".bw-source .issue")');
  assert.deepEqual(await states(),['success','error']);
  await click('.bw-source:last-child [aria-label=预览订阅更新]');
  assert.equal(await js('document.querySelector("[data-status=updating]").textContent'),'获取预览');
  assert.equal(await js('!!document.querySelector(".bw-source .issue")'),false);
  assert.deepEqual(updates[0].args,['s2',true]);
  page.send('subs:changed',subs);
  updates.shift().resolve(true);
  await ready('!document.querySelector(".bw-source[aria-busy=true]")');
  console.log('PASS one active subscription, serial progress between pages, partial failure and preview');

  const quota = {total:1000};
  const low = {total:1000, upload:51, download:899};
  const sample = (first, second) => page.send('subs:changed',
    [{...subs[0],userInfo:first},{...subs[1],userInfo:second}]);
  sample(quota,low);
  await ready('document.querySelector(".bw-source:last-child .bw-sub-usage")?.innerText.includes("剩 50.0 B")');
  assert.equal(await js('!!document.querySelector(".bw-source:first-child .bw-sub-usage progress")'), false);
  await tab('首页');
  const header = 'document.querySelector(".bw-head-actions .bw-link")';
  await ready(header + '?.innerText==="2 个订阅"');
  sample(low,quota);
  await ready(header + '?.innerText.includes("订阅流量剩")');
  sample({...low,expire:Math.floor(Date.now()/1000)-1},quota);
  await ready(header + '?.innerText==="订阅已到期"');

  // The physical backup belongs to a different subscription. Follow the
  // same outlet in the dashboard, the picker and its quiet usage hint.
  const nodes = values['nodes:getAll'];
  const paired = nodes.map(n => n.id==='line0'?{...n,protocolFallbackId:'line5'}:
    n.id==='line5'?{...n,server:nodes[0].server,password:'fixture'}:n);
  values['core:getRuleHealth'] = [{ruleId:'@node-line0',path:'backup'}];
  page.send('nodes:changed',paired);
  await ready('document.querySelector(".bw-select-outlet")?.textContent.includes("中国香港")');
  assert.equal(await js('document.querySelector(".bw-quick-outlet").ariaLabel.includes("中国香港")'),true);
  assert.equal(await js(header + '.innerText'), '2 个订阅');
  page.send('core:ruleHealth',[]);
  await ready(header + '?.innerText==="订阅已到期"');
  values['core:getRuleHealth'] = [];
  page.send('nodes:changed',nodes);
  page.send('subs:changed',subs);
  await ready(header + '?.innerText==="2 个订阅"');
  console.log('PASS partial quotas, quiet active subscription warnings and UDP fallback identity');
}

async function checkMeasurements({ipcMain, js, tab, ready, click}) {
  const probes = hold(ipcMain,'speedtest:latency');
  const saves = hold(ipcMain,'nodes:bulkUpdateFields');
  ipcMain.handle('speedtest:cancel',()=>{});
  const button='.bw-node-measure';
  const position = () => js('document.querySelector(".bw-node-measure").getBoundingClientRect().toJSON()');
  await tab('节点');
  await ready('!!document.querySelector(".bw-node-measure")');
  // This comparison is about the button changing state, not the last
  // sub-pixel of the parent page's entrance. Wait only for its ancestors.
  await js(`Promise.all(document.getAnimations().filter(a => a.transitionProperty === 'translate'
    && a.effect.target.contains(document.querySelector('.bw-node-measure'))).map(a => a.finished.catch(() => {})))`);
  const rect = await position();
  await click(button);
  assert.deepEqual(await position(),rect);
  assert.equal(await js('document.querySelectorAll(".bw-node-card [title*=单独测试]:disabled").length'),6);
  assert.equal(probes.length,4);
  probes.shift().resolve({via:'proxy-probe',latency:31});
  await ready('document.querySelector(".bw-node-count [role=progressbar]")?.getAttribute("aria-valuenow")==="1"');
  assert.equal(await js('document.querySelector("main").innerText.includes("HTTP 31 ms")'),true);
  await click(button);
  assert.equal(await js('document.querySelector(".bw-node-measure:disabled")?.textContent'),'正在停止');
  for (const task of probes.splice(0)) task.resolve({via:'proxy-probe',latency:201});
  await ready('document.querySelector(".bw-node-measure")?.textContent==="保存结果"');
  assert.deepEqual(saves[0].args[0].map(row=>row.id),['line0']);
  saves.shift().resolve(1);
  await ready('!document.querySelector(".bw-node-count [role=progressbar]")');
  assert.deepEqual(await position(),rect);
  console.log('PASS stable node probe, incremental result, stop and save only completed rows');
}

async function checkSingleNode({ipcMain, js, page, values, ready, click, capture}) {
  const tcp = hold(ipcMain,'nodes:ping');
  const http = hold(ipcMain,'speedtest:latency');
  const download = hold(ipcMain,'speedtest:download');
  const save = hold(ipcMain,'nodes:updateFields');
  const abort = hold(ipcMain,'speedtest:cancel');
  const sheet = '.bw-single-speed';
  const submit = sheet+' .bw-probe';
  const active = stage => ready(`!!document.querySelector('.bw-single-speed [data-stage="${stage}"][aria-busy=true]')`);
  const text = () => js('document.querySelector(".bw-single-speed").innerText');
  const bounds = () => js('document.querySelector(".bw-single-speed .bw-probe").getBoundingClientRect().toJSON()');
  await click('.bw-node-card:has(h4 [title^="新加坡"]) [title="单节点测速"]');
  await ready('document.querySelector(".bw-single-speed")?.getAnimations().every(a=>a.playState!=="running")');
  const start = await bounds();
  await click(submit);
  await active('ping');
  assert.deepEqual(tcp[0].args,['edge1.example.org',443]);
  tcp.shift().resolve({time:33});
  await active('latency');
  assert.match(await text(),/33\s*ms/);
  http.shift().resolve({via:'proxy-probe',latency:78});
  await active('download');
  assert.match(await text(),/78\s*ms/);
  assert.deepEqual(await bounds(),start);
  await capture('single-node-progress');
  download.shift().resolve(123000000);
  await ready('!document.querySelector(".bw-single-speed footer button").disabled');
  await click(sheet+' footer button');
  const [id, patch, original] = save[0].args;
  assert.equal(id,'line1');
  assert.equal(original.server,'edge1.example.org');
  assert.deepEqual([patch.ping,patch.httpLatency,patch.downloadSpeed],[33,78,123000000]);
  save.shift().resolve(true);
  await ready('document.querySelector(".bw-single-speed footer button").innerText.includes("已保存")');
  await click(sheet+' [data-stage=latency]');
  await click(submit);
  assert.deepEqual(abort[0].args,['line1']);
  abort.shift().resolve();
  http.shift().resolve({via:'proxy-probe',latency:999});
  await ready('!document.querySelector(".bw-single-speed [aria-busy=true]")');
  assert.match(await text(),/78\s*ms/);
  assert.doesNotMatch(await text(),/999/);
  assert.deepEqual(await bounds(),start);
  await click(sheet+' [aria-label=关闭测速]');
  await ready('!document.querySelector(".bw-single-speed")');

  await click('.bw-node-card:has(h4 [title^="中国香港 · 02"]) [title="单节点测速"]');
  await click(submit);
  await active('latency');
  assert.equal(tcp.length,0);
  assert.match(await text(),/1 \/ 2/);
  const nodes = values['nodes:getAll'];
  page.send('nodes:changed',nodes.map(n=>n.id==='line5'?{...n,server:'other.example.org'}:n));
  await ready('document.querySelector(".bw-single-speed").innerText.includes("配置已变化")');
  const cancelled = await take(abort);
  assert.deepEqual(cancelled.args,['line5']);
  cancelled.resolve();
  http.shift().resolve({via:'proxy-probe',latency:11});
  const outside = () => {
    const point = {x:95,y:150};
    page.sendInputEvent({type:'mouseMove',...point});
    for (const type of ['mouseDown','mouseUp']) page.sendInputEvent({type,...point,button:'left',clickCount:1});
  };
  outside();
  await ready('!document.querySelector(".bw-single-speed")');
  assert.equal(download.length,0);
  assert.equal(save.length,0);
  page.send('nodes:changed',nodes);
  await click('.bw-node-card:has(h4 [title^="东京 · 01"]) [title="单节点测速"]');
  await click(sheet+' [data-stage=latency]');
  await active('latency');
  outside();
  const closing = await take(abort);
  assert.deepEqual(closing.args,['line0']);
  closing.resolve();
  http.shift().resolve({via:'proxy-probe',latency:123});
  await ready('!document.querySelector(".bw-single-speed")');
  assert.equal(await js('document.querySelector("main").dataset.page'),'nodes');
  console.log('PASS single-node stage results, save without switching, cancel and UDP configuration change');
}

async function checkLongLists({values, page, win, js, tab, ready, press}) {
  const [width,height] = win.getContentSize();
  const nodes = values['nodes:getAll'];
  const list = Array.from({length:96}, (_,i)=>({
    ...nodes[i%nodes.length], id:'line'+i, name:'长名称测试'.repeat(8)+i,
    server:'edge'+i+'.very-long-hostname.example.org',httpLatency:230,downloadSpeed:178392821,
  }));
  const scroll = top => js(`new Promise(resolve=>{
    const main=document.querySelector("main");
    main.scrollTo({top:${top},behavior:"instant"});
    requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>
      resolve({height:main.scrollHeight,top:main.scrollTop,limit:main.scrollHeight-main.clientHeight}))));
  })`);
  const check = async selector => {
    await ready('document.querySelectorAll("'+selector+'").length===96');
    const first = await scroll(0);
    const last = await scroll(1e6);
    assert.ok(first.limit>0 && Math.abs(last.top-last.limit)<=1,selector+' must reach its last row');
    assert.equal(last.height,first.height,selector+' must keep its scroll range');
    assert.equal((await scroll(0)).height,first.height);
  };
  page.send('nodes:changed',list);
  await check('[data-long-list] > .bw-node-card');
  await tab('测速');
  win.setContentSize(1024,660);
  await ready('innerWidth===1024');
  await check('[data-long-list] > .bw-speed-card');
  assert.equal(await js('new Set([...document.querySelectorAll(".bw-speed-card .bw-node-metrics")[0].children].map(el=>el.offsetTop)).size'),
    1,'Keep all three metrics on the same row in the smallest 3-column grid');
  win.setContentSize(980,660);
  await ready('innerWidth===980');
  await press('列表');
  await check('.bw-speed-table[data-long-list] tbody tr');
  assert.equal(await js('(()=>{const box=document.querySelector(".bw-speed-table").parentElement;return box.scrollWidth<=box.clientWidth})()'),
    true,'The action column must be visible at the minimum desktop width');
  assert.equal(await js('document.querySelector(".bw-speed-table tbody td:nth-child(2)").title'),
    'VLESS · '+list[0].server+':443');
  await press('卡片');
  win.setContentSize(width,height);
  await ready('innerWidth==='+width+' && innerHeight==='+height);
  page.send('nodes:changed',nodes);
  await ready('document.querySelectorAll(".bw-speed-card").length===6');
  console.log('PASS long node and measurement lists retain scroll geometry and full addresses');
}

async function checkVpn({ipcMain, values, page, js, tab, ready, click, press}) {
  const vpn = values['vpn:snapshot'], office = vpn.states.office0;
  const stops = hold(ipcMain,'vpn:disconnect');
  const starts = hold(ipcMain,'vpn:connect');
  const action = '.bw-access-row:first-child .bw-access-action';
  const state = phase => ready('document.querySelector(".bw-access-row")?.dataset.status==="'+phase+
    '" && document.querySelector(".vpn-global-status .bw-vpn-signal")?.dataset.state==="'+phase+'"');
  const publish = phase => {
    office.state = phase;
    page.send('vpn:state',office);
  };
  await tab('首页');
  await click(action);
  await state('connected');
  await press('保持连接');
  await ready('!document.querySelector("[role=alertdialog]")');
  assert.equal(stops.length,0);
  await click(action);
  await press('确认断开');
  await state('stopping');
  assert.equal(await js('document.querySelectorAll(".vpn-global-status .bw-vpn-signal").length'),1);
  assert.equal(await js('document.querySelector(".vpn-global-status").textContent.includes("正在断开")'),true);
  await tab('VPN 接入');
  await ready('document.querySelector(".vpn-session-status")?.textContent.includes("正在断开")');
  // A confirmation authorizes only this connected session, even across page changes.
  assert.deepEqual(stops[0].args,['office0',[{profileId:'office0',state:'connected',generation:office.generation}]]);
  publish('idle');
  await ready('!!document.querySelector(".vpn-connect-actions [type=submit]")');
  // A switch must preserve the panel, but reset its sensitive inputs even
  // when moving between two profiles using the same login form.
  await js(`window.panel=document.querySelector(".vpn-detail-column");
    const field=document.querySelector("#vpn-login-password");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'placeholder');
    field.dispatchEvent(new Event("input",{bubbles:true}));void 0`);
  await click('.vpn-profile-item:nth-child(2)');
  await ready('document.querySelector(".vpn-connection-identity").textContent.includes("研发中心")');
  assert.equal(await js('document.querySelector(".vpn-detail-column")===window.panel'),true);
  await click('.vpn-profile-item:first-child');
  await ready('document.querySelector("#vpn-login-password")?.value===""');
  await tab('首页');
  // The session is already idle, even when the original RPC hasn't returned.
  await click(action);
  await state('starting');
  assert.equal(starts.length,1);
  stops.shift().resolve();
  office.generation++;
  publish('authenticating');
  await state('authenticating');
  assert.equal(await js('document.body.innerText.includes("已断开「总部办公」")'),false);
  assert.equal(await js('!!document.querySelector(".bw-access-row .bw-vpn-signal[data-moving=true]")'),true);
  publish('connected');
  await state('connected');
  starts.shift().resolve();
  console.log('PASS confirmation, delayed VPN transitions across pages and early state events');
}
