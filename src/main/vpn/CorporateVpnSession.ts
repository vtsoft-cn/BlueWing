import { EventEmitter } from 'events';
import { createHash, randomBytes } from 'crypto';
import http from 'http';
import path from 'path';
import {
  ATrustHealth,
  VpnAuthMethod,
  VpnProfile,
  VpnRuntime,
  VpnState,
  VpnCertificate,
} from '../../types/corporateVpn';
import { ProfileRepository, validateProfile } from './ProfileRepository';
import { CredentialVault } from './CredentialVault';
import { CorporatePolicy } from './CorporatePolicy';
import { failureFields, VpnCoreEvent, VpnCoreProcess, VpnRequestError } from './VpnCoreProcess';
import { physicalInterface } from './PhysicalInterface';
import { gatewayTrust } from './GatewayTrust';
import { VpnDiagnostics } from './VpnDiagnostics';
import { profileIdentity, credentialKey } from './ProfileIdentity';
import { SWITCH_TO_SMS } from '../../utils/vpnChallenge';

// Copy only the numeric/boolean fields used by the renderer. Never forward
// a node list, gateway identity or session material from a native event.
function readHealth(value: unknown): ATrustHealth | undefined {
  if (!value || typeof value !== 'object') return;
  const { groups, failedGroups, checking, lastCheckedAt, lastSuccessAt, nextProbeAt, sessionRetrying } = value as ATrustHealth;
  if (!Number.isSafeInteger(groups) || groups < 1 || groups > 100000 ||
      !Number.isSafeInteger(failedGroups) || failedGroups < 0 || failedGroups > groups ||
      typeof checking !== 'boolean' || typeof sessionRetrying !== 'boolean' ||
      ![lastCheckedAt, lastSuccessAt, nextProbeAt].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000) ||
      !lastCheckedAt || lastSuccessAt > lastCheckedAt) return;
  return { groups, failedGroups, checking, lastCheckedAt, lastSuccessAt, nextProbeAt, sessionRetrying };
}

