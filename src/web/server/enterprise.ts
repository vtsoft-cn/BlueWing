import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import { isIPv4 } from 'node:net';
import path from 'node:path';
import { CorporateVpnManager } from '../../main/vpn/CorporateVpnManager';
import { CorporatePolicy } from '../../main/vpn/CorporatePolicy';
import { CredentialVault } from '../../main/vpn/CredentialVault';
import { ProfileRepository, validateProfile } from '../../main/vpn/ProfileRepository';
import { VpnCoreProcess } from '../../main/vpn/VpnCoreProcess';
import type { PublicCore } from '../../main/vpn/CorporateVpnSession';
import type { VpnProfile, VpnRuntime } from '../../types/corporateVpn';
import { sitePattern } from '../../utils/sitePatterns';
import type { Company, CompanyProfile, VpnCommand, Event } from '../contract';
import { RequestError } from './storage';

function check(ok: unknown, reason = '企业接入参数不正确。'): asserts ok {
  if (!ok) throw new RequestError(reason);
}

function caBundle(input?: string) {
  if (!input) return;
  check(typeof input === 'string' && input.length <= 64 * 1024, '请提供 PEM 格式的公司 CA 证书。');
  const pem = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----/g;
  const certificates = input.match(pem);
  check(certificates && !input.replace(pem, '').trim(), '请只填写公开的 CA 证书，不能包含私钥。');
  try { return certificates.map(value => new X509Certificate(value).toString()).join('\n'); }
  catch { throw new RequestError('CA 证书无法解析，请确认 PEM 内容完整。'); }
}

