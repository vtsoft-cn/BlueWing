import { EventEmitter } from 'events';
import { Database } from '../../db/Database';
import { LogManager } from '../../log/LogManager';
import { VpnRuntimeInfo, VpnSplitConfig } from '../../../types';
import { isRetiredVpnProfile } from '../../../utils/vpnProfiles';

/** WireGuard runs in the routing core. Enterprise sessions use CorporateVpn instead. */
export class VpnEngineManager extends EventEmitter {
  private static instance: VpnEngineManager;
  private runtime: VpnRuntimeInfo | null = null;

  private constructor() { super(); }

  public static getInstance(): VpnEngineManager {
    return this.instance ??= new VpnEngineManager();
  }

  public getState(): VpnRuntimeInfo | null {
    return this.runtime ? { ...this.runtime } : null;
  }

  private setRuntime(next: VpnRuntimeInfo): void {
    this.runtime = next;
    this.emit('state', { ...next });
  }

  public getSplitConfig(): VpnSplitConfig | null {
    const current = this.runtime;
    if (current?.state !== 'enabled') return null;
    const profile = Database.getInstance().getVpnProfiles().find(p => p.id === current.profileId);
    if (profile?.type !== 'wireguard' || profile.credentialsUnavailable) return null;
    return {
      adapterName: '',
      routes: current.routes,
      dnsServers: current.dnsServers,
      domainSuffixes: [...current.domainSuffixes, ...(profile.customDomains || []).filter(Boolean)],
      hosts: profile.hosts && Object.keys(profile.hosts).length ? profile.hosts : undefined,
      wireguard: {
        server: profile.server,
        port: profile.port || 51820,
        privateKey: profile.privateKey || '',
        peerPublicKey: profile.peerPublicKey || '',
        presharedKey: profile.presharedKey,
        localAddress: profile.localAddress || '10.7.0.2/32',
        mtu: profile.wireguardMtu,
      },
    };
  }

  public async connect(profileId: string): Promise<boolean> {
    const db = Database.getInstance();
    const profile = db.getVpnProfiles().find(p => p.id === profileId);
    // A restored legacy entry must never displace an active WireGuard configuration.
    if (!profile || isRetiredVpnProfile(profile) || profile.credentialsUnavailable) {
      LogManager.getInstance().addLog('warn', '此接入不可用，请检查接入类型与保存的密钥。', 'system');
      return false;
    }
    const missing: string[] = [];
    if (!profile.server) missing.push('服务器地址');
    if (!profile.privateKey) missing.push('私钥');
    if (!profile.peerPublicKey) missing.push('对端公钥');
    if (!profile.localAddress) missing.push('本机隧道地址');
    const routes = (profile.extraRoutes || []).filter(Boolean);
    if (!routes.length) missing.push('内网网段 (AllowedIPs)');
    const identity = { profileId, profileName: profile.name, since: Date.now() };
    if (missing.length) {
      this.setRuntime({
        ...identity, state: 'error', routes: [], dnsServers: [], domainSuffixes: [],
        message: '缺少必填项 ' + missing.join('、'),
      });
      return false;
    }
    db.upsertVpnProfile({ ...profile, lastConnected: Date.now() });
    this.setRuntime({
      ...identity, state: 'enabled', routes,
      dnsServers: profile.corpDns ? [profile.corpDns] : [],
      domainSuffixes: profile.dnsSuffix ? [profile.dnsSuffix] : [],
      message: 'WireGuard 配置已启用，尚未验证对端握手。',
    });
    return true;
  }

  public async disconnect(): Promise<void> {
    const current = this.runtime;
    if (!current || current.state === 'disconnected') return;
    this.setRuntime({
      profileId: current.profileId, profileName: current.profileName, since: Date.now(),
      state: 'disconnected', routes: [], dnsServers: [], domainSuffixes: [],
    });
  }

  public shutdown(): Promise<void> {
    return this.disconnect();
  }
}