export interface PublicCore {
  /** A mixed-only service keeps its own public rules and never discovers private destinations. */
  companyResourcesOnly?: boolean;
  running(): boolean;
  pid(): number | undefined;
  applyRouting?(isCurrent: () => boolean): Promise<boolean>;
  settings(): {
    mixedPort: number;
    inboundAuth?: boolean;
    inboundUser?: string;
    inboundPass?: string;
    tunEnabled?: boolean;
  };
}
export function signature(runtime: VpnRuntime): string {
  return JSON.stringify(
    { privateProxyPort: runtime.privateProxy?.port, profiles: runtime.profiles.map((r) => ({
      id: r.profile.id,
      identity: profileIdentity(r.profile),
      port: r.profile.socksPort,
      dns: r.profile.dnsPort,
      trafficMode: r.profile.trafficMode || 'split',
      customRouting: r.profile.customRouting,
      autoDiscoverPrivate: r.profile.autoDiscoverPrivate !== false,
      priority: r.profile.routingPriority ?? 100,
      packet: r.packet && { publicKey: r.packet.publicKey, serverPublicKey: r.packet.serverPublicKey, port: r.packet.port, loopbackInterface: r.packet.loopbackInterface,
        icmp: r.packet.icmp && { publicKey: r.packet.icmp.publicKey, serverPublicKey: r.packet.icmp.serverPublicKey, port: r.packet.icmp.port } },
    })) },
  );
}
export class CorporateVpnSession extends EventEmitter {
  readonly diagnostics: VpnDiagnostics;
  private state: VpnState = { state: 'idle', generation: 0 };
  private registered = '';
  private configured = '';
  private connectionTimeout?: NodeJS.Timeout;
  private timeoutRevision = 0;
  private disposing = false;
  private mutation: Promise<unknown> = Promise.resolve();
  private desired?: { id: string; password: string };
  private retries = 0;
  private sessionWasReady = false;
  private reconnectTimer?: NodeJS.Timeout;
  private intentRevision = 0;
  constructor(
    readonly profiles: ProfileRepository,
    readonly policy: CorporatePolicy,
    readonly vault: CredentialVault,
    readonly core: VpnCoreProcess,
    private publicCore: PublicCore,
    private retryDelays = [2000, 5000, 10000, 30000, 30000],
    readonly scopeId: string,
    diagnostics?: VpnDiagnostics,
  ) {
    super();
    this.diagnostics = diagnostics ?? new VpnDiagnostics(profiles.dir);
    policy.prepare(profiles.list());
    core.on('event', (e: VpnCoreEvent) => {
      this.event(e).catch(error => {
        if (e.generation === this.state.generation)
          this.fail('POLICY_APPLY_FAILED', {stage:e.type, message:error instanceof Error ? error.message : String(error)});
      });
    });
    core.on('exit', () => {
      this.configured = '';
      if (
        !this.disposing &&
        !['idle', 'failed', 'reconnect_wait'].includes(this.state.state)
      )
        this.fail('CORE_EXITED');
    });
    core.on('fault', (code, cause?: unknown) => {
      if (this.disposing || ['idle', 'failed', 'reconnect_wait'].includes(this.state.state)) return;
      this.fail(
        code === 'CORE_PIPE_CLOSED' ? 'CORE_EXITED' : 'CORE_PROTOCOL_INVALID',
        cause === undefined ? undefined : {stage:'core', message:cause instanceof Error ? cause.message : String(cause)},
      );
    });
  }
  private change(next: Partial<VpnState>): void {
    const reset = next.generation !== undefined && next.generation !== this.state.generation;
    this.state = { ...this.state, ...next };
    if (reset || ['stopping', 'failed', 'idle', 'reconnect_wait'].includes(this.state.state)) delete this.state.atrustHealth;
    this.emit('state');
  }
  currentState(): VpnState {
    return {
      ...structuredClone(this.state),
      trafficProtected: this.policy.isProtected(this.scopeId),
      coreAvailable: this.core.available(),
      requiresCoreRebuild: signature(this.policy.runtime()) !== this.registered,
    };
  }
  private exclusive<T>(job: () => Promise<T> | T): Promise<T> {
    const p = this.mutation.then(job, job);
    this.mutation = p.catch(() => {});
    return p;
  }
  async save(
    input: unknown,
  ): Promise<{ profile: VpnProfile; requiresCoreRebuild: boolean }> {
    return this.exclusive(() => {
      if (!['idle', 'failed'].includes(this.state.state))
        throw new Error('请先断开VPN 接入 再编辑配置');
      let value = validateProfile(input);
      const before = this.profiles.list().find((p) => p.id === value.id);
      if (
        before &&
        (before.protocol !== value.protocol ||
          before.gateway.host !== value.gateway?.host ||
          before.gateway.port !== value.gateway?.port ||
          before.tls.serverName !== value.tls?.serverName ||
          before.tls.caPem !== value.tls?.caPem)
      ) {
        const tls = { ...value.tls };
        if (
          before.tls.autoTrustAnchor === 'pin' &&
          tls.pinSha256 === before.tls.pinSha256
        )
          delete tls.pinSha256;
        delete tls.autoTrustAnchor;
        value = { ...value, tls };
      }
      if (before && (before.protocol !== value.protocol || before.gateway.host !== value.gateway?.host || before.gateway.port !== value.gateway?.port))
        value = { ...value, authChoices: [], authName: '' };
      const p = this.profiles.save(value);
      if (this.state.profileId === p.id) this.policy.deactivate(this.profiles.list(), false, p.id);
      // Credentials are bound to the complete gateway/protocol identity, not just a display name.
      if (!p.rememberPassword) this.vault.remove(`${p.id}:password:`);
      if (!p.rememberSession) this.vault.remove(`${p.id}:session:`);
      this.policy.prepare(this.profiles.list());
      if (this.state.profileId === p.id) this.change({ error: undefined, errorDetail: undefined, state: 'idle' });
      this.emit('state');
      return {
        profile: p,
        requiresCoreRebuild:
          signature(this.policy.runtime()) !== this.registered,
      };
    });
  }
  async remove(id: string): Promise<void> {
    return this.exclusive(() => {
      if (!['idle', 'failed'].includes(this.state.state))
        throw new Error('请先断开VPN 接入');
      // Revoke watched files immediately, even before the public core reloads.
      this.profiles.remove(id);
      this.policy.discovery.clear(id);
      this.vault.remove(`${id}:`);
      this.policy.prepare(this.profiles.list());
      this.emit('state');
    });
  }
  clearCredentials(id: string): void {
    this.profiles.get(id);
    this.vault.remove(`${id}:`);
    this.emit('state');
  }
  async savePassword(
    id: string,
    password: string,
    remember: boolean,
  ): Promise<void> {
    return this.exclusive(() => {
      if (!['idle', 'failed'].includes(this.state.state))
        throw new Error('请先断开 VPN 再修改保存的密码');
      if (
        typeof password !== 'string' ||
        password.length > 4096 ||
        typeof remember !== 'boolean'
      )
        throw new Error('密码保存参数不正确');
      const profile = this.profiles.get(id);
      if (remember) {
        if (!this.vault.available())
          throw new Error(
            'CREDENTIAL_STORE_LOCKED：系统加密不可用，无法记住密码',
          );
        if (password)
          this.vault.set(credentialKey(profile, 'password'), password);
      } else this.vault.remove(`${id}:password:`);
      this.profiles.save({ ...profile, rememberPassword: remember });
      this.emit('state');
    });
  }
  async prepareRuntime(
    allowReassign = false,
    attempt = 0,
  ): Promise<VpnRuntime> {
    const runtime = this.policy.prepare(this.profiles.list());
    const endpoint = runtime.profiles.find(r => r.profile.id === this.scopeId);
    if (!endpoint) throw new Error('VPN 接入配置不存在');
    const { profile, socksUser, socksPassword, packet } = endpoint;
    await this.core.start();
    const config = {
      profile,
      user: socksUser,
      password: socksPassword,
      ...(packet ? { packetPeerKey: packet.publicKey, icmpPeerKey: packet.icmp?.publicKey } : {}),
    };
    const next = JSON.stringify({
      id: profile.id, identity: profileIdentity(profile), port: profile.socksPort, dns: profile.dnsPort,
      user: socksUser, password: socksPassword, packetPeerKey: packet?.publicKey, icmpPeerKey: packet?.icmp?.publicKey,
    });
    if (this.configured !== next) {
      try {
        const configured = await this.core.request(
          'configure',
          { endpoints: [config] },
          10000,
        );
        for (const packet of configured.data?.packets || []) {
          if (packet.profileId === this.scopeId) this.policy.setPacketEndpoint(packet.profileId, packet, this.profiles.list());
        }
      } catch (e) {
        if (
          allowReassign &&
          attempt < 5 &&
          (e instanceof VpnRequestError ? e.code : e instanceof Error ? e.message : '') === 'LOCAL_PORT_IN_USE'
        ) {
          this.profiles.reassignPorts(this.scopeId);
          this.emit('state');
          return this.prepareRuntime(true, attempt + 1);
        }
        throw e;
      }
      this.configured = next;
    }
    return this.policy.runtime();
  }
  publicCoreStarted(runtime: VpnRuntime): void {
    this.registered = signature(runtime);
    this.emit('state');
  }
  publicCoreStopped(unexpected = false): void {
    this.registered = '';
    // A failed routing startup is reported by the awaiting connect operation.
    // Explicit public-core stops cancel the VPN intent in handleCoreStop first.
    if (this.state.state === 'starting' && this.state.preparingRouting) return;
    if (unexpected) {
      if (['idle', 'failed'].includes(this.state.state)) return;
      const stopped = this.disconnect(true), generation = this.state.generation;
      stopped.then(() => {
        if (this.state.generation !== generation) return;
        this.desired = undefined;
        if (this.state.profileId) this.diagnostics.write(this.state.profileId, {
          event: 'connection-error', generation, stage: 'routing', code: 'PUBLIC_CORE_CHANGED', keepGuard: true,
        });
        this.change({ state: 'failed', error: 'PUBLIC_CORE_CHANGED' });
      }).catch(() => {});
      return;
    }
    this.disconnect().catch(() => {});
  }
  async connect(id: string, password: string, permitted: () => boolean = () => true,
    prepareShared?: () => Promise<VpnRuntime>): Promise<void> {
    if (id !== this.scopeId) throw new Error('VPN_PROFILE_MISMATCH');
    const revision = this.intentRevision;
    return this.connectInternal(id, password, false, () => revision === this.intentRevision && permitted(), prepareShared);
  }
  private async connectInternal(
    id: string,
    password: string,
    retry: boolean,
    permitted: () => boolean = () => true,
    prepareShared?: () => Promise<VpnRuntime>,
  ): Promise<void> {
    return this.exclusive(async () => {
      if (this.disposing || !permitted()) return;
      if (typeof password !== 'string' || password.length > 4096)
        throw new Error('密码格式不正确');
      if (!['idle', 'failed', 'reconnect_wait'].includes(this.state.state))
        throw new Error('已有公司连接正在进行');
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      if (!retry) {
        this.retries = 0;
        this.desired = undefined;
        this.sessionWasReady = false;
      }
      let p = this.profiles.get(id);
      let needsRouting = !this.publicCore.running() || signature(this.policy.runtime()) !== this.registered;
      this.clearConnectionTimeout();
      const generation = this.state.generation + 1;
      this.diagnostics.begin(p, generation, this.retries);
      this.change({
        state: 'starting',
        profileId: id,
        generation,
        error: undefined,
        errorDetail: undefined,
        challenge: undefined,
        resources: undefined,
        preparingRouting: needsRouting,
      });
      const isCurrent = () => this.state.generation === generation && this.state.state === 'starting' && permitted();
      let stage = 'credentials';
      try {
        const key = credentialKey(p, 'password');
        let savedPassword: string | undefined;
        if (!password && p.rememberPassword && this.vault.available()) {
          try { savedPassword = this.vault.get(key); } catch { /* Re-enter the password for this connection. */ }
        }
        const secret = password || savedPassword || '';
        if (!secret && p.authMethod !== 'auth/smsCheckCode') throw new Error('请输入密码');
        stage = 'runtime';
        this.diagnostics.write(id, { event: 'runtime-start', generation });
        // Include failures before the native process starts in the same
        // attempt, so the dashboard and the log agree on what failed.
        if (prepareShared) {
          await prepareShared();
          if (!isCurrent()) return;
        }
        this.policy.begin(p.id, this.profiles.list());
        await this.prepareRuntime(true);
        if (!isCurrent()) return;
        needsRouting = !this.publicCore.running() || signature(this.policy.runtime()) !== this.registered;
        this.diagnostics.write(id, { event: 'runtime-ready', generation });
        stage = 'routing';
        this.diagnostics.write(id, { event: 'routing-prepare', generation, rebuild: needsRouting, tun: !!this.publicCore.settings().tunEnabled });
        this.change({ preparingRouting: needsRouting });
        if (needsRouting) {
          const applied = await this.publicCore.applyRouting?.(isCurrent);
          if (!isCurrent()) return;
          if (!applied || !this.publicCore.running() || signature(this.policy.runtime()) !== this.registered)
            throw new Error('ROUTING_PREPARE_FAILED');
          p = this.profiles.get(id); // A new endpoint may have been reassigned during preparation.
        }
        this.change({ preparingRouting: false });
        await this.prepareRuntime();
        if (!isCurrent()) return;
        this.diagnostics.write(id, { event: 'routing-ready', generation });
        stage = 'interface';
        if (this.publicCore.settings().tunEnabled && !p.bindInterface)
          p.bindInterface = await physicalInterface();
        if (!isCurrent()) return;
        if (!this.publicCore.running()) throw new Error('PUBLIC_CORE_CHANGED');
        this.diagnostics.write(id, { event: 'interface-selected', generation, mode: p.bindInterface ? 'bound' : 'system', interface: p.bindInterface });
        stage = 'gateway';
        this.diagnostics.write(id, { event: 'gateway-trust', generation, mode: p.tls.trustMode || 'auto' });
        p = await this.trustedProfile(p, generation);
        if (!isCurrent()) return;
        this.diagnostics.write(id, { event: 'gateway-ready', generation });
        stage = 'auth';
        this.diagnostics.input(id, 'password', secret);
        this.desired = { id, password: secret };
        if (p.rememberPassword && password) {
          try { this.vault.set(key, password); }
          catch { console.warn('密码仅用于本次连接，暂时无法记住密码'); }
        }
        let session: string | undefined;
        if (p.rememberSession && this.vault.available()) {
          try { session = this.vault.get(credentialKey(p, 'session')); } catch { /* Fresh authentication remains available. */ }
        }
        const tunnelTrustDir = p.protocol === 'atrust' && p.tls.trustMode === 'auto' &&
          !p.tls.tunnelPinSha256 && !p.tls.caPem
          ? path.join(this.profiles.dir, 'vpn-tunnel-trust', createHash('sha256').update(JSON.stringify([
            p.id, p.gateway.host, p.gateway.port, p.tls.serverName || '',
          ])).digest('hex'))
          : undefined;
        this.diagnostics.write(id, { event: 'auth-start', generation, timeoutMs: 45000 });
        this.core.send('connect', {
          profile: { ...p, tls: { ...p.tls, tunnelTrustDir } },
          password: secret,
          session,
          generation,
          profileId: id,
        });
        this.change({ state: 'authenticating' });
        this.armTimeout(45000, generation);
      } catch (e) {
        if (!isCurrent()) return;
        const message = e instanceof Error ? e.message : String(e);
        const reply = e instanceof VpnRequestError ? e : undefined;
        this.fail(reply?.code || message, {stage, ...reply?.fields, message});
        throw e;
      }
    });
  }
  async disconnect(preserveIntent = false): Promise<void> {
    this.intentRevision++;
    this.clearConnectionTimeout();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (!preserveIntent) {
      this.desired = undefined;
      this.retries = 0;
      this.sessionWasReady = false;
    }
    const generation = this.state.generation + 1;
    const id = this.state.state !== 'idle' && this.state.profileId;
    const before = this.state.generation;
    if (id) this.diagnostics.write(id, {event: 'disconnect', generation: before, state: this.state.state, keepGuard: preserveIntent});
    try {
      this.policy.deactivate(this.profiles.list(), preserveIntent, this.scopeId);
      if (id) this.diagnostics.write(id, {event: 'policy-removed', generation: before, keepGuard: preserveIntent});
    } catch (error) {
      if (id) this.diagnostics.write(id, {event: 'policy-error', generation: before, code: 'POLICY_APPLY_FAILED',
        message: error instanceof Error ? error.message : String(error)});
      throw error;
    } finally {
      this.change({
      state: 'idle',
      generation,
      challenge: undefined,
      error: undefined,
      errorDetail: undefined,
      preparingRouting: false,
      });
      this.notifyDisconnect(generation);
    }
  }
  private discovery?: { id: string; generation: number };
  async discover(id: string): Promise<VpnAuthMethod[]> {
    return this.exclusive(async () => {
      if (!['idle', 'failed'].includes(this.state.state))
        throw new Error('请先断开VPN 接入 再获取认证方式');
      let p = this.profiles.get(id);
      if (p.protocol !== 'atrust')
        throw new Error('仅 aTrust 需要发现认证方式');
      const generation = this.state.generation;
      const finishLookup = this.diagnostics.begin(p, generation, 0, true);
      let stage = 'interface';
      try {
        if (this.publicCore.settings().tunEnabled && !p.bindInterface)
          p.bindInterface = await physicalInterface();
        stage = 'gateway';
        p = await this.trustedProfile(p, generation);
        stage = 'discoverAuth';
        this.discovery = {id, generation};
        const e = await this.core.request('discoverAuth', {profile: p, generation}, 35000);
        if (!Array.isArray(e.data) || e.data.length > 128)
          throw new Error('认证方式响应不正确');
        const methods: VpnAuthMethod[] = e.data.map((x: any) => ({
          authType: String(x.authType).slice(0, 100),
          authName: String(x.authName).slice(0, 100),
          loginDomain: String(x.loginDomain).slice(0, 100),
          supported: x.supported === true,
        }));
        stage = 'save';
        const latest = this.profiles.get(id);
        const selected = methods.find(m => m.loginDomain === latest.loginDomain && m.authType === latest.authMethod);
        this.profiles.save({ ...latest, authChoices: methods, authName: selected?.authName || '' });
        this.diagnostics.write(id, {event: 'discovery-ready', generation, records: methods.length});
        return methods;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const reply = error instanceof VpnRequestError ? error : undefined;
        this.diagnostics.write(id, {event:'discovery-error', generation, stage, ...reply?.fields, message, code:reply?.code});
        throw error;
      } finally {
        this.discovery = undefined;
        finishLookup();
        this.emit('state');
      }
    });
  }
  async certificate(id: string): Promise<VpnCertificate> {
    return this.exclusive(async () => {
      if (!['idle', 'failed'].includes(this.state.state))
        throw new Error('请先断开VPN 接入');
      return this.inspectCertificate(this.profiles.get(id));
    });
  }
  private async trustedProfile(
    profile: VpnProfile,
    generation: number,
  ): Promise<VpnProfile> {
    if (profile.tls.trustMode === 'strict') return profile;
    const certificate = await this.inspectCertificate(profile);
    if (this.state.generation !== generation) throw new Error('AUTH_CANCELLED');
    let tls;
    try {
      tls = gatewayTrust(profile.tls, certificate);
    } catch (error) {
      // The local pin comparison has no X.509 cause. Do not attribute an
      // unrelated trust-chain warning to a changed fingerprint.
      if (!(error instanceof Error) || error.message === 'TLS_CERT_CHANGED' || !certificate.verificationError) throw error;
      throw new VpnRequestError(error.message, {stage:'certificate',message:certificate.verificationError});
    }
    if (JSON.stringify(tls) !== JSON.stringify(profile.tls)) {
      const saved = this.profiles.save({
        ...this.profiles.get(profile.id),
        tls,
      });
      this.emit('state');
      return { ...saved, bindInterface: profile.bindInterface };
    }
    return profile;
  }
  private async inspectCertificate(p: VpnProfile): Promise<VpnCertificate> {
    if (this.publicCore.settings().tunEnabled && !p.bindInterface)
      p.bindInterface = await physicalInterface();
    const e = await this.core.request(
        'serverCertificate',
        { profile: p },
        15000,
      ),
      d = e.data;
    if (
      !d ||
      typeof d.fingerprint !== 'string' ||
      !/^[a-fA-F0-9]{64}$/.test(d.fingerprint)
    )
      throw new Error('证书信息不正确');
    return {
      fingerprint: d.fingerprint,
      subject: String(d.subject).slice(0, 500),
      issuer: String(d.issuer).slice(0, 500),
      validTo: String(d.validTo).slice(0, 100),
      chainTrusted: d.chainTrusted === true,
      verificationError: typeof d.verificationError === 'string' ? d.verificationError : undefined,
      validFrom:
        typeof d.validFrom === 'string' ? d.validFrom.slice(0, 100) : undefined,
      dnsNames: Array.isArray(d.dnsNames)
        ? d.dnsNames
            .filter((v: unknown) => typeof v === 'string')
            .slice(0, 128)
            .map((v: string) => v.slice(0, 253))
        : [],
      ipAddresses: Array.isArray(d.ipAddresses)
        ? d.ipAddresses
            .filter((v: unknown) => typeof v === 'string')
            .slice(0, 128)
            .map((v: string) => v.slice(0, 64))
        : [],
      trustIssues: Array.isArray(d.trustIssues)
        ? d.trustIssues.filter((v: unknown) =>
            [
              'UNTRUSTED_AUTHORITY',
              'NAME_MISMATCH',
              'EXPIRED',
              'NOT_YET_VALID',
              'INVALID_CA',
              'CHAIN_INVALID',
            ].includes(String(v)),
          )
        : [],
    };
  }
  respond(id: string, generation: number, value: string): void {
    const challenge = this.state.challenge;
    if (
      !challenge ||
      this.state.state !== 'waiting_user' ||
      challenge.id !== id ||
      challenge.profileId !== this.state.profileId ||
      challenge.generation !== generation ||
      generation !== this.state.generation ||
      Date.now() >= challenge.expiresAt ||
      typeof value !== 'string' ||
      !value ||
      value.length > 65536
    )
      throw new Error('AUTH_CHALLENGE_EXPIRED');
    if (value === SWITCH_TO_SMS && challenge.kind !== 'otp-or-sms')
      throw new Error('本轮认证未提供切换短信的选项');
    if (this.state.profileId && challenge.kind !== 'confirm-sms' && value !== SWITCH_TO_SMS)
      this.diagnostics.input(this.state.profileId, 'verification-code', value);
    this.diagnostics.write(challenge.profileId, {event: 'auth-response', generation, kind: challenge.kind,
      switchToSms: value === SWITCH_TO_SMS, remainingMs: Math.max(0, challenge.expiresAt - Date.now())});
    this.core.send('respond', { challengeId: id, generation, value });
    this.change({ state: 'authenticating', challenge: undefined });
    this.armTimeout(45000, generation);
  }
  private clearConnectionTimeout(): void {
    this.timeoutRevision++;
    if (this.connectionTimeout) clearTimeout(this.connectionTimeout);
    this.connectionTimeout = undefined;
  }
  private armTimeout(ms: number, generation: number, code = 'AUTH_TIMEOUT'): void {
    this.clearConnectionTimeout();
    const revision = this.timeoutRevision;
    this.connectionTimeout = setTimeout(() => {
      if (this.state.generation === generation && this.timeoutRevision === revision) {
        if (this.state.profileId) this.diagnostics.write(this.state.profileId, {
          event: 'timeout', generation, code, timeoutMs: ms, state: this.state.state });
        this.fail(code);
      }
    }, ms);
  }
  private fail(error: string, errorDetail?: VpnState['errorDetail']): void {
    this.clearConnectionTimeout();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    const generation = this.state.generation + 1;
    const keepGuard = this.sessionWasReady || (!!this.desired && ['CORE_EXITED', 'VPN_TRANSPORT_DOWN', 'GATEWAY_UNREACHABLE'].includes(error));
    try { this.policy.deactivate(this.profiles.list(), keepGuard, this.scopeId); }
    catch (cause) {
      if (this.state.profileId) this.diagnostics.write(this.state.profileId, { event:'policy-error',
        generation:this.state.generation, code:'POLICY_APPLY_FAILED', message:cause instanceof Error ? cause.message : String(cause) });
    }
    // Keep the provider's exact text in the local session. Persistence and
    // network-facing APIs apply their own policies at their boundaries.
    if (this.state.profileId) this.diagnostics.write(this.state.profileId, { event: 'connection-error', generation: this.state.generation, state: this.state.state, keepGuard, code: error, ...errorDetail });
    this.change({ state: 'failed', generation, error, errorDetail, challenge: undefined, preparingRouting: false });
    this.notifyDisconnect(generation);
    if (
      this.desired &&
      !this.disposing &&
      ['CORE_EXITED', 'VPN_TRANSPORT_DOWN', 'GATEWAY_UNREACHABLE'].includes(
        error,
      ) &&
      this.retries < this.retryDelays.length &&
      this.publicCore.running()
    ) {
      const intent = this.desired,
        delay = this.retryDelays[this.retries++];
      this.diagnostics.write(intent.id, { event: 'retry-planned', generation, retry: this.retries, delayMs: delay });
      this.change({ state: 'reconnect_wait' });
      this.reconnectTimer = setTimeout(() => {
        if (this.desired === intent && this.state.generation === generation)
          this.connectInternal(intent.id, intent.password, true, () => this.desired === intent).catch(() => {
            if (
              this.desired?.id === intent.id &&
              ['idle', 'reconnect_wait'].includes(this.state.state)
            )
              this.fail('CORE_EXITED');
          });
      }, delay);
    } else this.desired = undefined;
  }
  private notifyDisconnect(generation: number): void {
    // Local revocation must finish even after the child pipe has closed.
    try { if (this.core.isRunning()) this.core.send('disconnect', { generation }); } catch { /* Child exit/EOF also closes its owned resources. */ }
  }
  private async event(e: VpnCoreEvent): Promise<void> {
    if (!this.disposing && e.type === 'diagnostic' && this.discovery && this.discovery.id === e.profileId && this.discovery.generation === e.generation) {
      this.diagnostics.trace(e.profileId, e.data, e.generation);
      return;
    }
    if (
      e.generation !== this.state.generation ||
      e.profileId !== this.state.profileId
    )
      return;
    if (this.disposing || ['idle', 'failed', 'reconnect_wait', 'stopping'].includes(this.state.state)) return;
    if (e.type === 'diagnostic') {
      if (e.data && typeof e.data === 'object') this.diagnostics.trace(e.profileId!, e.data, e.generation);
    } else if (e.type === 'atrustHealth') {
      if (this.profiles.get(e.profileId!).protocol !== 'atrust') return;
      const atrustHealth = readHealth(e.data);
      if (atrustHealth) this.change({ atrustHealth });
    } else if (e.type === 'authenticated') {
      this.diagnostics.write(e.profileId!, {event: 'auth-accepted', generation: e.generation});
    } else if (e.type === 'resourceReport') {
      if (e.data && typeof e.data === 'object') this.diagnostics.resourceReport(e.profileId!, e.generation, e.data);
    } else if (e.type === 'privateRouteObserved') {
      if (!['connected', 'applying_policy'].includes(this.state.state)) return;
      try {
        if (this.policy.learn(e.profileId!, e.data, this.profiles.list())) {
          this.diagnostics.write(e.profileId!, { event: 'private-route-observed', generation: e.generation, port: e.data.port, outlet: e.data.outlet });
          this.change({});
        }
      } catch (error) {
        this.diagnostics.write(e.profileId!, { event: 'private-route-cache-error', message: error instanceof Error ? error.message : String(error) });
      }
    } else if (e.type === 'challenge') {
      const d = e.data;
      if (!['starting', 'authenticating', 'waiting_user'].includes(this.state.state)) return;
      if (
        !d ||
        typeof d.id !== 'string' ||
        !['otp', 'otp-or-sms', 'sms', 'image', 'structured', 'confirm-sms'].includes(
          d.kind,
        ) ||
        typeof d.expiresAt !== 'number' ||
        !Number.isFinite(d.expiresAt) ||
        d.expiresAt > Date.now() + 125000 ||
        typeof d.title !== 'string' ||
        (d.imageBase64 && d.imageBase64.length > 1500000)
      )
        throw new Error('Invalid challenge');
      // Replayed/expired prompts never replace the current round or extend its deadline.
      if (d.expiresAt <= Date.now() || this.state.challenge?.id === d.id) return;
      this.diagnostics.write(e.profileId!, {event: 'auth-challenge', generation: e.generation, kind: d.kind,
        remainingMs: Math.max(0, d.expiresAt - Date.now())});
      this.change({
        state: 'waiting_user',
        challenge: {
          id: d.id,
          kind: d.kind,
          title: d.title,
          expiresAt: d.expiresAt,
          imageBase64:
            typeof d.imageBase64 === 'string' ? d.imageBase64 : undefined,
          mime: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(
            d.mime,
          )
            ? d.mime
            : 'image/jpeg',
          profileId: e.profileId!,
          generation: e.generation,
        },
      });
      this.armTimeout(Math.max(1, d.expiresAt - Date.now()), e.generation, 'AUTH_CHALLENGE_EXPIRED');
    } else if (e.type === 'resources') {
      const revision = this.policy.update(
        e.profileId!,
        e.data,
        this.profiles.list(),
      );
      this.change({
        state: 'applying_policy',
        resources: this.policy.getResources(e.profileId!),
        revision,
      });
      const resources = this.state.resources;
      this.diagnostics.write(e.profileId!, {event: 'resources', generation: e.generation,
        resourceRules: resources?.targets.length ?? 0,
        ipRules: resources?.targets.reduce((n,r) => n + r.cidrs.length, 0) ?? 0,
        domainRules: resources?.targets.reduce((n,r) => n + r.domains.length, 0) ?? 0,
        dnsServers: resources?.dnsServers.length ?? 0, hosts: Object.keys(resources?.hosts ?? {}).length });
    } else if (e.type === 'tunnelReady') {
      if (!['authenticating', 'applying_policy'].includes(this.state.state)) return;
      this.sessionWasReady = true;
      this.change({ state: 'applying_policy' });
      const generation = e.generation,
        nonce = randomBytes(16).toString('hex');
      const profile = this.profiles.get(e.profileId!);
      this.diagnostics.write(profile.id, {event: 'tunnel-ready', generation, timeoutMs: 18000});
      this.core.send('setProbe', { generation, value: nonce });
      this.policy.setProbe(profile.id, nonce, this.profiles.list());
      await this.verifyPolicy(
        `${nonce}.${profile.id}.bluewing.invalid`,
        nonce,
        generation,
      );
      if (this.state.generation !== generation) return;
      this.clearConnectionTimeout();
      this.change({ state: 'connected', challenge: undefined });
      this.diagnostics.write(profile.id, { event: 'connection-ready', generation, resourceRules: this.state.resources?.targets.length ?? 0 });
      this.retries = 0;
    } else if (e.type === 'sessionUpdated') {
      const p = this.profiles.get(e.profileId!);
      if (
        p.rememberSession &&
        typeof e.data === 'string' &&
        e.data.length < 1024 * 1024
      ) {
        try { this.vault.set(credentialKey(p, 'session'), e.data); }
        catch { console.warn('本次连接有效，暂时无法保存登录会话'); }
      }
    } else if (e.type === 'error') {
      if (e.code === 'ATRUST_SESSION_EXPIRED') {
        const p = this.profiles.get(e.profileId!);
        if (p.protocol !== 'atrust') return;
        const key = credentialKey(p, 'session');
        try { if (this.vault.has(key)) this.vault.remove(key); }
        catch { console.warn('未能清除过期的 aTrust 会话'); }
      }
      const d = e.data;
      const detail = d && (typeof d.message === 'string' || typeof d.serverCode === 'string')
        ? {stage:'', ...failureFields(d), message:typeof d.message === 'string' ? d.message : ''} : undefined;
      this.fail(e.code || 'VPN_TRANSPORT_DOWN', detail);
    }
  }
  async reprobe(id: string, generation: number): Promise<boolean> {
    const current = () => !this.disposing && this.state.state === 'connected' &&
      this.state.profileId === id && this.state.generation === generation && !!this.state.atrustHealth;
    if (!current() || this.profiles.get(id).protocol !== 'atrust' || !this.core.isRunning()) return false;
    const result = await this.core.request('reprobe', { profileId: id, generation }, 3000);
    return current() && result.type === 'probeResult' && result.generation === generation &&
      result.profileId === id && result.data === true;
  }
  diagnosticFile(id: string): string {
    const info = this.diagnostics.info(this.profiles.get(id));
    if (!info.exists) throw new Error('尚无诊断日志，请先尝试连接');
    return info.path;
  }
  clearDiagnostics(id: string): void {
    this.profiles.get(id);
    this.diagnostics.clear(id);
    this.emit('state');
  }
  async clearDiscoveredTargets(id: string): Promise<void> {
    return this.exclusive(() => {
      if (!['idle', 'failed'].includes(this.state.state)) throw new Error('请先断开 VPN 再清空自动识别记录');
      this.policy.clearDiscovered(this.profiles.get(id), this.profiles.list());
      this.change({});
    });
  }
  private async verifyPolicy(
    host: string,
    nonce: string,
    generation: number,
  ): Promise<void> {
    const deadline = Date.now() + 18000;
    for (let i = 0; i < 180 && Date.now() < deadline; i++) {
      if (this.state.generation !== generation)
        throw new Error('AUTH_CANCELLED');
      if (!this.publicCore.running()) {
        // Adding another endpoint may rebuild the shared routing core while
        // this session finishes MFA. Explicit stops change our generation;
        // a controlled rebuild must not cancel this company's login.
        await new Promise(r => setTimeout(r, 100));
        continue;
      }
      const requestPid = this.publicCore.pid();
      const settings = this.publicCore.settings();
      const result = await new Promise<string>((resolve) => {
        const headers: Record<string, string> = { Host: host };
        if (settings.inboundAuth)
          headers['Proxy-Authorization'] =
            'Basic ' +
            Buffer.from(
              `${settings.inboundUser}:${settings.inboundPass}`,
            ).toString('base64');
        const req = http.get(
          {
            host: '127.0.0.1',
            port: settings.mixedPort,
            path: `http://${host}:1/`,
            headers,
            agent: false,
          },
          (res) => {
            let body = '';
            res.on('data', (b) => {
              body += b;
              if (body.length > 256) res.destroy();
            });
            res.on('end', () => resolve(body));
            res.on('error', () => resolve(''));
          },
        );
        req.setTimeout(500, () => req.destroy());
        req.on('error', () => resolve(''));
      });
      if (this.state.generation !== generation) throw new Error('AUTH_CANCELLED');
      if (result === nonce && this.publicCore.running() && this.publicCore.pid() === requestPid) {
        if (this.state.profileId) this.diagnostics.write(this.state.profileId, {event: 'probe-success', generation, tries: i+1});
        return;
      }
      if (this.state.profileId && [0, 4, 14, 29, 59].includes(i))
        this.diagnostics.write(this.state.profileId, {event: 'probe-retry', generation, tries: i+1});
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('POLICY_APPLY_FAILED');
  }
  async dispose(): Promise<void> {
    this.disposing = true;
    await this.disconnect();
    await this.core.stop();
  }
}
