import { ConnectionIntent } from "../main/core/ConnectionIntent";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import ts from 'typescript';
import { CorporateVpnManager } from '../main/vpn/CorporateVpnManager';
import { CorporatePolicy } from '../main/vpn/CorporatePolicy';
import { ProfileRepository } from '../main/vpn/ProfileRepository';
import { CredentialVault } from '../main/vpn/CredentialVault';
import { credentialKey, profileIdentity } from '../main/vpn/ProfileIdentity';
import { VpnEngineManager } from '../main/system/vpn/VpnEngineManager';
import { Database } from '../main/db/Database';
import { Operation, failureCode } from '../main/log/Operation';
import { LogManager } from '../main/log/LogManager';

class Core extends EventEmitter {
  commands: any[] = []; running = false;
  available() { return true; } isRunning() { return this.running; }
  async start() { this.running = true; }
  send(type: string, data: any) { this.commands.push({ type, ...data }); }
  async request(type: string, data: any) { this.send(type, data); return { data: {} }; }
  async stop() { this.running = false; }
}
const encryption = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from('fixture:' + s), decryptString: (b: Buffer) => b.toString().slice(8) };

test('stop barrier invalidates old startup and prevents cleanup callbacks from reviving it', () => {
  const intents = new ConnectionIntent();
  const old = intents.begin();
  const finish = intents.beginStop();
  const duringStop = intents.begin();
  assert.equal(old(), false);
  assert.equal(duringStop(), false);
  const finishSecond = intents.beginStop();
  finish();
  assert.equal(intents.isStopping, true);
  finishSecond();
  assert.equal(duringStop(), false);
  assert.equal(intents.isStopping, false);
  assert.equal(intents.begin()(), true);
});
async function fixture(t: any, username = 'fixture', loginDomain = 'VPN') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-third-audit-'));
  const repo = new ProfileRepository(dir), policy = new CorporatePolicy(dir), vault = new CredentialVault(dir, encryption), core = new Core();
  const profile = repo.save({ id: 'alpha', name: 'fixture', protocol: 'atrust', gateway: { host: 'gateway.example.com', port: 443 }, username, loginDomain, authMethod: 'auth/psw', rememberPassword: true, tls: { trustMode: 'strict', serverName: 'tenant-a.example.com' }, targets: [], hosts: {} });
  let manager!: CorporateVpnManager;
  manager = new CorporateVpnManager(repo, policy, vault, core as any, {
    running: () => true, pid: () => 1, settings: () => ({ mixedPort: 2080, tunEnabled: false }),
    applyRouting: async current => { if (!current()) return false; manager.publicCoreStarted(await manager.prepareRuntime()); return true; },
  }, [], () => core as any);
  await manager.prepareRuntime();
  manager.publicCoreStarted(policy.runtime());
  await manager.savePassword(profile.id, 'fixture-secret-never-a-real-password', true);
  t.after(async () => { await manager.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { repo, policy, vault, core, manager, profile };
}

test('control: unchanged identity can use its explicitly saved password', async t => {
  const f = await fixture(t);
  assert.equal(f.manager.snapshot().passwordSaved?.alpha, true);
  await f.manager.connect('alpha', '');
  assert.ok(f.core.commands.find(c => c.type === 'connect')?.password);
});

test('an unavailable password store cannot block a manually entered VPN password', async t => {
  const f=await fixture(t);
  t.mock.method(f.vault,'available',()=>false);
  t.mock.method(f.vault,'get',()=>{throw Error('No stored passwords can be read');});
  t.mock.method(f.vault,'set',()=>{throw Error('No password can be saved');});
  await f.manager.connect('alpha','manual-session-password');
  assert.equal(f.core.commands.find(c=>c.type==='connect')?.password,'manual-session-password');
  assert.notEqual(f.manager.snapshot().state.state,'failed');
});

test('unbound records are never read, offered for reuse or copied into the current vault', async t => {
  const f = await fixture(t);
  f.vault.remove(`${f.profile.id}:`);
  const file = path.join(f.repo.dir, 'vpn-vault.json');
  const invalid = 'alpha:password:other';
  fs.writeFileSync(file, JSON.stringify({ [invalid]: 'dpapi:fixture' }));
  const vault = new CredentialVault(f.repo.dir, encryption);
  assert.equal(vault.get(invalid), undefined);
  assert.throws(() => vault.set(invalid, 'fixture-secret'), /INVALID_CREDENTIAL_KEY/);
  assert.equal(f.manager.snapshot().passwordSaved?.alpha, false);
  assert.deepEqual(f.manager.snapshot().warnings, []);
  await assert.rejects(f.manager.connect('alpha', ''), /请输入密码/);
  assert.equal(f.core.commands.some(c => c.type === 'connect'), false);
  const key = credentialKey(f.profile, 'password');
  vault.set(key, 'fixture-new-secret');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), [key]);
  assert.equal(new CredentialVault(f.repo.dir, encryption).get(key), 'fixture-new-secret');
  assert.notEqual(credentialKey(f.profile, 'session'), credentialKey({ ...f.profile, tls: { ...f.profile.tls, serverName: 'other.example' } }, 'session'));
});

