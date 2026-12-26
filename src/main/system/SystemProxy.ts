import { spawn } from 'child_process';
import { linux } from './Desktop';
import { GnomeProxy } from './GnomeProxy';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { LogManager } from '../log/LogManager';
import { Database } from '../db/Database';
import { AppSettings } from '../../types';
import { WinInetConnection, WinInetProxy } from './WinInetProxy';
import { checkWinInet } from './ProxyCheck';
import type { ProxyCheck } from '../../types/networkCare';

export interface ProxySnapshot {
  enabled: boolean;
  server?: string;
  override?: string;
  connections?: WinInetConnection[];
}

interface OwnershipState {
  managedByBlueWing: boolean;
  managedServer?: string;
  originalSnapshot: ProxySnapshot;
  updatedAt: number;
  ownerPid?: number;
  managedServers?: string[];
  transactionId?: string;
}

export class SystemProxy {
  private static REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  private static stateFile: string = '';
  private static gnome?: GnomeProxy;
  private static desktop() {
    return this.gnome ||= new GnomeProxy(Database.getInstance().getDataDir());
  }
  private static corporateRouting = false;
  private static recoveryReady = false;
  private static shuttingDown = false;
  private static mutation: Promise<unknown> = Promise.resolve();
  private static exclusive<T>(job: () => Promise<T>): Promise<T> {
    const next = this.mutation.then(job, job);
    this.mutation = next.catch(() => {});
    return next;
  }
  public static setCorporateRouting(enabled:boolean):void { this.corporateRouting=enabled; }
  public static corporateBypassList():string { return 'localhost;127.*;[::1]'; }
  public static async initializeRecovery(): Promise<boolean> {
    if (linux) return (await this.desktop().request('ready')) === true;
    if (this.recoveryReady) return true;
    if (!WinInetProxy.available()) return false;
    try {
      await WinInetProxy.run({ action: 'guard', ownershipFile: this.getStateFilePath(), parentPid: process.pid });
      this.recoveryReady = true;
      return true;
    } catch (error) {
      LogManager.getInstance().addLog('warn', `网络恢复守护未就绪：${error instanceof Error ? error.message : String(error)}`, 'system');
      return false;
    }
  }

  /**
   * 连接意图保护判定:仅当"用户显式发起连接"且系统代理与 TUN 全关时才自动补开
   * 系统代理——否则连接后流量没有任何出口,界面却显示"已连接"。
   * 设置/规则变更触发的核心重载必须传 userInitiated=false:连接中用户主动关闭
   * 系统代理的意图不能被重载推翻(此前重载即被强制重开,UI 与注册表错位)。
   */
  public static shouldAutoEnableSystemProxy(
    userInitiated: boolean,
    settings: Pick<AppSettings, 'systemProxyEnabled' | 'tunEnabled'>
  ): boolean {
    return !linux && userInitiated && !settings.systemProxyEnabled && !settings.tunEnabled;
  }

  private static getStateFilePath(): string {
    if (!this.stateFile) {
      this.stateFile = path.join(Database.getInstance().getDataDir(), 'proxy_ownership.json');
    }
    return this.stateFile;
  }

  private static loadOwnership(): OwnershipState | null {
    try {
      const p = this.getStateFilePath();
      if (fs.existsSync(p)) {
        // 容错剥离 UTF-8 BOM:外部工具/编辑器写入的带 BOM JSON 会导致
        // JSON.parse 失败、所有权被误判为 null(代理清理与还原全部跳过)
        const raw = fs.readFileSync(p, 'utf8');
        return JSON.parse(raw.replace(/^\uFEFF/, ''));
      }
    } catch {}
    return null;
  }

