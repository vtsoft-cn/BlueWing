// Real compiled renderer, preload and offline rule matcher. Test actions never alter the host's network.
const assert = require('node:assert/strict');
const path = require('node:path');
const {setTimeout:wait} = require('node:timers/promises');
const {PolicyHistory} = require('../dist/main/core/PolicyHistory');
const {lookupRules} = require('../dist/main/net/LocalRules');

module.exports=async ({ipcMain,values,page,win,capture,js,tab,ready,press,click,fill,geometry,policy})=>{
  const settings=values['settings:get'],nodes=values['nodes:getAll'];
  const names=Object.fromEntries(nodes.map(n=>[n.id,n.name]));
  const history=new PolicyHistory();
  const handle=(name,fn)=>{ipcMain.removeHandler(name);ipcMain.handle(name,fn);};
  const has=(css,text)=>ready('document.querySelector('+JSON.stringify(css)+')?.innerText.includes('+JSON.stringify(text)+')');
  const shot=async name=>{
    await wait(220);
    const g=await geometry();
    assert.ok(g.over<2,JSON.stringify(g));
    const overflow=await js(`[...document.querySelectorAll('.bw-route-preview,.bw-care-dialog,.bw-restore,.bw-quality,.bw-report,.bw-import-review')]
      .filter(e=>e.scrollWidth>e.clientWidth+1 || e.getBoundingClientRect().right>innerWidth+1 || e.getBoundingClientRect().left<-1)
      .map(e=>[e.className,e.scrollWidth,e.clientWidth])`);
    assert.deepEqual(overflow,[]);
    await capture('public-'+name);
  };
  handle('routing:policy',()=>({live:policy(),saved:policy(),previous:history.read(policy()),hasProxy:true,names}));
  handle('routing:lookup',(_,host)=>lookupRules(path.resolve(__dirname,'../bin/sing-box.exe'),host));
  handle('settings:save',async (_,patch)=>{
    const before=policy();
    await wait(220);
    Object.assign(settings,patch);
    history.remember(before,policy());
    return true;
  });
  handle('routing:undo',(_,id)=>{
    const previous=history.read(policy());
    assert.equal(id,previous.id);
    settings.routingMode=previous.before.mode;
    history.clear();
    page.send('settings:changed',settings);
    return true;
  });

  await tab('网站分流');
  await click('.bw-site-modes button:nth-of-type(2)');
  await click('.bw-route-preview summary');
  await click('.bw-route-targets button:last-child');
  await has('.bw-route-preview [aria-live]','直连 → 当前代理');
  await shot('preview');
  await click('.bw-care-dialog footer .bw-button');
  await ready('!document.querySelector(".bw-care-dialog")');
  assert.equal(settings.routingMode,'rule');
  await click('.bw-site-modes button:nth-of-type(2)');
  await click('.bw-care-dialog footer .bw-primary');
  await click('.bw-policy-undo button');
  assert.equal(settings.routingMode,'global');
  await has('.bw-route-preview','撤销后');
  await shot('undo');
  await click('.bw-care-dialog footer .bw-primary');
  await ready('!document.querySelector(".bw-policy-undo")');
  assert.equal(settings.routingMode,'rule');
  console.log('PASS preview, real offline rule lookup, cancel, delayed apply, conditional undo');

  let file,decision;
  handle('backup:reviewTransfer',(_,target)=>({target,revision:target+'-1',nodes:4,pairs:target==='desktop'?1:0,
    groups:target==='web'?0:2,unsupported:['伦敦 · 01'],notes:['3 条应用规则需要在新设备上重新选择应用。']}));
  handle('backup:saveFile',(_,kind,target,revision)=>{file={kind,target,revision};return true;});
  handle('backup:quickImport',(_,content,answer)=>{
    assert.equal(content,'{"nodes":[]}');
    if(answer==='review')return {state:'preview',message:'检查导入内容',counts:{nodes:1,groups:1,corporateVpn:0,rules:0,appRules:0},
      revision:'pair1',duplicate:1,skipped:0,pairs:[{id:'pair',primary:nodes[0].name,backup:'东京 · UDP'}],notes:['保留本地节点名称。']};
    decision=answer;
    return {state:'done',message:'导入完成',notes:[],subscriptions:[]};
  });
  await tab('备份');
  await require('./sync-ui.cjs').test({handle,js,page,click,ready,shot,press});
  await press('导出配置');
  await has('[aria-label=换机检查]','1 组主备');
  await press('Android');
  await has('[aria-label=换机检查]','0 组主备');
  await press('Linux 网页端');
  await has('[aria-label=换机检查]','0 个订阅');
  assert.equal(file,undefined);
  await shot('transfer');
  await press('确认导出');
  assert.deepEqual(file,{kind:'transfer',target:'web',revision:'web-1'});
  await press('手动粘贴');
  await fill('.bw-import-text textarea','{"nodes":[]}');
  await click('.bw-import-text .bw-primary');
  await has('.bw-import-review','东京 · UDP');
  await click('.bw-import-review input');
  await has('.bw-import-review','保留原配对并导入');
  assert.equal(decision,undefined);
  await click('.bw-import-review input');
  await shot('pair');
  await press('确认导入并补配对');
  assert.deepEqual(decision,{revision:'pair1',pairIds:['pair']});
  console.log('PASS destination-specific transfer, review and explicit selection of existing pairs');

  let job;
  handle('quality:start',(_,{kind,ids})=>{
    assert.equal(kind,'download');
    assert.equal(ids.length,3);
    return job={id:'test',startedAt:Date.now(),kind,rows:ids.map(id=>({id,name:names[id],samples:[],running:true}))};
  });
  handle('quality:read',()=>({...job,endedAt:Date.now(),rows:job.rows.map((row,i)=>({...row,running:false,
    samples:[0,1].map(n=>({stage:'done',bytes:1048576,ms:(i===1?100:200+i*70)+n*9}))}))}));
  await tab('测速');
  await press('视频下载');
  await press('开始对比');
  await has('.bw-quality-result','推荐 · '+names.line1);
  await press('使用推荐节点');
  await has('.bw-quality-result','确认切换');
  await js('document.querySelector(".bw-quality-result").scrollIntoView({block:"center"})');
  await shot('quality');
  await click('.bw-quality-result .bw-link');
  assert.equal(values['nodes:getActiveId'],'line0');
  console.log('PASS measurements, cautious recommendation and cancel without changing active node');

  let retried=0;
  handle('care:retryNetwork',()=>{retried++;return true;});
  win.setContentSize(960,640);
  const stats={downloadSpeed:8192,uploadSpeed:0,totalDownload:1e8,totalUpload:1e3};
  page.send('core:traffic',{applications:[{...stats,name:'codex.exe',recentDownload:1024,recentUpload:10,
    paths:[{...stats,tag:'node-line0',active:2,matched:true}]}],...stats,uptime:40,latency:51,applicationStatus:'ready',activeConnections:2});
  await tab('流量路径');
  await click('.bw-usage-title .bw-link');
  await has('.bw-report-columns article:first-child',names.line0);
  await press('国内网站');
  await has('.bw-report-columns article:nth-child(2)','直连');
  await js('document.querySelector(".bw-report").scrollIntoView({block:"start"})');
  await shot('report');
  await js('(()=>{const s=document.querySelector("[aria-label=排查应用]");s.value="firefox";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
  await has('.bw-report-columns article:first-child','未观察到');
  await press('复查网络和节点');
  assert.equal(retried,1);
  await click('.bw-report-columns article:nth-child(2) button');
  await ready('document.querySelector("main").dataset.page==="website"');
  console.log('PASS traffic drill-down, observed vs predicted, manual recheck and independent site test');
};
