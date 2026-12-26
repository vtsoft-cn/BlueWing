import { EventEmitter } from 'events';
import { ConfigGenerator } from '../../core/ConfigGenerator';
import { Database } from '../../db/Database';
import { LogManager } from '../../log/LogManager';
import { WireGuardRuntime, WireGuardSplitConfig } from '../../../types';

/** WireGuard runs in the routing core. Enterprise sessions use CorporateVpn instead. */
export class VpnEngineManager extends EventEmitter {
  private static instance: VpnEngineManager;
  private runtime: WireGuardRuntime | null = null;
  private lastActivation = 0;

  private constructor() { super(); }

  public static getInstance(): VpnEngineManager {
    return this.instance ??= new VpnEngineManager();
  }

  public getState(): WireGuardRuntime | null {
    return this.runtime ? { ...this.runtime } : null;
  }

  private setRuntime(next: WireGuardRuntime): void {
    this.runtime = next;
    this.emit('state', { ...next });
  }

  public getSplitConfig(): WireGuardSplitConfig | null {
    const current = this.runtime;
    if (current?.state !== 'enabled') return null;
    const profile = Database.getInstance().getVpnProfiles().find(p => p.id === current.profileId);
    if (profile?.type !== 'wireguard' || profile.credentialsUnavailable ||
        !profile.privateKey || !profile.peerPublicKey || !profile.localAddress) return null;
    return {
      routes: current.routes,
      dnsServers: current.dnsServers,
      domainSuffixes: (profile.customDomains || []).filter(Boolean),
      hosts: profile.hosts && Object.keys(profile.hosts).length ? profile.hosts : undefined,
      wireguard: {
        server: profile.server,
        port: profile.port || 51820,
        privateKey: profile.privateKey,
        peerPublicKey: profile.peerPublicKey,
        presharedKey: profile.presharedKey,
        localAddress: profile.localAddress,
        mtu: profile.wireguardMtu,
      },
    };
  }

  public async connect(profileId: string): Promise<boolean> {
    const db = Database.getInstance();
    const profile = db.getVpnProfiles().find(p => p.id === profileId);
    if (profile?.type !== 'wireguard' || profile.credentialsUnavailable) {
      LogManager.getInstance().addLog('warn', '此接入不可用，请检查接入类型与保存的密钥。', 'system');
      return false;
    }
    const missing: string[] = [];
    if (!profile.server) missing.push('服务器地址');
    if (!profile.privateKey) missing.push('私钥');
    if (!profile.peerPublicKey) missing.push('对端公钥');
    if (!profile.localAddress) missing.push('本机隧道地址');
    const routes = ConfigGenerator.normalizeCidrs(profile.extraRoutes);
    if (!routes.length) missing.push('内网网段 (AllowedIPs)');
    // Two activations can share a wall-clock tick. A stale prompt must never match the next one.
    const since = Math.max(Date.now(), this.lastActivation + 1);
    const identity = { profileId, profileName: profile.name, since };
    if (missing.length) {
      if (this.runtime?.state === 'enabled') return false;
      this.setRuntime({
        ...identity, state: 'error', routes: [], dnsServers: [],
        message: '缺少必填项 ' + missing.join('、'),
      });
      return false;
    }
    if (!db.upsertVpnProfile({ ...profile, lastConnected: identity.since })) return false;
    this.lastActivation = since;
    this.setRuntime({
      ...identity, state: 'enabled', routes,
      dnsServers: profile.corpDns ? [profile.corpDns] : [],
      message: 'WireGuard 配置已启用，尚未验证对端握手。',
    });
    return true;
  }

  public async disconnectIfCurrent(id: string, since: number): Promise<boolean> {
    const current = this.runtime;
    if (current?.state !== 'enabled' || current.profileId !== id || current.since !== since) return false;
    await this.disconnect();
    return true;
  }

  public async disconnect(): Promise<void> {
    const current = this.runtime;
    if (!current || current.state === 'disconnected') return;
    this.setRuntime({
      profileId: current.profileId, profileName: current.profileName, since: Date.now(),
      state: 'disconnected', routes: [], dnsServers: [],
    });
  }

  public shutdown(): Promise<void> {
    return this.disconnect();
  }
}