  private static saveOwnership(state: OwnershipState | null): boolean {
    let temporary: string | undefined;
    try {
      const p = this.getStateFilePath();
      if (!state) {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } else {
        temporary = `${p}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { encoding: 'utf8', flush: true });
        fs.renameSync(temporary, p);
      }
      return true;
    } catch {
      return false;
    } finally {
      if (temporary) { try { fs.unlinkSync(temporary); } catch {} }
    }
  }

  /**
   * Safely execute reg.exe commands via parameterized spawn without cmd.exe shell expansion
   */
  private static execReg(args: string[]): Promise<{ stdout: string; code: number }> {
    return new Promise((resolve) => {
      try {
        const proc = spawn('reg.exe', args, { windowsHide: true });
        let stdout = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.on('close', (code) => resolve({ stdout, code: code || 0 }));
        proc.on('error', () => resolve({ stdout: '', code: -1 }));
      } catch {
        resolve({ stdout: '', code: -1 });
      }
    });
  }

  /**
   * Capture initial Windows system proxy configuration before BlueWing Connect modifies it
   */
  public static async captureOriginalSnapshot(observed?: ProxySnapshot): Promise<ProxySnapshot> {
    const current = observed ?? await this.getFullRegistryStatus();
    const existing = this.loadOwnership();

    if (!existing?.managedByBlueWing) {
      this.saveOwnership({
        managedByBlueWing: false,
        originalSnapshot: current,
        updatedAt: Date.now(),
      });
      LogManager.getInstance().addLog(
        'info',
        `已记录原始系统代理状态（${current.enabled ? '启用' : '关闭'}）`,
        'system'
      );
    }
    if (existing?.managedByBlueWing) {
      const owned = new Set([existing.managedServer, ...(existing.managedServers || [])]);
      const original = structuredClone(existing.originalSnapshot);
      if (original.connections && current.connections) {
        const connections = new Map(original.connections.map(c => [c.name, c]));
        for (const c of current.connections) {
          if (!owned.has(c.server) || (c.flags & 2) === 0 || (c.flags & 12)) {
            connections.set(c.name, c);
            if (c.name === '') Object.assign(original, { enabled: (c.flags & 2) !== 0, server: c.server, override: c.bypass });
          }
        }
        original.connections = [...connections.values()];
      } else if (!owned.has(current.server)) {
        return current;
      }
      return original;
    }
    return current;
  }

  static inspect(port: number): Promise<ProxyCheck> {
    return this.exclusive(async () => {
      if (linux && !this.shuttingDown) {
        const status = await this.desktop().request('inspect', { port });
        return typeof status === 'object' ? status : { condition: 'unknown', expectedPort: port };
      }
      if (!WinInetProxy.available() || this.shuttingDown) return { condition: 'unknown', expectedPort: port };
      const connections = await WinInetProxy.run({ action: 'query' });
      const result = checkWinInet(connections, port);
      const observed = connections.map(c => (c.name || 'LAN') + ' flags=' + c.flags +
        ' server=' + (c.server || '无') + ' bypass=' + c.bypass + ' PAC=' + (c.pac || '无')).join(' | ');
      LogManager.getInstance().detail('Windows 代理检查 · 预期=127.0.0.1:' + port +
        ' · 结果=' + result.condition + ' · 实际=' + observed, result.condition === 'ok' ? 'debug' : 'warn', 'system');
      return result;
    });
  }

  /**
   * Enable Windows system proxy safely using parameterized calls
   */
  public static async enable(
    host: string = '127.0.0.1',
    port: number = 2080,
    bypassLan: boolean = true,
    exclusions: readonly string[] = [],
    isCurrent: () => boolean = () => true,
    respectExternal = false,
  ): Promise<boolean> {
    return this.exclusive(async () => {
      let transition: OwnershipState | undefined, previous: OwnershipState | null = null;
      try {
        if (this.shuttingDown || !isCurrent()) return false;
        if (linux) {
          if (host !== '127.0.0.1') return false;
          const result = await this.desktop().request('enable', {
            port, respectExternal, lan: bypassLan && !this.corporateRouting,
            exclusions: this.corporateRouting ? [] : exclusions,
          });
          if (result !== true) {
            LogManager.getInstance().addLog('warn', 'GNOME 代理不可用或已由其他程序更改，请核对系统代理设置。', 'system');
            return false;
          }
          if (this.shuttingDown || !isCurrent()) {
            await this.desktop().request('restore');
            return false;
          }
          return true;
        }
        const recoveryReady = await this.initializeRecovery();
        if ((process.platform === 'win32' || WinInetProxy.available()) && !recoveryReady) {
          throw new Error('网络恢复守护启动失败，未启用系统代理');
        }
        previous = this.loadOwnership();
        let observed: ProxySnapshot | undefined;
        if (respectExternal && previous?.managedByBlueWing && previous.ownerPid === process.pid && WinInetProxy.available()) {
          observed = await this.getFullRegistryStatus();
          const previousPort = Number(previous.managedServer?.split(':').pop());
          if (checkWinInet(observed.connections || [], previousPort).condition !== 'ok') {
            LogManager.getInstance().addLog('warn', 'Windows 代理已在外部变更，重载时保留当前设置', 'system');
            return false;
          }
        }
        const original = await this.captureOriginalSnapshot(observed);
        const proxyServer = `${host}:${port}`;
        const servers = [...new Set([...(previous?.managedByBlueWing ? [previous.managedServer, ...(previous.managedServers || [])] : []), proxyServer].filter((s): s is string => !!s))];
        if (servers.length > 32) throw new Error('待恢复的代理端口过多，请先停止连接以恢复系统网络');
        // A previous BlueWing port must never become the user's "original" proxy.
        if (original.server && servers.includes(original.server)) { original.enabled = false; original.server = undefined; }
        original.connections = original.connections?.map(c => servers.includes(c.server)
          ? { ...c, flags: (c.flags & ~2) | 1, server: '' } : c);

        let bypassList = bypassLan
          ? '<local>;localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;192.168.*'
          : '<local>;localhost;127.*';

        if (exclusions.length) bypassList += ';' + exclusions.join(';');

        // Company domains, including single-label hosts and private IPs, must enter sing-box.
        // Non-company LAN still uses its DIRECT rules there.
        if (this.corporateRouting) bypassList = this.corporateBypassList();
        if (this.shuttingDown || !isCurrent()) return false;

        // Persist intent before touching WinINet. A crash between these steps
        // must still leave enough information for the independent recovery helper.
        const intent: OwnershipState = {managedByBlueWing:true,managedServer:proxyServer,managedServers:servers,originalSnapshot:original,updatedAt:Date.now(),ownerPid:process.pid,transactionId:randomUUID()};
        if (!this.saveOwnership(intent)) {
          throw new Error('无法保存网络恢复记录，未启用系统代理');
        }
        transition = intent;

        if (WinInetProxy.available()) {
          await WinInetProxy.run({action:'enable',server:proxyServer,bypass:bypassList});
          // WinINet verified every connection. Retire the old addresses only
          // after that confirmation; a failed commit still leaves both owned.
          if (this.loadOwnership()?.transactionId === intent.transactionId)
            this.saveOwnership({ ...intent, managedServers: [proxyServer], updatedAt: Date.now() });
          LogManager.getInstance().addLog('info',`Windows 连接级系统代理已同步并回读验证 (${proxyServer})`,'system');
          return true;
        }

        // Safe parameterized registry updates (No shell injection possible)
        await this.execReg(['add', this.REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f']);
        await this.execReg(['add', this.REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', proxyServer, '/f']);
        await this.execReg(['add', this.REG_KEY, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', bypassList, '/f']);

        // Refresh system WinINet
        await this.refreshWinINet();
        LogManager.getInstance().addLog(
          'info',
          `Windows 系统代理已开启 (服务器: ${proxyServer})`,
          'system'
        );
        return true;
      } catch (e: any) {
        if (transition && this.loadOwnership()?.transactionId === transition.transactionId) {
          this.saveOwnership({ ...transition, managedServer: previous?.managedByBlueWing ? previous.managedServer : transition.managedServer, updatedAt: Date.now() });
        }
        LogManager.getInstance().addLog('error', `开启系统代理失败: ${e.message}`, 'system');
        return false;
      }
    });
  }

  /**
   * Disable Windows system proxy safely
   */
  public static async disable(): Promise<boolean> {
    // Turning BlueWing off releases its takeover and restores the user's
    // snapshot. Do not discard ownership before that restoration succeeds.
    return this.restoreOriginal();
  }

  /**
   * Restore user's original proxy configuration upon quitting BlueWing Connect with ownership verification
   */
  public static async restoreOriginal(): Promise<boolean> {
    return this.exclusive(() => this.restoreOwned());
  }

  /** Block new takeovers and restore after any in-flight WinINet write. */
  public static restoreOnShutdown(): Promise<boolean> {
    this.shuttingDown = true;
    return this.restoreOriginal().finally(() => this.gnome?.close());
  }

  private static async restoreOwned(): Promise<boolean> {
    if (linux) return (await this.desktop().request('restore')) === true;
    const state = this.loadOwnership();
    if (!state?.managedByBlueWing || !state.managedServer) return true;

    try {
      // WinINet ownership is per connection. A changed LAN proxy must not
      // prevent restoring an independently owned dial-up/VPN connection.
      if (WinInetProxy.available()) {
        const snapshot = state.originalSnapshot;
        const owned = new Set([state.managedServer, ...(state.managedServers || [])]);
        const connections = (snapshot?.connections || [{ name: '', flags: snapshot?.enabled ? 3 : 1, server: snapshot?.server || '', bypass: snapshot?.override || '', pac: '' }]).map(c =>
          owned.has(c.server) && (c.flags & 2) !== 0
            ? { ...c, flags: (c.flags & ~2) | 1, server: '' } : c);
        await WinInetProxy.run({ action: 'restore', managedServer: state.managedServer, managedServers: state.managedServers, connections });
        this.saveOwnership(null);
        return true;
      }
      // 1. Check ownership: Verify current registry proxy server matches what BlueWing Connect set
      const current = await this.getFullRegistryStatus();
      if (state.managedServer && current.server && current.server !== state.managedServer) {
        LogManager.getInstance().addLog(
          'warn',
          '系统代理已在外部变更，保留当前设置。',
          'system'
        );
        this.saveOwnership(null);
        return true;
      }

      // 2. Restore original snapshot
      const orig = state.originalSnapshot;
      if (orig && orig.enabled && orig.server !== state.managedServer) {
        await this.execReg(['add', this.REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f']);
        if (orig.server) {
          await this.execReg(['add', this.REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', orig.server, '/f']);
        }
        if (orig.override) {
          await this.execReg(['add', this.REG_KEY, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', orig.override, '/f']);
        }
        LogManager.getInstance().addLog(
          'info',
          `已恢复系统原始代理配置 (启用: 是, 服务器: ${orig.server || '无'})`,
          'system'
        );
      } else {
        await this.execReg(['add', this.REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f']);
        // If original had no ProxyServer, safely delete the key so no dead loopback stays
        if (!orig?.server) {
          await this.execReg(['delete', this.REG_KEY, '/v', 'ProxyServer', '/f']);
        }
        LogManager.getInstance().addLog('info', '已恢复系统原始代理配置 (启用: 否)', 'system');
      }

      await this.refreshWinINet();
      this.saveOwnership(null);
      return true;
    } catch (e: any) {
      LogManager.getInstance().addLog('warn', `恢复系统原始代理失败: ${e.message}`, 'system');
      return false;
    }
  }

  /** Recheck listener and ownership in the native helper; never revert a new core. */
  public static async recoverIfUnavailable(): Promise<boolean> {
    return this.exclusive(async () => {
      if (linux) return (await this.desktop().request('recover')) === true;
      try {
        if (WinInetProxy.available()) {
          await WinInetProxy.run({ action: 'recover', ownershipFile: this.getStateFilePath() });
        }
        return true;
      } catch (error) {
        LogManager.getInstance().addLog('warn', `网络自动恢复失败：${error instanceof Error ? error.message : String(error)}`, 'system');
        return false;
      }
    });
  }

  /**
   * Check for residual BlueWing Connect proxy on startup (e.g. after crash or sudden reboot)
   */
  public static async checkAndCleanResidual(expectedPort: number = 2080): Promise<boolean> {
    if (linux) return false; // The guard recovers its journal before acknowledging readiness.
    try {
      await this.initializeRecovery();
      const owned = this.loadOwnership()?.managedByBlueWing === true;
      await this.recoverIfUnavailable();
      return owned && this.loadOwnership()?.managedByBlueWing !== true;
    } catch {}
    return false;
  }

  private static async getFullRegistryStatus(): Promise<ProxySnapshot> {
    if (WinInetProxy.available()) {
      const connections=await WinInetProxy.run({action:'query'});
      const lan=connections.find(c=>c.name==='');
      if(!lan)throw new Error('WinINet LAN configuration missing');
      return {enabled:(lan.flags&2)!==0,server:lan.server,override:lan.bypass,connections};
    }
    let enabled = false;
    let server: string | undefined;
    let override: string | undefined;

    try {
      const { stdout: enableOut } = await this.execReg(['query', this.REG_KEY, '/v', 'ProxyEnable']);
      enabled = enableOut.includes('0x1');
    } catch {}

    try {
      const { stdout: serverOut } = await this.execReg(['query', this.REG_KEY, '/v', 'ProxyServer']);
      const match = serverOut.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/);
      if (match) server = match[1].trim();
    } catch {}

    try {
      const { stdout: overrideOut } = await this.execReg(['query', this.REG_KEY, '/v', 'ProxyOverride']);
      const match = overrideOut.match(/ProxyOverride\s+REG_SZ\s+([^\r\n]+)/);
      if (match) override = match[1].trim();
    } catch {}

    return { enabled, server, override };
  }

  private static async refreshWinINet(): Promise<void> {
    return new Promise((resolve) => {
      // Refresh system WinINet via rundll32 inetsrv/wininet or powershell with short timeout
      const notifyScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinINet {
  [DllImport("wininet.dll", SetLastError = true)]
  public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);
}
"@;
[WinINet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0);
[WinINet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0);
`;
      try {
        const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(notifyScript,'utf16le').toString('base64')], {
          windowsHide: true,
        });
        const timer = setTimeout(() => {
          proc.kill();
          resolve();
        }, 10000);
        proc.on('close', () => {
          clearTimeout(timer);
          resolve();
        });
        proc.on('error', () => {
          clearTimeout(timer);
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }
}
