// Exercise the real renderer and event handlers with the desktop smoke fixtures.
// Pause only the short cues being checked. No wall-clock assumptions about their frames.
const assert = require('node:assert/strict');

module.exports = async function handoffChecks({ipcMain, values, page, js, tab, ready, click}) {
  const source = 'article.bw-source:nth-child(2) .bw-source-nodes';
  const manage = '.bw-source-actions button[data-handoff]';
  const group = '.bw-node-origins .bw-filter-strip > button[aria-pressed=true]';
  const ranking = '.bw-leaders li:nth-child(2) button';
  const mark = '.bw-usage-title > .bw-appmark';
  const rect = selector => js('document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect().toJSON()');
  const cues = () => js('window.cues.map(a=>a.id)');
  const finish = () => js('window.cues.splice(0).forEach(a=>{if(a.playState!=="idle")a.finish()})');
  const applications = ['chrome.exe','msedge.exe'].map((name,i) => ({
    name, downloadSpeed:16000-i*5000, uploadSpeed:134, totalDownload:55800, totalUpload:203, paths:[],
  }));
  const traffic = {applications, downloadSpeed:27000, uploadSpeed:268, totalDownload:111600, totalUpload:406,
    uptime:1, latency:38, applicationStatus:'ready', activeConnections:2};
  let save = false, release;
  ipcMain.handle('nodes:updateFields', (_, id, patch) => {
    if (!save) return false;
    values['nodes:getAll'] = values['nodes:getAll'].map(n => n.id === id ? {...n,...patch} : n);
    const notify = () => page.send('nodes:changed', values['nodes:getAll']);
    if (save === 'notify-later') { release = notify; return true; }
    notify();
    if (save === 'reply-later') return new Promise(resolve => { release = () => resolve(true); });
    return true;
  });
  await js(`(() => {
    window.cues = [];
    const original = Element.prototype.animate;
    Element.prototype.animate = function(...args) {
      const a = original.call(this, ...args);
      if (/^bw-(handoff|favorite)-/.test(a.id)) {
        a.pause();
        window.cues.push(a);
      }
      return a;
    };
  })()`);

  page.send('core:traffic', traffic);
  await ready('!!document.querySelector("' + ranking + '")');
  const start = await rect(ranking+' .bw-appmark');
  await click(ranking);
  await ready('!!document.querySelector("' + mark + '") && window.cues.length===1');
  assert.deepEqual(await cues(),['bw-handoff-app']);
  const first = await rect(mark);
  assert.ok(Math.abs(start.x-first.x)<2 && Math.abs(start.y-first.y)<7 && Math.abs(start.width-first.width)<1);
  assert.equal(await js('document.querySelector(".bw-usage-title h3").textContent'), 'Microsoft Edge');
  await js('window.cues[0].currentTime=window.cues[0].effect.getTiming().duration*.5');
  const mid = await rect(mark);
  assert.ok(mid.y < first.y && mid.width > first.width);
  await js('window.dispatchEvent(new Event("wheel"))');
  assert.equal(await js('window.cues[0].playState'), 'idle');
  const end = await rect(mark);
  assert.ok(mid.y > end.y && mid.width < end.width);
  await finish();
  page.send('core:traffic', {...traffic, uptime:2});
  await click('.bw-app-list button:first-child');
  assert.deepEqual(await cues(),[], 'Neither a sample nor an in-place selection should replay the entrance');

  await tab('订阅');
  await click(source);
  await ready('!!document.querySelector("' + group + '")');
  assert.equal(await js('document.querySelector("' + group + ' span").textContent'), '备用线路');
  assert.ok((await cues()).includes('bw-handoff-source'));
  assert.equal(await js('window.cues[0].effect.pseudoElement'), '::before');
  await js('window.dispatchEvent(new Event("pointerdown"))');
  assert.ok(await js('window.cues.every(a=>a.playState==="idle") && !document.querySelector("[data-arriving]")'));
  await finish();
  await click(manage);
  await ready('!!document.querySelector("[data-source-focus] button.bw-source-nodes")');
  assert.deepEqual(await cues(),['bw-handoff-source']);
  assert.equal(await js('window.cues[0].effect.target.closest("article").ariaLabel'), '备用线路');
  await finish();

  await js('document.documentElement.toggleAttribute("data-reduce-motion",true)');
  await click(source);
  await ready('!!document.querySelector(".bw-node-star")');
  assert.deepEqual(await cues(),[]);
  await js('document.documentElement.toggleAttribute("data-reduce-motion",false)');
  await click('.bw-node-star');
  await ready('!!document.querySelector(".bw-node-star:enabled")');
  assert.deepEqual(await cues(),[], 'An unsuccessful write is not a favorite');
  save = 'notify-later';
  await click('.bw-node-star');
  await ready('!!document.querySelector(".bw-node-star:enabled")');
  assert.deepEqual(await cues(),[], 'Animation must wait for the real total');
  release();
  await ready('document.querySelector(".bw-only-stars span").textContent==="1" && window.cues.length>0');
  assert.ok((await cues()).includes('bw-favorite-rays'));
  const direction = () => js('window.cues.find(a=>a.id==="bw-favorite-count").effect.getKeyframes()[0].translate');
  assert.ok((await direction()).includes('100%') && !(await direction()).includes('-'));
  await finish();
  await click('.bw-only-stars');
  await ready('document.querySelectorAll(".bw-node-star").length===1');
  save = 'reply-later';
  await click('.bw-node-star');
  await ready('!document.querySelector(".bw-node-star")');
  assert.deepEqual(await cues(),[], 'No confirmation while the write is pending');
  release();
  await ready('window.cues.length>0');
  assert.equal(await js('document.querySelector(".bw-only-stars span").textContent'), '0');
  assert.ok((await direction()).includes('-100%'), 'The count rolls down even if its card leaves the list');
  assert.ok(!(await cues()).includes('bw-favorite-rays'));
  await finish();
  await click('.bw-only-stars');
  await ready('!!document.querySelector(".bw-node-star")');
  save = true;
  await js('document.documentElement.dataset.effect="none"');
  await click('.bw-node-star');
  await ready('document.querySelector(".bw-only-stars span").textContent==="1"');
  assert.deepEqual(await cues(),[]);
  await js('document.documentElement.dataset.effect="orbit"');
  await tab('主题');
  await ready('!!document.querySelector(".bw-preview .bw-scene[data-art=orbit]")');
  const state = await js('document.querySelector("[data-core-status]").dataset.coreStatus');
  await click('.bw-preview');
  await ready('!!document.querySelector(".bw-gateway-main .bw-scene")');
  assert.deepEqual(await cues(), ['bw-handoff-art']);
  assert.equal(await js('window.cues[0].effect.target.dataset.art'), 'orbit');
  await js(`(() => {
    window.fullBleed = () => {
      const panel = document.querySelector('.bw-gateway-main'), art = panel.querySelector('.bw-scene');
      const frame = panel.getBoundingClientRect(), area = art.getBoundingClientRect();
      return getComputedStyle(panel).clipPath === 'none' && getComputedStyle(art).clipPath === 'none' &&
        area.top <= frame.top + .5 && area.left <= frame.left + .5 &&
        area.bottom >= frame.bottom - .5 && area.right >= frame.right - .5;
    };
  })()`);
  for (const t of [0, .25, .5, .75, 1]) {
    assert.ok(await js('window.cues[0].currentTime=' + t + '*window.cues[0].effect.getTiming().duration; window.fullBleed()'),
      'Art must fill the connection card throughout the transition');
  }
  assert.equal(await js('document.querySelector("[data-core-status]").dataset.coreStatus'), state);
  await js('window.cues[0].currentTime=80; window.dispatchEvent(new Event("resize"))');
  assert.equal(await js('window.cues[0].playState'), 'idle');
  await finish();
  await tab('主题');
  await click('[data-preset=abyss]');
  await ready('!!document.querySelector(".bw-preview .bw-scene[data-art=abyss]")');
  await click('.bw-preview');
  await ready('!!document.querySelector(".bw-gateway-main .bw-scene[data-art=abyss]")');
  assert.deepEqual(await cues(), ['bw-handoff-art']);
  assert.ok(await js('window.fullBleed()'), 'The whale must touch the right and lower edges even on frame zero');
  await finish();
  await tab('主题');
  await click('[data-preset=city]');
  await ready('!!document.querySelector(".bw-preview .bw-scene[data-art=city]")');
  await click('.bw-preview');
  await ready('!!document.querySelector(".bw-gateway-main .bw-landmark")');
  await finish();
  assert.equal(await js('getComputedStyle(document.querySelector(".bw-gateway-main .bw-control-layer")).overflow'), 'clip',
    'The tower must end above the routing and proxy controls');
  await tab('节点');
  assert.deepEqual(await cues(), [], 'Plain sidebar navigation must not play a context handoff');
  console.log('Rankings, subscription return, both favorite update orders, theme preview, cancellation and motion preferences passed');
};