function parseProfile(input: CompanyProfile, prior?: VpnProfile) {
  const { protocol, authMethod, username, tls, targets, gateway } = input;
  check(typeof username === 'string' && username.trim(), '请填写登录账号或手机号。');
  check(authMethod === 'auth/psw' || (protocol === 'atrust' && authMethod === 'auth/smsCheckCode') ||
    (protocol === 'softether' && authMethod === 'softether/radius'), '此协议不支持该认证方式。');
  check(Array.isArray(targets) && targets.length <= 256, '最多可添加 256 条公司资源。');
  check(tls && typeof tls === 'object' && !Array.isArray(tls));
  for (const pin of [tls.pinSha256, tls.tunnelPinSha256])
    check(!pin || (typeof pin === 'string' && /^[0-9a-fA-F]{64}$/.test(pin)), '证书指纹应为 64 位十六进制 SHA-256。');
  const caPem = caBundle(tls.caPem);
  const resources = [...new Set(targets)].map((target, index) => {
    try {
      if (typeof target !== 'string' || target.length > 300 || /[?#]/.test(target)) throw Error();
      const site = sitePattern(target);
      const ip = site.kind === 'ip' || site.kind === 'network';
      if (/\/0$/.test(site.value)) throw Error();
      return ip ? { cidrs:[site.value], domains:[] } : { domains:[site.value], cidrs:[] };
    } catch { throw new RequestError('第 ' + (index+1) + ' 条资源无效，请填写公司域名、IP 或非默认网段。'); }
  });
  // Never forward arbitrary browser fields to the controller. In particular,
  // local bind addresses, credential storage and diagnostic collection are fixed here.
  try {
    const p = validateProfile({
      id: prior?.id, name: input.name, protocol, gateway, username,
      loginDomain: protocol === 'easyconnect' ? '' : input.loginDomain, authMethod,
      targets: resources, routingPriority: input.routingPriority, trafficMode:'split',
      autoDiscoverPrivate:false, diagnosticMode:'off', rememberPassword:false, rememberSession:false,
      tls:{ trustMode:'strict', caPem, pinSha256:tls.pinSha256, serverName:tls.serverName,
        tunnelPinSha256:protocol === 'atrust' ? tls.tunnelPinSha256 : undefined },
    });
    // A gateway on a local port forward lives on loopback, not on the
    // default physical uplink selected by the native tunnel dialer.
    const host = p.gateway.host;
    if ((isIPv4(host) && host.startsWith('127.')) || host === '::1' || host === 'localhost') p.bindInterface = 'lo';
    if (prior?.protocol === 'atrust' && protocol === 'atrust' && p.gateway.host === prior.gateway.host &&
        p.gateway.port === prior.gateway.port && p.tls.serverName === prior.tls.serverName) {
      p.authChoices = prior.authChoices;
      p.authName = p.authChoices?.find(m => m.authType === authMethod && m.loginDomain === p.loginDomain)?.authName;
    }
    return p;
  } catch (err) {
    // Validation messages are static. Do not expose exception text from native or filesystem operations.
    const reason = err instanceof Error && /[\u4e00-\u9fa5]/.test(err.message) ? err.message : '请检查 VPN 配置。';
    throw new RequestError(reason);
  }
}

function publicProfile(p: VpnProfile): CompanyProfile {
  const { name, id, gateway, protocol, username, loginDomain } = p;
  const { caPem, serverName, pinSha256, tunnelPinSha256 } = p.tls;
  const authMethod = p.authMethod === 'auth/smsCheckCode' || p.authMethod === 'softether/radius' ? p.authMethod : 'auth/psw';
  return { id, name, protocol, gateway, username, loginDomain, authMethod, routingPriority:p.routingPriority ?? 100,
    tls:{ caPem, serverName, pinSha256, tunnelPinSha256 }, targets:p.targets.flatMap(row => [...row.domains, ...row.cidrs]) };
}

const errors: Record<string,string> = {
  AUTH_CHALLENGE_EXPIRED:'这轮验证已失效，请刷新接入状态。',
  AUTH_METHOD_UNSUPPORTED:'网关不支持该登录方式，请重新选择。',
  CORE_INTEGRITY_FAILED:'企业 VPN 组件校验失败，请重新解压完整的 Linux 网页包。',
  CORE_MISSING:'未找到企业 VPN 组件，请重新解压完整的 Linux 网页包。',
  CORE_REQUEST_TIMEOUT:'网关响应超时，请检查地址和网络。',
  LOCAL_PORT_IN_USE:'本机接入端口被占用，请稍后重试。',
  ROUTING_PREPARE_FAILED:'无法应用企业分流，请检查代理端口和运行日志。',
  TLS_UNTRUSTED:'网关证书不受信任，请核对公司 CA 或证书指纹。',
};

// The browser authenticates to BlueWing, the native process authenticates to
// the company. Neither a website session nor a browser password is a VPN secret.
export class Enterprise {
  readonly manager: CorporateVpnManager;
  private owners = new Map<string,symbol>();

  constructor(dir: string, core: PublicCore, log: (message:string, level:Event['level'])=>void) {
    const folder = path.join(dir, 'enterprise');
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    const st = fs.lstatSync(folder);
    if (!st.isDirectory() || st.uid !== process.getuid?.() || (st.mode & 0o077))
      throw Error('企业接入目录必须由当前用户所有，权限应为 700。');
    const locked = ():never => { throw Error('CREDENTIAL_STORE_LOCKED'); };
    const vault = new CredentialVault(folder,{isEncryptionAvailable:()=>false, encryptString:locked, decryptString:locked});
    this.manager = new CorporateVpnManager(new ProfileRepository(folder), new CorporatePolicy(folder),
      vault, new VpnCoreProcess(path.resolve('bin/bluewing-vpn-core')), {...core, companyResourcesOnly:true});
    this.manager.diagnostics.onStep = (level, message) => log(message, level === 'debug' ? 'info' : level);
  }

  runtime(): VpnRuntime {
    return { ...this.manager.policy.runtime(), companyResourcesOnly:true };
  }

  active() {
    return Object.values(this.manager.snapshot().states).some(s => s.state !== 'idle' && s.state !== 'failed');
  }

  resources(id: string, generation: number) {
    const s = this.manager.snapshot().states[id];
    if (!s || s.state !== 'connected' || s.generation !== generation || !s.resources)
      throw new RequestError('接入已变化，请重新连接后再查看资源。',409);
    return s.resources;
  }

  snapshot(owner: symbol): Company[] {
    const { profiles, states } = this.manager.snapshot();
    return profiles.map(p => {
      const { state, generation, atrustHealth, trafficProtected, error, resources, challenge } = states[p.id];
      return {profile:publicProfile(p), methods:p.authChoices || [],
        status:{ state, generation, atrustHealth, trafficProtected,
          error:error && (/^[A-Z][A-Z_0-9]{1,64}$/.test(error) ? error : 'VPN_CONNECTION_FAILED'),
          challenge:state === 'waiting_user' && this.owners.get(p.id) === owner ? challenge : undefined },
        resources:{ rules:resources?.targets.length ?? 0, hosts:Object.keys(resources?.hosts || {}).length,
          dns:resources?.dnsServers.length ?? 0 }};
    });
  }

  async execute(command: VpnCommand, owner:symbol, ports:number[]) {
    const controller = this.manager;
    const id = command.op === 'vpn.save' ? command.profile?.id : command.id;
    check(typeof id === 'string');
    const {profiles, states} = controller.snapshot();
    const prior = profiles.find(p => p.id === id);
    check(prior || (!id && command.op === 'vpn.save'), '接入配置不存在，请刷新。');
    const state = prior && states[id];
    const idle = !state || state.state === 'idle' || state.state === 'failed';
    const requireIdle = () => check(idle,'请先断开这条企业接入。');
    if ('generation' in command) check(state?.generation === command.generation, '接入状态已变化，请刷新。');
    try {
      switch (command.op) {
        case 'vpn.save': {
          requireIdle();
          check(prior || profiles.length < 32, '最多保存 32 条企业接入。');
          await controller.save(parseProfile(command.profile, prior));
          return;
        }
        case 'vpn.remove':
          requireIdle();
          await controller.remove(id);
          this.owners.delete(id);
          return;
        case 'vpn.discover':
          requireIdle();
          check(prior?.protocol === 'atrust','仅 aTrust 支持获取认证入口。');
          await controller.discover(id);
          return;
        case 'vpn.connect': {
          requireIdle();
          check(prior && typeof command.password === 'string' && command.password.length <= 4096 &&
            (command.password || prior.authMethod === 'auth/smsCheckCode'), '请输入企业 VPN 密码。');
          // The standalone VPN may reserve its endpoints before mixed-in exists.
          let p = prior;
          while (ports.includes(p.socksPort) || ports.includes(p.dnsPort)) {
            controller.profiles.reassignPorts(id);
            p = controller.profiles.get(id);
          }
          this.owners.set(id,owner);
          await controller.connect(id, command.password);
          return;
        }
        case 'vpn.disconnect':
          check(state && command.generation === state.generation);
          await controller.disconnect(id);
          this.owners.delete(id);
          return;
        case 'vpn.respond':
          check(this.owners.get(id) === owner && state?.state === 'waiting_user' &&
            typeof command.challengeId === 'string' && Number.isSafeInteger(command.generation),
          '请在发起这次连接的页面完成验证。');
          controller.respond(command.challengeId, command.generation, command.value, id);
          return;
        case 'vpn.reprobe':
          check(prior?.protocol === 'atrust' && await controller.reprobe(id, command.generation),
            '当前无法复测，请检查连接状态。');
          return;
        default: throw new RequestError('不支持的企业接入操作。');
      }
    } catch (error) {
      if (error instanceof RequestError) throw error;
      const code = error instanceof Error ? error.message.split('：')[0] : '';
      throw new RequestError(errors[code] || '企业接入操作失败，请检查网关配置和运行日志。',409);
    }
  }
}
