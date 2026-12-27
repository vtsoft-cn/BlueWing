// Test the published API and Linux binaries. The optional SoftEther fixture
// is a separate Go test program bound to loopback, never part of the archive.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {setTimeout:delay} = require('node:timers/promises');
const fs = require('node:fs');
const net = require('node:net');
const dgram = require('node:dgram');
const https = require('node:https');
const {X509Certificate} = require('node:crypto');
const path = require('node:path');

const company = {
  id:'', name:'Test office', protocol:'easyconnect', username:'tester',
  gateway:{host:'127.0.0.1',port:443}, authMethod:'auth/psw', loginDomain:'',
  routingPriority:100, targets:['hr.example.invalid','10.42.0.0/24'],tls:{},
};

async function gateway(t) {
  const child = spawn(process.env.BLUEWING_WEB_GATEWAY,['-test.run=^TestWebGateway$','-test.timeout=90s'],
    {env:{...process.env,BLUEWING_WEB_FIXTURE:'1'},stdio:['pipe','pipe','inherit']});
  async function stop() {
    if (child.exitCode !== null || child.signalCode) return;
    const done = once(child, 'exit');
    child.stdin.end();
    await done;
  }
  t.after(stop);
  const [header] = await once(createInterface({input:child.stdout}),'line');
  const {pin,port} = JSON.parse(header);
  assert.match(pin,/^[a-f0-9]{64}$/);
  return {stop,profile:{...company,protocol:'softether',loginDomain:'VPN',gateway:{host:'127.0.0.1',port},tls:{pinSha256:pin}}};
}

async function phase(c, id, wanted) {
  for(let i=0; i<130; i++){
    const data = await c.state();
    const item = data.companies.find(row=>row.profile.id===id);
    if (item.status.state === wanted && !data.busy) return item;
    if (item.status.state === 'failed') assert.fail('Unexpected VPN failure: '+item.status.error);
    await delay(100);
  }
  assert.fail('Timed out waiting for '+wanted);
}

// A successful policy probe alone doesn't prove that an application can
// reach a host. Exercise mixed-in -> company rule -> SoftEther -> UDP echo.
async function companyEcho(port) {
  const socket = net.connect(port,'127.0.0.1');
  const udp = dgram.createSocket('udp4');
  const signal = AbortSignal.timeout(6000);
  async function read(length) {
    let data;
    while (!(data=socket.read(length))) {
      assert.ok(!socket.destroyed);
      await once(socket,'readable',{signal});
    }
    return data;
  }
  try {
    await once(socket,'connect',{signal});
    socket.write(Buffer.from([5,1,0]));
    assert.deepEqual([...(await read(2))],[5,0]);
    socket.write(Buffer.from([5,3,0,1,0,0,0,0,0,0]));
    const reply = await read(10);
    assert.deepEqual([...reply.subarray(0,4)],[5,0,0,1]);
    const header = Buffer.from([0,0,0,1,10,42,0,1,0x19,0x11]);
    const packet = Buffer.concat([header, Buffer.from('BlueWing-company-packet')]);
    const response = once(udp,'message',{signal});
    udp.send(packet, reply.readUInt16BE(8), '127.0.0.1');
    const [body] = await response;
    assert.deepEqual(body, packet);
  } finally {
    socket.destroy();
    udp.close();
  }
}