test('regression: TLS server identity change must not reuse the previous tenant credential', async t => {
  const f = await fixture(t);
  const next = { ...f.profile, tls: { ...f.profile.tls, serverName: 'tenant-b.example.com' } };
  assert.notEqual(profileIdentity(f.profile), profileIdentity(next));
  await f.manager.save(next);
  const shownSaved = f.manager.snapshot().passwordSaved?.alpha;
  let oldSecretQueued = false;
  try { await f.manager.connect('alpha', ''); oldSecretQueued = !!f.core.commands.find(c => c.type === 'connect')?.password; } catch {}
  console.log('changed TLS tenant:', { shownSaved, oldSecretQueued });
  assert.deepEqual({ shownSaved, oldSecretQueued }, { shownSaved: false, oldSecretQueued: false });
});

test('regression: separators in username and login domain must not collide in the vault', async t => {
  const f = await fixture(t, 'svc:ops', 'VPN');
  const next = { ...f.profile, username: 'svc', loginDomain: 'ops:VPN' };
  assert.notEqual(profileIdentity(f.profile), profileIdentity(next));
  await f.manager.save(next);
  const shownSaved = f.manager.snapshot().passwordSaved?.alpha;
  let oldSecretQueued = false;
  try { await f.manager.connect('alpha', ''); oldSecretQueued = !!f.core.commands.find(c => c.type === 'connect')?.password; } catch {}
  console.log('changed account/domain:', { shownSaved, oldSecretQueued });
  assert.deepEqual({ shownSaved, oldSecretQueued }, { shownSaved: false, oldSecretQueued: false });
});

test('regression: IPv6 gateway and username separators must not collide across different servers', async t => {
  const f = await fixture(t);
  const first = { ...f.repo.get('alpha'), gateway: { host: '2001:db8::1', port: 443 }, username: '543:joe' };
  await f.manager.save(first);
  await f.manager.savePassword('alpha', 'fixture-only-old-gateway-secret', true);
  const next = { ...f.repo.get('alpha'), gateway: { host: '2001:db8::1:443', port: 543 }, username: 'joe' };
  assert.notEqual(profileIdentity(first), profileIdentity(next));
  await f.manager.save(next);
  const shownSaved = f.manager.snapshot().passwordSaved?.alpha;
  let oldSecretQueued = false;
  try { await f.manager.connect('alpha', ''); oldSecretQueued = !!f.core.commands.find(c => c.type === 'connect')?.password; } catch {}
  console.log('different IPv6 gateway:', { shownSaved, oldSecretQueued });
  assert.deepEqual({ shownSaved, oldSecretQueued }, { shownSaved: false, oldSecretQueued: false });
});

