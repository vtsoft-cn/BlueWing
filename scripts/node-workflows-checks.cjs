const assert = require('node:assert/strict');
const {hold, take} = require('./desktop-ipc-hold.cjs');

const query = '.bw-node-search input';
const key = (js, name, ctrl = false) => js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,key:' +
  JSON.stringify(name) + ',ctrlKey:' + ctrl + '}))');

module.exports = async function workflows(env) {
  const source = env.values['nodes:getAll'].map((n,i) => ({...n, starred:i === 2, uuid:'741d98ef-80dd-497f-bb17-30946c23a35d'}));
  await checkPicker(env, source);
  // The first visit to each split page is deliberately delayed by the fixture.
  // Check every committed DOM update, not only the eventual screenshot.
  await env.js(`(() => {
    window.blankTransitions = 0;
    window.routeObserver = new MutationObserver(() => {
      const main = document.querySelector('main');
      if (!main || main.style.display === 'none' || !main.querySelector('.bw-content') ||
          [...document.querySelectorAll('p[role=status]')].some(p => p.textContent==='正在打开页面…')) {
        window.blankTransitions++;
      }
    });
    window.routeObserver.observe(document.body,{childList:true,subtree:true});
  })()`);
  await checkCards(env, source);
  await checkImport(env);
  await checkDrop(env);
  await checkDiagnosis(env);
  await checkDNS(env);
  assert.equal(await env.js('window.routeObserver.disconnect();window.blankTransitions'),0,'cold page switch blanked the current page');
  console.log('Desktop search, outlet selection, favorites, clipboard, import, rule drop and diagnostic navigation / DNS passed');
};

async function checkPicker({ipcMain, values, page, click, js, ready, fill, capture, tab}, source) {
  const changes = hold(ipcMain, 'nodes:setActiveId');
  const many = Array.from({length:720}, (_, i) => i < source.length ? source[i] :
    {...source[1], id:'more'+i, name:'新加坡 · '+String(i+1).padStart(3,'0')});
  // Identical provider labels must remain distinguishable, even if they
  // resolve to the very same host. Virtualization must not merge them.
  Object.assign(many[719], {name:many[718].name, groupId:'s2'});
  page.send('nodes:changed', many);
  await click('.bw-select-outlet');
  await ready('document.querySelector("[role=option]")?.ariaSetSize==="721"');
  const panel = 'document.querySelector(".bw-outlets")';
  const focus = 'document.activeElement';
  const list = 'document.querySelector(".bw-outlet-list")';
  const pointed = 'document.querySelector(".bw-outlet-list [data-pointed]")';
  await ready(focus + '.getAttribute("role")==="combobox"');
  const top = await js(panel + '.offsetTop');
  await js(list + '.scrollTop=65536');
  await ready('!!document.querySelector("[aria-posinset=\\"721\\"]")');
  assert.ok(await js(list + '.children[0].children.length <= 16'));
  assert.deepEqual(await js('[...document.querySelectorAll(".bw-outlet-track [role=option]")].slice(-2).map(row=>row.querySelector("small[title]").title)'),
    ['城市专线 · edge1.example.org:443', '备用线路 · edge1.example.org:443']);
  await js('document.querySelector("[aria-posinset=\\"719\\"]").dispatchEvent(new PointerEvent("pointermove",{bubbles:true}))');
  await ready(pointed + '?.ariaPosInSet==="719"');
  assert.equal(await js('document.querySelector(".bw-outlet-track").hasAttribute("data-slide")'), false);
  await js('document.querySelector("[aria-posinset=\\"720\\"]").dispatchEvent(new PointerEvent("pointermove",{bubbles:true}))');
  await ready('!!document.querySelector(".bw-outlet-track[data-slide]")');
  await fill(query, '日本 vless');
  await ready(list + '.querySelectorAll("button").length===2');
  await capture('outlet-search');
  assert.equal(await js(panel + '.offsetTop'), top);
  await key(js,'Escape');
  await ready(focus + '.value==="" && !!' + panel);
  await click('.bw-only-stars');
  await ready(list + '.querySelectorAll("button").length===1');
  assert.ok(await js(list + '.innerText.includes("中国香港")'));
  await click('.bw-outlets .bw-line .bw-link');
  await ready(pointed + '?.ariaSelected==="true"');
  assert.equal(await js(list + '.scrollTop'), 0);
  await js(list + '.scrollTop=65536');
  await ready('!' + pointed);
  await key(js,'Enter');
  await ready(pointed + '?.ariaPosInSet>700');
  assert.equal(changes.length, 0);
  await js('document.querySelector(".bw-node-search input").focus()');
  await fill(query, '东京 VLESS');
  await key(js,'ArrowDown');
  await ready(pointed + '?.ariaPosInSet==="1"');
  await key(js,'ArrowDown');
  await ready(pointed + '?.innerText.includes("东京 · 02")');
  await key(js,'Enter');
  const chosen = await take(changes);
  assert.equal(chosen.args[0], 'line4');
  values['nodes:getActiveId'] = 'line4';
  chosen.resolve(true);
  await ready('!' + panel);
  page.send('nodes:changed', source);
  await tab('设置');
  await js('document.querySelector(".bw-quick-outlet").focus()');
  await key(js,'k',true);
  await ready(focus + '.getAttribute("role")==="combobox"');
  await click('.bw-recent-outlets');
  await ready(list + '.querySelectorAll("button").length===2');
  assert.deepEqual(await js('[...document.querySelectorAll(".bw-outlet-track strong")].map(s=>s.textContent)'),
    ['东京 · 02', '东京 · 01']);
  await fill('.bw-outlets input','日本');
  await key(js,'k',true);
  assert.equal(await js('document.querySelectorAll(".bw-outlets").length'),1);
  await key(js,'Escape');
  await key(js,'Escape');
  await ready('!' + panel + ' && document.activeElement.matches(".bw-quick-outlet")');
  assert.equal(await js('document.querySelector("main").dataset.page'),'settings');
  assert.equal(changes.length,0);
}

