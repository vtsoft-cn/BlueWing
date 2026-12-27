import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { ProxyCore } from './core';
import { coreConfig, editProfile, loadProfile, type Profile } from './profile';
import { savePrivate, RequestError } from './storage';
import type { Command, Event, Snapshot } from '../contract';

export class Manager {
  private profile: Profile;
  private file: string;
  private core: ProxyCore;
  private revision = randomUUID();
  private events: Event[] = [];
  private current?: Promise<void>;
  private closing = false;

  constructor(dir: string, private webPort: number, private version: string) {
    this.file = path.join(dir, 'profile.json');
    try { this.profile = loadProfile(this.file, webPort); }
    catch { throw Error('无法读取 profile.json，请检查权限、文件内容或端口冲突。原文件已保留。'); }
    this.core = new ProxyCore(path.resolve('bin/sing-box'), dir, (message, level) => this.log(message, level));
    this.log('网页管理端已启动');
  }

  private log(message: string, level: Event['level'] = 'info') {
    this.events.push({ at: Date.now(), level, message });
    if (this.events.length > 250) this.events.splice(0, this.events.length - 250);
  }

  traffic(since: number) { return this.core.traffic(since); }

  snapshot(logs: boolean): Snapshot {
    const { nodes, selected, rules, prefs, mode } = this.profile;
    return {
      revision: this.revision, version: this.version, host: os.hostname(), arch: process.arch,
      nodes: nodes.map(({id, name, type, server, port}) => ({ id, name, type, server, port })),
      selected, rules, prefs, mode, serverTime: Date.now(), startedAt: this.core.startedAt, busy: !!this.current,
      events: logs ? this.events.slice().reverse() : [],
    };
  }

  async init() {
    if (this.profile.prefs.autoStart) {
      try { await this.execute({ op: 'start' }, this.revision); } catch { /* Keep management available. */ }
    }
  }

  async execute(command: Command, revision: unknown) {
    if (this.closing || this.current) throw new RequestError('正在执行其他操作，请稍后重试。', 409);
    if (revision !== this.revision) throw new RequestError('配置已有变化，请刷新并确认后再操作。', 409);
    if (!command || typeof command.op !== 'string') throw new RequestError('操作无效。');
    this.current = this.apply(command);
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

  private async apply(command: Command) {
    if (command.op === 'stop') return this.core.stop();
    const starting = command.op === 'start' || command.op === 'restart';
    const running = !!this.core.startedAt;
    if (command.op === 'start' && running) return;

    const previous = this.profile;
    const next = structuredClone(previous);
    if (command.op === 'remove' && running && previous.mode !== 'direct' && previous.selected === command.id)
      throw new RequestError('请先切换节点或停止代理，再删除正在使用的节点。');
    const message = starting ? '' : editProfile(next, command, this.webPort);
    if ((starting || running || next.prefs.autoStart) && next.mode !== 'direct' && !next.selected)
      throw new RequestError('请先导入节点，或选择直连模式。');
    const config = coreConfig(next);
    const oldConfig = coreConfig(previous);
    const replace = starting || (running && oldConfig !== config);

    if (command.op === 'import') await this.core.check(coreConfig(next, true));
    if (replace || config !== oldConfig) await this.core.check(config);
    try {
      if (replace) {
        await this.core.stop();
        await this.core.start(config, next.prefs.port);
      }
      if (!starting) {
        savePrivate(this.file, JSON.stringify(next));
        this.profile = next;
        this.log(message);
      }
    } catch (error) {
      if (replace) {
        await this.core.stop();
        if (running) {
          try {
            await this.core.start(oldConfig, previous.prefs.port);
            this.log('已恢复之前的运行配置', 'warn');
          } catch { throw new RequestError('无法恢复运行，原配置已保留，请检查端口和运行日志。', 409); }
        }
      }
      throw error;
    }
  }

  async shutdown() {
    this.closing = true;
    try { await this.current; } catch { /* apply already logged this */ }
    await this.core.stop();
  }
}
