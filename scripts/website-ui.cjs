// The real compiled renderer, IPC bridge, routing plan and both native workers.
// All network traffic terminates inside the local fixture.
const assert = require('node:assert/strict');
const path = require('node:path');
const {setTimeout:wait} = require('node:timers/promises');
const {WebsiteTests} = require('../dist/main/net/WebsiteTests');
const {defaultSettings,defaultDns,defaultRules} = require('../dist/main/core/Defaults');
const {websiteFixture} = require('./website-fixture.cjs');

module.exports = async ({ipcMain,values,win,capture,js,tab,ready,press,click,fill,geometry}) => {
  const tests = new WebsiteTests(), owner = Symbol(), cleanup = [];
  const fixture = await websiteFixture({after:f => cleanup.push(f)});
  fixture.delay = 150;
  const ctx = {
    binary:path.resolve(process.platform === 'win32' ? 'bin/sing-box.exe' : 'work/linux-cores/sing-box'),
    nodes:[{id:'a',type:'socks',name:values['nodes:getAll'][0].name,groupId:'',server:'127.0.0.1',port:fixture.port}],
    selected:'a',companies:{profiles:{list:()=>[]}},
    routing:()=>({settings: defaultSettings(),dns:{...defaultDns(),remoteDns:'1.1.1.1',enableDnsRouting:false},rules:defaultRules()}),
  };
  const starts = [];
  // Test the preset in the real renderer. Remap only the fixture's HTTPS site
  // to its local HTTP responder before starting the two isolated workers.
  const preset = 'https://chatgpt.com/', probe = 'http://probe.example.org/quick';
  let latest;
  const project = run => {
    latest = run.url === probe ? {...run,url:preset} : run;
    return latest;
  };
  ipcMain.handle('website:start',(_,input)=>{
    starts.push(input);
    return project(tests.start(owner,input.url === preset ? {...input,url:probe} : input,ctx));
  });
  ipcMain.handle('website:read',(_,id)=>project(tests.read(owner,id)));
  ipcMain.handle('website:cancel',(_,id)=>project(tests.read(owner,id,true)));
  const field = '.wt-input input';
  const text = s => 'document.querySelector(".bw-webtest")?.innerText.includes(' + JSON.stringify(s) + ')';
  // The two workers can be scheduled >100ms apart on a busy build machine.
  // Check the verdict against the measured times rather than assuming a tie.
  const checkQuickResult = async () => {
    const {firstByte} = require('../dist/types/website');
    await ready('document.querySelectorAll(".bw-webtest .wt-status[data-ok=true]").length===2');
    const r = firstByte(latest.rule), g = firstByte(latest.global);
    assert.ok(Number.isFinite(r) && Number.isFinite(g));
    const diff = Math.abs(r - g);
    const expected = diff < 100 || diff < Math.min(r, g) * .15
      ? '本次首次响应时间接近'
      : (r < g ? '规则分流' : '全局代理') + '首次响应快 ' + diff + ' ms';
    await ready(text(expected));
  };
  try {
    await tab('网站实测');
    await press('GitHub');
    assert.equal(await js('document.querySelector(".wt-input input").value'),'github.com');
    await capture('website-initial');
    await fill(field,'192.168.1.1');
    await press('开始实测');
    await ready(text('请使用公网域名'));
    assert.equal(fixture.dns.length,0);
    await fill(field,'http://probe.example.org/path?q=removed');
    await press('开始实测');
    await checkQuickResult();
    assert.equal(await js('document.querySelectorAll(".wt-status[data-ok=true]").length'),2);
    assert.equal(fixture.requests.length,2);
    assert.ok(fixture.requests.every(s=>s.startsWith('HEAD /path HTTP/1.1')));
    await wait(450);
    await capture('website-complete');
    await press('空闲 1 分钟');
    await press('开始实测');
    await ready(text('保持原连接'));
    await tab('流量路径');
    await tab('网站实测');
    await ready(text('保持原连接'));
    await capture('website-idle');
    const stopWidth = await js('document.querySelector(".wt-input button[type=submit]").offsetWidth');
    await press('停止实测');
    await ready(text('已停止实测'));
    assert.equal(await js('document.querySelector(".wt-input button[type=submit]").offsetWidth'),stopWidth);
    await tab('主题'); await press('浅色');
    await ready('!document.documentElement.classList.contains("dark")');
    win.setContentSize(960,640);
    await ready('innerWidth===960 && innerHeight===640');
    await tab('网站实测');
    fixture.close=true;
    await press('重新实测');
    await ready(text('网站要求关闭连接'));
    await wait(440);
    assert.ok((await geometry()).over < 2);
    await capture('website-closed');
    assert.equal(fixture.requests.length,6);
    fixture.close=false;
    await tab('首页');
    await click('.wt-shortcut');
    await ready('!!document.querySelector(".wt-quick[open]")');
    const before=starts.length;
    await capture('website-home-presets');
    assert.equal(starts.length,before);
    await js('(()=>{const b=document.querySelector(".wt-sites button");b.click();b.click();})()');
    await checkQuickResult();
    assert.deepEqual(starts.at(-1),{url:preset, seconds:0});
    assert.equal(starts.length,before+1);
    assert.equal(fixture.requests.length,8);
    assert.equal(await js('document.querySelectorAll(".wt-quick .wt-status[data-ok=true]").length'),2);
    await wait(410);
    await capture('website-home-complete');
    await press('长连接测试 · 1 分钟');
    await ready(text('保持原连接'));
    await click('[aria-label="关闭网站实测"]');
    await ready('!document.querySelector(".wt-quick")');
    const shortcut = 'document.querySelector(".wt-shortcut")';
    await ready(`${shortcut}?.innerText.includes("复测 ")`);
    const counter = await js(`${shortcut}.innerText`);
    assert.match(counter,/复测 [01]:[0-5]\d/);
    assert.match(await js(`${shortcut}.ariaLabel`), /秒后复测/);
    assert.equal(await js(`${shortcut}.getAnimations({subtree:true}).some(a => a.effect.getTiming().iterations === Infinity)`),false);
    await ready(`${shortcut}.innerText !== ${JSON.stringify(counter)}`);
    assert.ok((await geometry()).over < 2);
    await capture('website-home-countdown');
    await click('.wt-shortcut');
    await ready(text('保持原连接'));
    assert.equal(await js('document.querySelectorAll(".wt-quick .wt-track[data-loading=true]").length'),0);
    await click('.wt-footer .bw-link');
    await ready('!!document.querySelector(".wt-input") && !document.querySelector(".wt-quick")');
    await ready(text('保持原连接'));
    await press('停止实测');
    await ready(text('已停止实测'));
    assert.equal(starts.length,before+2);
    assert.deepEqual(starts.at(-1),{url:preset,seconds:60});
    assert.equal(fixture.requests.length,10);
    console.log('PASS home preset, no prefetch, double click, idle test, reopen, details, cancel');
    console.log('PASS website input, both real workers, idle observation, navigation, cancellation and server close');
  } finally {
    tests.dispose();
    cleanup.forEach(fn=>fn());
  }
};