async function checkCards({ipcMain, page, ready, js, tab, click, fill}, source) {
  const changes = hold(ipcMain, 'nodes:updateFields');
  await tab('节点');
  await fill(query,'城市专线 日本');
  await ready('document.querySelectorAll(".bw-node-star").length===1');
  await click('.bw-node-star');
  const save = await take(changes);
  assert.equal(save.args[0], 'line0');
  assert.deepEqual(save.args[1], {starred:true});
  assert.equal(save.args[2].id, save.args[0]);
  await ready('!!document.querySelector(".bw-node-star:disabled")');
  source[0].starred = true;
  page.send('nodes:changed',source);
  save.resolve(true);
  await ready('!!document.querySelector(".bw-node-star[aria-pressed=true]:enabled")');
  await click('.bw-clear-search');
  await click('.bw-only-stars');
  await ready('document.querySelectorAll(".bw-node-star").length===2');
  // Never read or change the user's clipboard.
  await js('Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:s=>new Promise((resolve,reject)=>{window.copy={s,resolve,reject}})}});void 0');
  const copy = 'button[title=复制节点分享链接]';
  await click(copy);
  assert.equal(await js('!!document.querySelector(".bw-copy-ok")'), false);
  await js('window.copy.reject(new Error("denied"));void 0');
  await ready('!!document.querySelector(".bw-toast [role=alert]")');
  assert.equal(await js('!!document.querySelector(".bw-copy-ok")'), false);
  await click(copy);
  await js('window.copy.reject(new Error("denied"));void 0');
  await ready('document.querySelector(".bw-toast-count")?.innerText==="×2"');
  assert.equal(await js('document.querySelectorAll(".bw-toast").length'),1);
  await click('.bw-toast-close');
  await ready('!document.querySelector(".bw-toast")');
  await js('delete window.copy');
  await click(copy);
  await ready('window.copy?.s.startsWith("vless://")');
  await js('window.copy.resolve()');
  await ready('!!document.querySelector(".bw-copy-ok")');
  await js('delete navigator.clipboard');
  await tab('测速');
  await click('.bw-only-stars');
  await fill(query,'日本');
  await ready('document.querySelectorAll(".bw-speed-card,.bw-speed-table tbody tr").length===1 && !!document.querySelector(".bw-speed-card [title=\\"东京 · 01\\"],.bw-speed-table [title=\\"东京 · 01\\"]")');
}

