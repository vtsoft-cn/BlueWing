import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { freePort, ProxyCore } from './core';
import { coreConfig, editProfile, loadProfile, publicRouting, inspectTransfer, type Profile } from './profile';
import { WebsiteTests } from '../../main/net/WebsiteTests';
import { QualityTests } from '../../main/net/QualityTests';
import { WebsiteError } from '../../main/net/WebsitePlan';
import type { WebsiteInput } from '../../types/website';
import { savePrivate, RequestError } from './storage';
import type { Command, Event, Snapshot, VpnCommand } from '../contract';
import type { VpnRuntime } from '../../types/corporateVpn';
import { Enterprise } from './enterprise';
import { routeFields, routePolicy } from './profile';
import { PublicRecovery } from '../../main/net/PublicRecovery';
import { describeRecovery } from '../../types/recovery';
import { PolicyHistory } from '../../main/core/PolicyHistory';
import { lookupRules } from '../../main/net/LocalRules';
import { webCode, webImport } from './sync';
import { SyncError } from '../../main/net/SyncPacket';
import type { SyncChoice, SyncPacket, SyncScope } from '../../utils/syncCode';

type Running = { config: string; port:number; vpnOnly:boolean; runtime:VpnRuntime };
const isVpn = (command: Command): command is VpnCommand => command.op.startsWith('vpn.');

export class Manager {
  private profile: Profile;
  private history = new PolicyHistory<ReturnType<typeof routeFields>>();
  private qualityTests = new QualityTests();
  private file: string;
  private core: ProxyCore;
  private vpn: Enterprise;
  private live?: Running;
  private routing: Promise<unknown> = Promise.resolve();
  private revision = randomUUID();
  private events: Event[] = [];
  // Keep this small summary separate from raw logs and company diagnostics.
  private activity:Snapshot['activity']=[];
  private note(message:string){
    this.activity.push({at:Date.now(),message});
    if(this.activity.length>32)this.activity.shift();
  }
  private current?: Promise<void>;
  private closing = false;
  private websites = new WebsiteTests();
  private readonly recovery=new PublicRecovery({
    target:()=>{
      if(this.closing||this.live?.vpnOnly||this.profile.mode==='direct')return;
      const item=this.profile.nodes.find(n=>n.id===this.profile.selected);
      if(!item)return;
      return {id:item.id,server:item.server,port:item.port,type:item.type,
        listener:this.profile.prefs.port,protected:this.vpn.active()};
    },
    publish:s=>{
      if(s&&!s.retry)this.note(describeRecovery(s));
      if(s)this.log('公网自检 · '+describeRecovery(s),s.retry||s.stage==='failed'?'warn':'info');
    },
    restore:current=>this.serial(async()=>{
      if(!current()||this.current||this.live||this.closing)return false;
      const plan=this.plan(this.profile,false);
      await this.core.check(plan.config);
      if(!current()||this.current||this.live||this.closing)return false;
      await this.launch(plan);
      if(!current()||this.closing){await this.launch();return false;}
      return true;
    }),
  });

  constructor(dir: string, private webPort: number, private version: string) {
    this.file = path.join(dir, 'profile.json');
    try { this.profile = loadProfile(this.file, webPort); }
    catch { throw Error('无法读取 profile.json，请检查权限、文件内容或端口冲突。原文件已保留。'); }
    this.core = new ProxyCore(path.resolve('bin/sing-box'), dir, (message, level) => this.log(message, level), () => {
      if (this.live) {
        if(this.live.vpnOnly||this.current||this.closing)this.recovery.stop();
        else this.recovery.crashed();
        this.note('代理进程意外退出');
        this.live = undefined;
        this.vpn.manager.publicCoreStopped(true);
      }
    });
    this.vpn = new Enterprise(dir, {
      running: () => !!this.core.startedAt,
      pid: () => this.core.pid,
      settings: () => ({mixedPort:this.live?.port ?? this.profile.prefs.port, tunEnabled:false}),
      applyRouting: current => this.serial(async () => {
        if (this.closing || !current()) return false;
        // Never turn on a saved public node just because someone signs into a company.
        const next = this.plan(this.profile, this.live?.vpnOnly ?? true);
        await this.core.check(next.config);
        if (this.closing || !current()) return false;
        await this.replace(next);
        return true;
      }),
    }, (message, level) => this.log(message, level));
    this.vpn.manager.on('state', () => {
      if (this.live?.vpnOnly && !this.current && !this.closing)
        void this.serial(() => this.releaseUnused()).catch(() => this.log('关闭临时分流端口失败。','error'));
    });
    this.log('网页管理端已启动');
  }

