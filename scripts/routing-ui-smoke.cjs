// Run the routing editor against a disposable React fixture. No real IPC, storage or proxy.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const work = path.join(root, 'temp', 'routing-ui');
const assets = path.join(root, 'dist/renderer/assets');

if (!process.versions.electron) {
  fs.mkdirSync(work, {recursive:true});
  const css = fs.readdirSync(assets).find(file => file.endsWith('.css'));
  fs.copyFileSync(path.join(assets, css), path.join(work, 'style.css'));
  fs.writeFileSync(path.join(work, 'fixture.html'),
    '<!doctype html><html lang="zh" class="dark"><meta charset="utf-8"><link rel="stylesheet" href="style.css"><div id="root"></div><script src="fixture.js"></script></html>');
  require('esbuild').buildSync({
    loader:{'.png':'dataurl'},
    stdin:{loader:'tsx', resolveDir:root, contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {Routing} from './src/renderer/pages/Routing';
      import {NodeEditorModal} from './src/renderer/pages/NodeEditorModal';
      import {Dashboard} from './src/renderer/pages/Dashboard';
      import {Nodes} from './src/renderer/pages/Nodes';
      import {Sidebar} from './src/renderer/components/Sidebar';
      window.electronAPI={routing:{getRunningApps:async()=>['Editor.exe','Code.exe','msedge.exe','chrome.exe','Reader.exe','git.exe','Terminal.exe'].map(exePath=>({exePath}))}};
      window.electronAPI.core={getRuleHealth:async()=>[],onRuleHealth:cb=>{window.health=cb;return ()=>{}}};
      window.electronAPI.speedTest={testUpload:async ids=>{window.uploadIds=ids;return [24*1024,220*1024]}};
      const nodes=[{name:'示例节点',id:'demo',type:'vless',smuxMode:'parallel',tls:true,server:'gateway.example.org',port:443},
        {name:'同服务器 UDP',id:'secondary',type:'hysteria2',server:'gateway.example.org',port:443,password:'example'},
        {name:'备用线路',id:'standby',type:'http',server:'alternate.example.net',port:443}];
      const initial=[
        {id:'rule-lan',name:'局域网直连',ip:['geoip:private'],outbound:'direct'},
        {id:'work',name:'开发工具',domains:['example.org'],outbound:'demo', independentConnection:true},
        {id:'video',name:'视频服务',domains:['video.example.net','img.example.net'],outbound:'demo', independentConnection:true},
        {id:'rule-cn-domains',name:'国内域名直连',domains:['geosite:cn'],outbound:'direct'}
      ].map(r=>({...r,enabled:true}));
      function Fixture(){
        const [rules,setRules]=React.useState(initial);
        const [edit,setEdit]=React.useState(false);
        const [view,setView]=React.useState('routing');
        window.showView=setView;
        const paired=[{...nodes[0],name:'示例服务器',protocolFallbackId:'secondary',smuxMode:'reuse'},nodes[1]];
        const settings={routingMode:'rule',systemProxyEnabled:true};
        const profiles=view==='empty'?[]:view==='tcp'?[nodes[0]]:view==='unbound'?nodes:paired;
        const common={nodes:profiles,activeNodeId:view==='udp'?'secondary':'demo',settings,coreState:'running'};
        window.rows=rules;window.editNode=()=>setEdit(true);
        return <div className="h-screen flex bg-slate-100 text-slate-800 dark:bg-slate-950 dark:text-slate-100">
          <Sidebar currentTab={view} onSelectTab={()=>{}} theme="dark"/>
          <main className="flex-1 min-w-0 overflow-y-auto p-6">
            {view==='routing'?<Routing rules={rules} nodes={nodes} activeNodeId="demo" settings={settings} onSaveRules={setRules} onUpdateSettings={()=>{}}/>:
              view==='nodes'?<Nodes {...common} running={true} subscriptions={[]} />:
              <Dashboard {...common} onNavigate={tab=>window.destination=tab} onSelectNode={id=>window.selected=id} traffic={{uptime:72,downloadSpeed:0,uploadSpeed:0,totalDownload:0,totalUpload:0}}/>}
            {edit && <NodeEditorModal nodes={nodes} node={nodes[0]} onClose={()=>setEdit(false)} onSave={node=>window.saved=node}/>}
          </main>
        </div>;
      }
      createRoot(document.querySelector('#root')).render(<Fixture/>);
    `},
    bundle:true, outfile:path.join(work,'fixture.js'), define:{'process.env.NODE_ENV':'"production"'},
  });
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(require('electron'),[__filename],{env,windowsHide:true,timeout:40000,stdio:'inherit'});
  process.exitCode=child.status??1;
} else {
  const {app,BrowserWindow}=require('electron');
  const assert=require('node:assert/strict');
  app.setPath('userData',work);
  app.disableHardwareAcceleration();
  app.whenReady().then(async()=>{
    const win = new BrowserWindow({show:false,width:1200,height:780,useContentSize:true,webPreferences:{sandbox:true,offscreen:true,backgroundThrottling:false}});
    const pause = ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const evaluate = fn=>win.webContents.executeJavaScript('('+fn.toString()+')()');
    async function capture(name){
      await pause(280);
      const image=await win.webContents.capturePage();
      assert.ok(!image.isEmpty());
      fs.writeFileSync(path.join(work,name+'.png'),image.toPNG());
    }
    await win.loadFile(path.join(work,'fixture.html'));
    await pause(400);
    await evaluate(()=>{
      window.press = text=>{
        const button=[...document.querySelectorAll('button')].reverse().find(el=>el.textContent.trim()===text);
        if(!button)throw Error('Missing button '+text);
        button.click();
      };
      window.fill=(id,value)=>{
        const el=document.getElementById(id);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      };
    });
    await capture('routing');
    await evaluate(()=>window.press('添加规则'));
    await pause(240);
    await evaluate(()=>{window.fill('rule-name','项目编辑器');window.press('Windows 程序')});
    await pause(180);
    await evaluate(()=>{window.press('Editor.exe');document.querySelector('[aria-label="使用独立连接"]').click()});
    await capture('program');
    assert.equal(await evaluate(()=>document.querySelector('[aria-label="独立连接策略"] [aria-pressed="true"]').textContent),'自动恢复');
    await evaluate(()=>window.press('每次新建'));
    assert.equal(await evaluate(()=>!!document.querySelector('[aria-label="上传备用节点"]')),false);
    await capture('fresh');
    await evaluate(()=>window.press('添加规则'));
    await pause(320);
    assert.deepEqual(await evaluate(()=>{const x=window.rows.at(-1);return [x.name,x.processName,x.outbound,x.independentConnection]}),['项目编辑器',['Editor.exe'],'demo',true]);
    assert.equal(await evaluate(()=>window.rows.at(-1).independentMode),'fresh');
    await evaluate(()=>window.press('添加规则'));
    await pause(240);
    await evaluate(()=>{window.fill('rule-name','在线学习');window.fill('rule-domains','course.example.net');document.querySelector('[aria-label="使用独立连接"]').click()});
    await pause(160);
    await evaluate(()=>document.querySelector('[aria-label="上传备用节点"]').click());
    await pause(150);
    await evaluate(()=>window.press('备用线路'));
    await pause(120);
    await evaluate(()=>document.querySelector('[aria-label="上传备用节点"]').scrollIntoView({block:'center'}));
    await capture('website');
    await evaluate(()=>window.press('对比上传速度'));
    await pause(160);
    assert.deepEqual(await evaluate(()=>window.uploadIds),['demo','standby']);
    assert.ok(await evaluate(()=>document.body.textContent.includes('主线路 24 KiB/s · 备用 220 KiB/s')));
    await evaluate(()=>window.press('添加规则'));
    await pause(320);
    assert.deepEqual(await evaluate(()=>{const x=window.rows[3];return [x.name,x.domains,x.outbound,x.independentConnection]}),['在线学习',['course.example.net'],'demo',true]);
    assert.equal(await evaluate(()=>window.rows[3].uploadFallbackId),'standby');
    await evaluate(()=>window.health([{ruleId:window.rows[3].id,nodeId:'standby',path:'backup',reason:'backup'}]));
    await pause(160);
    assert.ok(await evaluate(()=>document.body.textContent.includes('备用 · 备用线路') && document.body.textContent.includes('新连接已切至备用节点')));
    await capture('backup-active');
    await evaluate(()=>window.health([]));
    await evaluate(()=>document.querySelector('[title="编辑此规则"]').click());
    await pause(250);
    assert.equal(await evaluate(()=>document.querySelector('[aria-label="使用独立连接"]').checked),true);
    await evaluate(()=>{document.querySelector('[aria-label="使用独立连接"]').click();window.press('保存修改')});
    await pause(300);
    assert.equal(await evaluate(()=>!!window.rows.find(x=>x.id==='work').independentConnection),false);
    await evaluate(()=>window.editNode());
    await pause(250);
    await evaluate(()=>document.querySelector('[aria-label="连接复用"]').click());
    await capture('node');
    await evaluate(()=>window.press('复用优先 · 每条连接优先承载 4 个请求'));
    await pause(120);
    await evaluate(()=>document.querySelector('[aria-label="UDP 备用线路"]').click());
    await pause(150);
    await evaluate(()=>window.press('同服务器 UDP'));
    await pause(160);
    await evaluate(()=>document.querySelector('[aria-label="UDP 备用线路"]').scrollIntoView({block:'center'}));
    await capture('protocol-pair');
    await evaluate(()=>window.press('保存节点'));
    await pause(300);
    assert.equal(await evaluate(()=>window.saved.smuxMode),'reuse');
    assert.equal(await evaluate(()=>window.saved.protocolFallbackId),'secondary');
    await evaluate(()=>window.showView('empty'));
    await pause(240);
    await evaluate(()=>window.press('导入节点备份'));
    assert.equal(await evaluate(()=>window.destination),'backup');
    await evaluate(()=>{window.destination=null;window.showView('tcp')});
    await capture('dashboard-tcp-only');
    assert.ok(await evaluate(()=>document.querySelector('[aria-label="双协议线路"]').innerText.includes('未配置')));
    assert.ok(await evaluate(()=>!document.querySelector('[aria-label="自动切换"]')));
    await evaluate(()=>window.press('导入双协议备份'));
    assert.equal(await evaluate(()=>window.destination),'backup');
    await evaluate(()=>window.showView('unbound'));
    await pause(200);
    await evaluate(()=>window.press('配对备用节点'));
    assert.equal(await evaluate(()=>window.destination),'nodes');
    await evaluate(()=>window.showView('udp'));
    await pause(200);
    await evaluate(()=>window.press('选择 TCP 主节点'));
    assert.equal(await evaluate(()=>window.selected),'demo');
    await evaluate(()=>window.showView('dashboard'));
    await capture('dashboard-primary');
    assert.ok(await evaluate(()=>document.body.innerText.includes('TCP 优先')));
    await evaluate(()=>window.health([{ruleId:'@node-demo',nodeId:'secondary',path:'backup',reason:'udp-active'}]));
    await capture('dashboard-udp');
    assert.ok(await evaluate(()=>document.body.innerText.includes('UDP 备用中')));
    await evaluate(()=>window.showView('nodes'));
    await pause(180);
    await evaluate(()=>window.health([{ruleId:'@node-demo',nodeId:'secondary',path:'backup',reason:'udp-active'}]));
    await capture('paired-nodes');
    assert.ok(await evaluate(()=>document.body.innerText.includes('已切换备用')));
    await evaluate(()=>window.showView('routing'));
    await pause(160);
    win.setContentSize(940,640);
    await evaluate(()=>{document.documentElement.classList.remove('dark');window.press('添加规则')});
    await capture('compact');
    assert.ok(await evaluate(()=>document.querySelector('footer button').getBoundingClientRect().bottom<=window.innerHeight));
    console.log('PASS: routing editor, process picker, independent connections, node mode and compact layout');
    app.exit(0);
  }).catch(e=>{console.error(e);app.exit(1)});
}
