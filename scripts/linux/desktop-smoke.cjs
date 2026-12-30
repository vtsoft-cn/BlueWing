// Exercise the installed Electron resources in an isolated Xvfb/DBus session.
// Never point this at a user's live desktop, data directory, or dconf backend.
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { websiteFixture } = require('../website-fixture.cjs');

assert.equal(process.env.GSETTINGS_BACKEND, 'keyfile');
assert.ok(process.env.DBUS_SESSION_BUS_ADDRESS && process.getuid() !== 0);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-linux-smoke-'));
const target = process.env.QAAPP || path.resolve('work/linux-package/desktop/opt/bluewing-connect/bluewing-connect');
const screenshots = process.env.QA_OUTPUT || path.resolve('work/linux-smoke');
const env = { ...process.env, BLUEWING_DATA_DIR: folder, XDG_CONFIG_HOME: path.join(folder,'config'),
  XDG_CURRENT_DESKTOP: 'GNOME', GSETTINGS_BACKEND:'keyfile' };
const mode = () => execFileSync('/usr/bin/gsettings',['get','org.gnome.system.proxy','mode'],{env, encoding:'utf8'}).trim();
fs.mkdirSync(screenshots,{recursive:true});
const app = spawn(target, ['--remote-debugging-port=0','--password-store=gnome-libsecret','--lang=zh-CN'],
  { env, stdio:['ignore','pipe','pipe'] });
const closed = once(app,'exit');
let output = '';
for (const stream of [app.stdout,app.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-12000); });
const fixture = http.createServer((req,res) => res.end('bluewing-linux'));
let socket;
async function until(test, message, ms = 19000) {
  const end = Date.now()+ms;
  while (Date.now() < end) {
    if (app.exitCode !== null || app.signalCode) throw Error('App exited: ' + app.exitCode + ' ' + app.signalCode);
    const value = await test();
    if (value) return value;
    await wait(120);
  }
  throw Error(message);
}

async function connect() {
  const port = await until(() => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1], 'No debugger');
  const url = await until(async () => {
    const pages = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    return pages.find(item => item.type === 'page' && item.url.startsWith('file:'))?.webSocketDebuggerUrl;
  }, 'No window loaded');
  socket = new WebSocket(url);
  await once(socket, 'open');
  let seq = 0;
  const requests = new Map();
  socket.onmessage = ({data}) => {
    const result = JSON.parse(data);
    requests.get(result.id)?.(result);
    requests.delete(result.id);
  };
  return (method,params) => new Promise((resolve,reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(Error('Timeout: ' + method)), 20000);
    requests.set(id, reply => {
      clearTimeout(timer);
      if (reply.error || reply.result?.exceptionDetails) reject(Error(JSON.stringify(reply.error || reply.result.exceptionDetails)));
      else resolve(reply.result);
    });
    socket.send(JSON.stringify({id,method,params}));
  });
}

