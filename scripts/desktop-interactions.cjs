// Run against the compiled preload and renderer in desktop-ui-smoke's isolated
// BrowserWindow. This never starts a core or opens a network connection.
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

module.exports = async function interactions({ipcMain, page, js, ready, click, press, tab, fill, vpn}) {
  const send = (type,x,y) => page.sendInputEvent({type,button:'left',clickCount:1,x,y});
  const outside = () => {
    send('mouseDown',42,370);
    send('mouseUp',42,370);
  };
  let drags = 0;
  const drag = () => { drags++; };
  ipcMain.on('window:drag-begin',drag);
  await tab('首页');
  await click('.bw-select-outlet');
  await wait(260);
  send('mouseDown',42,370);
  send('mouseMove',122,370);
  send('mouseUp',122,370);
  await wait(260);
  assert.ok(await js('!!document.querySelector(".bw-outlets")'), 'Drag must not confirm or dismiss');
  outside();
  await ready('!document.querySelector(".bw-outlets")');
  await ready('document.activeElement.matches(".bw-select-outlet")');
  assert.equal(drags,0);
  ipcMain.off('window:drag-begin',drag);

  // Interrupt the opening transition at a known point, then finish the
  // reversed transition. A fixed dismissal timer leaves an invisible blocker.
  const reversal = await js(`(async () => {
    const button = document.querySelector('.bw-quick-outlet');
    button.focus();
    button.click();
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await frame();
    await frame();
    const dialog = document.querySelector('.bw-outlets');
    const layer = dialog.parentElement;
    if (document.documentElement.hasAttribute('data-reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      dialog.querySelector('[aria-label="关闭"]').click();
      return null;
    }
    const fade = layer.getAnimations().find(a => a.transitionProperty === 'opacity');
    if (!fade) throw new Error('Missing opacity transition');
    fade.pause();
    fade.currentTime = 40;
    const start = Number(getComputedStyle(layer).opacity);
    dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    await frame();
    const reversed = Number(getComputedStyle(layer).opacity);
    const back = layer.getAnimations().find(a => a.transitionProperty === 'opacity');
    back?.finish();
    await frame();
    await frame();
    return {start, reversed, stuck:layer.isConnected};
  })()`);
  if (reversal) {
    assert.ok(reversal.start > 0 && reversal.reversed <= reversal.start + .01, JSON.stringify(reversal));
    assert.equal(reversal.stuck, false, 'Exit must release the overlay on transition completion');
  }
  await ready('!document.querySelector(".bw-outlets") && document.activeElement.matches(".bw-quick-outlet")');

  let count = 0;
  const records = Array.from({length:1000},(_,i) => ({
    id:String(i),level:'info',source:'core',timestamp:new Date().toISOString(),
    message:'Log '+i+'! '+(i%13?'short':'variable height '.repeat(80)),
  }));
  ipcMain.removeHandler('log:read');
  ipcMain.handle('log:read',(_,id)=>{
    count++;
    const start=records.findIndex(row=>row.id===id);
    return {reset:start<0,entries:records.slice(start+1)};
  });
  await tab('日志');
  await ready('document.querySelector(".bw-log-lines")?.textContent.includes("Log 999!")');
  assert.ok(await js('document.querySelectorAll(".bw-log-line").length < 60'));
  await js('document.querySelector(".bw-log-lines").scrollTop=0');
  await ready('document.querySelector(".bw-log-lines").textContent.includes("Log 0!")');
  await click('[aria-label="暂停刷新"]');
  const paused=count;
  records.shift();
  records.push({...records[0],id:'1000',message:'Next entry'});
  await wait(860);
  assert.equal(count, paused);
  await click('[aria-label="继续刷新"]');
  await ready('document.querySelector(".bw-log-lines").textContent.includes("Next entry")');
  await fill('[aria-label="搜索日志"]','Log 725!');
  await ready('document.querySelectorAll(".bw-log-line").length===1');
  await click('[aria-label="清空日志"]');
  await ready('!!document.querySelector("[role=alertdialog]")');
  outside();
  await ready('!document.querySelector("[role=alertdialog]")');
  assert.ok(await js('document.querySelector(".bw-log-lines").textContent.includes("Log 725!")'));

  const snapshot = flip => {
    const items=['chrome.exe','msedge.exe','xftp.exe'].map((name,i)=>{
      const downloadSpeed=(i===Number(flip)?5000000:100)+i;
      const usage={downloadSpeed,uploadSpeed:20,totalDownload:9000000,totalUpload:400};
      return {name,...usage,paths:[{tag:'node-line0',active:2,final:true,...usage}]};
    });
    page.send('core:traffic',{applications:flip?items.reverse():items,downloadSpeed:5000203,uploadSpeed:60,
      totalDownload:27000000,totalUpload:1200,uptime:3100,latency:38,applicationStatus:'ready',activeConnections:6});
  };
  snapshot(false);
  await tab('流量路径');
  const stopped=count;
  const selected=()=>js('document.querySelector(".bw-paths h3")?.textContent');
  const order=()=>js('[...document.querySelectorAll(".bw-app-list button")].map(b=>b.querySelector("span:nth-child(2)").title.split(String.fromCharCode(10))[0])');
  const initial=await order();
  assert.equal(initial[0],'chrome.exe');
  await click('.bw-auto-order');
  await ready('document.querySelector(".bw-auto-order").ariaPressed==="false"');
  snapshot(true);
  await ready('document.querySelector(".bw-app-list button:nth-child(3)")?.textContent.includes("MB/s")');
  assert.deepEqual(await order(),initial);
  assert.equal(await selected(),'Google Chrome');
  await click('.bw-auto-order');
  await ready('document.querySelector(".bw-auto-order").ariaPressed==="true"');
  assert.equal((await order())[0],'msedge.exe');
  assert.equal(await selected(),'Google Chrome');
  await click('.bw-app-list button');
  snapshot(false);
  await wait(860);
  assert.equal(await selected(),'Microsoft Edge');
  const liveOrder=await order();
  await press('累计');
  assert.deepEqual(await order(), liveOrder, 'equal totals should keep previous ranks');
  assert.ok(await js('document.querySelector(".bw-usage-metrics span").textContent.includes("已下载")'));
  assert.equal(await selected(),'Microsoft Edge');
  assert.equal(count,stopped,'log reader should stop off page');
  console.log('PASS backdrop cancellation, bounded log rendering, paused and offscreen reads, stable traffic selection');
  await checkVpnActions({ipcMain,page,js,ready,click,press,tab,fill,vpn});
};

