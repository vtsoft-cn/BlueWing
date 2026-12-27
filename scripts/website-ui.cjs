// The real compiled renderer, IPC bridge, routing plan and both native workers.
// All network traffic terminates inside the local fixture.
const assert = require('node:assert/strict');
const path = require('node:path');
const {setTimeout:wait} = require('node:timers/promises');
const {WebsiteTests} = require('../dist/main/net/WebsiteTests');
const {defaultSettings,defaultDns,defaultRules} = require('../dist/main/core/Defaults');
const {websiteFixture} = require('./website-fixture.cjs');

module.exports = async ({ipcMain,values,win,capture,js,tab,ready,press,fill,geometry}) => {
  const tests = new WebsiteTests(), owner = Symbol(), cleanup = [];
  const fixture = await websiteFixture({after:f => cleanup.push(f)});
  fixture.delay = 150;
  const ctx = {
    binary:path.resolve(process.platform === 'win32' ? 'bin/sing-box.exe' : 'work/linux-cores/sing-box'),
    nodes:[{id:'a',type:'socks',name:values['nodes:getAll'][0].name,groupId:'',server:'127.0.0.1',port:fixture.port}],
    selected:'a',companies:{profiles:{list:()=>[]}},
    routing:()=>({settings: defaultSettings(),dns:{...defaultDns(),remoteDns:'1.1.1.1',enableDnsRouting:false},rules:defaultRules()}),
  };
  ipcMain.handle('website:start',(_,input)=>tests.start(owner,input,ctx));
  ipcMain.handle('website:read',(_,id)=>tests.read(owner,id));
  ipcMain.handle('website:cancel',(_,id)=>tests.read(owner,id,true));
  const field = '.wt-input input';
  const text = s => 'document.querySelector(".bw-webtest")?.innerText.includes(' + JSON.stringify(s) + ')';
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
    await ready(text('本次首次响应时间接近'));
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
    await press('停止实测');
    await ready(text('已停止实测'));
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
    console.log('PASS website input, both real workers, idle observation, navigation, cancellation and server close');
  } finally {
    tests.dispose();
    cleanup.forEach(fn=>fn());
  }
};