async function checkImport({ipcMain,values,page,ready,js,tab,click,press,fill,capture}) {
  const reads = hold(ipcMain,'backup:quickImport');
  const feeds = hold(ipcMain,'subs:update');
  const data = '{"nodes":[]}';
  const review = {state:'preview', message:'检查导入内容', revision:'v1',
    counts:{nodes:2,groups:1,rules:0,appRules:0}, duplicate:1, skipped:0, notes:[],
    pairs:[{id:'main-1',primary:'东京 · 01',backup:'东京 · UDP'}, {id:'main-2',primary:'新加坡 · 02',backup:'新加坡 · UDP'}]};
  await tab('节点');
  const importAction = '.bw-nodes .bw-node-add > button.bw-primary';
  await ready('!!document.querySelector("' + importAction + '")');
  assert.equal(await js('document.querySelector("' + importAction + '").textContent.trim()'),'导入节点或订阅');
  await click(importAction);
  await ready('!!document.querySelector("dialog.bw-import-modal:modal .bw-sync-button")');
  await ready('!!document.querySelector("dialog.bw-import-modal:modal .bw-import-text textarea")');
  await fill('.bw-import-text textarea',data);
  await key(js,'Enter',true);
  const read = await take(reads);
  assert.deepEqual(read.args,[data,'review']);
  read.resolve(review);
  await click('.bw-import-review input');
  await click('.bw-import-review .bw-primary');
  const confirm = await take(reads);
  assert.deepEqual(confirm.args,[data,{revision:'v1',pairIds:['main-2']}]);
  await ready('document.querySelectorAll(".bw-import-review input:disabled").length===2');
  await js('document.querySelector("dialog.bw-import-modal").requestClose()');
  await ready('!!document.querySelector("dialog.bw-import-modal:modal:not([data-exiting])")');
  confirm.resolve({state:'error',message:'配置暂时无法写入'});
  await ready('!!document.querySelector(".bw-import-result.error")');
  assert.equal(await js('document.querySelector(".bw-import-review input").checked'),false);
  await capture('import-retry');
  await click('.bw-import-review .bw-primary');
  const retry = await take(reads);
  assert.deepEqual(retry.args,confirm.args);
  retry.resolve({...review,revision:'v2',message:'本机配置已变化，请重新确认'});
  await ready('document.querySelector(".bw-import-review")?.innerText.includes("重新确认")');
  assert.equal(await js('document.querySelector(".bw-import-review input").checked'),false);
  await click('.bw-import-review .bw-button');
  await ready('document.querySelector(".bw-import-text textarea")?.value===' + JSON.stringify(data));
  await js('document.querySelector("dialog.bw-import-modal").requestClose()');
  await ready('!document.querySelector("dialog.bw-import-modal")');

  page.send('subs:changed',[]);
  await tab('订阅');
  await ready('!!document.querySelector(".bw-sub-import:not([inert])")');
  await ready('!!document.querySelector(".bw-import-text textarea")');
  await fill('.bw-import-text textarea','https://first.invalid/sub\nhttps://second.invalid/sub');
  await click('.bw-import-text button');
  const direct = await take(reads);
  assert.equal(direct.args[1],undefined);
  page.send('subs:changed',values['subs:getAll']);
  await ready('document.querySelectorAll(".bw-source").length===2');
  direct.resolve({state:'done',message:'已添加 2 个订阅',notes:['已有节点已保留。'],subscriptions:['s1','s2']});
  await ready('!!document.querySelector(".bw-sub-import:not([inert]) .bw-import-result.done")');
  await press('更新订阅');
  const one = await take(feeds);
  assert.equal(one.args[0],'s1');
  one.resolve(true);
  const two = await take(feeds);
  assert.equal(two.args[0],'s2');
  two.resolve(false);
  await press('重试失败项');
  const again = await take(feeds);
  assert.equal(again.args[0],'s2');
  again.resolve(true);
  await ready('document.querySelector(".bw-import-result").innerText.includes("已更新 2 个订阅")');
  assert.equal(await js('document.querySelector(".bw-import-result").innerText.includes("已有节点已保留")'),true);
  assert.equal(feeds.length,0);
  assert.equal(reads.length,0);
  await capture('subscriptions-import');
}

