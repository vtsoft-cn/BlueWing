import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { freePort, ProxyCore } from './core';
import { coreConfig, editProfile, loadProfile, type Profile } from './profile';
import { savePrivate, RequestError } from './storage';
import type { Command, Event, Snapshot, VpnCommand } from '../contract';
import type { VpnRuntime } from '../../types/corporateVpn';
import { Enterprise } from './enterprise';

type Running = { config: string; port:number; vpnOnly:boolean; runtime:VpnRuntime };
const isVpn = (command: Command): command is VpnCommand => command.op.startsWith('vpn.');

export class Manager {
  private profile: Profile;
  private file: string;
  private core: ProxyCore;
  private vpn: Enterprise;
  private live?: Running;
  private routing: Promise<unknown> = Promise.resolve();
  private revision = randomUUID();
  private events: Event[] = [];
  private current?: Promise<void>;
  private closing = false;

  constructor(dir: string, private webPort: number, private version: string) {
    this.file = path.join(dir, 'profile.json');
    try { this.profile = loadProfile(this.file, webPort); }
    catch { throw Error('无法读取 profile.json，请检查权限、文件内容或端口冲突。原文件已保留。'); }
    this.core = new ProxyCore(path.resolve('bin/sing-box'), dir, (message, level) => this.log(message, level), () => {
      if (this.live) {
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
  resources(id: string, generation: number) { return this.vpn.resources(id, generation); }

  snapshot(logs: boolean, owner: symbol): Snapshot {
    const { nodes, selected, rules, prefs, mode } = this.profile;
    return {
      revision: this.revision, version: this.version, host: os.hostname(), arch: process.arch,
      nodes: nodes.map(({id, name, type, server, port}) => ({ id, name, type, server, port })),
      selected, rules, prefs, mode, serverTime: Date.now(), startedAt: this.core.startedAt, busy: !!this.current,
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
    this.current = isVpn(command)
      ? this.companyCommand(command, owner)
      : this.serial(() => this.apply(command));
    try {
      await this.current;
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
    const config = coreConfig(vpnOnly ? {...profile,mode:'direct'} : profile, false, runtime);
    return {config, runtime, port:profile.prefs.port, vpnOnly};
  }

  private async launch(plan?: Running) {
    this.live = undefined;
    await this.core.stop();
    if (!plan) return;
    await this.core.start(plan.config,plan.port);
    this.live = plan;
    this.vpn.manager.publicCoreStarted(plan.runtime);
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
    const message = starting ? '' : editProfile(next, command, this.webPort);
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
        this.profile = next;
        this.log(message);
      }
    };
    if (starting || (this.live && changed)) await this.replace(plan, commit);
    else commit();
    await this.releaseUnused();
  }

  async shutdown() {
    this.closing = true;
    try { await this.current; } catch { /* apply already logged this */ }
    try { await this.vpn.manager.dispose(); }
    finally { await this.serial(() => this.launch()); }
  }
}
