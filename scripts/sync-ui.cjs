// Generated fixtures only: Chromium receives an offline QR video instead of
// the host camera. No node in this test is reachable or ever connected.
const assert = require('node:assert/strict');
const {setTimeout:wait} = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const {generateSync} = require('../dist/main/net/SyncPacket');
const {prepareSync} = require('../dist/main/net/SyncPlan');
const {syncCode} = require('../dist/utils/syncCode');
const {installScanPermissions} = require('../dist/main/security/ScanPermissions');
const a={name:'东京 · 01',id:'a',type:'vless',tls:true,server:'qr.example.invalid',port:443,groupId:'feed',
  protocolFallbackId:'b',uuid:'deadbeef-1111-4111-9111-222222222222'};
const b={name:'东京 · UDP',id:'b',type:'hysteria2',server:a.server,port:443,groupId:'default',password:'fixture-012'};
const feed={name:'日常线路',id:'feed',url:'https://feed.example.invalid/fixture'};
const from={nodes:[a,b],subscriptions:[feed],selected:'a'};
const longer={...from,subscriptions:[{...feed,url:feed.url+'/'+Array.from({length:80},(_,i)=>i).join('-')}]};
const target=()=>({nodes:[{...a,id:'old',protocolFallbackId:undefined,port:8443}],selected:'old',
  subscriptions:[{...feed,id:'local',url:'https://other.example.invalid/fixture'}]});

exports.fakeCamera=(app,dir)=>{
  const file=path.join(dir,'qr-camera.y4m');
  const text=syncCode(generateSync(longer,'all').packet);
  const w=1280,h=720;
  const data=[Buffer.from('YUV4MPEG2 W1280 H720 F8:1 Ip A1:1 C420jpeg\n')];
  const matrix=require('qrcode-generator')(0,'M');
  matrix.addData(text,'Byte');matrix.make();
  const n=matrix.getModuleCount(),k=Math.floor(540/(n+8));
  const yuv=Buffer.alloc(w*h*1.5,128);
  yuv.fill(235,0,w*h);
  for(let row=0;row<n;row++)for(let col=0;col<n;col++)if(matrix.isDark(row,col)) {
    const start=Math.floor((h-n*k)/2+row*k)*w+Math.floor((w-n*k)/2+col*k);
    for(let i=0;i<k;i++)yuv.fill(16,start+i*w,start+i*w+k);
  }
  for(let i=0;i<6;i++)data.push(Buffer.from('FRAME\n'),yuv);
  fs.writeFileSync(file,Buffer.concat(data));
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-video-capture',file);
};