import {PolicyHistory} from '../main/core/PolicyHistory';
function entryFunctions(names: string[]): string {
  const source = ts.createSourceFile('index.ts', fs.readFileSync(path.resolve('src/main/index.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  return ts.transpileModule(source.statements.filter(s => ts.isFunctionDeclaration(s) && names.includes(s.name?.text || '')).map(s => s.getText(source)).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}

test('main and tray stop names the active company sessions; cancel and superseded confirmation leave them intact', async () => {
  let recoveryStops = 0, stopCalls = 0, prompts = 0, generation = 1, answer = 0;
  const context: any = {
    recovery:{stop:()=>recoveryStops++},quitState:'running', confirmingStop:false, mainWindow:null, cancelTunAutoRecovery() {},
    handleCoreStop: async()=>{stopCalls++;return true;},
    existingCorporateVpn:()=>({ snapshot:()=>({
      profiles:[{id:'a',name:'Office A'},{id:'b',name:'Office B'},{id:'c',name:'Idle profile'}],
      states:{ a:{state:'connected',generation:1}, b:{state:'authenticating',generation}, c:{state:'idle',generation:1} },
    }) }),
    dialog:{showMessageBox:async (options:any)=>{
      prompts++;
      assert.equal(options.defaultId,0); assert.equal(options.cancelId,0);
      assert.match(options.detail,/Office A/); assert.match(options.detail,/Office B/);
      assert.doesNotMatch(options.detail,/Idle/);
      if(prompts===2) generation++;
      return {response:answer};
    }},
  };
  vm.runInNewContext(entryFunctions(['toggleCore']),context);
  let accepted = 0;
  const acknowledge = () => {
    assert.equal(stopCalls,0,'acknowledge before proxy restoration starts');
    accepted++;
  };
  assert.equal(await context.toggleCore(false,acknowledge),false);
  answer=1;
  assert.equal(await context.toggleCore(false,acknowledge),false);
  assert.equal(accepted,0);
  assert.equal(stopCalls,0);
  assert.equal(recoveryStops,0);
  assert.equal(await context.toggleCore(false,acknowledge),true);
  assert.equal(accepted,1);
  assert.equal(recoveryStops,1);
  assert.equal(stopCalls,1);
});

test('configuration preflight failure leaves the old runtime, VPN sessions and undo intact; success applies once',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bw-config-preflight-'));
  const db=Database.getInstance(dir);
  t.after(()=>{Database.resetInstance();fs.rmSync(dir,{recursive:true,force:true});});
  const prior=db.getDns();
  const candidate={...prior,directDns:'192.0.2.133'};
  const events:string[]=[];
  let starts=0, valid=false;
  const core={
    getState:()=> 'running', isAdmin:()=>true, wasTunStrippedLastStart:()=>false,
    validate:async(config:any)=>{
      assert.equal(db.liveRouting.dns,prior); assert.equal(config.dns.directDns,candidate.directDns);
      assert.equal(config.runtime.profiles[0].id,'office');
      return {valid,error:valid?undefined:'fixture check failed'};
    },
    start:async()=>{starts++;assert.equal(db.liveRouting.dns.directDns,candidate.directDns);return true;},
  };
  const context:any={
    routingHistory:new PolicyHistory(),applyingRouting:false,quitState:'running',coreConnectionIntent:new ConnectionIntent(),
    Database:{getInstance:()=>db},SingBoxManager:{getInstance:()=>core},
    getCorporateVpn:()=>({prepareRuntime:async()=>({profiles:[{id:'office'}]}),publicCoreStarted(){}}),
    failureCode, LogManager:{getInstance:()=>({detail(){},addLog(){},operation:()=>new Operation('代理')})},
    SystemProxy:{shouldAutoEnableSystemProxy:()=>false,setCorporateRouting(){}},
    VpnEngineManager:{getInstance:()=>({getSplitConfig:()=>undefined})},
    TrayManager:{getInstance:()=>({updateMenu(){}})},proxyLifecycle:{settled:async()=>true},
    ConfigGenerator:{generate:(...args:any[])=>({dns:args[4],runtime:args[7],inbounds:[]})},
    care:{defer:()=>events.push('deferred'),finish:()=>events.push('release'),record:(kind:string)=>events.push(kind)},
    lastCoreStartOkAt:0,lastCoreStartHadTun:false,tunFatalRetryCount:0,
  };
  vm.runInNewContext(entryFunctions(['handleCoreStart','saveRouting','applySavedRouting']),context);
  assert.equal(await context.saveRouting('dns',candidate,{when:'now'}),false);
  assert.equal(starts,0);
  assert.equal(db.liveRouting.dns,prior);
  assert.deepEqual(db.pendingAreas,['dns']);
  assert.deepEqual(events,['deferred']);
  assert.equal(context.routingHistory.read(db.publicPolicy()),undefined);
  valid=true;
  assert.equal(await context.applySavedRouting(),true);
  assert.equal(starts,1);
  assert.deepEqual(db.pendingAreas,[]);
  assert.deepEqual(events,['deferred','release','applied']);
  assert.equal(context.routingHistory.read(db.publicPolicy()).before.dns.directDns,prior.directDns);
});

test('regression: manual public-core stop must cancel the in-flight two-second startup retry', async () => {
  let state = 'stopped', starts = 0, release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(r => entered = r);
  const core = { getState: () => state, isAdmin: () => true, consumeTunAdapterFatal: () => false, wasTunStrippedLastStart: () => false,
    start: async () => { starts++; state = starts === 1 ? 'error' : 'running'; return starts > 1; }, stop: async () => { state = 'stopped'; } };
  const settings = { tunEnabled: false, systemProxyEnabled: true };
  const db = { credentialStatus:()=>({mode:'normal',lockedSettings:[]}), getSettings: () => settings, getNodes: () => [], getActiveNodeId: () => '', liveRouting: { sites: [], apps: [], dns: {} } };
  const vpn = { prepareRuntime: async () => ({ profiles: [] }), publicCoreStarted() {}, disconnect: async () => {} };
  const context: any = { quitState: 'running', coreConnectionIntent: new ConnectionIntent(),
    recovery:{stop(){}},cancelTunAutoRecovery() {},
    Database: { getInstance: () => db }, SingBoxManager: { getInstance: () => core }, getCorporateVpn: () => vpn, existingCorporateVpn: () => vpn,
    failureCode, LogManager: { getInstance: () => ({ addLog() {}, operation: () => new Operation('代理') }) }, TrayManager: { getInstance: () => ({ updateMenu() {} }) },
    SystemProxy: { shouldAutoEnableSystemProxy: () => false, setCorporateRouting() {}, recoverIfUnavailable: async () => true },
    VpnEngineManager: { getInstance: () => ({ getSplitConfig: () => undefined }) }, ConfigGenerator: { generate: () => ({ inbounds: [] }) },
    proxyLifecycle: { stop: async () => true, settled: async () => true }, lastCoreStartOkAt: 0, lastCoreStartHadTun: false, tunFatalRetryCount: 0,
    broadcastSettingsChanged() {}, scheduleTunFatalRetry() {}, setTimeout: (fn: () => void, ms: number) => { assert.equal(ms, 2000); release = fn; entered(); return 1; },
  };
  vm.runInNewContext(entryFunctions(['handleCoreStart', 'handleCoreStop']), context);
  const starting = context.handleCoreStart({ userInitiated: true });
  await waiting;
  await context.handleCoreStop();
  assert.equal(state, 'stopped');
  release(); await starting;
  console.log('public core after explicit stop:', { state, starts });
  assert.equal(state, 'stopped', 'an earlier startup retry revived a cancelled core');
});

test('regression: WireGuard must not report connected with the routing core stopped', async t => {
  const profile: any = { id: 'wg-fixture', name: 'fixture', type: 'wireguard', server: '192.0.2.1', privateKey: Buffer.alloc(32, 1).toString('base64'), peerPublicKey: Buffer.alloc(32, 2).toString('base64'), localAddress: '10.7.0.2/32', extraRoutes: ['10.77.0.0/16'] };
  t.mock.method(Database, 'getInstance', () => ({ getVpnProfiles: () => [profile, { ...profile, id: 'ras', type: 'ikev2' }, { ...profile, id: 'oc', type: 'anyconnect' },
    { ...profile, id: 'broken', privateKey: '' }, { ...profile, id: 'bad-route', extraRoutes: ['10.12.0.0/33'] },
  ], upsertVpnProfile() { return true; } }) as any);
  t.mock.method(LogManager, 'getInstance', () => ({ addLog() {} }) as any);
  const manager: VpnEngineManager = new (VpnEngineManager as any)();
  t.after(async () => manager.shutdown());
  await manager.connect(profile.id);
  assert.notEqual(manager.getState()?.state, 'connected');
  assert.equal(manager.getState()?.state, 'enabled');
  assert.ok(manager.getSplitConfig()?.wireguard);
  for (const id of ['ras','oc','broken','bad-route']) {
    assert.equal(await manager.connect(id), false);
    assert.equal(manager.getState()?.profileId, profile.id);
    assert.ok(manager.getSplitConfig()?.wireguard);
  }
  const first = manager.getState()!;
  await manager.disconnect();
  assert.equal(manager.getSplitConfig(),null);
  assert.equal(await manager.connect(profile.id), true);
  const second = manager.getState()!;
  assert.notEqual(second.since, first.since);
  assert.equal(await manager.disconnectIfCurrent(profile.id, first.since), false);
  assert.equal(await manager.disconnectIfCurrent('unrelated', second.since), false);
  assert.equal(manager.getState()?.state, 'enabled');
  assert.equal(await manager.disconnectIfCurrent(profile.id, second.since), true);
  assert.equal(manager.getSplitConfig(), null);
  assert.equal(manager.getState()?.state,'disconnected');
});