async function checkVpnActions({ipcMain,page,js,ready,click,press,tab,fill,vpn}) {
  const snapshot = vpn, {states} = snapshot;
  const quick = [];
  const stateEvent = (id,phase, challenge) => {
    Object.assign(states[id], {state:phase,challenge});
    snapshot.state = challenge ? states[id] : states.office0;
    page.send('vpn:state', snapshot.state);
  };
  ipcMain.handle('vpn:connect',async (_event, id, secret) => {
    quick.push(['connect', id, !!secret]);
    if(id==='office1') {
      const challenge = {id:'test-challenge',generation:2,profileId:id,kind:'otp',title:'请输入动态口令',expiresAt:Date.now()+120000};
      stateEvent(id,'waiting_user',challenge);
    } else stateEvent(id,'connected');
  });
  ipcMain.handle('vpn:disconnect',(_event,id)=>{
    quick.push(['disconnect',id]);stateEvent(id,'idle');
  });
  try {
    await tab('首页');
    const statesOfRows = () => js('Array.from(document.querySelectorAll(".bw-access-row .bw-access-action"),b=>b.getAttribute("aria-label"))');
    const quickReady = async (id,phase) => ready('document.querySelectorAll(".bw-access-row")['+id+']?.dataset.status==="'+phase+'"');
    const home = () => js('document.querySelector("main").dataset.page');
    const first='.bw-access-row:first-child .bw-access-action';
    const second='.bw-access-row:nth-child(2) .bw-access-action';
    await quickReady(1,"idle");
    assert.equal(await js('(()=>{const l=document.querySelector(".bw-company-list");return l.scrollWidth-l.clientWidth})()'),0);
    assert.deepEqual(await statesOfRows(), ['断开 总部办公','连接 研发中心']);
    await click('.bw-access-row:nth-child(2) strong');
    assert.equal(await home(),'dashboard');
    await click(second);
    await ready('document.querySelector("#bw-quick-secret")');
    assert.equal(await home(),'dashboard');
    assert.equal(quick.length,0);
    await click('.bw-quick-password [aria-label="关闭密码输入"]');
    await ready('!document.querySelector(".bw-quick-password")');
    assert.equal(quick.length,0);
    await click(second);
    await fill('#bw-quick-secret','offline-fixture');
    await click('.bw-quick-password [type="submit"]');
    await ready('document.querySelector(".vpn-auth-dialog")');
    assert.equal(await home(),'dashboard');
    assert.deepEqual(quick,[['connect','office1',true]]);
    await click('[aria-label="收起身份验证"]');
    await wait(360);
    await click(second);
    await quickReady(1,'idle');
    await ready('!document.querySelector(".vpn-auth-dialog")');
    assert.equal(await home(),'dashboard');
    assert.equal(states.office0.state,'connected');
    const askToStop=async () => {
      await click(first);
      await ready('document.querySelector("[role=alertdialog]")?.textContent.includes("总部办公")');
      await ready('document.activeElement?.textContent==="保持连接"');
      await quickReady(0,'connected');
    };
    await askToStop();

    await press('保持连接');
    await ready('!document.querySelector("[role=alertdialog]")');
    assert.equal(quick.length,2);
    await askToStop();
    states.office0.generation++;
    await press('确认断开');
    await ready('!document.querySelector("[role=alertdialog]")');
    assert.equal(quick.length,2,'A stale dialog must not disconnect the new session');
    stateEvent('office0','connected');
    await wait(350);
    await askToStop();
    await press('确认断开');
    await ready('!document.querySelector("[role=alertdialog]")');
    await quickReady(0,'idle');
    await ready('document.body.innerText.includes("已断开「总部办公」")');
    await ready('!document.querySelector(".bw-access-row:first-child .bw-access-action").disabled');
    await click(first);
    await quickReady(0,'connected');
    assert.equal(await home(),'dashboard');
    assert.deepEqual(quick,[['connect','office1',true],['disconnect','office1'],['disconnect','office0'],['connect','office0',false]]);
    await click('.bw-access-row:first-child .bw-access-detail');
    await ready('document.querySelector("main").dataset.page==="vpn-access"');
    assert.equal(quick.length,4,'Opening details must not initiate another connection');
    console.log('PASS dashboard VPN per-profile actions, cancel, credential prompt, challenge and separate details');

    const company = snapshot.profiles.find(profile => profile.id === 'office1');
    const originalChoices = company.authChoices;
    try {
      company.authChoices = ['总部账号','分公司账号'].map((authName,i)=>({
        authName,authType:'auth/psw',loginDomain:'login'+i,supported:true,
      }));
      stateEvent('office1','idle');
      await tab('首页');
      await ready('document.querySelector(".bw-access-action[aria-label=\'选入口 研发中心\']")');
      await click(second);
      await ready('document.querySelectorAll(".vpn-auth-choice").length===2');
      assert.equal(await home(),'vpn-access');
      assert.equal(await js('!!document.querySelector("#bw-quick-secret,#vpn-login-password")'),false);
      assert.equal(quick.length,4,'Choosing a login must not submit credentials');
    } finally {
      company.authChoices = originalChoices;
      stateEvent('office1','idle');
    }
    await tab('连接诊断');
    await ready('document.querySelector(".bw-report-address input")');
    await fill('.bw-report-address input','https://10.10.0.28:8443/sso?ticket=test-only');
    await press('检查');
    await ready('document.querySelector(".bw-send select")?.value==="office0"');
    await press('配置 VPN 分流');
    await ready('document.querySelector("#vpn-website-address")?.value==="https://10.10.0.28:8443"');
    await ready('document.querySelector("#vpn-address-preview")?.innerText.includes("已有 VPN 规则")');
    assert.equal(await js('document.querySelector(".vpn-website-route .vpn-service-add").disabled'),true);
    assert.equal(quick.length,4,'Viewing a covered IP should never disconnect or reconfigure a VPN');
    console.log('PASS login choice from dashboard, diagnostic IP handoff and duplicate rule prevention');
  } finally {
    ipcMain.removeHandler('vpn:connect');
    ipcMain.removeHandler('vpn:disconnect');
  }
}