exports.test=async ({handle,js,page,click,ready,shot,press})=>{
  const arm = installScanPermissions(page,()=>page.getURL());
  handle('sync:camera',(_,on)=>arm(on));
  let local=target(),sending=from,writes=0,age=0;
  handle('sync:generate',(_,scope)=>{
    try{return generateSync(sending,scope,Date.now()-age);}catch(error){return {error:error.message};}
  });
  handle('sync:receive',(_,packet,choice)=>{
    const {review,next}=prepareSync(local,packet,choice);
    if(next){writes++;local=next;}
    return review;
  });
  const visible=label=>ready('document.querySelector(".bw-sync")?.innerText.includes('+JSON.stringify(label)+')');
  await press('扫码同步');
  await click('.bw-sync .bw-segment button:nth-child(2)');
  await shot('qr-scope');
  await click('.bw-sync form .bw-primary');
  await ready('document.querySelector(".bw-sync-code")?.width>310');
  await shot('qr-send');
  const png=await js('document.querySelector(".bw-sync-code").toDataURL()');
  assert.ok(png.startsWith('data:image/png;base64,'));
  fs.writeFileSync(path.join(__dirname,'../temp/desktop-ui/qr-fixture.png'),Buffer.from(png.split(',')[1],'base64'));
  await click('.bw-sync .bw-segment button:first-child');
  await shot('qr-receive');
  const upload=(...pictures)=>js(`(()=>{
    const transfer=new DataTransfer();
    for(const data of ${JSON.stringify(pictures.map(p=>p.split(',')[1]))}){
      const blob=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
      transfer.items.add(new File([blob],"fixture.png",{type:"image/png"}));
    }
    const input=document.querySelector("[data-sync-images]");
    input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await upload(png);
  await visible('确认合并');
  assert.equal(writes,0);
  await shot('qr-review');
  await click('.bw-sync-choices button:last-child');
  await visible('确认覆盖');
  await click('.bw-sync .bw-sync-actions .bw-primary');
  await visible('配置已同步');
  assert.equal(writes,1);
  assert.equal(local.nodes[0].id,'old');
  assert.equal(local.nodes[0].port,443);
  assert.equal(local.nodes[0].protocolFallbackId,local.nodes[1].id);
  await click('.bw-sync .bw-primary');
  await ready('!document.querySelector(".bw-sync")');
  local=target();
  const unauthorized=await js('navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return true;},()=>false)');
  assert.equal(unauthorized,false);
  await press('扫码同步');
  await click('.bw-sync .bw-sync-actions .bw-primary');
  await wait(1800);
  if(!await js('!!document.querySelector(".bw-sync-choices")'))await shot('qr-stream');
  await visible('确认合并');
  assert.equal(writes,1);
  await click('.bw-sync .bw-sync-actions .bw-primary');
  await visible('配置已同步');
  assert.equal(writes,2);
  assert.equal(local.nodes.length,3);
  assert.equal(local.nodes[0].port,8443);
  await click('.bw-sync .bw-primary');
  await ready('!document.querySelector(".bw-sync")');
  local=target();
  sending=longer;
  assert.ok(generateSync(sending,'all').packet.data.length>460);
  await press('扫码同步');
  await click('.bw-sync .bw-segment button:nth-child(2)');
  await click('.bw-sync form .bw-primary');
  await ready('document.querySelector(".bw-sync-code")?.width>310');
  await shot('qr-single');
  const bounds=()=>js('document.querySelector(".bw-sync-code").getBoundingClientRect().toJSON()');
  const rect=await bounds();
  assert.equal(rect.width,rect.height);
  assert.ok(rect.top>0&&rect.bottom<await js('innerHeight'));
  const capture=async()=>page.capturePage({x:Math.round(rect.x),y:Math.round(rect.y),
    width:Math.round(rect.width),height:Math.round(rect.height)});
  const still=(await capture()).toPNG();
  const timer=await js('document.querySelector(".bw-sync-time").textContent');
  for(let i=0;i<3;i++){
    await wait(650);
    assert.deepEqual(await bounds(),rect);
    assert.ok((await capture()).toPNG().equals(still),'QR pixels changed during countdown');
  }
  assert.notEqual(await js('document.querySelector(".bw-sync-time").textContent'),timer);
  assert.equal(await js('document.querySelectorAll(".bw-sync canvas").length'),1);
  fs.writeFileSync(path.join(__dirname,'../temp/desktop-ui/qr-single-screen.png'),still);
  await click('.bw-sync .bw-segment button:first-child');
  await upload('data:image/png;base64,'+still.toString('base64'));
  await visible('确认合并');
  // A dense code is particularly sensitive to uneven module widths. Read
  // actual screen pixels rather than the source bitmap at its native size.
  const suffix=Array.from({length:44},(_,i)=>require('node:crypto').createHash('sha256').update('fixture-'+i).digest('base64url')).join('');
  sending={...from,subscriptions:[{...feed,url:feed.url+'/'+suffix}]};
  assert.ok(generateSync(sending,'all').packet.data.length>2200);
  await click('.bw-sync .bw-segment button:nth-child(2)');
  await click('.bw-sync form .bw-primary');
  await ready('document.querySelector(".bw-sync-code")?.width>310');
  await shot('qr-dense');
  assert.deepEqual(await bounds(),rect);
  const dense=(await capture()).toPNG();
  await click('.bw-sync .bw-segment button:first-child');
  await upload('data:image/png;base64,'+dense.toString('base64'));
  await visible('确认合并');
  sending={...from,subscriptions:[{...feed,url:feed.url+'/'+require('node:crypto').randomBytes(2800).toString('hex')}]};
  await click('.bw-sync .bw-segment button:nth-child(2)');
  await click('.bw-sync form .bw-primary');
  await visible('一张二维码装不下');
  assert.equal(await js('!!document.querySelector(".bw-sync-code")'),false);
  age=297000;
  await click('.bw-sync form .bw-segment button:nth-child(2)');
  await click('.bw-sync form .bw-primary');
  await ready('document.querySelector(".bw-sync-code")?.width>310');
  await visible('同步码已过期');
  assert.equal(await js('!!document.querySelector(".bw-sync-code")'),false);
  await click('.bw-sync-close');
  await ready('!document.querySelector(".bw-sync")');
  // Leaving the dialog after starting a drag inside it is not a backdrop click.
  await press('扫码同步');
  const title=await js('(()=>{const b=document.getElementById("bw-sync-title").getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()');
  const outside={x:10,y:100};
  const mouse=(type,where)=>page.sendInputEvent({type,...where,button:'left',clickCount:1});
  mouse('mouseDown',title);
  mouse('mouseMove',outside);
  mouse('mouseUp',outside);
  await wait(260);
  assert.equal(await js('!!document.querySelector(".bw-sync[open]:not([data-exiting])")'),true);
  mouse('mouseDown',outside);
  mouse('mouseUp',outside);
  await ready('!document.querySelector(".bw-sync")');
  assert.equal(writes,2);
  console.log('PASS single stable QR, screen and synthetic webcam scan, explicit overwrite and merge, inactive camera denied, oversize recovery and cancel');
};