  private log(message: string, level: Event['level'] = 'info') {
    this.events.push({ at: Date.now(), level, message });
    if (this.events.length > 250) this.events.splice(0, this.events.length - 250);
  }

  traffic(since: number) { return this.core.traffic(since); }
  endSession(owner: symbol) { this.websites.clear(owner); this.qualityTests.clear(owner); }
  quality(owner:symbol,action:string,input:import('../../types/quality').QualityInput & {id:string}) {
    if (this.closing) throw new RequestError('管理服务正在关闭。',409);
    try {
      if(action==='read'||action==='cancel')return this.qualityTests.read(owner,input.id,action==='cancel');
      if(action!=='start')throw new WebsiteError('选线操作无效。');
      return this.qualityTests.start(owner,input,{
        binary:path.resolve('bin/sing-box'),selected:this.profile.selected,nodes:this.profile.nodes,
        routing:mode=>publicRouting({...this.profile,mode}),companies:this.vpn.manager,
      });
    } catch(e){throw new RequestError(e instanceof WebsiteError?e.message:'无法读取节点配置，请检查节点和分流规则。');}
  }

  website(owner: symbol, action: string, input: WebsiteInput & { id: string }) {
    if (this.closing) throw new RequestError('管理服务正在关闭。', 409);
    try {
      if (action === 'read' || action === 'cancel')
        return this.websites.read(owner, input.id, action === 'cancel');
      if (action !== 'start') throw new RequestError('实测操作无效。');
      return this.websites.start(owner, input, {
        binary: path.resolve('bin/sing-box'), selected: this.profile.selected, nodes: this.profile.nodes,
        routing: mode => publicRouting({ ...this.profile, mode }), companies: this.vpn.manager,
      });
    } catch (e) {
      if (e instanceof WebsiteError) throw new RequestError(e.message);
      if (e instanceof RequestError) throw e;
      throw new RequestError('无法读取实测配置，请检查节点、DNS 和分流规则。', 422);
    }
  }
  resources(id: string, generation: number) { return this.vpn.resources(id, generation); }
  async lookup(host: unknown) {
    try { return await lookupRules(path.resolve('bin/sing-box'),host,{companies:this.vpn.manager}); }
    catch { throw new RequestError('请输入有效域名或 IP 地址。'); }
  }
  inspectTransfer(text: string) {
    return {revision:this.revision, ...inspectTransfer(this.profile, text).summary};
  }

  generateCode(scope:SyncScope) {
    try { return webCode(this.profile,scope); }
    catch(e) { throw new RequestError(e instanceof SyncError ? e.message : '无法生成同步码。'); }
  }

  async receiveCode(packet:SyncPacket,choice:SyncChoice|undefined,authorize:()=>void) {
    if (this.closing || this.current) throw new RequestError('正在执行其他操作，请稍后重试。',409);
    try {
      const {review,next} = webImport(this.profile,packet,choice);
      if (!next) return review;
      this.current = this.serial(async () => {
        await this.core.check(coreConfig(next,true));
        authorize();
        if (this.closing) throw new RequestError('管理端正在关闭。',409);
        // Save for the next public connection. Leave any live listener, VPN
        // challenge or corporate routing transaction entirely alone.
        savePrivate(this.file,JSON.stringify(next));
        this.profile = next;
        this.revision = randomUUID();
        this.log('已扫码同步公网配置');
      });
      await this.current;
      return review;
    } catch(e) {
      if (e instanceof RequestError) throw e;
      throw new RequestError(e instanceof SyncError ? e.message : '请检查节点配置和本机存储权限。');
    } finally { this.current = undefined; }
  }