async function checkDiagnosis({ipcMain,page,values,tab,ready,press,js,fill,click,capture}) {
  ipcMain.handle('routing:lookup',()=>({}));
  const rules = Array.from({length: 32},(_,i) => ({
    id:'direct-'+i, name:'开发环境 '+(i+1), enabled:true, domains:['*.team'+i+'.example.org'], outbound:'direct',
  }));
  const hosts = rules.map((r,i) => ({id:'host-'+i,domain:r.domains[0],ip:'192.168.20.' + (i+1),enabled:true}));
  values['routing:getRules'] = rules;
  values['dns:get'] = {...values['dns:get'],hosts};
  page.send('rules:changed', rules);
  page.send('dns:changed', values['dns:get']);
  await tab('连接诊断');
  const dest = 'https://api.team28.example.org:8443';
  const selector = 'input[aria-label="网站或 IP 地址"]';
  const target = 'document.querySelector("[data-diagnostic-match]")';
  const matches = 'document.querySelectorAll(".bw-match-list button")';
  const field = 'document.querySelector(' + JSON.stringify(selector) + ')';
  const application = 'document.querySelector("select[aria-label=排查应用]")';
  const labels = () => js('[...'+application+'.options].map(option=>option.label)');
  const before = await labels();
  const point = await js('(()=>{const r='+application+'.getBoundingClientRect();return {x:Math.round(r.right-20),y:Math.round(r.top+r.height/2)}})()');
  page.sendInputEvent({...point, type:'mouseDown', button:'left', clickCount:1});
  page.sendInputEvent({...point, type:'mouseUp', button:'left', clickCount:1});
  await ready(application + '.matches(":open")');
  const stats = {downloadSpeed:8192,uploadSpeed:0,totalDownload:1e8,totalUpload:1e3};
  page.send('core:traffic',{...stats,uptime:70,latency:51,applicationStatus:'ready',activeConnections:1,
    applications:[{...stats,name:'late-arrival.exe',recentDownload:1024,recentUpload:0,paths:[]}]});
  await capture('diagnostic-picker');
  assert.deepEqual(await labels(),before,'Traffic refresh moved an open menu');
  page.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  page.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await ready('!'+application+'.matches(":open") && '+application+'.innerText.includes("late-arrival")');
  // Regression: Chromium base-select used to put both children against
  // the top edge. A long process name must also leave room for the arrow.
  assert.equal(await js(`(() => {
    const el = document.querySelector('select[aria-label=排查应用]');
    const old = el.value;
    const row = new Option('Example Work Account Authentication Service '.repeat(8), 'fixture-long');
    el.add(row);
    try {
      el.value = row.value;
      const face = el.querySelector('selectedcontent');
      const arrow = el.querySelector('svg').getBoundingClientRect();
      const label = face.getBoundingClientRect(), box = el.getBoundingClientRect();
      return face.scrollWidth > face.clientWidth && label.right < arrow.left &&
        Math.abs(label.top + label.bottom - box.top - box.bottom) <= 2 &&
        Math.abs(arrow.top + arrow.bottom - box.top - box.bottom) <= 2 &&
        el.scrollHeight === el.clientHeight && el.offsetHeight === 40;
    } finally { row.remove(); el.value = old; }
  })()`), true, 'A long application name displaced the label or chevron');
  async function assertFocused(kind) {
    await ready(target + '?.matches(".' + kind + '") && document.activeElement===' + target);
    await ready('(()=>{const row='+target+'.getBoundingClientRect(),box=document.querySelector("main").getBoundingClientRect();return row.top>=box.top && row.bottom<=box.bottom})()');
    assert.equal(await js('document.querySelectorAll("[data-diagnostic-match]").length'),1);
    assert.equal(await js('document.body.innerText.includes("redacted-fixture")'),false);
  }
  await fill(selector, dest + '/not-forwarded?key=redacted-fixture#fragment');
  await js(field + '.focus()');
  await key(js, 'k', true);
  assert.equal(await js('!!document.querySelector(".bw-outlets")'), false, 'Ctrl+K belongs to the text field');
  await click('.bw-quick-outlet');
  await key(js,'Escape');
  await ready('!document.querySelector(".bw-outlets")');
  assert.equal(await js(field + '.value'), dest + '/not-forwarded?key=redacted-fixture#fragment');
  await press('检查');
  await ready(matches + '.length===2');
  await fill('select[aria-label="排查应用"]','firefox');
  await js('document.querySelector("select[aria-label=排查应用]").dispatchEvent(new Event("change",{bubbles:true}))');
  await click('.bw-match-list button:first-child');
  await assertFocused('bw-host');
  assert.equal(await js(target + '.querySelector("input").value'),'*.team28.example.org');
  assert.equal(await js('document.querySelector(".bw-dns-match").innerText.includes("192.168.20.29")'),true);
  await capture('inspect-dns');
  await press('返回诊断');
  await ready(matches + '.length===2');
  await ready('document.activeElement === '+matches+'[0] && document.activeElement.matches("[data-diagnostic-match]")');
  assert.equal(await js(field + '.value'),dest);
  assert.equal(await js('document.querySelector("select[aria-label=排查应用]").value'),'firefox');
  await click('.bw-match-list button:last-child');
  await assertFocused('bw-rule');
  assert.equal(await js(target + '.innerText.includes("开发环境 29")'),true);
  await capture('inspect-rule');
  await fill('input[aria-label=搜索规则]','未匹配');
  await ready('!' + target);
  await click('.bw-diagnostic-return button:nth-of-type(2)');
  await assertFocused('bw-rule');
  page.send('rules:changed',rules.filter(rule=>rule.id!=='direct-28'));
  await ready('document.querySelector(".bw-diagnostic-return").innerText.includes("找不到")');
  assert.equal(await js('!!'+target),false);
  await click('[aria-label=结束定位]');
  await ready('!document.querySelector(".bw-diagnostic-return")');
  await tab('连接诊断');
  assert.equal(await js(field + '.value'),'');
  await tab('DNS');
  assert.equal(await js('!!document.querySelector(".bw-diagnostic-return")'),false);
  assert.equal(await js('document.querySelector("input[aria-label=测试域名]").value'),'');
}

