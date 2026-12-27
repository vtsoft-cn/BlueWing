// A disposable browser for the local, packaged Linux server. No desktop preload,
// Node integration, external sites, saved credentials or real proxy profiles.
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

app.disableHardwareAcceleration();
const port = process.argv.at(-1);
assert.match(port, /^\d+$/);
const origin = 'http://127.0.0.1:' + port;
const folder = process.env.QA_OUTPUT || path.resolve('work/linux-smoke');

async function run() {
  // Render into Xvfb. A hidden window can return the previous compositor
  // frame after navigation, even when the DOM has finished its transition.
  const win = new BrowserWindow({ width:1350, height:854, frame:false,
    webPreferences:{ sandbox:true, nodeIntegration:false, contextIsolation:true, backgroundThrottling:false } });
  const web = win.webContents;
  web.setWindowOpenHandler(() => ({action:'deny'}));
  web.on('will-navigate', event => event.preventDefault());
  const evaluate = source => web.executeJavaScript(source);
  const query = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const click = selector => evaluate(query(selector) + '.click()');
  async function until(selector) {
    for (let i=0; i<120; i++) {
      if (await evaluate('Boolean(' + query(selector) + ')')) return;
      await wait(50);
    }
    throw Error('Missing ' + selector);
  }
  async function capture(name) {
    await evaluate(`(async()=>{
      await document.fonts.ready;
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      await Promise.allSettled(document.getAnimations()
        .filter(a=>a.playState==='running' && a.effect.getComputedTiming().endTime<900)
        .map(a=>a.finished));
      await frame();
      await frame();
    })()`);
    const overflow = await evaluate(`[...document.querySelectorAll('html,main,.web-page,.bw-card,nav,.bw-home-grid,.bw-gateway-tools,.node-list,.record,.vpn-list,.vpn-split,.vpn-fields,.vpn-buttons,dialog')]
      .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className || el.tagName)`);
    assert.deepEqual(overflow, []);
    fs.writeFileSync(path.join(folder,'web-' + name + '.png'), (await web.capturePage()).toPNG());
  }
  fs.mkdirSync(folder, { recursive:true });
  nativeTheme.themeSource = 'light';
  await win.loadURL(origin);
  await until('#password');
  await capture('login');
  await evaluate('document.querySelector("#password").focus()');
  let password = '';
  for await (const chunk of process.stdin) password += chunk;
  await web.insertText(password);
  await click('.login .wide');
  await until('.bw-nav-marker');
  await until('.bw-gateway [data-headset] .bw-power');
  await capture('overview');

  // Configure a gateway through the real form, without connecting to it.
  await click('.bw-vpn-summary .bw-link');
  await until('.vpn-providers');
  assert.equal(await evaluate("document.querySelectorAll('.vpn-providers button').length"),3);
  await click('.vpn-providers button:has([data-protocol=softether])');
  await until('dialog[open] .vpn-fields');
  assert.equal(await evaluate("document.querySelector('.vpn-fields [type=number]').value"),'5555');
  const fill = async (selector, value) => {
    await evaluate(query(selector) + '.focus()');
    await web.insertText(value);
  };
  await fill('.vpn-fields label:first-child input','总部办公');
  await fill('.vpn-fields .address-row input','vpn.example.invalid:443');
  await fill('.vpn-fields > label:not(.full-field) input','tester');
  await click('.vpn-edit button[type=submit]');
  await until('.vpn-article .vpn-state');
  assert.match(await evaluate("document.querySelector('.vpn-main').innerText"),/vpn\.example\.invalid:443/);
  await wait(300);
  await capture('vpn');
  await click('.vpn-buttons .bw-primary');
  await until('dialog[open] input[type=password]');
  assert.equal(await evaluate('document.querySelector("dialog input").value'),'');
  await click('dialog .buttons [type=button]');
  await wait(300);
  await click('[data-nav=dashboard]');
  await until('.bw-vpn-summary .bw-access-row');
  await wait(350);

  // Sample the actual CSS transitions before they finish, including the
  // independently animated paths of the active menu icon.
  const motion = await evaluate(`(async()=>{
    const marker = document.querySelector('.bw-nav-marker');
    const target = document.querySelector('[data-nav=settings]');
    const start = marker.getBoundingClientRect().top;
    target.click();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return {start, end:target.getBoundingClientRect().top,
      slides:marker.getAnimations().some(a=>a.transitionProperty==='transform'),
      glyphs:target.querySelector('svg').getAnimations({subtree:true}).length};
  })()`);
  assert.ok(motion.start < motion.end && motion.slides && motion.glyphs, JSON.stringify(motion));
  await capture('settings');
  assert.ok(await evaluate(`Math.abs(document.querySelector('.bw-nav-marker').getBoundingClientRect().top -
    document.querySelector('[data-nav=settings]').getBoundingClientRect().top)<1`));
  await click('.look-open');
  await until('dialog[open]');
  assert.equal(await evaluate("document.querySelectorAll('[data-preset]').length"), 12);
  assert.equal(await evaluate("document.querySelectorAll('.bw-icon-samples button').length"), 4);
  await click('dialog [data-preset=matrix]');
  await until('html[data-scene=matrix]');
  await click('dialog .row .bw-link');
  await until('html[data-scene=letter]');
  await click('dialog .row .icon');
  await wait(300);
  await click('[data-nav=dashboard]');
  nativeTheme.themeSource = 'dark';
  await until('html.dark');
  win.setContentSize(390,844);
  await until('.dock');
  await capture('phone');
  const area = selector => evaluate(query(selector) + '.getBoundingClientRect().toJSON()');
  assert.ok((await area('.bw-gateway')).bottom <= (await area('.bw-traffic')).top);
  await click('[data-nav=nodes]');
  await until('main[data-page=nodes]');
  await capture('nodes');
  assert.ok(await evaluate("parseFloat(getComputedStyle(document.querySelector('.dock-track'),'::before').left)>50"));
  await click('[data-nav=vpn]');
  await until('.vpn-list [aria-pressed=true]');
  await capture('vpn-phone');
  assert.ok((await area('.vpn-list')).bottom <= (await area('.vpn-article')).top);
  await click('.vpn-bar .bw-primary');
  await until('dialog[open] .vpn-fields');
  win.setContentSize(320,640);
  await capture('vpn-editor');
  await click('dialog button[aria-label="关闭"]');
  await wait(300);
  await click('[data-nav=dashboard]');
  win.setContentSize(853,393);
  await until('.bw-traffic');
  await capture('landscape');
  assert.ok((await area('.bw-gateway')).right <= (await area('.bw-traffic')).left);
  assert.ok((await area('.bw-traffic')).bottom <= (await area('.dock')).top);
  await click('.logout');
  await until('#password');
}

app.whenReady().then(run).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