  private edit(next:Profile,command:Command) {
    if (command.op !== 'undo') return editProfile(next,command,this.webPort);
    const previous = this.history.read(routeFields(next));
    if (!previous || command.id !== previous.id) throw new RequestError('可撤销的更改已变化，请刷新。',409);
    const {mode,rules,...dns} = previous.before;
    next.mode=mode;
    next.rules=rules;
    Object.assign(next.prefs,dns);
    return '已撤销上次公网分流更改';
  }

  preview(command:Command,revision:unknown) {
    if (revision !== this.revision) throw new RequestError('配置已变化，请刷新后重试。',409);
    if (!['mode','rule','deleteRule','save','undo'].includes(command?.op)) throw new RequestError('不支持预览该操作。');
    const next=structuredClone(this.profile);
    this.edit(next,command);
    return {before:routePolicy(this.profile),after:routePolicy(next)};
  }

  snapshot(logs: boolean, owner: symbol): Snapshot {
    const { nodes, selected, rules, prefs, mode } = this.profile;
    return {
      revision: this.revision, version: this.version, host: os.hostname(), arch: process.arch,
      publicPolicy:routePolicy(this.profile),activity:this.activity.slice(),
      recovery:this.recovery.status,
      undoId:this.history.read(routeFields(this.profile))?.id,
      nodes: nodes.map(({id, name, type, server, port,starred}) => ({ id, name, type, server, port,starred })),
      selected, rules, prefs, mode, serverTime: Date.now(), startedAt: this.core.startedAt, busy: !!this.current,
      savedSync:this.profile.savedSync && {groups:this.profile.savedSync.groups.length,pairs:this.profile.savedSync.pairs.length},
      companies: this.vpn.snapshot(owner), vpnOnly:this.live?.vpnOnly ?? false,
      events: logs ? this.events.slice().reverse() : [],
    };
  }

  async init() {
    if (this.profile.prefs.autoStart) {
      try { await this.execute({ op: 'start' }, this.revision); } catch { /* Keep management available. */ }
    }
  }

  async execute(command: Command, revision: unknown, owner = Symbol()) {
    if (this.closing || this.current) throw new RequestError('正在执行其他操作，请稍后重试。', 409);
    if (revision !== this.revision) throw new RequestError('配置已有变化，请刷新并确认后再操作。', 409);
    if (!command || typeof command.op !== 'string') throw new RequestError('操作无效。');
    if(command.op==='select' && command.comparison!==undefined &&
      !this.qualityTests.accepts(owner,command.comparison,command.id,this.profile.nodes))
      throw new RequestError('实测已过期或节点配置已变化，请重新对比。',409);
    if(command.op==='retryNetwork'){
      if(!this.live||!this.recovery.request())throw new RequestError('请先连接公网节点。企业接入期间暂停自检。',409);
      return;
    }
    if(command.op==='stop'||!this.live)this.recovery.stop();
    this.current = isVpn(command)
      ? this.companyCommand(command, owner)
      : this.serial(() => this.apply(command));
    try {
      await this.current;
      if(command.op==='start'||command.op==='restart')this.note(command.op==='start'?'公网代理已启动':'公网代理已重启');
      if(command.op==='stop')this.note('公网代理已关闭');
      if(command.op==='select')this.note('已选择公网节点');
      if(['mode','rule','deleteRule','undo','save'].includes(command.op))this.note('已更新公网配置');
      this.revision = randomUUID();
    } catch (err) {
      this.log(err instanceof RequestError ? err.message : '应用配置失败，请检查数据目录权限和磁盘空间。', 'error');
      throw err;
    } finally {
      this.current = undefined;
    }
  }