// A drag used to play three times: preview, spring back during IPC, then
// move again after confirmation. Sample the actual row through both replies.
async function checkDrop({ipcMain,values,tab,ready,js,click}) {
  await tab('网站分流');
  const pending = hold(ipcMain, 'care:inspect');
  const before = values['routing:getRules'].map(rule=>rule.id);
  for (const confirm of [false, true]) {
    await ready('!!document.querySelector(".bw-rule-drag[draggable=true]")');
    await js(`(()=>{
      const list=document.querySelector('.bw-sites-list'), first=list.children[0], third=list.children[2];
      const grip=first.querySelector('.bw-rule-drag'), transfer=new DataTransfer();
      const offset=third.offsetTop - first.offsetTop + third.offsetHeight - first.offsetHeight;
      const start=first.getBoundingClientRect().top, end=third.getBoundingClientRect().bottom-4;
      window.dragSample=()=>Math.round(first.getBoundingClientRect().top-list.getBoundingClientRect().top);
      window.plannedOffset=offset;
      window.simDrag=type=>{
        const grabbing=type==='dragstart'||type==='dragend';
        (grabbing?grip:list).dispatchEvent(new DragEvent(type,{
          dataTransfer:transfer,bubbles:true,cancelable:true,clientX:300,clientY:grabbing?start+8:end,
        }));
      };
      window.simDrag('dragstart');
    })()`);
    await ready('!!document.querySelector(".bw-rule[data-dragging=true]")');
    await js("window.simDrag('dragover')");
    await ready('window.plannedOffset>0 && Math.abs(window.dragSample()-window.plannedOffset)<1');
    await js("window.simDrag('drop');window.simDrag('dragend')");
    const check = await take(pending);
    const deviation = () => js(`new Promise(resolve=>{
      let count=0, max=0;
      function sample(){
        max=Math.max(max,Math.abs(window.dragSample()-window.plannedOffset));
        if(++count<8) requestAnimationFrame(sample); else resolve(max);
      }
      sample();
    })`);
    assert.ok(await deviation() <= 2, 'The released rule moved before the policy check');
    assert.deepEqual(values['routing:getRules'].map(rule=>rule.id),before);
    check.resolve(values['care:inspect']);
    await ready('!!document.querySelector(".bw-care-dialog")');
    assert.ok(await deviation() <= 2, 'The preview returned to the original slot');
    assert.ok(await js('!!document.querySelector(".bw-rule[data-placed-rule]")'));
    await click('.bw-care-dialog footer ' + (confirm ? '.bw-primary' : '.bw-button'));
    await ready('!document.querySelector(".bw-sites-list[data-placing]")');
    if (!confirm) {
      await ready('window.dragSample()===0');
      assert.deepEqual(values['routing:getRules'].map(rule=>rule.id),before);
    } else {
      assert.ok(await deviation() <= 2, 'The drop replayed after applying');
      assert.deepEqual(values['routing:getRules'].map(rule=>rule.id),[before[1],before[2],before[0],...before.slice(3)]);
    }
  }
  await js('delete window.simDrag;delete window.dragSample;delete window.plannedOffset');
  ipcMain.removeHandler('care:inspect');
  ipcMain.handle('care:inspect',()=>values['care:inspect']);
}

