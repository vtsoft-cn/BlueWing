const assert = require('node:assert/strict');
const {setTimeout:wait} = require('node:timers/promises');

// A real renderer and preload with deterministic, local-only IPC. Hold each
// operation until the test releases it, including while pages are unmounted.
module.exports = async ({ipcMain,page,win,js,ready,click,tab,press,capture}) => {
  const probes = new Map(), writes = [], cancelled = [];
  let total = 0, quick = false;
  ipcMain.handle('speedtest:latency',(_,url,id) => new Promise(resolve => {
    total++;
    const finish = () => { probes.delete(id); resolve({via:'proxy-probe',latency:37}); };
    if(quick)finish();
    else probes.set(id,finish);
  }));
  ipcMain.handle('speedtest:cancel',(_,id) => { cancelled.push(id); probes.get(id)?.(); });
  ipcMain.handle('nodes:bulkUpdateFields',(_,patches) => { writes.push(patches); return patches.length; });

  let website;
  ipcMain.handle('website:start',(_,input) => website = {
    ...input,id:'held',startedAt:Date.now(),node:'line0',seconds:60,
    rule:{stage:'idle',remaining:43},global:{stage:'idle',remaining:41},
  });
  ipcMain.handle('website:read',()=>website);
  ipcMain.handle('website:cancel',()=>website = {
    ...website,rule:{stage:'done',failure:'cancelled'},global:{stage:'done',failure:'cancelled'},
  });
  let release;
  ipcMain.removeHandler('subs:update');
  ipcMain.handle('subs:update',()=>new Promise(resolve=>{release=()=>resolve(true);}));

  const pill = '.bw-activity-toggle';
  const visible = `document.querySelector('${pill}')`;
  const starting = '.bw-node-measure';
  const start = async () => {
    await tab('节点');
    await click(starting);
    await ready(`document.querySelector('${starting}').innerText.includes('停止')`);
    assert.ok(probes.size>0);
    assert.equal(await js('!!'+visible),false);
  };
  const compact = () => ready(`!!${visible} && ${visible}.getAttribute('aria-expanded')!=='true'`);
  const single = async () => {
    await compact();
    assert.equal(await js(`${visible}.hasAttribute('aria-expanded')||!!document.querySelector('.bw-job')`),false);
    await click(pill);
  };
  const open = async () => {
    await click(pill);
    await ready(`${visible}?.getAttribute('aria-expanded')==='true'`);
    await wait(290);
  };
  const check = async () => {
    const bounds=await js(`(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      const a=rect('.bw-activity-sheet'), l=rect('.bw-window>div:first-child'), r=rect('.vpn-global-status');
      return [l.right,a.left,a.right,r.left,a.top,a.bottom];
    })()`);
    assert.ok(bounds[0]<=bounds[1] && bounds[2]<=bounds[3] && bounds[4]>=0 && bounds[5]<=36,JSON.stringify(bounds));
  };
  await start();
  const next = probes.values().next().value;
  next();
  await tab('首页');
  await compact();
  await ready(`${visible}.textContent.includes('1/6')`);
  assert.deepEqual(cancelled,[]);
  await check();
  win.setContentSize(980,680);await wait(380);await check();
  await capture('activity-small');
  win.setContentSize(1200,780);await wait(340);
  await tab('测速');
  assert.equal(await js('!!'+visible),false);
  await ready('document.querySelector("main").innerText.includes("停止")');
  await tab('网站实测');
  await click('.wt-targets button');
  await click('.bw-webtest form button[type=submit]');
  await ready(`document.querySelector('main').innerText.includes('停止')`);
  await tab('订阅');
  await click('button[title="更新所有无需确认的订阅"]');
  await tab('设置');
  await ready(`document.querySelectorAll('.bw-job').length===3`);
  await ready(`${visible}.title.includes("0:41")`);
  await check();
  await capture('activity-tasks');
  await open();
  await capture('activity-expanded');
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})); void 0');
  await compact();
  await open();
  await js('document.querySelector("main").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0');
  await compact();
  await open();
  await click('[aria-label="停止测试延迟"]');
  await ready(`${visible}.title.includes('已停止')`);
  assert.ok(cancelled.length>0 && total===cancelled.length+1);
  assert.equal(writes.length,1);
  assert.equal(writes[0].length,1);
  assert.equal(probes.size,0);
  await press('查看实测');
  await ready('document.querySelector("main").dataset.page==="website"');
  assert.equal(await js(`${visible}.title.includes("复测")`),false);
  release();
  await ready(`${visible}.title.includes("1/2")`);
  release();
  await ready('!'+visible);
  await tab('首页');
  assert.equal(await js('!!'+visible),false);
  await tab('日志');
  await single();
  await ready('document.querySelector("main").dataset.page==="website"');
  await click('.bw-webtest form button[type=submit]');
  assert.equal(website.rule.failure,'cancelled');
  await ready('!'+visible);

  await start();
  await tab('首页');await compact();
  for(let i=0;i<6&&probes.size;i++){
    for(const resolve of Array.from(probes.values()))resolve();
    await wait(100);
  }
  await ready(`${visible}.title.includes('已完成')`);
  assert.equal(writes.at(-1).length,6);
  await single();
  await ready('document.querySelector("main").dataset.page==="nodes"');
  await tab('首页');await wait(520);
  assert.equal(await js('!!'+visible),false,'Past results should not return');

  await start();
  const previous = writes.length;
  await js('document.querySelector("[data-nav=dashboard]").click()');
  // Resolve subsequent workers synchronously too. A gap between batches
  // is not the end of the run, even if the pending map is empty.
  quick = true;
  for(const resolve of Array.from(probes.values()))resolve();
  await wait(550);
  assert.equal(writes.length,previous+1);
  assert.equal(await js('!!'+visible),false,'No flicker for short jobs');
  assert.equal(writes.at(-1).length,6);
  console.log('Activity continuity, multi-task progress, cancellation, navigation, short jobs and narrow header passed');
};