  // A VPN retry, a settings change and a user-requested restart must never
  // race to replace the one mixed listener. Do not lock out native MFA events.
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.routing.then(action, action);
    this.routing = next.catch(() => {});
    return next;
  }

  private plan(profile: Profile, vpnOnly: boolean): Running {
    const runtime = this.vpn.runtime();
    const config = coreConfig(vpnOnly ? {...profile,mode:'direct',rules:[]} : profile, false, runtime);
    return {config, runtime, port:profile.prefs.port, vpnOnly};
  }

  private async launch(plan?: Running) {
    if(!this.recovery.restarting)this.recovery.stop();
    this.live = undefined;
    await this.core.stop();
    if (!plan) return;
    await this.core.start(plan.config,plan.port);
    this.live = plan;
    this.vpn.manager.publicCoreStarted(plan.runtime);
    if(!plan.vpnOnly)this.recovery.start();
  }

  private async replace(next: Running, commit?: () => void) {
    const previous = this.live;
    // Check a new listener before interrupting the working one. A corporate
    // tunnel can hold a loopback port even when the public proxy is off.
    if (previous && previous.port !== next.port) await freePort(next.port);
    try {
      await this.launch(next);
      commit?.();
    } catch (error) {
      try {
        await this.launch(previous);
        if (previous) this.log('已恢复之前的运行配置','warn');
      } catch {
        this.vpn.manager.publicCoreStopped(true);
        throw new RequestError('无法恢复运行，原配置已保留，请检查端口和运行日志。', 409);
      }
      throw error;
    }
  }

  private async releaseUnused() {
    if (this.live?.vpnOnly && !this.vpn.active()) await this.launch();
  }

  private async companyCommand(command: VpnCommand, owner: symbol) {
    try {
      await this.vpn.execute(command, owner, [this.webPort, this.profile.prefs.port]);
    } finally {
      await this.serial(() => this.releaseUnused());
    }
    if (command.op !== 'vpn.disconnect') return;
    await this.serial(async () => {
      if (!this.live?.runtime.profiles.some(r=>r.profile.id===command.id)) return;
      // File watches are asynchronous. Wait for the old tunnel and its
      // guard to let go before callers can use a lower-priority VPN.
      if (!await this.core.released(command.id) && this.live) {
        this.log('等待企业分流更新超时，正在重新加载当前路由。','warn');
        await this.replace(this.plan(this.profile, this.live.vpnOnly));
      }
    });
  }

  private async apply(command: Command) {
    if (command.op === 'stop') {
      if (!this.vpn.active()) return this.launch();
      // Company sessions are independent of the public power button.
      if (!this.live?.vpnOnly) {
        const standalone = this.plan(this.profile,true);
        await this.core.check(standalone.config);
        await this.replace(standalone);
        this.log('已关闭公网代理，企业接入继续运行。');
      }
      return this.releaseUnused();
    }
    const starting = command.op === 'start' || command.op === 'restart';
    const running = !!this.live && !this.live.vpnOnly;
    if (command.op === 'start' && running) return;

    const previous = this.profile;
    const next = structuredClone(previous);
    if (command.op === 'remove' && running && previous.mode !== 'direct' && previous.selected === command.id)
      throw new RequestError('请先切换节点或停止代理，再删除正在使用的节点。');
    const message = starting ? '' : this.edit(next, command);
    if ((starting || running || next.prefs.autoStart) && next.mode !== 'direct' && !next.selected)
      throw new RequestError('请先导入节点，或选择直连模式。');
    const only = !starting && !!this.live?.vpnOnly;
    const plan = this.plan(next, only);
    // An idle company may have been added since the last core launch.
    // Editing a label or auto-start preference should not rebuild the core.
    const changed = starting || plan.config !== this.plan(previous,only).config;

    if (command.op === 'import') await this.core.check(coreConfig(next, true));
    if (changed) await this.core.check(plan.config);
    const commit = () => {
      if (!starting) {
        savePrivate(this.file, JSON.stringify(next));
        if (command.op==='undo') this.history.clear();
        else this.history.remember(routeFields(previous),routeFields(next));
        this.profile = next;
        if(this.live&&!this.live.vpnOnly&&changed)this.recovery.start();
        this.log(message);
      }
    };
    if (starting || (this.live && changed)) await this.replace(plan, commit);
    else commit();
    await this.releaseUnused();
  }

  async shutdown() {
    this.closing = true;
    this.recovery.stop();
    this.websites.dispose();
    this.qualityTests.dispose();
    try { await this.current; } catch { /* apply already logged this */ }
    try { await this.vpn.manager.dispose(); }
    finally { await this.serial(() => this.launch()); }
  }
}
