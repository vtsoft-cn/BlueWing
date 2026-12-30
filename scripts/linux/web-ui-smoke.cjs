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
    const overflow = await evaluate(`[...document.querySelectorAll('html,main,.web-page,.bw-card,nav,.bw-home-grid,.bw-gateway-tools,.node-list,.record,.vpn-list,.vpn-split,.vpn-fields,.vpn-buttons,dialog,.bw-webtest,.wt-options,.wt-input,.wt-route,.wt-insight,.wt-note,.bw-quality,.bw-report,.bw-route-preview,.bw-quality-sample')]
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

  // The first node is a local SOCKS fixture with its own DNS responder.
  await click('[data-nav=routing]');
  await until('.web-site-tabs');
  async function hasText(selector,text) {
    for (let i=0;i<120;i++) {
      if (await evaluate(query(selector)+'?.innerText.includes('+JSON.stringify(text)+')')) return;
      await wait(50);
    }
    throw Error('Expected '+text+' in '+selector+' got '+await evaluate(query(selector)+'?.innerText'));
  }
  const globalMode='.modes .options button:nth-of-type(2)';
  await click(globalMode);
  await until('dialog[open] .bw-route-preview');
  await click('dialog summary');
  await click('.bw-route-targets button:last-child');
  await hasText('.bw-route-preview [aria-live]','直连 → 当前代理');
  await capture('preview');
  await click('dialog .buttons .bw-button');
  await wait(320);
  assert.equal(await evaluate(query(globalMode)+'.getAttribute("aria-pressed")'),'false');
  await click(globalMode);
  await until('dialog[open] .buttons .bw-primary');
  await click('dialog .buttons .bw-primary');
  await until('.bw-policy-undo button:enabled');
  await until(globalMode+'[aria-pressed=true]');
  await click('.bw-policy-undo button');
  await hasText('dialog .bw-route-preview','撤销后');
  await click('dialog .buttons .bw-primary');
  await until(globalMode+'[aria-pressed=false]:enabled');
  await click('.web-site-tabs button:nth-of-type(2)');
  await until('.bw-report-presets button:last-of-type');
  await click('.bw-report-presets button:last-of-type');
  await hasText('.bw-report-columns article:first-child','未观察到');
  await hasText('.bw-report-columns article:nth-child(2)','直连');
  await capture('report');
  await click('.web-site-tabs button:last-of-type');
  await until('.wt-input input');
  await evaluate('document.querySelector(".wt-input input").select()');
  await web.insertText('http://probe.example.org/screen?drop=1');
  await click('.wt-input [type=submit]');
  await until('.wt-insight');
  assert.equal(await evaluate('document.querySelectorAll(".wt-status[data-ok=true]").length'),2);
  assert.equal(await evaluate('document.querySelector(".wt-input input").value'),'http://probe.example.org/screen');
  await capture('website');
  await click('[data-nav=dashboard]');
  await until('.bw-vpn-summary .bw-link');

  // Configure a gateway through the real form, without connecting to it.
  await click('.bw-vpn-summary .bw-link');
  await until('.vpn-providers');
  assert.equal(await evaluate("document.querySelectorAll('.vpn-providers button').length"),3);
  await click('.vpn-providers button:has([data-protocol=softether])');
  await until('dialog[open] .vpn-fields');
  assert.equal(await evaluate("document.querySelectorAll('.vpn-fields [type=number]').length"),0);
  assert.match(await evaluate("document.querySelector('#vpn-server-hint').textContent"),/默认端口 443/);
  const fill = async (selector, value) => {
    await evaluate(query(selector) + '.focus()');
    await web.insertText(value);
  };
  await fill('.vpn-fields [aria-label=服务器地址]','vpn.example.invalid');
  await fill('.vpn-fields [aria-label=登录账号]','tester');
  await fill('.vpn-fields [aria-label=接入名称]','总部办公');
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
  await click('dialog .web-surfaces summary');
  await until('.web-surfaces[open] input[aria-label="卡片阴影"]');
  await evaluate(`(()=>{
    const slider=document.querySelector('.web-surfaces input[aria-label="卡片阴影"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'0');
    slider.dispatchEvent(new Event('input',{bubbles:true}));
    slider.dispatchEvent(new KeyboardEvent('keyup',{key:'Home',bubbles:true}));
  })()`);
  await wait(150);
  assert.equal(await evaluate("document.documentElement.style.getPropertyValue('--bw-shadow')"),'0');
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
  // A finger can leave the physical rail while previewing. Retain the
  // original page until release, and restore it for a cancelled gesture.
  const start = await area('[data-nav=dashboard]'), target = await area('[data-nav=nodes]');
  const touch = async (kind,x,y) => {
    await web.debugger.sendCommand('Input.dispatchTouchEvent',{
      type:'touch'+kind, touchPoints: x === undefined ? [] : [{x,y,id:1}]
    });
    await wait(65);
  };
  web.debugger.attach('1.3');
  try {
    const scale=()=>evaluate(`Number.parseFloat(getComputedStyle(document.querySelector(".dock-track"),"::before").scale.split(" ").at(-1))||1`);
    const y=start.y+start.height/2;
    for(const action of ['Cancel','End']) {
      await touch('Start',start.x+start.width/2,y);
      await until('.dock-track[data-scrub=press] [data-nav=dashboard][data-aim]');
      await wait(270);
      if (await evaluate(`matchMedia('(prefers-reduced-motion:no-preference) and (prefers-contrast:no-preference) and (forced-colors:none)').matches && !document.documentElement.matches('[data-reduce-motion],[data-clean]')`)) {
        assert.ok(await scale()>1.1,'stationary press raises the lens before dragging');
      }
      await touch('Move',start.x+start.width/2,y-52);
      await touch('Move',target.x+target.width/2,y-118);
      await until('.dock-track [data-nav=nodes][data-aim]');
      assert.ok(await evaluate('!!document.querySelector("main[data-page=dashboard]")'));
      await touch(action);
      await until(action==='End'?'main[data-page=nodes]':'main[data-page=dashboard]');
      await wait(400);
      assert.equal(await evaluate('document.querySelector(".dock-track").hasAttribute("data-scrub")'),false);
      assert.equal(await scale(),1,'release and cancel restore the resting lens');
    }
  } finally {web.debugger.detach();}
  await click('[data-nav=routing]');
  await until('.wt-insight');
  await capture('website-phone');
  await click('.wt-options .bw-segment button:last-of-type');
  await until('.wt-options .bw-segment button:last-of-type[aria-pressed=true]');
  await click('.wt-input [type=submit]');
  async function bothIdle() {
    for (const mode of ['rule','global']) {
      const note = '.wt-path[data-path=' + mode + ']:has(.wt-status[data-ok=true]) .wt-note';
      await until(note);
      assert.match(await evaluate(query(note) + '.innerText'), /保持原连接/);
    }
  }
  await bothIdle();
  await click('[data-nav=nodes]');
  await until('.bw-single-task .bw-activity-toggle');
  assert.ok((await area('.bw-activity-toggle')).bottom <= (await area('main')).top + 1);
  await click('.bw-single-task .bw-activity-toggle');
  await until('main[data-page=routing] .wt-input [type=submit]');
  await hasText('.wt-input [type=submit]','停止实测');
  await bothIdle();
  await win.loadURL(origin);
  await until('[data-nav=routing]');
  await click('[data-nav=routing]');
  await bothIdle();
  await hasText('.wt-input [type=submit]','停止实测');
  await click('.wt-input [type=submit]');
  await until('.wt-insight');
  assert.match(await evaluate('document.querySelector(".wt-insight").innerText'),/已停止实测/);
  await click('[data-nav=nodes]');
  await until('main[data-page=nodes]');
  await capture('nodes');
  await click('.node-panel .bw-sync-button');
  await until('.bw-sync [data-sync-images]');
  await capture('qr-receive');
  await click('.bw-sync .bw-segment button:nth-child(2)');
  await until('.bw-sync input[type=password]');
  await capture('qr-scope');
  await evaluate('document.querySelector(".bw-sync input[type=password]").focus()');
  await web.insertText(password);
  await click('.bw-sync form .bw-primary');
  await until('canvas.bw-sync-code[width]');
  await capture('qr-send');
  const png=await evaluate('document.querySelector("canvas.bw-sync-code").toDataURL().split(",")[1]');
  await click('.bw-sync .bw-segment button:first-child');
  await until('[data-sync-images]');
  await evaluate(`(()=>{
    const transfer=new DataTransfer();
    const blob=Uint8Array.from(atob("${png}"),c=>c.charCodeAt(0));
    transfer.items.add(new File([blob],"fixture.png",{type:"image/png"}));
    const input=document.querySelector("[data-sync-images]");
    input.files=transfer.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
  await hasText('.bw-sync','重复 3 项');
  win.setContentSize(1350,854);
  await wait(320);
  await capture('qr-review');
  await click('.bw-sync-close');
  await wait(320);
  win.setContentSize(390,844);
  await wait(250);
  assert.equal(await evaluate('document.querySelectorAll(".node-list .record").length'),3);
  await click('.node-panel .bw-line .bw-primary');
  await until('dialog textarea');
  await evaluate('document.querySelector("dialog textarea").focus()');
  await web.insertText(JSON.stringify({format:'bluewing-profiles-v1',nodes:[
    {type:'socks',name:'Another',server:'127.0.0.1',port:18030},{type:'unknown'}
  ],subscriptions:[]}));
  await click('dialog .buttons .bw-primary');
  await hasText('dialog .stack','可新增 1 个节点');
  await capture('transfer');
  await click('dialog .buttons .bw-button');
  await wait(320);
  assert.equal(await evaluate('document.querySelectorAll(".node-list .record").length'),3);
  await click('[aria-label=测试用途] button:nth-of-type(2)');
  await click('.bw-quality-controls [aria-expanded]');
  await until('.bw-quality-pick input[type=checkbox]');
  // Only run against our loopback SOCKS/DNS fixture. A failed TLS sample must not be ranked.
  for (const index of [3,2]) await click('.bw-quality-pick label:nth-of-type('+index+') input');
  assert.equal(await evaluate('document.querySelectorAll(".bw-quality-pick input:checked").length'),1);
  await click('.bw-quality-controls .bw-primary');
  await hasText('.bw-quality-result','样本不足');
  await evaluate('document.querySelector(".bw-quality").scrollIntoView({block:"center"})');
  await capture('quality');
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