// The resolver is deliberately slow. Typing is allowed and never sends a
// request on its own, and the first request's reply cannot replace the second.
async function checkDNS({ipcMain,ready,js,fill,press,capture}) {
  const lookups = hold(ipcMain,'dns:testResolve');
  const input = 'input[aria-label=测试域名]';
  const direct = '[aria-label="直连 DNS"]';
  const original = await js('document.querySelector(' + JSON.stringify(direct) + ').value');
  await fill(direct,'udp://1.1.1.1:0');
  await js('document.querySelector(' + JSON.stringify(direct) + ').dispatchEvent(new FocusEvent("focusout",{bubbles:true}))');
  await ready('!!document.querySelector(".bw-pref-field [role=alert]")');
  assert.equal(await js('document.querySelector(' + JSON.stringify(direct) + ').value'),'udp://1.1.1.1:0');
  await js('document.querySelector(' + JSON.stringify(direct) + ').focus()');
  await key(js,'Escape');
  await ready('!document.querySelector(".bw-pref-field [role=alert]")');
  assert.equal(await js('document.querySelector(' + JSON.stringify(direct) + ').value'),original);

  await fill(input,'first.invalid');
  assert.equal(lookups.length,0);
  await press('查询本机');
  const first = await take(lookups);
  assert.equal(first.args[0],'first.invalid');
  await ready('!!document.querySelector(".bw-dns-lookup form[aria-busy=true] input:enabled")');
  await fill(input,'api.team28.example.org');
  await press('定位映射');
  await ready('document.activeElement.matches(".bw-host")');
  assert.equal(await js('document.activeElement.querySelector("input").value'),'*.team28.example.org');
  assert.equal(lookups.length,0);

  await js('document.querySelector("input[aria-label=测试域名]").focus()');
  await fill(input,'second.invalid');
  await press('查询本机');
  const second = await take(lookups);
  second.resolve({success:true,allIps:['192.0.2.16','2001:db8::16'],latency:0});
  await ready('document.querySelector(".bw-lookup-result").innerText.includes("2001:db8::16")');
  first.resolve({success:false,error:'Earlier reply'});
  await capture('dns-latest');
  const reply = await js('document.querySelector(".bw-lookup-result").innerText');
  assert.match(reply,/192.0.2.16.*2001:db8::16/);
  assert.match(reply,/0 ms/);
  assert.doesNotMatch(reply,/Earlier reply/);
}