module.exports = ({client,fixture,unused,proxyGet,publicProxy})=>{
  test('Enterprise web settings, authentication, strict inputs and isolation', {timeout:35000}, async t=>{
    const c = await client(t,true);
    const save = {op:'vpn.save',profile:company};
    assert.equal((await c.raw('/api/command',{command:save})).status,401);
    assert.deepEqual((await c.login()).companies,[]);
    for(const invalid of [
      {id:'../outside'},{id:'unassigned'},{protocol:'unknown'},{authMethod:'softether/radius'},
      {username:''},{gateway:{host:'bad host',port:443}},{gateway:{host:'vpn.example.invalid',port:0}},
      {targets:['0.0.0.0/0']},{targets:['::/0']},{targets:['https://user:secret@office.invalid']},
      {tls:{pinSha256:'1234'}},{tls:{caPem:'-----BEGIN PRIVATE KEY-----'}},{routingPriority:0},
    ]) await c.send({...save,profile:{...company,...invalid}},400);
    const saved = await c.send({...save,profile:{...company,tls:{trustMode:'auto'},rememberPassword:true,
      diagnosticMode:'full',password:'not-stored',bindInterface:'unsafe',trafficMode:'vpn',autoDiscoverPrivate:true}});
    assert.equal(saved.companies.length,1);
    const {id} = saved.companies[0].profile;
    assert.ok(!saved.startedAt);
    // A local route prediction must not offer to test a reserved destination
    // over a public node or return the protected profile to the browser.
    for(const host of ['pay.hr.example.invalid','10.42.0.8','127.0.0.1']){
      const scope=await c.raw('/api/lookup',{host});
      assert.equal(scope.status,200);
      assert.deepEqual(JSON.parse(scope.body),{managed:true});
    }
    assert.doesNotMatch(JSON.stringify(saved),/socksPort|dnsPort|routePath|not-stored|bindInterface|vpn-vault|rememberPassword/);
    const file = path.join(c.dir,'enterprise','vpn-profiles.json');
    assert.equal(fs.statSync(file).mode & 0o777,0o600);
    const disk = JSON.parse(fs.readFileSync(file,'utf8')).profiles[0];
    assert.equal(disk.rememberPassword,false);
    assert.equal(disk.rememberSession,false);
    assert.equal(disk.diagnosticMode,'off');
    assert.equal(disk.trafficMode,'split');
    assert.equal(disk.autoDiscoverPrivate,false);
    assert.equal(disk.tls.trustMode,'strict');
    assert.equal(disk.bindInterface,'lo');
    assert.doesNotMatch(JSON.stringify(disk),/not-stored/);
    await c.send({op:'vpn.connect',id,password:''},400);
    await c.send({op:'vpn.respond',id,challengeId:'expired',value:'code',generation:0},400);
    await c.send({op:'vpn.disconnect'},400);
    await c.send({op:'vpn.disconnect',id,generation:42},400);
    await c.send({op:'vpn.discover',id},400);
    await c.send({...save,profile:{...company,id,name:'Edited'}});
    await c.stop(); await c.launch();
    assert.equal((await c.login()).companies[0].profile.name,'Edited');
    assert.deepEqual((await c.send({op:'vpn.remove',id})).companies,[]);
  });
  test('Enterprise EasyConnect image verification uses the native core and can be cancelled',
    {timeout:35000},async t=>{
      const c=await client(t,true);
      const {prefs}=await c.login();
      await c.send({op:'save',prefs:{...prefs,port:await unused(t)}});
      const pair=JSON.parse(fs.readFileSync(path.join(c.dir,'tls-127.0.0.1.json'),'utf8'));
      const cert=new X509Certificate(pair.cert);
      const modulus=Buffer.from(cert.publicKey.export({format:'jwk'}).n,'base64url').toString('hex');
      const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      let fetched=0;
      const port=await fixture(https.createServer(pair,(req,res)=>{
        req.resume();
        const url=new URL(req.url,'https://127.0.0.1').pathname;
        if(url==='/por/login_auth.csp'){
          res.end('<Auth><TwfID>fake-session</TwfID><RSA_ENCRYPT_KEY>'+modulus+
            '</RSA_ENCRYPT_KEY><RSA_ENCRYPT_EXP>65537</RSA_ENCRYPT_EXP><RndImg>1</RndImg></Auth>');
        } else if(url==='/por/rand_code.csp'){
          fetched++;
          res.setHeader('Content-Type','image/png');
          res.end(Buffer.from(png,'base64'));
        } else res.writeHead(404).end();
      }),t);
      const profile={...company,gateway:{host:'127.0.0.1',port},tls:{pinSha256:cert.fingerprint256.replaceAll(':','')}};
      const {companies}=await c.send({op:'vpn.save',profile});
      const id=companies[0].profile.id;
      await c.send({op:'vpn.connect',id,password:'test-only-credential'});
      const {status:{challenge,generation}}=await phase(c,id,'waiting_user');
      assert.equal(fetched,1);
      assert.equal(challenge.kind,'image');
      assert.equal(challenge.mime,'image/png');
      assert.equal(challenge.imageBase64,png);
      await c.send({op:'vpn.disconnect',id,generation});
      assert.equal((await c.state()).startedAt,null);
      assert.doesNotMatch((await c.raw('/api/logs')).body,/test-only-credential|fake-session|iVBORw0KGgo/);
    });
  test('Enterprise aTrust discovery, confirmation, isolated verification and cancellation',
    {timeout:45000},async t=>{
      const c=await client(t,true);
      const {prefs}=await c.login();
      await c.send({op:'save',prefs:{...prefs,port:await unused(t)}});
      // Reuse the disposable test server's local certificate for a second
      // listener. No production gateway or real phone number is involved.
      const pair=JSON.parse(fs.readFileSync(path.join(c.dir,'tls-127.0.0.1.json'),'utf8'));
      const pin=new X509Certificate(pair.cert).fingerprint256.replaceAll(':','').toLowerCase();
      const methods=['auth/psw','auth/smsCheckCode','auth/cas'].map((authType,i)=>({
        authType,loginDomain:'office',authName:'method-'+i,
      }));
      let sent=0;
      const port=await fixture(https.createServer(pair,(req,res)=>{
        req.resume();
        res.setHeader('Content-Type','application/json');
        const url=new URL(req.url,'https://127.0.0.1').pathname;
        if (url==='/public/manifest') {
          res.end('{"code":0,"data":{"capacities":{"zeroRTT":{"version":"1.0.0.0"}},"options":{"tun0rtt":{"enable":true}}}}');
        } else if (url==='/passport/v1/public/authConfig') {
          res.end(JSON.stringify({code:0,data:{isLogin:0,csrfToken:'mock-token',authServerInfoList:methods}}));
        } else if (url==='/passport/v1/public/sendSms') {
          sent++;
          res.end('{"code":0,"data":{}}');
        } else res.writeHead(404).end('{}');
      }),t);
      const profile={...company,protocol:'atrust',gateway:{host:'127.0.0.1',port},tls:{pinSha256:pin},
        username:'test-user',authMethod:'auth/smsCheckCode',loginDomain:'office'};
      const {companies}=await c.send({op:'vpn.save',profile});
      const id=companies[0].profile.id;
      const found=await c.send({op:'vpn.discover',id});
      assert.deepEqual(found.companies[0].methods,methods.map((m,i)=>({...m,supported:i!==2})));
      assert.equal(found.startedAt,null);
      await c.send({op:'vpn.connect',id,password:''});
      const {status}=await phase(c,id,'waiting_user');
      const {generation,challenge}=status;
      assert.equal(challenge.kind,'confirm-sms');
      assert.equal(sent,0);
      const other=JSON.parse((await c.raw('/api/login',{password:c.password})).body);
      const headers={Authorization:'Bearer '+other.token};
      const state=JSON.parse((await c.raw('/api/state',undefined,headers)).body);
      assert.equal(state.companies[0].status.challenge,undefined);
      const command={op:'vpn.respond',id,challengeId:challenge.id,generation,value:'confirm'};
      assert.equal((await c.raw('/api/command',{command,revision:state.revision},headers)).status,400);
      assert.equal(sent,0);
      await c.send(command);
      const sms=await phase(c,id,'waiting_user');
      assert.equal(sms.status.challenge.kind,'sms');
      assert.equal(sent,1);
      await c.send(command,409);
      const done=await c.send({op:'vpn.disconnect',id,generation});
      assert.equal(done.companies[0].status.state,'idle');
      assert.equal(done.startedAt,null);
      await c.send({...command,challengeId:sms.status.challenge.id},400);
      assert.doesNotMatch((await c.raw('/api/logs')).body,/mock-token/);
    });
  if (!process.env.BLUEWING_WEB_GATEWAY) return;
  test('Enterprise keeps the other company and active public exit when one VPN disconnects',
    {timeout:48000},async t=>{
      const c=await client(t);
      const {prefs}=await c.login();
      const port=await unused(t);
      await c.send({op:'save',prefs:{...prefs,port}});
      const proxy=await publicProxy(t,()=>{});
      await c.send({op:'import',links:'http://127.0.0.1:'+proxy+'#Public'});
      const started=await c.send({op:'start'});
      const ids=[];
      for (const priority of [1,2]){
        const profile={...(await gateway(t)).profile,name:'Office '+priority,routingPriority:priority};
        const {companies}=await c.send({op:'vpn.save',profile});
        if (!ids.length) {
          const updated=await c.send({op:'save',prefs:{...prefs,port,autoStart:true}});
          assert.equal(updated.startedAt,started.startedAt);
        }
        const id=companies.find(item=>item.profile.name===profile.name).profile.id;
        await c.send({op:'vpn.connect',id,password:'test-password'});
        const {status}=await phase(c,id,'connected');
        ids.push({id,generation:status.generation});
      }
      assert.equal((await c.state()).companies.filter(c=>c.status.state==='connected').length,2);
      const before=await c.state();
      await c.send({op:'save',prefs:{...before.prefs,port:proxy}},409);
      assert.equal((await c.state()).startedAt,before.startedAt);
      await companyEcho(port);
      const restart=await c.send({op:'restart'});
      assert.equal(restart.companies.filter(c=>c.status.state==='connected').length,2);
      await companyEcho(port);
      for (const expected of [1,0]) {
        const data=await c.send({op:'vpn.disconnect',...ids.shift()});
        assert.equal(data.companies.filter(c=>c.status.state==='connected').length,expected);
        assert.equal(data.startedAt,restart.startedAt);
        assert.equal(await proxyGet(port,'http://public.example.invalid/'),'routed');
        if (expected) await companyEcho(port);
      }
      await c.send({op:'stop'});
    });
  test('Enterprise keeps a failed tunnel guarded until explicitly released',
    {timeout:40000},async t=>{
      const c=await client(t);
      const {prefs}=await c.login();
      const port=await unused(t);
      await c.send({op:'save',prefs:{...prefs,port}});
      const destinations=[];
      const proxy=await publicProxy(t,host=>destinations.push(host));
      await c.send({op:'import',links:'http://127.0.0.1:'+proxy+'#Public'});
      await c.send({op:'mode',mode:'global'});
      await c.send({op:'start'});
      const {profile,stop}=await gateway(t);
      const {companies}=await c.send({op:'vpn.save',profile});
      const id=companies[0].profile.id;
      await c.send({op:'vpn.connect',id,password:'test-password'});
      const connected=await phase(c,id,'connected');
      await companyEcho(port);
      const {startedAt}=await c.state();
      await stop();
      const failed=await phase(c,id,'failed');
      assert.equal(failed.status.trafficProtected,true);
      const companyUrl='http://hr.example.invalid/';
      // A blocked request may close the socket or produce a local HTTP error.
      // The public exit must not receive this destination in either case.
      assert.notEqual(await proxyGet(port,companyUrl).catch(()=>null),'routed');
      assert.equal(await proxyGet(port,'http://public.example.invalid/'),'routed');
      assert.deepEqual(destinations,['public.example.invalid:80']);
      await c.send({op:'vpn.disconnect',id,generation:connected.status.generation},400);
      const after=await c.send({op:'vpn.disconnect',id,generation:failed.status.generation});
      assert.equal(after.companies[0].status.trafficProtected,false);
      assert.equal(after.companies[0].status.state,'idle');
      assert.equal(await proxyGet(port,companyUrl),'routed');
      assert.equal(after.startedAt,startedAt);
      await c.send({op:'stop'});
    });
  test('Enterprise rejects an untrusted certificate and releases a temporary listener',
    {timeout:33000},async t=>{
      const c=await client(t);
      const {prefs}=await c.login();
      const port=await unused(t);
      await c.send({op:'save',prefs:{...prefs,port}});
      const {profile}=await gateway(t);
      profile.tls.pinSha256='0'.repeat(64);
      const {companies}=await c.send({op:'vpn.save',profile});
      const id=companies[0].profile.id;
      await c.send({op:'vpn.connect',id,password:'test-password'});
      const item=await phase(c,id,'failed');
      assert.match(item.status.error,/TLS|CERT/);
      await assert.rejects(proxyGet(port,'http://no.invalid/'));
      assert.equal((await c.state()).startedAt,null);
    });
  test('Enterprise Linux web uses real SoftEther, company-only startup and independent public control',
    {timeout:60000},async t=>{
      const c = await client(t);
      const {prefs} = await c.login();
      const port = await unused(t);
      await c.send({op:'save',prefs:{...prefs,port}});
      const publicTargets = [];
      const proxy = await publicProxy(t, target => publicTargets.push(target));
      const normal = 'http://public.example.invalid/';
      const {profile} = await gateway(t);
      const {companies} = await c.send({op:'vpn.save',profile});
      const id = companies[0].profile.id;
      const start = await c.send({op:'vpn.connect',id,password:'test-password'});
      assert.equal(start.vpnOnly,true);
      const item = await phase(c,id,'connected');
      assert.equal(item.status.trafficProtected,true);
      assert.ok(item.resources.rules>0);
      const resourceUrl='/api/vpn/resources/'+id+'/'+item.status.generation;
      assert.equal((await c.raw(resourceUrl,undefined,{Authorization:''})).status,401);
      const directory=await c.raw(resourceUrl);
      assert.equal(directory.status,200);
      const resources=JSON.parse(directory.body);
      assert.equal(resources.targets.length,item.resources.rules);
      assert.equal(resources.dnsServers.length,item.resources.dns);
      assert.equal((await c.raw(resourceUrl+'0')).status,409);
      assert.doesNotMatch(JSON.stringify(item),/dnsServers|socksPassword|test-password/);
      await companyEcho(port);
      await c.send({op:'vpn.remove',id},400);
      await c.send({op:'vpn.save',profile:{...profile,id}},400);
      await c.send({op:'import',links:'http://127.0.0.1:'+proxy+'#Public'});
      assert.equal((await c.state()).vpnOnly,true);
      assert.equal((await c.send({op:'start'})).vpnOnly,false);
      assert.equal(await proxyGet(port,normal),'routed');
      assert.equal((await c.send({op:'mode',mode:'global'})).companies[0].status.state,'connected');
      assert.equal(await proxyGet(port,'http://example.cn/'),'routed');
      await companyEcho(port);
      assert.deepEqual(publicTargets, ['public.example.invalid:80','example.cn:80']);
      const standalone = await c.send({op:'stop'});
      assert.equal(standalone.vpnOnly,true);
      assert.ok(standalone.startedAt);
      assert.equal(standalone.companies[0].status.state,'connected');
      await companyEcho(port);
      const done = await c.send({op:'vpn.disconnect',id,generation:item.status.generation});
      assert.equal((await c.raw(resourceUrl)).status,409);
      assert.equal(done.startedAt,null);
      assert.equal(done.companies[0].status.state,'idle');
      assert.doesNotMatch((await c.raw('/api/logs')).body,/test-password|socksPassword|privateKey|fixture-session/);
      await assert.rejects(proxyGet(port,normal));
    });
};
