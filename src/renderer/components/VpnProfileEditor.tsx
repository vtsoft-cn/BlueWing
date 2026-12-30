import { linux } from '../platform';
import { useSelectionMotion } from '../hooks/motion';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  Fingerprint,
  Globe2,
  KeyRound,
  LoaderCircle,
  Network,
  RefreshCw,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  VpnAuthMethod,
  VpnCertificate,
  VpnProfile,
  VpnProtocol,
} from '../../types/corporateVpn';
import { vpnProviders } from '../vpn/providers';
import { vpnErrorText } from '../vpn/connection';
import { vpnTrafficModes } from '../../utils/vpnRouting';
import { vpnLoginEntry } from '../../utils/vpnLogin';
import { DEFAULT_VPN_PORT, vpnAlias, vpnProfileName } from '../../utils/vpnGateway';
import { useVpnAccount, useVpnGateway } from '../hooks/useVpnGateway';
import { VpnTargetsFields } from './VpnTargetsFields';
import { Button } from './ui';
import { Portal } from './Portal';
import { NativeSelect, Select } from './Select';
import { toast } from './Toast';
import { useModalExit } from '../hooks/useModalExit';
import { modalOverlayClass, modalPopClass, useBackdrop } from './ModalShell';

const lines = (value: string) =>
  value
    .split(/[\s,;，；]+/)
    .map((x) => x.trim())
    .filter(Boolean);
