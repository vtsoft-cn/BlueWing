// Renderer-only checks with a temporary Electron session. The synthetic
// bands let us compare the selected menu's pixels against the same point
// on the window background without depending on external image files.
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

module.exports = async function checkAppearance({js, ready, click, press, fill, tab, page, lastTraffic}) {
    const pane = '.bw-glass-options';
    const lensCss = () => js(`(()=>{
      const lens=document.querySelector('.bw-menu-glass'), c=getComputedStyle(lens);
      return [c.getPropertyValue('--bw-glass').trim().toLowerCase(),c.getPropertyValue('--bw-glass-mix').trim(),
        c.getPropertyValue('--bw-glass-blur').trim(),c.backdropFilter,c.backgroundImage,c.backgroundColor];
    })()`);
    const changeGlass = async (label,value) => {
      const input = pane+' input[aria-label="'+label+'"]';
      await js('document.querySelector('+JSON.stringify(input)+').focus()');
      await fill(input,value);
      await js('document.querySelector('+JSON.stringify(input)+').dispatchEvent(new KeyboardEvent("keyup",{key:"ArrowRight",bubbles:true}))');
      await wait(120);
    };
    const mode = name=>click(pane+' [aria-label="玻璃颜色"] button:nth-of-type('+name+')');
    await ready('document.querySelector(".bw-glass-options")');
    assert.deepEqual((await lensCss()).slice(1,3),['10%','3px']);
    await mode(2);
    assert.ok(await js('document.querySelector(".bw-glass-options input[aria-label=着色浓度]").disabled'));
    await changeGlass('雾化程度',0);
    assert.deepEqual((await lensCss()).slice(1,3),['0%','0px']);
    await mode(3);
    await fill('.bw-glass-options input[type=color]','#f18248');
    await js('document.querySelector(".bw-glass-options input[type=color]").dispatchEvent(new Event("change",{bubbles:true}))');
    await wait(160);
    await changeGlass('着色浓度',31);
    await changeGlass('雾化程度',7);
    await ready('window.electronAPI.settings.get().then(v=>v.appearance.details?.glass?.blur===7)');
    await wait(350);
    const painted=await lensCss();
    assert.deepEqual(painted.slice(0,3),['#f18248','31%','7px']);
    if(!await js('matchMedia("(prefers-contrast:more),(prefers-reduced-transparency:reduce)").matches')) {
      assert.match(painted[3], /blur\(7px\)/);
    }
    assert.equal(painted[4],'none');
    assert.ok(painted[5].includes('241, 130, 72')||painted[5].includes('color(srgb'));

    await press('恢复玻璃默认值');
    await ready('window.electronAPI.settings.get().then(v=>!v.appearance.details?.glass)');
    assert.deepEqual((await lensCss()).slice(1,3),['10%','3px']);
    console.log('PASS clear, theme and custom menu glass, blur and reset');

    await mode(2); await changeGlass('雾化程度',0);
    await press('配色动效');
    const bands=["#ff6042","#20a5f5","#f3ac30","#38d68b","#3e4eaa","#f95074","#e2cd26","#9598f3"];
    const makeBands=async()=>js(`(async()=>{
      const canvas=document.createElement("canvas");canvas.width=1200;canvas.height=780;const c=canvas.getContext("2d");
      const bars=${JSON.stringify(bands)};
      for(let i=0;i<8;i++){c.fillStyle=bars[i];c.fillRect(0, i*97.5,1200,98);}
      const blob=await new Promise(r=>canvas.toBlob(r,"image/png"));
      const dt=new DataTransfer();dt.items.add(new File([blob],"wall-test.png",{type:"image/png"}));
      const input=document.querySelector(".bw-pick-wall input");input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}));
      return true;
    })()`);


    await makeBands();
    await ready('document.querySelector(".bw-wallpaper img")?.naturalHeight===780');
    assert.equal(await js('document.querySelectorAll(".bw-rail-art").length'),0);
    await press('调整区域透明度');
    await ready('document.querySelector(".bw-photo-editor") && document.querySelector(".bw-gateway")');
    assert.equal(await js('document.querySelectorAll(".bw-gateway .bw-scene").length'),0);
    for(const [label,key,value] of [['连接面板','gateway',86],['其他页面卡片','cards',66]]) {
      const slider='.bw-photo-editor input[aria-label="'+label+'"]';
      await fill(slider,value);
      await js('document.querySelector('+JSON.stringify(slider)+').dispatchEvent(new Event("pointerup",{bubbles:true}))');
      await ready('JSON.parse(localStorage.getItem("bluewing.window-photo")).glass.'+key+'==='+value);
    }
    await click('.bw-photo-editor [aria-label="返回主题设置"]');
    await ready('!document.querySelector(".bw-photo-editor")');
    assert.equal(await js('getComputedStyle(document.querySelector(".bw-layout")).getPropertyValue("--photo-gateway")'),'86%');
    if(await js('innerWidth===1200 && innerHeight===780 && !matchMedia("(prefers-contrast:more),(prefers-reduced-transparency:reduce)").matches')) {
      for (const label of ['首页','DNS','设置']) {
        await tab(label);
        await wait(200);
        const {x,y}=await js('(()=>{const r=document.querySelector(".bw-menu-glass").getBoundingClientRect();return {x:Math.floor(r.x+r.width*.71),y:Math.floor(r.y+r.height/2)}})()');
        const bg = bands[Math.floor(y/97.5)].slice(1).match(/../g).map(h=>parseInt(h,16));
        const shot=await page.capturePage();
        const [b,g,r]=shot.crop({x,y,width:1,height:1}).toBitmap();
        assert.ok([r,g,b].every((c,i)=>Math.abs(c-bg[i])<=11),'aligned original wallpaper at '+label);
      }
    }
    if(!await js('matchMedia("(prefers-contrast:more),(prefers-reduced-transparency:reduce),(forced-colors:active)").matches')){
      // Sample computed alpha independently of Chromium's CSS colour serialization.
      const surfaceAlpha=(selectors,values=[])=>js(`(async()=>{
        const layout=document.querySelector('.bw-layout'),name='--photo-cards';
        const prior=layout.style.getPropertyValue(name);
        const swatch=document.createElement('canvas').getContext('2d');
        const surfaces=${JSON.stringify(selectors)}.map(selector=>{
          const el=layout.querySelector(selector);
          if(!el)throw new Error('Missing wallpaper surface '+selector);
          return el;
        });
        const samples=[];
        try{
          for(const value of [prior,...${JSON.stringify(values)}]){
            layout.style.setProperty(name,value);
            await Promise.allSettled(surfaces.flatMap(el=>el.getAnimations())
              .filter(a=>a.transitionProperty==='background-color').map(a=>a.finished));
            samples.push(surfaces.map(el=>{
              swatch.clearRect(0,0,1,1);
              swatch.fillStyle=getComputedStyle(el).backgroundColor;
              swatch.fillRect(0,0,1,1);
              return swatch.getImageData(0,0,1,1).data[3];
            }));
          }
          return samples;
        }finally{layout.style.setProperty(name,prior);}
      })()`);
      await tab('VPN 接入');
      await ready('!!document.querySelector(".vpn-connection-card")');
      const [vpn,opaque,clear]=await surfaceAlpha([
        '.vpn-multi-summary','.vpn-profile-item.selected','.vpn-connection-card','.vpn-routing-overview','.vpn-outlet-item'
      ],['20%','75%']);
      assert.ok(vpn.every((v,i)=>clear[i]<v && v<opaque[i]),'VPN surfaces follow photo transparency '+vpn);
      await tab('流量路径');
      // A scan through the presets can outlive the last sample's freshness.
      page.send('core:traffic',lastTraffic);
      await ready('!!document.querySelector(".bw-usage-title details")');
      await js('document.querySelector(".bw-usage-title details").open=true');
      const [paths]=await surfaceAlpha(['.bw-inspect-list','.bw-paths','.bw-usage-metrics','.bw-usage-title details > div']);
      assert.ok(paths.every(v=>v>0&&v<=88),'Both panels and nested stats follow the 66% slider '+paths);
      for(const label of ['订阅','备份']){
        await tab(label);
        assert.equal(await js('getComputedStyle(document.querySelector(".bw-import")).backgroundImage'),'none',label+' import panel');
      }
    }
    await tab('主题');
    await click('.bw-photo-switch');
    await ready('!document.querySelector(".bw-wallpaper img") && document.querySelector(".bw-rail-art")');
    await click('[aria-label="移除本机图片"]');
    await ready('!document.querySelector(".bw-photo-switch")');
    await press('样式细节');
    await press('恢复玻璃默认值');
    console.log('PASS area settings, wallpaper registration and theme fallback');
};
