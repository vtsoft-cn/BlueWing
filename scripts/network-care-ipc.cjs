// Run inside the isolated startup fixture. Exercise real main handlers, the
// production preload and persistence. No Windows proxy or public node is used.
const http = require('node:http');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const {once} = require('node:events');

module.exports = async ({ win, root, db, core, system, tray, dialog }) => {
  const call = (api, ...args) => win.webContents.executeJavaScript(
    'window.electronAPI.' + api + '(' + args.map(arg=>JSON.stringify(arg) ?? 'undefined').join(',') + ')');
  const { SubscriptionFetcher } = require(path.join(root,'dist/main/net/SubscriptionFetcher'));
  const { coreApiSecret } = require(path.join(root,'dist/main/security/CoreApiAuth'));
  const link = 'vless://bdbff018-436d-42de-a52b-2a1f7dc25f17@fixture.invalid:443?security=tls#';
  let content = link + 'First';
  SubscriptionFetcher.fetch = async () => ({content});
  const {id} = await call('subscriptions.upsert',{url:'https://fixture.invalid/list',name:'Office',autoUpdate:false});
  assert.equal(await call('subscriptions.update',id),true);
  const node = (await call('nodes.getAll')).find(n => n.groupId === id);
  await call('nodes.update',node.id,{starred:true});
  content = link + 'Renamed';
  assert.equal(await call('subscriptions.update',id),true);
  const after = (await call('nodes.getAll')).find(n => n.id === node.id);
  assert.ok(after.starred && after.name === 'Renamed');
  content = link.replace('bdbff018','e61818fd') + 'Replacement';
  assert.equal(await call('subscriptions.update',id),'review');
  const [sub] = await call('subscriptions.getAll');
  assert.deepEqual(sub.review.replacedIds,[node.id]);
  assert.equal(await call('subscriptions.resolve',id,sub.review.token,'cancel'),'cancelled');
  assert.deepEqual((await call('nodes.getAll')).find(n => n.id === node.id),after);

  const secret = coreApiSecret();
  const socket = { id:'original', start:new Date(Date.now()-65000).toISOString(), upload:50001, download:4200,
    metadata:{ network:'tcp', processPath:'C:\\Demo\\Codex.exe', host:'fixture.invalid', destinationPort:443 },
    chains:['node-fixture','proxy'], rule:'final' };
  let connections = [socket];
  const server = http.createServer((req,res)=>{
    if (req.headers.authorization !== 'Bearer '+secret) return res.writeHead(401).end();
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({downloadTotal:4200,uploadTotal:50001,connections}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const port = server.address().port;
    let writes = 0;
    system.enable = async () => {writes++; return true;};
    system.inspect = async expectedPort => ({expectedPort,condition:writes>1?'ok':'other',localPort:writes>1?expectedPort:7890});
    db.saveSettings({clashApiPort:port,systemProxyEnabled:true,clashApiEnabled:true});
    core.setState('running');
    core.emit('configured',{inbounds:[{type:'mixed',listen_port:2080}],
      experimental:{clash_api:{external_controller:'127.0.0.1:'+port,secret}}});
    const report = await call('care.inspect');
    assert.ok(report.available && report.count===1 && report.apps[0].name==='Codex.exe');
    assert.equal((await call('care.check')).condition,'other');
    assert.equal(writes,1);
    assert.equal(await call('care.reclaim'),true);
    assert.equal(writes,2);
    const original = structuredClone(db.liveRouting);
    const selectedId=db.getActiveNodeId(), mode=db.getSettings().routingMode;
    let asked=0;
    dialog.showMessageBox=async(...args)=>{
      const q=args.at(-1);
      assert.equal(q.defaultId,0);assert.ok(q.detail.includes('Codex.exe'));asked++;
      return {response:0};
    };
    assert.equal(await tray.select(),false);
    assert.equal(await tray.select(node.id),false);
    assert.equal(await tray.settings({tunEnabled:true}),false);
    assert.equal(asked,3);
    assert.equal(db.getActiveNodeId(),selectedId);
    assert.equal(db.getSettings().routingMode,mode);
    assert.equal(db.getSettings().tunEnabled,false);
    assert.equal(await call('nodes.selectDirect'), 'confirm');
    assert.equal(await call('nodes.setActiveId',node.id), 'confirm');
    const current = db.getNodes().find(n=>n.id===selectedId);
    assert.equal(await call('nodes.replace',{...current,port:8443},current),'confirm');
    assert.equal(db.getNodes().find(n=>n.id===selectedId).port,current.port);
    const validate=core.validate;
    try {
      core.validate=async config=>({valid:!config.outbounds.some(n=>n.server_port===8443),error:'fixture validation failed'});
      assert.equal(await call('nodes.replace',{...current,port:8443},current,true),'invalidConfig');
      assert.equal(db.getNodes().find(n=>n.id===selectedId).port,current.port);
      assert.equal(core.getState(),'running');
    } finally {core.validate=validate;}
    assert.equal(await call('nodes.replace',{...current,name:'Display only'},current),true);
    assert.equal(await call('nodes.replace',{...current,port:8443},current),'changed');
    assert.equal(db.getActiveNodeId(),selectedId);
    assert.equal(db.getSettings().routingMode,mode);
    assert.equal(writes,2);
    console.log('PASS tray and main cancellation, pending exit selection, rename without restart and stale editor guard');
    const dns = {...original.dns,remoteDns:'https://dns.example/dns-query'};
    assert.equal(await call('dns.save',dns,{when:'remind',ticket:report.ticket}),true);
    const apps = [{id:'new',name:'Test',exePath:'Test.exe',enabled:true,action:'proxy'}];
    assert.equal(await call('routing.saveAppRules',apps,{when:'continue'}),true);
    assert.deepEqual((await call('care.get')).pending,{areas:['dns','apps'],phase:'waiting',remaining:1});
    assert.equal(await call('settings.save',{logLevel:'trace'},{when:'continue'}),true);
    assert.equal((await call('settings.get')).logLevel,'trace');
    assert.deepEqual((await call('care.get')).pending.areas,['dns','apps','logLevel']);
    assert.deepEqual(db.liveRouting,original);
    assert.deepEqual(await call('dns.get'),dns);
    assert.deepEqual(await call('routing.getAppRules'),apps);
    const vpn=require(path.join(root,'dist/main/vpn/VpnService')).getCorporateVpn();
    let released=0, reloaded=0;
    const disconnect=vpn.disconnect, reload=vpn.reloadProfiles;
    vpn.disconnect=async()=>{released++};
    vpn.reloadProfiles=()=>{reloaded++};
    try {
      const categories={profiles:true,rules:false,settings:false,corporateVpn:false};
      await assert.rejects(call('backup.importWithTransaction','{invalid',categories));
      await assert.rejects(call('webdav.restore'));
      const file=JSON.stringify({format:'bluewing-profiles-v1',nodes:[{...node,id:'extra',
        groupId:'default',server:'new.invalid'}]});
      const imported=await call('backup.importWithTransaction',file,categories);
      assert.equal(imported.success,true);
      assert.equal(imported.importedCounts.nodes,1);
      assert.equal(released,0);assert.equal(reloaded,0);
      assert.equal(writes,2);
      assert.deepEqual((await call('care.get')).pending.areas,['dns','apps','logLevel']);
      assert.deepEqual(db.liveRouting,original);
      console.log('PASS malformed, missing and public-only backups preserve running VPN and deferred edits');
    } finally {vpn.disconnect=disconnect;vpn.reloadProfiles=reload;}
    connections=[{...socket,id:'new'}];
    await call('care.inspect');
    assert.equal((await call('care.get')).pending.phase,'ready');
    assert.equal(await call('care.pending','discard'),true);
    assert.equal((await call('settings.get')).logLevel,original.logLevel);
    assert.deepEqual(await call('dns.get'),original.dns);
    assert.deepEqual(await call('routing.getAppRules'),original.apps);
    assert.equal((await call('care.get')).pending,undefined);
    const query = {mode:'all',level:'all',attempt:'',term:'Codex.exe fixture.invalid id=original'};
    const found = await call('logs.read',null,true,null,query);
    assert.ok(found.entries.some(e=>e.message.includes('连接离开采样列表')));
    assert.ok(found.entries.every(e=>e.message.includes('id=original')));
    assert.equal(writes,2);
    const member = await call('nodes.inspectRemoval',{kind:'node',id:node.id});
    const group = await call('nodes.inspectRemoval',{kind:'subscription',id});
    db.saveRules([{id:'fixed',name:'Storage',outbound:node.id,enabled:true}]);
    assert.equal(await call('nodes.remove',group),'blocked');
    db.saveRules(original.sites);
    assert.equal(await call('nodes.remove',member),'removed');
    assert.equal((await call('subscriptions.getAll'))[0].nodeCount,0);
    assert.equal(await call('nodes.remove',group),'changed');
    assert.equal(await call('nodes.remove',await call('nodes.inspectRemoval',{kind:'subscription',id})),'removed');
    assert.equal((await call('subscriptions.getAll')).length,0);
    console.log('PASS production subscription preview, proxy check and reclaim, combined edits, reminder, undo and raw search');
    const logger = require(path.join(root,'dist/main/log/LogManager')).LogManager.getInstance();
    const scope={at:Date.now(),query:{...query,term:'fixture-raw'}};
    for(let n=0;n<1600;n++) logger.detail(n%8?'fixture-raw '+n:'hidden');
    const save=dialog.showSaveDialog;
    const filePath=path.join(db.getDataDir(),'incident.json');
    let dialogs=0;
    try {
      dialog.showSaveDialog=async()=>{dialogs++;logger.detail('fixture-raw after dialog');return {canceled:false,filePath};};
      assert.equal((await call('logs.read',null,true,scope.at,scope.query)).entries.length,1000);
      assert.equal((await call('logs.exportLogs',undefined,true,scope)).success,true);
      const lines=JSON.parse(fs.readFileSync(filePath,'utf8'));
      assert.equal(lines.length,1400);
      assert.equal(lines.at(-1).message,'fixture-raw 1599');
      assert.equal((await call('logs.exportLogs',undefined,true,{at:0})).success,false);
      assert.equal((await call('logs.exportLogs',[lines[0].id,'expired'],true)).success,false);
      assert.equal((await call('logs.exportLogs',undefined,false,scope)).success,false);
      assert.equal(dialogs,1);
      console.log('PASS 1400 raw matching lines exported beyond the 1000-row viewport, frozen at save time');
    } finally {dialog.showSaveDialog=save;}
  } finally {
    core.setState('stopped');
    server.closeAllConnections();
    server.close();
  }
};