const companyDomains = (value: string) => lines(value).map(entry => {
  if (!/^https?:\/\//i.test(entry)) return entry;
  const url = new URL(entry);
  if (url.username || url.password) throw new Error('公司网址请勿包含账号或密码');
  return url.hostname;
});
export const newVpnProfile = (protocol: VpnProtocol = 'easyconnect'): VpnProfile => ({
  id: '',
  name: '',
  protocol,
  gateway: { host: '', port: DEFAULT_VPN_PORT },
  username: '',
  authMethod: 'auth/psw',
  loginDomain: protocol === 'softether' ? 'VPN' : '',
  trafficMode: 'split',
  autoDiscoverPrivate: true,
  diagnosticMode: protocol === 'softether' ? 'detail' : 'full',
  routingPriority: 100,
  customRouting: { domestic: 'direct', foreign: 'proxy', lan: 'direct' },
  rememberPassword: false,
  rememberSession: false,
  tls: {},
  targets: [],
  hosts: {},
  bindInterface: '',
  socksPort: 0,
  dnsPort: 0,
});
const tabs = [
  { id: 'connection', name: '连接设置', icon: KeyRound },
  { id: 'routing', name: '高级分流', icon: Network },
  { id: 'advanced', name: '高级选项', icon: Settings2 },
] as const;

export function VpnProfileEditor({
  profile,
  encryptionAvailable,
  onClose,
  onSaved,
  initialTab = 'connection',
  readOnly = false,
  passwordSaved = false,
  canConnect,
}: {
  profile: VpnProfile;
  encryptionAvailable: boolean;
  onClose: () => void;
  canConnect: boolean;
  onSaved: (profile: VpnProfile, options?: { keepOpen?: boolean; connectPassword?: string }) => Promise<void>;
  initialTab?: 'connection' | 'routing' | 'advanced';
  readOnly?: boolean;
  passwordSaved?: boolean;
}) {
  const [form, setForm] = useState(() => ({...structuredClone(profile), name: vpnAlias(profile)}));
  const server = useVpnGateway(profile.gateway, form.protocol);
  const sms = form.authMethod === 'auth/smsCheckCode';
  const account = useVpnAccount(form.username, sms);
  const [domains, setDomains] = useState(
    profile.targets.flatMap((t) => t.domains).join('\n'),
  );
  const [cidrs, setCidrs] = useState(
    profile.targets.flatMap((t) => t.cidrs).join('\n'),
  );
  const [hosts, setHosts] = useState(
    Object.entries(profile.hosts)
      .flatMap(([d, ips]) => ips.map((ip) => `${d} ${ip}`))
      .join('\n'),
  );
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>(initialTab);
  const tabStrip = useSelectionMotion(tab);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [partialSave, setPartialSave] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmation, setConfirmation] = useState<'discard'>();
  const root = useRef<HTMLDivElement>(null);
  const initial = useRef(JSON.stringify({ form, domains, cidrs, hosts, password: '' }));
  const dirty = JSON.stringify({ form, domains, cidrs, hosts, password }) !== initial.current ||
    (server.gateway ? server.gateway.host !== form.gateway.host || server.gateway.port !== form.gateway.port : !!server.address || !!form.gateway.host);
  const provider = vpnProviders[form.protocol];
  // aTrust may offer SMS or several different login domains. Let the gateway
  // identify the method before asking for credentials on a new connection.
  const discoverFirst = !profile.id && provider.authDiscovery;
  const directSetup = !profile.id && !provider.authDiscovery && canConnect && !sms;
  const connectOnSave = directSetup && !!password;
  const showPasswordField = !sms && !discoverFirst && (directSetup || form.rememberPassword || readOnly);
  const savedGateway =
    !!profile.id &&
    profile.protocol === form.protocol &&
    profile.gateway.host === server.gateway?.host &&
    profile.gateway.port === server.gateway.port;
  const methods = savedGateway ? form.authChoices || [] : [];
  const entry = vpnLoginEntry(methods, form);
  const hasSavedPassword = passwordSaved && savedGateway && form.rememberPassword &&
    profile.username === form.username && profile.authMethod === form.authMethod && profile.loginDomain === form.loginDomain;
  // 收场动画:无未保存修改直接动画关闭;有修改先就地确认(编辑器保持可见,不播动画)
  const { exiting, requestClose: animatedClose, exitRef } = useModalExit(onClose);
  const close = () => {
    if (busy) return;
    if (dirty && !readOnly) {
      setConfirmation('discard');
      return;
    }
    animatedClose();
  };
  const backdrop = useBackdrop(close);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    (Array.from(root.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select') || [])
      .find((input) => input.getClientRects().length && !input.matches(':disabled')) || root.current?.querySelector<HTMLButtonElement>('button'))
      ?.focus();
    return () => previous?.focus();
  }, []);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (confirmation) setConfirmation(undefined);
        else close();
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        root.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
        ) || [],
      ).filter((el) => el.getClientRects().length);
      const first = focusable[0],
        last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  });
  const run = async (operation: string, job: () => Promise<void>) => {
    setBusy(operation);
    setError('');
    setPartialSave(false);
    try {
      await job();
    } catch (e) {
      setError(vpnErrorText(e));
    } finally {
      setBusy('');
    }
  };
  const persist = async (connectNow: boolean) => {
    if (readOnly) throw new Error('连接期间配置只读，请先断开 VPN 再修改。');
    if (password && form.rememberPassword && !encryptionAvailable) throw new Error('系统加密不可用，无法保存密码。');
    const gateway = server.validate();
    const username = gateway && account.validate();
    if (!gateway || !username) {
      setTab('connection');
      return;
    }
    const fixed: Record<string, string[]> = {};
    for (const row of hosts
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean)) {
      const parts = row.split(/\s+/);
      if (parts.length !== 2) {
        setTab('routing');
        throw new Error('固定解析请按「域名 IP」填写，每行一条。');
      }
      (fixed[parts[0]] ??= []).push(parts[1]);
    }
    const unchanged =
      JSON.stringify(companyDomains(domains)) ===
        JSON.stringify(profile.targets.flatMap((t) => t.domains)) &&
      JSON.stringify(lines(cidrs)) ===
        JSON.stringify(profile.targets.flatMap((t) => t.cidrs));
    const result = await window.electronAPI.corporateVpn.save({
      ...form,
      name: vpnProfileName(form.name, gateway),
      username,
      rememberPassword: !sms && form.rememberPassword,
      loginDomain: form.protocol === 'softether' ? form.loginDomain.trim() || 'VPN' : form.loginDomain,
      gateway,
      hosts: fixed,
      targets: unchanged
        ? profile.targets
        : [
            ...(companyDomains(domains).length
              ? [
                  {
                    domains: [...new Set(companyDomains(domains))],
                    cidrs: [],
                    network: 'tcp' as const,
                  },
                ]
              : []),
            ...(lines(cidrs).length
              ? [
                  {
                    domains: [],
                    cidrs: [...new Set(lines(cidrs))],
                    network: 'tcp' as const,
                  },
                ]
              : []),
          ],
    });
    const savedForm = { ...result.profile, name: vpnAlias(result.profile) };
    setForm(savedForm);
    // The existing connection path handles a one-time secret. Only the
    // explicit save-only path needs to write a remembered password here.
    if (password && !sms && form.rememberPassword && !connectNow) {
      try {
        await window.electronAPI.corporateVpn.savePassword(result.profile.id, password, true);
        setPassword('');
        setShowPassword(false);
      } catch (error) {
        await onSaved(result.profile, { keepOpen: true });
        setPartialSave(true);
        throw error;
      }
    }
    initial.current = JSON.stringify({
      form: savedForm,
      domains,
      cidrs,
      hosts,
      password: '',
    });
    return result;
  };
  const save = async (connectNow = false) => {
    const result = await persist(connectNow);
    if (!result) return;
    setPassword('');
    setShowPassword(false);
    await onSaved(result.profile, connectNow ? { connectPassword: password } : undefined);
    if (connectNow) return;
    toast.success(
      result.requiresCoreRebuild
        ? '配置已保存，连接 VPN 时自动准备分流'
        : `已保存「${result.profile.name}」的接入配置`,
    );
  };
  return (
    <Portal>
      <div
        ref={exitRef}
        {...backdrop}
        className={`vpn-modal-backdrop no-drag ${modalOverlayClass(exiting)}`}
      >
        <div
          ref={root}
          className={`vpn-surface vpn-editor ${modalPopClass(exiting)}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="vpn-editor-title"
          data-vpn-editor
        >
          <header className="vpn-editor-header">
            <div className="vpn-heading-icon">
              <Network size={21} />
            </div>
            <div className="flex-1 min-w-0">
              <h2 id="vpn-editor-title">
                {readOnly ? '查看接入' : profile.id ? '编辑接入' : '新增 VPN 接入'}
              </h2>
              <p>{readOnly ? 'VPN 连接期间只读，断开后可修改配置。' : provider.name + ' · 使用公司提供的服务器地址和账号'}</p>
            </div>
            <button
              type="button"
              className="vpn-icon-button"
              aria-label="关闭接入设置"
              disabled={!!busy}
              onClick={close}
            >
              <X size={19} />
            </button>
          </header>
          <div
            ref={tabStrip} className="vpn-editor-tabs bw-sliding"
            role="tablist"
            aria-label="接入设置分类"
          >
            {tabs.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                id={`vpn-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={tab === id}
                aria-controls={`vpn-panel-${id}`}
                onClick={() => setTab(id)}
              >
                <Icon size={16} />
                {name}
              </button>
            ))}
          </div>
          <form
            className="vpn-editor-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!readOnly && !busy) void run('save', () => save(connectOnSave));
            }}
          >
            <div className="vpn-editor-body">
              {error && (
                <div className="vpn-notice danger vpn-inline-error" role="alert">
                  {partialSave && <strong>接入配置已保存，密码未保存</strong>}
                  <pre>{error}</pre>
                </div>
              )}
              <fieldset
                disabled={!!busy || readOnly}
                className={`min-w-0 ${readOnly ? 'vpn-readonly-fields' : 'disabled:opacity-60'}`}
              >
                <section
                  role="tabpanel"
                  id="vpn-panel-connection"
                  aria-labelledby="vpn-tab-connection"
                  hidden={tab !== 'connection'}
                  className="vpn-editor-section"
                >

                  <label className="vpn-field">
                    <span>服务器地址 <em>*</em></span>
                    <input className="vpn-input" {...server.input} />
                    <small id="vpn-server-hint" aria-live="polite">{server.hint}</small>
                  </label>
                  <div className="vpn-two-columns">
                    <label className="vpn-field">
                      <span>{sms ? '账号 / 手机号' : '登录账号'} <em>*</em></span>
                      <input className="vpn-input" {...account.input}
                        onChange={e => setForm({ ...form, username: e.target.value })} />
                      {account.error && <small role="alert" id="vpn-account-hint">{account.error}</small>}
                    </label>
                    <label className="vpn-field">
                      <span>配置名称 <span className="vpn-optional">可选</span></span>
                      <input className="vpn-input" aria-label="配置名称" maxLength={100}
                        placeholder={server.gateway ? vpnProfileName('', server.gateway) : '留空使用服务器地址'}
                        value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
                    </label>
                  </div>
                  {form.protocol === 'softether' && (
                    <>
                      <div className="vpn-two-columns">
                        <label className="vpn-field">
                          <span>虚拟 HUB</span>
                          <input className="vpn-input" aria-label="Virtual HUB" value={form.loginDomain}
                            placeholder="留空使用 VPN" maxLength={100}
                            onChange={(e) => setForm({ ...form, loginDomain: e.target.value })} />
                        </label>
                        <label className="vpn-field">
                          <span>认证方式</span>
                          <NativeSelect className="vpn-input" aria-label="SoftEther 认证方式" value={form.authMethod}
                            onChange={(e) => setForm({ ...form, authMethod: e.target.value })}>
                            <option value="auth/psw">标准密码认证</option>
                            <option value="softether/radius">RADIUS / 域账号密码</option>
                          </NativeSelect>
                        </label>
                      </div>
                    </>
                  )}
                  {provider.authDiscovery && (
                    <div className="vpn-auth-settings">
                      {savedGateway && <div className="vpn-section-heading">
                        <div>
                          <h3>登录方式</h3>
                          <p>按公司要求选择登录方式</p>
                        </div>
                        <button
                          type="button"
                          className="vpn-button compact"
                          disabled={!!busy}
                          onClick={() =>
                            run('discover', async () => {
                              const discovered: VpnAuthMethod[] = await window.electronAPI.corporateVpn.discover(form.id);
                              setForm(current => ({ ...current, authChoices: discovered,
                                authName: discovered.find(m => m.loginDomain === current.loginDomain && m.authType === current.authMethod)?.authName || '' }));
                              toast.success('认证方式已获取');
                            })
                          }
                        >
                          {busy === 'discover' ? (
                            <LoaderCircle
                              size={14}
                              className="animate-spin motion-reduce:animate-none"
                            />
                          ) : (
                            <RefreshCw size={14} />
                          )}
                          获取认证方式
                        </button>
                      </div>}
                      {!!methods.length && (
                        <label className="vpn-field">
                          <span>网关认证方式</span>
                          <Select
                            className="w-full"
                            ariaLabel="网关认证方式"
                            value={(entry?.loginDomain ?? form.loginDomain) + '|' + form.authMethod}
                            onChange={(v) => {
                              const [loginDomain, authMethod] = v.split('|');
                              const method = methods.find((m) => m.loginDomain === loginDomain && m.authType === authMethod);
                              if (authMethod !== form.authMethod || loginDomain !== form.loginDomain) {
                                setPassword(''); setShowPassword(false);
                              }
                              setForm({ ...form, loginDomain, authMethod, authName: method?.authName || '', authChoices: methods });
                            }}
                            options={[
                              ...(!entry
                                ? [{
                                    value: form.loginDomain + '|' + form.authMethod,
                                    label: '请选择登录方式',
                                  }]
                                : []),
                              ...methods.map((method) => ({
                                value: method.loginDomain + '|' + method.authType,
                                label: `${method.authName}${method.supported ? '' : '（暂不支持）'}`,
                                disabled: !method.supported,
                              })),
                            ]}
                          />
                        </label>
                      )}
                      <details className="vpn-auth-parameters">
                      <summary>{form.loginDomain || sms ? '手动设置 · ' + (form.loginDomain || '短信验证码')
                        : savedGateway ? '手动设置登录域或短信登录' : '登录方式 · 保存后自动获取'}</summary>
                      <p className="vpn-field-hint">公司指定了登录域或需要短信登录时再填写。</p>
                      <div className="vpn-two-columns">
                        <label className="vpn-field">
                          <span>登录域</span>
                          <input
                            className="vpn-input"
                            aria-label="登录域"
                            value={form.loginDomain}
                            placeholder="由网关提供"
                            onChange={(e) =>
                              setForm({ ...form, loginDomain: e.target.value, authName: '' })
                            }
                          />
                        </label>
                        <label className="vpn-field">
                          <span>认证方式</span>
                          <Select
                            className="w-full"
                            ariaLabel="认证方式"
                            value={form.authMethod}
                            onChange={(v) => {
                              if (v !== form.authMethod) { setPassword(''); setShowPassword(false); }
                              setForm({ ...form, authMethod: v, authName: '' });
                            }}
                            options={[
                              { value: 'auth/psw', label: '账号密码' },
                              { value: 'auth/smsCheckCode', label: '短信验证码' },
                            ]}
                          />
                        </label>
                      </div>
                      </details>
                    </div>
                  )}
                  {showPasswordField && (
                    <div className="vpn-field">
                      <label htmlFor="vpn-editor-password">登录密码 <span className="vpn-optional">可选</span></label>
                      <div className="vpn-editor-password">
                        <input
                          id="vpn-editor-password"
                          aria-label="配置登录密码"
                          className="vpn-input"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          maxLength={4096}
                          disabled={!directSetup && !encryptionAvailable}
                          placeholder={hasSavedPassword ? '留空保留已保存的密码' : directSetup ? '输入密码可直接连接' : '输入新密码'}
                          value={password}
                          onChange={event => setPassword(event.target.value)}
                        />
                        <button type="button" className="vpn-icon-button" aria-label={showPassword ? '隐藏配置密码' : '显示配置密码'} onClick={() => setShowPassword(!showPassword)}>
                          {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                      <small>{readOnly ? '已保存的密码不回显。' : hasSavedPassword ? '留空保留已保存的密码。'
                        : form.rememberPassword ? '密码将加密保存在本机。'
                        : password ? '密码仅用于这次连接，选择「仅保存配置」会清空密码。'
                        : '也可以先保存配置，连接时再输入密码。'}</small>
                    </div>
                  )}
                  <div className="vpn-storage-settings">
                    {!sms && !discoverFirst && <label>
                      <input
                        type="checkbox"
                        className="w-4 h-4 rounded text-blue-600 focus:ring-0"
                        checked={form.rememberPassword}
                        disabled={!encryptionAvailable}
                        onChange={(e) => {
                          setForm({
                            ...form,
                            rememberPassword: e.target.checked,
                          });
                          if (!e.target.checked && !directSetup) { setPassword(''); setShowPassword(false); }
                        }}
                      />
                      加密记住密码
                    </label>}
                    {provider.deviceSession && (
                      <label>
                        <input
                          type="checkbox"
                          className="w-4 h-4 rounded text-blue-600 focus:ring-0"
                          checked={form.rememberSession}
                          disabled={!encryptionAvailable}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              rememberSession: e.target.checked,
                            })
                          }
                        />
                        在此设备上保持登录
                      </label>
                    )}
                    {discoverFirst && <p>保存后按公司要求使用密码或验证码登录。</p>}
                    {!encryptionAvailable && !sms && !discoverFirst && <p>系统加密不可用，无法在本机记住密码。</p>}
                  </div>
                </section>
                <section
                  role="tabpanel"
                  id="vpn-panel-routing"
                  aria-labelledby="vpn-tab-routing"
                  hidden={tab !== 'routing'}
                  className="vpn-editor-section"
                >
                  <div className="vpn-section-intro">
                    <Network size={19} />
                    <div>
                      <h3>选择流量如何连接</h3>
                      <p>
                        仅保存到「{form.name || '当前接入'}」，其他公司的配置独立。
                        自动读取服务器资源，也可按实际访问自动选择可用网络出口。
                      </p>
                    </div>
                  </div>
                  <div className="vpn-notice">
                    <Globe2 size={18} />
                    <p>{form.trafficMode === 'vpn'
                      ? '默认流量通过 VPN。已启用公网代理时，国外网站优先走代理；VPN 需要允许相应目标。'
                      : form.trafficMode === 'custom'
                        ? '按下方设置分配出口。公司目标始终优先走 VPN，访问失败时不会回退公网。'
                        : '公司目标通过 VPN；国内公网使用本机网络，国外网站使用已开启的公网代理。公司 VPN 无需具备公网访问权限。'}
                      {' '}{linux ? '使用本机 HTTP 或 SOCKS5 代理访问 IPv4 TCP 资源。' : form.protocol === 'softether' ? '开启 TUN 后支持 IPv4 TCP、UDP 和 ping；未开启代理时，智能分流的普通公网使用本机网络。' : '当前 VPN 隧道支持 IPv4 TCP；未开启代理时，智能分流的普通公网使用本机网络。'}</p>
                  </div>
                  <div className="vpn-mode-options" role="group" aria-label="分流模式">
                    {vpnTrafficModes.map(mode => (
                      <button type="button" key={mode.id} className="vpn-mode-option"
                        aria-pressed={(form.trafficMode || 'split') === mode.id}
                        onClick={() => setForm({ ...form, trafficMode: mode.id })}>
                        <span className="vpn-mode-option-top"><strong>{mode.name}</strong>
                          {mode.recommended ? <span className="vpn-mode-recommended">默认</span> : null}</span>
                        <small>{mode.summary}</small>
                        {(form.trafficMode || 'split') === mode.id && <Check size={15} />}
                      </button>
                    ))}
                  </div>
                  <label className="vpn-field"><span>分流优先级</span>
                    <input type="number" className="vpn-input" aria-label="分流优先级" min={1} max={9999}
                      value={form.routingPriority ?? 100} onChange={e => setForm({ ...form, routingPriority: Number(e.target.value) })}/>
                    <small>数字越小越优先，同级按原始配置顺序。拖动列表只改变显示顺序。多个 VPN 同时连接时，重叠资源及默认公网策略按优先级选择，明确的公司资源仍优先。</small>
                  </label>
                  {(form.trafficMode || 'split') === 'split' && (
                    <div className="vpn-auto-discovery">
                      <label>
                        <input type="checkbox" aria-label={form.protocol === 'softether' ? '自动选择可用出口' : '自动识别私网目标'}
                          checked={form.autoDiscoverPrivate !== false}
                          onChange={e => setForm({ ...form, autoDiscoverPrivate: e.target.checked })}/>
                        <strong>{form.protocol === 'softether' ? '自动选择可用出口' : '自动识别私网目标'}</strong><span className="vpn-mode-recommended">默认</span>
                      </label>
                      {form.protocol === 'softether' ? <>
                        <p>公司资源走 VPN；其余选择直连的 TCP 连接先尝试本机，不可达时尝试当前 VPN。所有端口使用相同逻辑，已开启的国外代理仍优先。</p>
                        {linux ? <p>在支持代理的应用中配置本机入口，TCP 建立连接时自动选择出口。</p> : <p>开启 TUN 后，私网 UDP 和 ping 从第一次请求就进入 VPN，无需预先学习；本机局域网仍按系统路由访问。TCP 在同一次连接中完成出口选择，建立后持续使用同一出口。</p>}
                      </> : <>
                        <p>只在访问未知私网 IP 或已解析为私网的域名时判断路径。本机可达就直连；多个接入开启此功能时，按优先级尝试已连接的 VPN。首次访问可能需要几秒，不影响普通公网。</p>
                        <p>只记住验证过的 IP、端口和 TCP 协议；重新连接后重新判断。公网公司地址、特殊域名和同地址冲突请在下方明确配置。</p>
                      </>}
                    </div>
                  )}
                  {form.trafficMode === 'custom' && (
                    <div className="vpn-custom-outlets">
                      {([['domestic', '国内公网'], ['foreign', '国外网站'], ['lan', '其他局域网']] as const).map(([key, label]) => (
                        <label className="vpn-field" key={key}><span>{label}</span>
                          <NativeSelect className="vpn-input" aria-label={`${label}出口`}
                            value={form.customRouting?.[key] || (key === 'foreign' ? 'proxy' : 'direct')}
                            onChange={e => setForm({ ...form, customRouting: {
                              domestic: 'direct', foreign: 'proxy', lan: 'direct', ...form.customRouting,
                              [key]: e.target.value,
                            } })}>
                            <option value="direct">本机网络</option>
                            <option value="vpn">此 VPN</option>
                            <option value="proxy">公网代理（未启用时直连）</option>
                          </NativeSelect>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="vpn-section-heading"><div><h3>公司资源</h3>
                    <p>{form.protocol === 'softether' ? '自动发现虚拟网段；其他资源可补充。' : '连接后自动读取网关授权资源，也可以手动补充。'}
                      不知道网段时，填写一个公司网址或服务器 IP 也可以。</p></div></div>
                  <VpnTargetsFields
                    domains={domains}
                    onDomains={setDomains}
                    cidrs={cidrs}
                    onCidrs={setCidrs}
                    hosts={hosts}
                    onHosts={setHosts}
                  />
                  <div className="vpn-notice">
                    <ShieldCheck size={17} />
                    <p>
                      优先顺序：明确阻止 → 此接入的用户自定义 → 服务器资源 → 国内、局域网及应用规则。
                      同一域名的固定解析以用户填写的 IP 为准。点击「保存配置」后保留，重启无需重新填写。
                    </p>
                  </div>
                  <div className="vpn-notice">
                    <Network size={17} />
                    <p>
                      已知 VPN
                      目标在断线时保持阻断，其他流量沿用原来的出口规则。修改补充范围会保存为
                      TCP 全端口规则，访问权限仍由网关决定。
                    </p>
                  </div>
                </section>
                <section
                  role="tabpanel"
                  id="vpn-panel-advanced"
                  aria-labelledby="vpn-tab-advanced"
                  hidden={tab !== 'advanced'}
                  className="vpn-editor-section"
                >
                  <div className="vpn-section-intro">
                    <ShieldCheck size={19} />
                    <div>
                      <h3>证书与网络出口</h3>
                      <p>默认自动处理网关证书，并自动选择物理网卡。</p>
                    </div>
                  </div>
                  <label className="vpn-field">
                    <span>证书处理方式</span>
                    <Select
                      className="w-full"
                      ariaLabel="证书处理方式"
                      value={form.tls.trustMode || 'auto'}
                      onChange={(v) =>
                        setForm({
                          ...form,
                          tls: {
                            ...form.tls,
                            trustMode: v as 'auto' | 'strict',
                          },
                        })
                      }
                      options={[
                        { value: 'auto', label: '自动处理（首次记住证书）' },
                        { value: 'strict', label: '严格校验（系统 CA 或已固定指纹）' },
                      ]}
                    />
                    <small>
                      优先使用系统信任链。首次连接会自动记住网关证书及 aTrust 自签隧道节点的公钥，已记住的身份变化时会提示。
                    </small>
                  </label>
                  <CertificateInspector
                    profile={form}
                    savedGateway={savedGateway}
                    autoInspect={initialTab === 'advanced'}
                    onTrust={(pinSha256) =>
                      setForm({ ...form, tls: { ...form.tls, pinSha256 } })
                    }
                  />
                  <label className="vpn-field">
                    <span>
                      CA 证书 <span className="vpn-optional">PEM · 可选</span>
                    </span>
                    <textarea
                      className="vpn-input font-mono"
                      rows={3}
                      placeholder="-----BEGIN CERTIFICATE-----"
                      value={form.tls.caPem || ''}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          tls: {
                            ...form.tls,
                            caPem: e.target.value || undefined,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="vpn-field">
                    <span>
                      网关证书 SHA256{' '}
                      <span className="vpn-optional">可选</span>
                    </span>
                    <input
                      className="vpn-input font-mono"
                      value={form.tls.pinSha256 || ''}
                      placeholder="64 位十六进制指纹"
                      onChange={(e) =>
                        setForm({
                          ...form,
                          tls: {
                            ...form.tls,
                            pinSha256: e.target.value || undefined,
                          },
                        })
                      }
                    />
                    <small>仅使用经过独立核对的指纹</small>
                  </label>
                  {form.protocol === 'atrust' && (
                    <label className="vpn-field">
                      <span>aTrust 隧道证书 SHA256 <span className="vpn-optional">可选</span></span>
                      <input
                        aria-label="aTrust 隧道证书 SHA256"
                        className="vpn-input font-mono"
                        value={form.tls.tunnelPinSha256 || ''}
                        placeholder="64 位十六进制指纹"
                        onChange={(event) => setForm({
                          ...form,
                          tls: { ...form.tls, tunnelPinSha256: event.target.value || undefined },
                        })}
                      />
                      <small>自动模式通常可留空。企业指定指纹时可在此填写。</small>
                    </label>
                  )}
                  <div className="vpn-two-columns">
                    <label className="vpn-field">
                      <span>证书名称 / SNI</span>
                      <input
                        className="vpn-input"
                        placeholder="留空使用网关地址"
                        value={form.tls.serverName || ''}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            tls: {
                              ...form.tls,
                              serverName: e.target.value || undefined,
                            },
                          })
                        }
                      />
                    </label>
                    <label className="vpn-field">
                      <span>物理网卡名称</span>
                      <input
                        className="vpn-input"
                        placeholder="自动选择，如 WLAN"
                        value={form.bindInterface}
                        onChange={(e) =>
                          setForm({ ...form, bindInterface: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  {!!profile.id && (
                    <div className="vpn-credential-action">
                      <div>
                        <h3>已保存的凭据</h3>
                        <p>清除本配置保存的密码与设备会话</p>
                      </div>
                      <button
                        type="button"
                        className="vpn-button compact"
                        onClick={() =>
                          run('clear', async () => {
                            await window.electronAPI.corporateVpn.clearCredentials(
                              profile.id,
                            );
                            toast.success('已清除保存的密码和会话');
                          })
                        }
                      >
                        <KeyRound size={14} />
                        清除凭据
                      </button>
                    </div>
                  )}
                  {form.protocol === 'softether' ? (
                    <p className="vpn-field-hint">可在「连接日志」查看 SoftEther 认证、隧道和分流记录。</p>
                  ) : <label className="vpn-field">
                    <span>本机诊断日志</span>
                    <NativeSelect className="vpn-input" aria-label="本机诊断日志"
                      value={form.diagnosticMode || 'off'}
                      onChange={e => setForm({ ...form, diagnosticMode: e.target.value as VpnProfile['diagnosticMode'] })}>
                      <option value="off">连接过程与错误</option>
                      <option value="detail">连接诊断（请求路径、状态和耗时）</option>
                      <option value="full">记录 HTTP 收发（地址、请求头、响应头、正文）</option>
                    </NativeSelect>
                    <small>{form.protocol === 'easyconnect' && '基础日志已包含资源请求状态、耗时、规则数和 DNS 统计。'}可在连接页面打开或清空本机日志。每个文件最多约 10 MB，保留一份轮换文件。</small>
                  </label>}
                  {form.protocol !== 'softether' && form.diagnosticMode === 'full' && <div className="vpn-notice danger" role="status"><p>
                    HTTP 报文仅保存在本机，当前系统账户可查看。密码、验证码和会话密钥会隐藏，正文可能包含公司内部数据。每个接入保留最近 80 条，超过容量时从旧到新清理。
                  </p></div>}
                </section>
              </fieldset>
            </div>
            <footer className="vpn-editor-footer">
              {confirmation ? (
                <div className="vpn-editor-confirm" role="alert">
                  <p>有未保存的修改，确定放弃？</p>
                  <div>
                    <button
                      type="button"
                      className="vpn-button"
                      onClick={() => setConfirmation(undefined)}
                    >
                      继续编辑
                    </button>
                    <button
                      type="button"
                      className="vpn-button danger"
                      disabled={!!busy}
                      onClick={animatedClose}
                    >
                      放弃修改
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-end gap-3">
                  <Button
                    variant="ghost"
                    disabled={!!busy}
                    onClick={close}
                  >
                    {readOnly ? '关闭' : '取消'}
                  </Button>
                  {connectOnSave && !readOnly && (
                    <Button type="button" variant="ghost" disabled={!!busy} onClick={() => run('save', () => save())}>
                      仅保存配置
                    </Button>
                  )}
                  {!readOnly && (
                    <Button type="submit" disabled={!!busy}>
                      {busy === 'save' ? (
                        <LoaderCircle
                          size={16}
                          className="animate-spin motion-reduce:animate-none"
                        />
                      ) : (
                        <Check size={16} />
                      )}
                      {connectOnSave ? '保存并连接' : '保存配置'}
                    </Button>
                  )}
                </div>
              )}
            </footer>
          </form>
        </div>
      </div>
    </Portal>
  );
}

function CertificateInspector({
  profile,
  savedGateway,
  onTrust,
  autoInspect,
}: {
  profile: VpnProfile;
  savedGateway: boolean;
  onTrust: (pin: string) => void;
  autoInspect?: boolean;
}) {
  const [certificate, setCertificate] = useState<VpnCertificate>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const sequence = useRef(0);
  useEffect(() => {
    sequence.current++;
    setCertificate(undefined);
    setConfirm(false);
    setError('');
    setBusy(false);
    return () => {
      sequence.current++;
    };
  }, [savedGateway, profile.id, profile.gateway.host, profile.gateway.port]);
  const read = async () => {
    const version = ++sequence.current;
    setBusy(true);
    setError('');
    setCertificate(undefined);
    setConfirm(false);
    try {
      const value = await window.electronAPI.corporateVpn.certificate(
        profile.id,
      );
      if (version === sequence.current) setCertificate(value);
    } catch (e) {
      if (version === sequence.current) setError(vpnErrorText(e));
    } finally {
      if (version === sequence.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (autoInspect && savedGateway) void read();
  }, [
    autoInspect,
    savedGateway,
    profile.id,
    profile.gateway.host,
    profile.gateway.port,
  ]);
  return (
    <div className="vpn-certificate-panel">
      <div className="vpn-section-heading">
        <div>
          <h3 className="flex items-center gap-2">
            <Fingerprint size={16} />
            网关证书
          </h3>
          <p>读取已保存网关的证书信息</p>
        </div>
        <button
          type="button"
          className="vpn-button compact"
          disabled={!savedGateway || busy}
          onClick={read}
        >
          {busy ? (
            <LoaderCircle
              size={14}
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <Globe2 size={14} />
          )}
          读取证书
        </button>
      </div>
      {error && (
        <div className="vpn-inline-error" role="alert"><pre>{error}</pre></div>
      )}
      {certificate && (
        <div className="vpn-certificate-details">
          <p
            className={
              certificate.chainTrusted ? 'vpn-success-text' : 'vpn-warning-text'
            }
          >
            {certificate.chainTrusted
              ? '系统信任链校验通过'
              : '系统信任链未通过，使用前需要核对证书'}
          </p>
          <dl>
            {!!certificate.trustIssues?.length && (
              <>
                <dt>校验结果</dt>
                <dd className="vpn-inline-error">
                  <span className="vpn-certificate-issues">{certificate.trustIssues.join(' · ')}</span>
                  {certificate.verificationError && <pre>{certificate.verificationError}</pre>}
                </dd>
              </>
            )}
            <dt>颁发给</dt>
            <dd>{certificate.subject}</dd>
            <dt>颁发者</dt>
            <dd>{certificate.issuer}</dd>
            {!!certificate.dnsNames?.length && (
              <>
                <dt>域名</dt>
                <dd>{certificate.dnsNames.join(', ')}</dd>
              </>
            )}
            {!!certificate.ipAddresses?.length && (
              <>
                <dt>IP 地址</dt>
                <dd>{certificate.ipAddresses.join(', ')}</dd>
              </>
            )}
            <dt>有效期至</dt>
            <dd>{certificate.validTo}</dd>
            <dt>SHA256</dt>
            <dd className="font-mono break-all">{certificate.fingerprint}</dd>
          </dl>
          {confirm ? (
            <div className="space-y-2">
              <p>
                请与管理员提供的指纹独立核对。确认后将填入配置；证书变化时连接会失败。
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="vpn-button compact"
                  onClick={() => setConfirm(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="vpn-button compact primary"
                  onClick={() => {
                    onTrust(certificate.fingerprint);
                    setConfirm(false);
                    toast.info('指纹已填入，保存配置后生效');
                  }}
                >
                  已核对，填入指纹
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="vpn-button compact"
              onClick={() => setConfirm(true)}
            >
              使用此证书指纹
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
