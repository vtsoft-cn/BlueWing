// Run with Electron after npm run build. Isolated renderer, no system proxy or VPN.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'temp', 'traffic-ui');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(output, 'profile'));
app.disableHardwareAcceleration();
const fixtures = {
  'updates:get':{phase:'idle'}, 'log:record': {status:'idle'}, 'care:get':{proxy:{condition:'inactive'},events:[],revision:0},
  'routing:identifyApps': [], 'nodes:getAll': [], 'nodes:getActiveId': '', 'subs:getAll': [], 'routing:getRules': [], 'routing:getAppRules': [],
  'dns:get': { mode: 'standard', servers: [], hosts: [] },
  'settings:get': { theme: 'dark', mixedPort: 2080, routingMode: 'direct', webdav: {}, systemProxyEnabled: true },
  'core:getRuleHealth': [], 'core:getState': 'running', 'core:getVersion': 'fixture',
  'settings:credentialStatus': { mode: 'normal', lockedRecords: 0, lockedSettings: [], pendingChanges: false },
  'vpn:snapshot': { profiles: [], state: {state: 'idle', generation: 0}, states: {}, encryptionAvailable: true, passwordSaved: {} },
};
for (const [channel, value] of Object.entries(fixtures)) ipcMain.handle(channel, () => value);
const timeout = setTimeout(() => app.exit(1), 30000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1060, height: 730, useContentSize: true,
    webPreferences: { preload: path.join(root, 'dist/preload/index.js'), sandbox: true, contextIsolation: true, backgroundThrottling: false },
  });
  const page = win.webContents;
  const js = code => page.executeJavaScript(code);
  const errors = [];
  page.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  await win.loadFile(path.join(root, 'dist/renderer/index.html'));
  await page.insertCSS('* { animation: none !important; transition: none !important; }');
  const click = async selector => { await js(`document.querySelector('${selector}').click()`); await sleep(240); };
  const first = () => js('document.querySelector("tbody tr td [title]")?.innerText');
  const card = label => 'button[aria-label^="实时' + label + '"]';
  const capture = async file => {
    await page.capturePage();
    await sleep(120);
    fs.writeFileSync(path.join(output, file + '.png'), (await page.capturePage()).toPNG());
  };
  await sleep(500);
  const { TrafficSampler } = require(path.join(root, 'dist/main/core/TrafficSampler.js'));
  const sampler = new TrafficSampler(0);
  const send = (time, entries) => {
    const applications = Object.fromEntries(entries.map(([name, download, upload]) => [name, { download, upload }]));
    const sum = i => entries.reduce((n, row) => n + row[i], 0);
    page.send('core:traffic', { ...sampler.sample({ applications, downloadTotal: sum(1), uploadTotal: sum(2), activeConnections: 4 }, time), latency: 10 });
  };
  const entries = [['chrome.exe', 8200000, 85000], ['OneDrive.exe', 48000, 4700000], ['msedge.exe', 1850000, 49210], ['Code.exe', 750000, 320000], ['', 6543, 0]];
  send(0, []);
  send(1000, entries);
  await sleep(200);
  await capture('cards');
  await click(card('下行'));
  assert.equal(await first(), 'Google Chrome');
  assert.ok(await js('document.querySelector("tbody").innerText.includes("未识别应用")'));
  await capture('ranking');
  await click('thead th:nth-child(3) button');
  assert.equal(await first(), 'Microsoft OneDrive');
  await click('thead th:nth-child(4) button');
  assert.equal(await first(), 'Google Chrome');
  await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape",bubbles:true}))');
  await sleep(300);
  assert.equal(await js('document.querySelector("[aria-labelledby=traffic-title]") === null'), true);
  assert.ok(await js('document.activeElement.getAttribute("aria-label").includes("实时下行")'));
  await click(card('上行'));
  assert.equal(await first(), 'Microsoft OneDrive');
  send(2000, entries);
  await sleep(180);
  assert.ok(await js('document.body.innerText.includes("当前没有应用在传输数据")'));
  await click('[aria-label="统计时段"] button:nth-child(2)');
  assert.equal(await first(), 'Microsoft OneDrive');
  send(62000, entries);
  await sleep(180);
  assert.ok(await js('document.body.innerText.includes("这段时间没有流量")'));
  await click('[aria-label="统计时段"] button:nth-child(3)');
  assert.equal(await first(), 'Microsoft OneDrive');
  page.send('core:stateChange', 'stopped');
  await sleep(150);
  assert.ok(await js('document.body.innerText.includes("启动代理或直连分流后")'));
  await click('[aria-labelledby="traffic-title"] button[aria-label="关闭"]');
  assert.equal(await js('document.querySelector("[aria-labelledby=traffic-title]") === null'), true);
  assert.deepEqual(errors, []);
  console.log('PASS traffic dialog: direction, sorting, idle, recent/session, reset, focus and close');
  clearTimeout(timeout);
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