async function main() {
  const cdp = await connect();
  const evaluate = async expression => (await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
  const call = expr => evaluate('window.electronAPI.' + expr);
  const capture = async name => {
    await wait(650);
    const shot = await cdp('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(screenshots, name+'.png'), Buffer.from(shot.data,'base64'));
  };
  await until(() => evaluate('!!document.querySelector("[data-nav=dashboard]")'), 'Dashboard missing');
  assert.equal(await call('platform'), 'linux');
  assert.equal(await call('architecture'), process.arch);
  assert.equal(await call('systemProxyAvailable'), true);
  const version = await call('core.getVersion()');
  console.log('Desktop', await call('system.getAppVersion()'), process.arch, 'core', version, 'storage', (await call('settings.credentialStatus()')).mode);
  assert.match(version,/1\.14\.3/);
  assert.equal((await call('settings.get()')).tunEnabled,false);
  assert.equal(mode(),"'none'");
  await capture('desktop');
  for (const id of ['nodes','vpn-access','subscriptions','routing','app-routing','dns','paths','logs','settings']) {
    await evaluate('document.querySelector("[data-nav=' + id + ']").click()');
    await until(() => evaluate('!!document.querySelector("[data-nav=' + id + '][aria-current=page]")'), 'Navigation failed: ' + id);
    if (id === 'vpn-access') await capture('access');
  }
  assert.equal(await evaluate('!!document.querySelector("[data-target=tun]")'), false);
  await evaluate('document.querySelector("[data-target=about]").click()');
  await capture('about');
  assert.equal(await evaluate('document.body.innerText.includes("Linux ' + process.arch + '")'),true);
  const apps = await call('routing.getRunningApps()');
  assert.ok(apps.some(app => app.exePath.endsWith('/bluewing-connect')));
  assert.equal(apps.some(app => app.exePath.endsWith('.exe')),false);
  await call('corporateVpn.snapshot()');
  await call('settings.save({routingMode:"direct",clashApiPort:22839,systemProxyEnabled:true})');
  await evaluate('document.querySelector("[data-target=system-proxy]").click()');
  const field = 'document.querySelector("input[aria-label=本地监听端口]")';
  await until(() => evaluate('!!'+field), 'Port field missing');
  await evaluate(field+'.focus();'+field+'.select()');
  await cdp('Input.insertText', { text:'22836' });
  await evaluate(field+'.blur()');
  await until(async () => (await call('settings.get()')).mixedPort === 22836, 'Port change not saved');
  await evaluate('document.querySelector("[data-nav=dashboard]").click()');
  await until(() => evaluate('document.body.innerText.includes("127.0.0.1:22836")'), 'New port missing from dashboard');
  assert.equal(await call('core.start()'),true);
  await until(() => mode() === "'manual'", 'GNOME proxy did not activate');
  fixture.listen(0,'127.0.0.1');
  await once(fixture,'listening');
  const text = await new Promise((resolve,reject) => {
    const host = '127.0.0.1:' + fixture.address().port;
    http.get({host:'127.0.0.1',port:22836,path:'http://' + host + '/',headers:{Host:host},agent:false, timeout:4000},res => {
      let out = '';
      res.on('data',chunk => {out+=chunk;});
      res.on('end',() => resolve(out));
    }).on('error', reject).on('timeout', () => reject(Error('mixed port did not respond')));
  });
  assert.equal(text,'bluewing-linux');
  await capture('connected');
  await call('core.stop()');
  await until(() => mode() === "'none'", 'GNOME proxy did not restore');
  // Exercise the installed desktop entry point with a real, loopback-only
  // SOCKS + DNS fixture. Standalone tests must not start the system proxy.
  const cleanup = [];
  const site = await websiteFixture({after:fn => cleanup.push(fn)});
  try {
    const dns = await call('dns.get()');
    const node = {id:'local-test',groupId:'',name:'本地测试节点',type:'socks',server:'127.0.0.1',port:site.port};
    await call('nodes.add(' + JSON.stringify(node) + ')');
    await call('dns.save(' + JSON.stringify({...dns,remoteDns:'1.1.1.1',enableDnsRouting:false}) + ')');
    await evaluate('document.querySelector("[data-nav=paths]").click()');
    await until(() => evaluate('!!document.querySelector("[data-target=website]")'), 'Website tab missing');
    await evaluate('document.querySelector("[data-target=website]").click()');
    const target = 'document.querySelector(".wt-input input")';
    await until(() => evaluate('!!'+target), 'Website field missing');
    await evaluate(target+'.focus();'+target+'.select()');
    await cdp('Input.insertText',{text:'http://probe.example.org/desktop?discard=1'});
    await evaluate('document.querySelector(".wt-input button[type=submit]").click()');
    await until(() => evaluate('document.querySelectorAll(".wt-status[data-ok=true]").length === 2'), 'Website requests failed');
    assert.equal(site.requests.length,2);
    assert.ok(site.requests.every(r => r.startsWith('HEAD /desktop HTTP/1.1')));
    assert.equal(mode(),"'none'");
    await capture('website-test');
    await call('dns.save(' + JSON.stringify(dns) + ')');
  } finally {
    cleanup.forEach(fn => fn());
  }
  assert.equal(await call('core.start()'),true);
  await until(() => mode() === "'manual'", 'Second connection failed');
  // Exercise the packaged preload, Secret Service, lazy-loaded QR chunks and
  // real image picker callback while the loopback proxy is still running.
  const liveConfig=await call('core.getLiveConfig()');
  const selector=q=>'document.querySelector('+JSON.stringify(q)+')';
  const click=async q=>{
    await until(()=>evaluate('!!'+selector(q)),q+' missing');
    await evaluate(selector(q)+'.click()');
  };
  await click('[data-nav=nodes]');
  // The empty and populated node pages share the same import action.
  // Scope it to that page and verify that the actual modal opens.
  await click('.bw-nodes .bw-node-add > button.bw-primary');
  await click('dialog.bw-import-modal:modal .bw-sync-button');
  await click('.bw-sync .bw-segment button:nth-child(2)');
  await click('.bw-sync form .bw-primary');
  await until(()=>evaluate('document.querySelector(".bw-sync-code")?.width>310'),'Desktop code missing');
  await capture('desktop-qr-send');
  const pixels=await evaluate('document.querySelector(".bw-sync-code").toDataURL().split(",")[1]');
  await click('.bw-sync .bw-segment button:first-child');
  await until(()=>evaluate('!!document.querySelector("[data-sync-images]")'),'Receiver missing');
  await evaluate(`(()=>{
    const input=document.querySelector("[data-sync-images]");
    const transfer=new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob("${pixels}"),c=>c.charCodeAt(0))],"sync.png",{type:"image/png"}));
    input.files=transfer.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
  await until(()=>evaluate('document.querySelector(".bw-sync")?.innerText.includes("重复 1 项")'),'QR read back failed');
  await capture('desktop-qr-review');
  assert.equal((await call('nodes.getAll()')).length,1);
  assert.equal(await call('core.getLiveConfig()'),liveConfig);
  assert.equal(mode(),"'manual'");
  await click('.bw-sync-close');
  await wait(300);
  console.log('Packaged Linux desktop QR round trip passed with the original live configuration.');
  await call('window.close()').catch(()=>{});
  await Promise.race([closed,wait(14000,undefined,{ref:false}).then(()=>{throw Error('Desktop failed to quit');})]);
  assert.equal(mode(),"'none'");
  console.log('Linux desktop navigation, mixed proxy transport, reconnect and shutdown recovery passed.');
}
main().catch(e => {
  console.error(e.message, output.slice(-1900));
  for (const name of ['boot.log','logs/boot.log']) {
    try { console.error(fs.readFileSync(path.join(folder,name),'utf8').slice(-1000)); } catch {}
  }
  process.exitCode = 1;
}).finally(async () => {
  fixture.close();
  socket?.close();
  if (app.exitCode === null && !app.signalCode) {
    app.kill('SIGTERM');
    const timer=setTimeout(()=>app.kill('SIGKILL'),5000);
    await closed;
    clearTimeout(timer);
  }
  fs.rmSync(folder,{recursive:true,force:true});
});
