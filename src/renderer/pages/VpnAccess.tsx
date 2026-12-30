import { linux } from '../platform';
import { useListMotion, useSelectionMotion } from '../hooks/motion';
import { ProfileGrip } from '../vpn/ProfileGrip';
import { displayProfiles, moveVisibleProfile, readProfileOrder, saveProfileOrder } from '../vpn/profileOrder';
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Eye,
  EyeOff,
  FileKey2,
  Globe2,
  HelpCircle,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Network,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Unplug,
  Waypoints,
  Trash2,
  X,
} from 'lucide-react';
import {
  VpnChallenge,
  VpnProfile,
  VpnProtocol,
  VpnSnapshot,
  VpnState,
  VpnTarget,
} from '../../types/corporateVpn';
import { AppSettings } from '../../types';
import { VpnAddressPanel } from '../vpn/VpnAddressPanel';
import { VpnResourceList } from '../vpn/VpnResourceList';
import { resourceRows as listResources } from '../vpn/resourceCatalog';
import { captchaAnswer, SWITCH_TO_SMS } from '../../utils/vpnChallenge';
import { orderedVpnProfiles, vpnRouting, vpnTrafficModes } from '../../utils/vpnRouting';
import { confirmVpnDisconnect, disconnectCheck } from '../vpn/disconnect';
import { VpnSignal } from '../vpn/VpnSignal';
import { aTrustWarning, failureText, labels, vpnErrorText } from '../vpn/connection';
import type { VpnLogFocus } from '../components/VpnRecord';
import { ATrustStatus, useATrustClock } from '../vpn/ATrustStatus';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { WireGuardProfile, WireGuardRuntime } from '../../types';
import { VpnProfileEditorModal } from './VpnProfileEditorModal';
import { vpnLoginEntry } from '../../utils/vpnLogin';
import { vpnGatewayAddress } from '../../utils/vpnGateway';
import { formatEndpoint } from '../../utils/ip';
import { vpnProviderList, vpnProviders } from '../vpn/providers';
import {
  newVpnProfile,
  VpnProfileEditor,
} from '../components/VpnProfileEditor';
import { HttpInspector } from '../components/HttpInspector';
import { Portal } from '../components/Portal';
import { ModalCloseX, modalOverlayClass, modalPopClass, useBackdrop } from '../components/ModalShell';
import { useFinishExit, useModalExit } from '../hooks/useModalExit';
import { confirmDialog } from '../components/ConfirmDialog';
import { toast } from '../components/Toast';
import './vpn-access.css';

const input = 'vpn-input';
const button = 'vpn-button';
const inProgress = (state: VpnState['state']) =>
  !['idle', 'failed', 'connected'].includes(state);

function ProviderMark({
  protocol,
  small = false,
}: {
  protocol: VpnProfile['protocol'];
  small?: boolean;
}) {
  const provider = vpnProviders[protocol];
  return (
    <span
      className={`vpn-provider-mark ${provider.tone}${small ? ' small' : ''}`}
      aria-hidden="true"
    >
      {provider.mark}
    </span>
  );
}
function ConnectionBadge({ state, showIcon=true }: { state: VpnState['state']; showIcon?:boolean }) {
  return (
    <span
      className={`vpn-state-badge ${state === 'connected' ? 'connected' : state === 'failed' ? 'failed' : inProgress(state) ? 'pending' : ''}`}
    >
      {!showIcon ? null : inProgress(state) ? (
        <VpnSignal state={state} size={15}/>
      ) : state === 'connected' ? (
        <CheckCircle2 size={13} />
      ) : (
        <Circle size={11} />
      )}
      {state === 'connected' ? 'VPN 隧道已连接' : labels[state]}
    </span>
  );
}

export const VpnAccess: React.FC<{
  initialAdd?: boolean;
  initialProfileId?: string;
  initialWebsite?: string;
  settings: Pick<AppSettings, 'mixedPort' | 'inboundAuth' | 'tunEnabled'>;
  coreState: string;
  publicProxy?: { enabled: boolean; name?: string; mode?: 'rule' | 'global' | 'direct' };
}> = ({ settings, coreState, initialAdd = false, initialProfileId = '', initialWebsite = '', publicProxy = { enabled: false } }) => {
  const { snapshot, loading, error: loadError, refresh, transition, connect, disconnect } = useVpnSnapshot();
  const [inspect, setInspect] = useState<VpnLogFocus>();
  const [selectedId, setSelectedId] = useState(initialProfileId);
  const [search, setSearch] = useState('');
  const [addressCheck, setAddressCheck] = useState({ id:initialProfileId, value:initialWebsite });
  const [editor, setEditor] = useState<VpnProfile>();
  const [editorTab, setEditorTab] = useState<'connection' | 'routing' | 'advanced'>(
    'connection',
  );
  const [password, setPassword] = useState('');
  const [missingPassword, setMissingPassword] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [busyTask, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [authLookups, setAuthLookups] = useState<Record<string, { key: string; pending: boolean; error?: string }>>({});
  const pendingAuthLookups = useRef(new Set<string>());
  const [detailTab, setDetailTab] = useState<'resources' | 'help'>('resources');
  const [profileOrder, setProfileOrder] = useState(readProfileOrder);
  const [orderNotice, setOrderNotice] = useState('');
  const tabStrip = useSelectionMotion(selectedId + '|' + detailTab);
  const [addPickerOpen, setAddPickerOpen] = useState(initialAdd);
  // WireGuard 由路由核心启用，独立于企业接入会话。
  const [engineProfiles, setEngineProfiles] = useState<WireGuardProfile[]>([]);
  const [engineRuntime, setEngineRuntime] = useState<WireGuardRuntime | null>(null);
  const [engineEditorFor, setEngineEditorFor] = useState<WireGuardProfile | null | undefined>(undefined);
  const refreshEngineProfiles = useCallback(async (): Promise<WireGuardProfile[]> => {
    const list = await window.electronAPI.vpn.getProfiles();
    setEngineProfiles(list);
    return list;
  }, []);
  useEffect(() => {
    void refreshEngineProfiles();
    void window.electronAPI.vpn.getState().then(setEngineRuntime);
    const offState = window.electronAPI.vpn.onStateChange((info) => setEngineRuntime(info));
    const offProfiles = window.electronAPI.vpn.onProfilesChanged((list) => setEngineProfiles(list));
    return () => { offState?.(); offProfiles?.(); };
  }, [refreshEngineProfiles]);
  // 引擎类在主列表里的稳定 id 前缀(避免与 corporate id 撞)
  const engineKey = (id: string): string => `eng-${id}`;
  const engineStateFor = (id: string): WireGuardRuntime | null =>
    engineRuntime && engineRuntime.profileId === id && engineRuntime.state !== 'disconnected'
      ? engineRuntime
      : null;
  const detailRef = useRef<HTMLDivElement>(null);
  const stateFor = (id: string): VpnState => snapshot.states[id] ?? {
    state: 'idle', generation: 0, coreAvailable: snapshot.state.coreAvailable, requiresCoreRebuild: snapshot.state.requiresCoreRebuild,
  };
  const state = stateFor(selectedId);
  const activeStates = Object.values(snapshot.states);
  const healthClock = useATrustClock(activeStates);
  const connectedCount = activeStates.filter(s => s.state === 'connected').length;
  const runningStates = Object.entries(snapshot.states).filter(([, s]) => !['idle', 'failed'].includes(s.state));
  const runningCount = runningStates.length;
  const defaultProfile = snapshot.profiles.find(p => p.id === snapshot.defaultProfileId);
  const active = !['idle', 'failed'].includes(state.state);
  const baseProfiles = React.useMemo(() => [
    ...engineProfiles.map(p => ({
      engine:p, id:engineKey(p.id), name:p.name, host:p.server, label:'WireGuard',
    })),
    ...snapshot.profiles.map(profile => ({
      engine:undefined, id:profile.id, name:profile.name,
      host:vpnGatewayAddress(profile.gateway), label:vpnProviders[profile.protocol].name, profile,
    })),
  ], [engineProfiles, snapshot.profiles]);
  const allProfiles = React.useMemo(() => displayProfiles(baseProfiles, profileOrder), [baseProfiles, profileOrder]);
  // Filtering the sidebar must not switch a login, clear an unsent password,
  // or start aTrust discovery just because a search matched another company.
  const term = search.trim().toLowerCase();
  const profiles = allProfiles.filter(row => !term || [row.name,row.host,row.label,
    row.engine ? '' : row.profile.username,
    row.engine ? '' : formatEndpoint(row.profile.gateway.host,row.profile.gateway.port),
  ].some(value=>value?.toLowerCase().includes(term)));
  const visibleIds = profiles.map(p => p.id);
  const allIds = allProfiles.map(p => p.id);
  const orderRevision = JSON.stringify([allIds, visibleIds]);
  const profileStrip = useSelectionMotion(JSON.stringify([selectedId, visibleIds]));
  const listMotion = useListMotion<HTMLDivElement>(JSON.stringify(visibleIds), 'viewport');
  const setList = useCallback((el: HTMLDivElement | null) => {
    profileStrip.current = el;
    listMotion.current = el;
  }, [profileStrip, listMotion]);
  const customOrder = baseProfiles.some((p, i) => p.id !== allIds[i]);
  const setDisplayOrder = (order: string[], notice: string) => {
    try {
      const next = order.some((id, i) => id !== baseProfiles[i]?.id) ? order : [];
      saveProfileOrder(next);
      setProfileOrder(next);
      setOrderNotice(notice);
    } catch (error) {
      toast.error('无法保存显示顺序，' + vpnErrorText(error));
    }
  };
  const selected = allProfiles.find(row=>row.id===selectedId);
  const pending = transition(selectedId);
  const busy = busyTask || !!pending;
  const selectedState = pending ?? (
    selected && !selected.engine && state.profileId === selected.id
      ? state.state
      : 'idle');
  const selectedActive = active && state.profileId === selectedId;
  const selectedProtected = state.trafficProtected === true && state.profileId === selectedId;
  const authProfile = selected && !selected.engine && selected.profile.protocol === 'atrust'
    ? selected.profile
    : undefined;
  const authProfileId = authProfile?.id;
  const authKey = authProfile && JSON.stringify([authProfile.id, authProfile.gateway.host, authProfile.gateway.port]);
  const lookup = authProfileId ? authLookups[authProfileId] : undefined;
  const authLookup = lookup?.key === authKey ? lookup : undefined;
  const authChoices = authProfile?.authChoices || [];
  const hasAuthChoices = authChoices.length > 0;
  const selectedAuth = authProfile && vpnLoginEntry(authChoices, authProfile);
  const needsLoginChoice = hasAuthChoices && !selectedAuth?.supported;
  const singleLogin = authChoices.length === 1 && selectedAuth?.supported;
  const selectedDiagnostic = selected && snapshot.diagnostics?.[selected.id];
  const errorDetail = state.profileId === selectedId ? state.errorDetail : undefined;
  const effectivePublicPolicy = defaultProfile || (selected && !selected.engine ? selected.profile : undefined);
  // 列表与空状态按「corporate + 引擎」总数判定,只加引擎类档案也要出现在页面上
  const totalCount = snapshot.profiles.length + engineProfiles.length;
  useEffect(() => {
    if (loading) return;
    if (allProfiles.some(row=>row.id===selectedId)) return;
    const preferred = allProfiles.find(row=>!row.engine && row.id===snapshot.state.profileId);
    setSelectedId(preferred?.id || allProfiles[0]?.id || '');
  }, [allProfiles, selectedId, snapshot.state.profileId, loading]);
  const currentProfile = useRef(selectedId);
  useLayoutEffect(() => {
    currentProfile.current = selectedId;
    setMissingPassword(false);
    setPassword('');
    setReveal(false);
    setActionError('');
    setDetailTab('resources');
    if (currentProfile.current && currentProfile.current !== addressCheck.id)
      setAddressCheck({id:selectedId,value:''});
    detailRef.current?.scrollTo(0, 0);
  }, [selectedId]);
  const pendingWebsite = useRef(initialWebsite);
  useEffect(() => {
    if (loading || !pendingWebsite.current || !selected || selected.id !== initialProfileId) return;
    const field = detailRef.current?.querySelector<HTMLInputElement>('#vpn-website-address');
    if (!field) return;
    field.scrollIntoView({block: 'center'});
    field.focus({preventScroll: true});
    pendingWebsite.current = '';
  }, [loading, selected, initialProfileId]);
  const discoverAuth = useCallback(async (id: string, key: string) => {
    if (pendingAuthLookups.current.has(key)) return;
    pendingAuthLookups.current.add(key);
    setAuthLookups(current => ({ ...current, [id]: { key, pending: true } }));
    let error: string | undefined;
    try {
      await window.electronAPI.corporateVpn.discover(id);
      await refresh();
    } catch (failure) {
      error = vpnErrorText(failure);
      await refresh().catch(() => {});
    } finally {
      pendingAuthLookups.current.delete(key);
      setAuthLookups(current => current[id]?.key === key ? { ...current, [id]: { key, pending: false, error } } : current);
    }
  }, [refresh]);
  useEffect(() => {
    if (authProfileId && authKey && !hasAuthChoices && !authLookup && !active && !busy && !editor && !addPickerOpen)
      void discoverAuth(authProfileId, authKey);
  }, [authProfileId, authKey, hasAuthChoices, authLookup, active, busy, editor, addPickerOpen, discoverAuth]);
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setActionError('');
    try {
      await job();
    } catch (e) {
      if (currentProfile.current === selectedId) setActionError(vpnErrorText(e));
      else toast.error(vpnErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Connection actions already have a per-profile lock. A late reply must
  // neither lock the other profiles nor put its error on their login form.
  const sessionAction = async (job: () => Promise<void>, owner = selectedId) => {
    setActionError('');
    try {
      await job();
    } catch (e) {
      const message = vpnErrorText(e);
      if (currentProfile.current === owner) setActionError(message);
      else toast.error(message);
    }
  };
  const disconnectAll = () => run(async () => {
    if (!runningStates.length) return;
    const connections = runningStates.map(([id, state]) => {
      const profile = snapshot.profiles.find(profile => profile.id === id);
      return `• ${profile?.name || '未命名接入'}（${labels[state.state]}）`;
    });
    if (!(await confirmDialog({
      title: '断开全部 VPN 接入？',
      message: `将断开以下 ${connections.length} 个接入，相关内网访问会中断。\n\n${connections.join('\n')}`,
      confirmText: '确认断开全部',
      cancelText: '保持连接',
      danger: true,
    }))) return;
    const expected = runningStates.map(([id, s]) => disconnectCheck(id, s));
    await window.electronAPI.corporateVpn.disconnect(undefined, expected);
    toast.success('已断开全部企业 VPN');
    await refresh();
  });
  const resources =
    selected && state.profileId === selected.id ? state.resources : undefined;
  const company = selected && !selected.engine ? selected.profile : undefined;
  const resourceRows = React.useMemo(()=>company ? listResources(company,snapshot) : [],[company,snapshot]);
  const showProfile = (id:string, origin='') => {
    setSearch('');
    setAddressCheck({id,value:origin});
    setSelectedId(id);
  };
  // Verify the profile again after any prompt. A different window or a
  // background reconnect may have changed it while the user was reading.
  const unchangedProfile = async (profile: VpnProfile, observed: VpnState) => {
    const latest: VpnSnapshot = await window.electronAPI.corporateVpn.snapshot();
    const current = latest.states[profile.id];
    const saved = latest.profiles.find(p => p.id === profile.id);
    if (current?.state === observed.state && current.generation === observed.generation &&
        saved && JSON.stringify(saved) === JSON.stringify(profile)) return true;
    toast.info('接入配置或连接状态已变化，未执行操作');
    await refresh();
    return false;
  };
  const addWebsite = (websiteTarget: VpnTarget, endpoint:string, other?:string) => {
    if (!company || busy) return;
    const profile = company;
    return run(async () => {
      if (selectedActive || other) {
        const lines = [
          other && '「' + other + '」也有这个地址的记录。添加后仍按原优先级选择接入。',
          '将 ' + endpoint + ' 加入「' + profile.name + '」，' + (selectedActive ? '需要先断开，重新连接后生效。' : '下次连接时生效。'),
        ];
        if (!await confirmDialog({
          title: selectedActive ? '断开此 VPN 并添加地址？' : '添加到当前接入？',
          message: lines.filter(Boolean).join('\n'),
          confirmText: selectedActive ? '断开并添加' : '仍然添加',
          cancelText: selectedActive ? '保持连接' : '取消',
        })) return;
        if (!await unchangedProfile(profile, state)) return;
        if (selectedActive) await window.electronAPI.corporateVpn.disconnect(profile.id, [disconnectCheck(profile.id, state)]);
      }
      await window.electronAPI.corporateVpn.save({
        ...profile,
        targets: [...profile.targets, websiteTarget],
      });
      await refresh();
      toast.success('已添加 ' + endpoint + '，下次连接时生效');
    });
  };

  const tunnelCertificateError = errorDetail?.stage === 'aTrust tunnel TLS' &&
    (state.error === 'TLS_UNTRUSTED' || state.error === 'TLS_CERT_CHANGED');
  const attemptError = state.profileId === selectedId ? failureText(state) : '';
  const connectionError = !pending && (actionError || attemptError);
  const fromAttempt = !!attemptError && attemptError === connectionError;
  const showRecord = (requests = false, discovery = false) => {
    if (!selected || selected.engine) return;
    const attempt = discovery ? selectedDiagnostic?.discovery : selectedDiagnostic?.attempt;
    setInspect({profile: selected.profile, attempt, requests, discovery});
  };
  // 左侧卡片列表直接删除:连接中先断开(引擎是单会话,无参断开;corporate 按档断开),
  // 再走各自后端删除;成功后清空选中,由选中守卫自动落到下一项
  const handleDeleteProfile = async (
    item: (typeof profiles)[number],
    e: React.MouseEvent,
  ): Promise<void> => {
    e.stopPropagation();
    const kind = item.engine ? 'VPN 接入' : 'VPN 账号';
    if (
      !(await confirmDialog({
        title: `删除${kind}`,
        message: `确定要删除「${item.name}」吗?正在连接时会先断开,删除后不可恢复。`,
        danger: true,
      }))
    ) {
      return;
    }
    run(async () => {
      if (item.engine) {
        if (!await window.electronAPI.vpn.deleteProfile(item.engine.id)) {
          toast.info('接入配置已变化，请刷新后重试');
          await refreshEngineProfiles();
          return;
        }
        await refreshEngineProfiles();
      } else {
        const observed = stateFor(item.id);
        if (!await unchangedProfile(item.profile, observed)) return;
        if (!['idle', 'failed'].includes(observed.state))
          await window.electronAPI.corporateVpn.disconnect(item.id, [disconnectCheck(item.id, observed)]);
        await window.electronAPI.corporateVpn.remove(item.id);
        await refresh();
      }
      setSelectedId('');
      toast.success(`已删除「${item.name}」`);
    });
  };
  const connectDisabled =
    busy ||
    authLookup?.pending ||
    needsLoginChoice ||
    selectedActive ||
    state.coreAvailable === false;
  const passwordSaved = !!(selected && snapshot.passwordSaved?.[selected.id]);
  const openEditor = (
    profile: VpnProfile,
    tab: 'connection' | 'routing' | 'advanced' = 'connection',
  ) => {
    setEditorTab(tab);
    setEditor(profile);
  };
  const storePassword = (remember: boolean) =>
    run(async () => {
      if (!selected) return;
      const saving = remember && !!password;
      await window.electronAPI.corporateVpn.savePassword(
        selected.id,
        password,
        remember,
      );
      await refresh();
      if (saving) {
        setPassword('');
        setReveal(false);
      }
      toast.success(
        saving
          ? '密码已加密保存，下次连接可留空'
          : remember
            ? '已开启密码记忆，连接时自动保存'
            : '已清除此接入保存的密码',
      );
    });
  return (
    <div className="vpn-surface vpn-access">
      {inspect && <HttpInspector focus={inspect} onClose={() => { setInspect(undefined); void refresh(); }}/>}
      <header className="vpn-page-header">
        <div className="vpn-heading-line">
          <h2>VPN 接入</h2>
          {!!snapshot.profiles.length && <div className="vpn-multi-summary" role="status" aria-label="多 VPN 连接状态">
            <span>已连接 <strong>{connectedCount}</strong> / {snapshot.profiles.length}
              {defaultProfile && runningCount > 1 &&
                <small title={'优先级 ' + (defaultProfile.routingPriority ?? 100)}>默认策略：{defaultProfile.name}</small>}</span>
          </div>}
        </div>
        {runningCount > 0 && snapshot.profiles.length > 1 &&
          <button className="vpn-text-button" disabled={busy} onClick={disconnectAll}>断开全部</button>}
        {!!totalCount && (
          <button
            className="vpn-button"
            disabled={busy}
            onClick={() => setAddPickerOpen(true)}
          >
            <Plus size={16} />
            新增接入
          </button>
        )}
      </header>
      {!!snapshot.warnings?.length && <div className="vpn-notice warning" role="status">
        <ShieldCheck size={18} />
        <div>{snapshot.warnings.map(warning => <p key={warning}>{warning}</p>)}</div>
      </div>}
      {loadError && (
        <div className="vpn-notice danger" role="alert">
          <p>{loadError}</p>
          <button
            className="vpn-button compact"
            onClick={() =>
              run(async () => {
                await refresh();
              })
            }
          >
            重新加载
          </button>
        </div>
      )}
      {state.coreAvailable === false && (
        <div className="vpn-notice warning">
          <FileKey2 size={18} />
          <p>VPN 接入组件未安装，请使用包含该组件的 BlueWing 构建。</p>
        </div>
      )}
      {!active && state.requiresCoreRebuild && snapshot.profiles.length > 0 && (
        <div className="vpn-notice vpn-apply-banner" role="status">
          <RefreshCw size={18} />
          <div>
            <strong>连接时自动准备分流</strong>
            <p>{coreState === 'running'
              ? '点击“连接 VPN”即可。必要的配置更新可能使现有公网连接短暂重连。'
              : '点击“连接 VPN”将自动启动本地分流服务，无需代理节点。'}</p>
          </div>
        </div>
      )}
      {loading ? (
        <div className="vpn-empty-state">
          <LoaderCircle
            size={27}
            className="animate-spin motion-reduce:animate-none"
          />
          <h3>正在加载接入配置</h3>
        </div>
      ) : totalCount === 0 ? (
        <div className="vpn-empty-state">
          <div className="vpn-empty-art">
            <Network size={35} />
            <span>
              <ShieldCheck size={17} />
            </span>
          </div>
          <h3>添加你的第一个 VPN 接入</h3>
          <p>选择公司使用的客户端，填写服务器地址和账号。无需先添加代理节点。</p>
          <CompanyProviders onPick={protocol => openEditor(newVpnProfile(protocol))} />
          <button type="button" className="vpn-text-button vpn-more-access" onClick={() => setEngineEditorFor(null)}>
            配置 WireGuard <span className="vpn-type-experimental-badge">实验功能</span><ChevronRight size={14} />
          </button>
        </div>
      ) : (
        <div className="vpn-workspace">
          <aside className="vpn-profile-list" aria-label="VPN 接入配置">
            <div className="vpn-list-heading">
              <h3>接入配置</h3>
              {customOrder && !term && <button type="button" className="vpn-text-button vpn-order-reset"
                title="恢复接入的默认显示顺序" onClick={() => setDisplayOrder([], '已恢复默认显示顺序')}>
                恢复顺序
              </button>}
              <span>
                {totalCount.toString().padStart(2, '0')}
              </span>
            </div>
            <label className="vpn-search">
              <Search size={15} />
              <input
                aria-label="搜索接入配置"
                type="search"
                placeholder="名称、网关或账号"
                onKeyDown={e=>{if(e.key==='Escape')setSearch('');}}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <span className="sr-only" role="status">{orderNotice}</span>
            <div ref={setList} className="vpn-profile-items bw-sliding" role="region" aria-label="VPN 接入列表" tabIndex={0}>
              {profiles.map((profile, index) => {
                const itemState = stateFor(profile.id);
                const phase = transition(profile.id) ?? itemState.state;
                const warning = !profile.engine && profile.profile.protocol === 'atrust' && phase === 'connected'
                  ? aTrustWarning(itemState.atrustHealth, healthClock) : undefined;
                return (
                // 卡片容器不能用 <button>:内部要嵌删除按钮,button 嵌 button 非法
                <div
                  key={profile.id}
                  role="button"
                  tabIndex={0}
                  className={`vpn-profile-item ${selectedId === profile.id ? 'selected' : ''}`}
                  aria-pressed={selectedId === profile.id}
                  title={profile.host}
                  onClick={() => {
                    if (selectedId !== profile.id) setSelectedId(profile.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      setSelectedId(profile.id);
                    }
                  }}
                >
                  {profiles.length > 1 && <ProfileGrip index={index} count={profiles.length}
                    revision={orderRevision} name={profile.name} move={to => setDisplayOrder(
                      moveVisibleProfile(allIds, visibleIds, index, to),
                      profile.name + ' 已移到' + (term ? '筛选结果' : '') + '第 ' + (to + 1) + ' 位',
                    )}/>}
                  <div className="vpn-profile-item-top">
                    {profile.engine ? (
                      <span className="vpn-provider-mark violet small" aria-hidden="true">
                        WG
                      </span>
                    ) : (
                      <ProviderMark protocol={profile.profile.protocol} small />
                    )}
                    <strong>{profile.name}</strong>
                    {profile.engine
                      ? engineStateFor(profile.engine.id)?.state === 'enabled' && (
                          <CheckCircle2 size={15} className="vpn-success-text shrink-0" />
                        )
                      : warning ? <AlertCircle size={15} className="vpn-warning-text shrink-0" />
                      : phase === 'connected' && (
                          <CheckCircle2 size={15} className="vpn-success-text shrink-0" />
                        )}
                    <button
                      className="vpn-item-delete"
                      aria-label={`删除${profile.engine ? 'VPN 接入' : 'VPN 账号'} ${profile.name}`}
                      title="删除"
                      onClick={(e) => { void handleDeleteProfile(profile, e); }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <span className="vpn-profile-gateway">
                    {!profile.engine && profile.name === profile.host && profile.profile.username
                      ? profile.profile.username : profile.host}
                  </span>
                  <span className="vpn-profile-protocol">
                    {profile.label}
                    {phase !== 'idle' && (
                      <span className={warning ? 'vpn-warning-text' : undefined}>{warning || labels[phase]}</span>
                    )}
                  </span>
                </div>
              ); })}
              {!profiles.length && (
                <div className="vpn-search-empty">
                  <p>没有匹配的接入</p>
                  <button
                    className="vpn-text-button"
                    onClick={() => setSearch('')}
                  >
                    清空搜索
                  </button>
                </div>
              )}
            </div>
            <p className="vpn-list-footnote">
              <Network size={13} />
              支持多个接入同时连接
            </p>
          </aside>
          {selected && selected.engine && (
            <div className="vpn-detail-column" ref={detailRef}>
              <section className="vpn-connection-card" aria-label="连接面板">
                <header className="vpn-connection-header">
                  <div className="vpn-connection-identity">
                    <span className="vpn-provider-mark blue" aria-hidden="true">
                      WG
                    </span>
                    <div className="min-w-0">
                      <div className="vpn-connection-title">
                        <h3>{selected.name}</h3>
                        {(() => {
                          const runtime = engineStateFor(selected.engine.id);
                          if (!runtime) return null;
                          return runtime.state === 'enabled'
                            ? <span className="vpn-state-badge ok">已启用</span>
                            : <span className="vpn-state-badge bad">失败</span>;
                        })()}
                      </div>
                      <p>
                        {selected.label}
                        <span>·</span>
                        <span className="font-mono">{selected.host}</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      className="vpn-icon-button"
                      aria-label="编辑接入配置"
                      title="编辑接入配置"
                      disabled={engineStateFor(selected.engine.id)?.state === 'enabled'}
                      onClick={() => setEngineEditorFor(selected.engine)}
                    >
                      <Pencil size={17} />
                    </button>
                  </div>
                </header>
                <div className="vpn-connection-body">
                  {(engineStateFor(selected.engine.id)?.state === 'enabled') && (
                    <div className="vpn-notice" role="status">
                      {coreState === 'running' ? 'WireGuard 配置已启用，尚未验证对端握手。' : 'WireGuard 配置已启用，等待代理核心启动后生效。'}
                    </div>
                  )}
                  {(engineStateFor(selected.engine.id)?.state === 'error') && (
                    <div className="vpn-notice danger" role="alert">
                      {engineStateFor(selected.engine.id)!.message}
                    </div>
                  )}
                  <div className="vpn-connect-actions">
                    {(() => {
                      const rt = engineStateFor(selected.engine.id);
                      return rt?.state === 'enabled' ? (
                        <button
                          className="vpn-button primary"
                          disabled={busy}
                          aria-haspopup="dialog"
                          onClick={() => run(async () => {
                            if (!await confirmVpnDisconnect(selected.name)) return;
                            if (!await window.electronAPI.vpn.disconnect(rt.profileId, rt.since)) {
                              toast.info('连接状态已变化，未执行断开');
                              return;
                            }
                            toast.success('已断开「' + selected.name + '」');
                            await refreshEngineProfiles();
                          })}
                        >
                          <Unplug size={16} />
                          断开连接
                        </button>
                      ) : (
                        <button
                          className="vpn-button primary"
                          disabled={busy}
                          onClick={() => run(async () => {
                            if (!await window.electronAPI.vpn.connect(selected.engine.id))
                              toast.warn('无法启用 WireGuard，请检查密钥、隧道地址和内网网段。');
                            await refreshEngineProfiles();
                          })}
                        >
                          <Unplug size={16} />
                          连接 VPN
                        </button>
                      );
                    })()}
                  </div>
                </div>
              </section>
            </div>
          )}
          {selected && !selected.engine && (
            <div className="vpn-detail-column" ref={detailRef}>
              <section className="vpn-connection-card" aria-label="连接面板">
                <header className="vpn-connection-header">
                  <div className="vpn-connection-identity">
                    <ProviderMark protocol={selected.profile.protocol} />
                    <div className="min-w-0">
                      <div className="vpn-connection-title">
                        <h3>{selected.name}</h3>
                        <ConnectionBadge state={selectedState} />
                      </div>
                      <p>
                        {vpnProviders[selected.profile.protocol].name}
                        {selected.name !== selected.host && <>
                          <span>·</span>
                          <span className="font-mono" title={formatEndpoint(selected.profile.gateway.host, selected.profile.gateway.port)}>
                            {selected.host}
                          </span>
                        </>}
                      </p>
                    </div>
                  </div>
                  {selectedState === 'connected' && <button type="button" className="vpn-button compact vpn-disconnect"
                    aria-haspopup="dialog" disabled={busy} onClick={()=>void sessionAction(()=>disconnect(selected.profile))}>
                    <Unplug size={15}/>断开连接
                  </button>}
                  <button
                    className="vpn-icon-button"
                    aria-label={active ? '查看接入配置' : '编辑接入配置'}
                    title={active ? '查看接入配置（连接期间只读）' : '编辑接入配置'}
                    disabled={busy || authLookup?.pending}
                    onClick={() => openEditor(selected.profile)}
                  >
                    {active ? <Eye size={17} /> : <Pencil size={17} />}
                  </button>
                </header>
                <div className="vpn-connection-body">
                  <div className="vpn-connection-meta">
                    <span>
                      <KeyRound size={14} />
                      {selected.profile.username || '尚未填写账号'}
                    </span>
                    <span>
                      <ShieldCheck size={14} />
                      {selected.profile.tls.pinSha256
                        ? '证书指纹已固定'
                        : selected.profile.tls.trustMode === 'strict'
                          ? '严格证书校验'
                          : '首次自动记住网关证书'}
                    </span>
                    {selected.profile.protocol === 'atrust' ? (
                      selectedActive && (selectedAuth?.authName || selected.profile.authName) &&
                        <span>登录方式 · {selectedAuth?.authName || selected.profile.authName}</span>
                    ) : selected.profile.loginDomain && (
                      <span>{selected.profile.protocol === 'softether' ? '虚拟 HUB' : '登录域'} · {selected.profile.loginDomain}</span>
                    )}
                  </div>
                  {selected.profile.protocol === 'atrust' && !selectedActive && <div className="vpn-auth-entry">
                    <div className="vpn-section-heading"><div><h3>登录方式{singleLogin && ' · ' + (selectedAuth.authName || selectedAuth.loginDomain || '默认入口')}</h3>
                      {needsLoginChoice && <p role="status">{authChoices.some(m => m.supported)
                        ? '请选择公司使用的登录方式。' : '当前客户端暂不支持网关提供的登录方式。'}</p>}
                    </div>
                      <button type="button" className="vpn-button compact" disabled={busy || active || authLookup?.pending} onClick={() => {
                        if (authKey) void discoverAuth(selected.id, authKey);
                      }}>
                        {authLookup?.pending ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /> : <RefreshCw size={14} />}
                        {authLookup?.pending ? '正在获取' : hasAuthChoices ? '刷新入口' : '获取登录方式'}
                      </button>
                    </div>
                    {hasAuthChoices && !singleLogin && <div className="vpn-auth-choices" role="group" aria-label="登录方式">
                      {authChoices.map((method, index) => <button type="button" key={index}
                        className={`vpn-auth-choice ${method === selectedAuth ? 'selected' : ''}`}
                        aria-pressed={method === selectedAuth}
                        disabled={busy || active || authLookup?.pending || !method.supported}
                        onClick={() => run(async () => {
                          if (method === selectedAuth) return;
                          await window.electronAPI.corporateVpn.save({ ...selected.profile, authMethod: method.authType, loginDomain: method.loginDomain, authName: method.authName });
                          setPassword(''); setReveal(false); setMissingPassword(false); await refresh();
                        })}><KeyRound size={16} /><span>{method.authName || method.loginDomain || '默认入口'}<small>{!method.supported ? '暂不支持此方式' : method.authType === 'auth/smsCheckCode' ? '短信验证码' : '账号密码'}</small></span></button>)}
                    </div>}
                    {authLookup?.error && <div className="vpn-inline-error" role="status">
                      <pre>{authLookup.error}</pre>
                      {selectedDiagnostic?.discovery && <button type="button" className="vpn-text-button"
                        onClick={()=>showRecord(false,true)}>查看入口日志</button>}
                    </div>}
                    {authLookup && !authLookup.pending && !authLookup.error && !hasAuthChoices &&
                      <p className="vpn-field-hint">网关未返回登录方式。可重试或填写管理员提供的认证参数。</p>}
                    <details className="vpn-auth-parameters" key={selectedId}><summary>认证参数</summary><code>登录域：{selectedAuth?.loginDomain || selected.profile.loginDomain || '自动'} · 方式：{selected.profile.authMethod}</code></details>
                  </div>}
                  {connectionError && (
                    <div
                      className="vpn-notice danger vpn-connection-error"
                      role="alert"
                    >
                      <details className="vpn-error-detail" open>
                        <summary>{fromAttempt && errorDetail?.serverCode === connectionError ? '网关代码' : '原始错误'}
                          {fromAttempt && [errorDetail?.stage, errorDetail?.endpoint,
                            errorDetail?.tunnelStatus && '隧道状态 ' + errorDetail.tunnelStatus,
                            errorDetail?.serverCode && errorDetail.serverCode !== connectionError && '网关代码 ' + errorDetail.serverCode]
                          .filter(Boolean).map((field,index)=><span key={index}>{field}</span>)}</summary>
                        <pre>{connectionError}</pre>
                      </details>
                      <div className="vpn-failure-actions">
                        <button type="button" className="vpn-text-button" onClick={async () => {
                          try { await navigator.clipboard.writeText(connectionError); toast.success('已复制原文'); }
                          catch(e) { toast.error(vpnErrorText(e)); }
                        }}><Copy size={13} />复制原文</button>
                        {fromAttempt && selectedDiagnostic?.attempt && <button type="button" className="vpn-text-button"
                          onClick={()=>showRecord()}>本次日志</button>}
                        {fromAttempt && selectedDiagnostic?.attempt && selectedDiagnostic.mode === 'full' && selected.profile.protocol !== 'softether' &&
                          <button type="button" className="vpn-text-button" onClick={()=>showRecord(true)}>查看请求和响应</button>}
                      </div>
                      {fromAttempt && selectedProtected && state.state === 'failed' && (
                        <div>
                          <p>VPN 异常断开，此接入的已知资源暂时受保护。重新连接可恢复 VPN，或停止此接入并恢复普通分流。</p>
                          <button type="button" className="vpn-button compact" disabled={busy}
                            onClick={() => run(async () => { await window.electronAPI.corporateVpn.disconnect(selected.id); await refresh(); })}>恢复普通分流</button>
                        </div>
                      )}
                      {fromAttempt &&
                        [
                          'TLS_UNTRUSTED',
                          'TLS_CERT_CHANGED',
                          'TLS_CERT_EXPIRED',
                          'TLS_CERT_NOT_YET_VALID',
                        ].includes(state.error || '') &&
                        !active && (
                          <button
                            type="button"
                            className="vpn-button compact"
                            disabled={busy}
                            onClick={() => openEditor(selected.profile, 'advanced')}
                          >
                            <ShieldCheck size={14} />
                            {tunnelCertificateError ? '配置隧道指纹' : '检查网关证书'}
                          </button>
                        )}
                    </div>
                  )}
                  <form
                    key={selectedId}
                    className="vpn-login-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (connectDisabled) return;
                      if (!password && !passwordSaved && selected.profile.authMethod !== 'auth/smsCheckCode') {
                        setMissingPassword(true);
                        event.currentTarget.querySelector<HTMLInputElement>('#vpn-login-password')?.focus();
                        return;
                      }
                      setMissingPassword(false);
                      setPassword('');
                      setReveal(false);
                      void sessionAction(() => connect(selected.id, password));
                    }}
                  >
                    {!selectedActive && !needsLoginChoice && selected.profile.authMethod !== 'auth/smsCheckCode' && (
                      <div className="vpn-field">
                        <div className="vpn-password-label">
                          <label htmlFor="vpn-login-password">登录密码</label>
                          <label
                            className="vpn-remember-option"
                            title={
                              snapshot.encryptionAvailable
                                ? '使用系统加密保存，不包含验证码'
                                : '当前系统加密不可用'
                            }
                          >
                            <input
                              type="checkbox"
                              className="w-4 h-4 rounded text-blue-600 focus:ring-0"
                              aria-label="加密记住密码"
                              checked={selected.profile.rememberPassword}
                              disabled={busy || active || !snapshot.encryptionAvailable}
                              onChange={(event) =>
                                storePassword(event.target.checked)
                              }
                            />
                            加密记住密码
                          </label>
                        </div>
                        <div className="vpn-password-input">
                          <input
                            type={reveal ? 'text' : 'password'}
                            aria-label="登录密码"
                            aria-invalid={missingPassword}
                            aria-describedby={missingPassword ? 'vpn-password-hint' : undefined}
                            aria-required={!passwordSaved}
                            id="vpn-login-password"
                            autoComplete="off"
                            placeholder={
                              passwordSaved
                                ? '留空使用已保存的密码'
                                : '输入本次连接的密码'
                            }
                            value={password}
                            disabled={busy}
                            onChange={(event) => {
                              setPassword(event.target.value);
                              setMissingPassword(false);
                            }}
                          />
                          <button
                            type="button"
                            aria-label={reveal ? '隐藏密码' : '显示密码'}
                            onClick={() => setReveal(!reveal)}
                          >
                            {reveal ? <EyeOff size={17} /> : <Eye size={17} />}
                          </button>
                        </div>
                        {missingPassword && <small id="vpn-password-hint" role="alert">请输入密码</small>}
                      </div>
                    )}
                    {!selectedActive && !needsLoginChoice && selected.profile.authMethod === 'auth/smsCheckCode' && (
                      <div className="vpn-notice">
                        <KeyRound size={17} />
                        <p>连接后按提示输入短信验证码，无需填写密码。</p>
                      </div>
                    )}
                    {active && state.profileId === selected.id && selectedState !== 'connected' && (
                      <div className="vpn-session-status" role="status">
                        <VpnSignal state={selectedState} size={25}/>
                        <div>
                          <strong>{state.preparingRouting ? '正在准备分流' : labels[selectedState]}</strong>
                          <p>{selectedState === 'stopping' ? '正在关闭隧道并恢复网络设置。'
                            : state.preparingRouting ? '分流就绪后自动登录 VPN，准备期间可以取消。'
                            : selectedState === 'waiting_user' ? '请完成弹窗中的身份验证。'
                            : '连接过程中可以随时取消。'}</p>
                        </div>
                      </div>
                    )}
                    {selectedState === 'connected' && selected.profile.protocol === 'atrust' && <ATrustStatus key={selected.profile.id} state={state} now={healthClock} />}
                    {selectedState !== 'connected' && (!needsLoginChoice || selectedActive) && <div className="vpn-connect-actions">
                      <div className="vpn-credential-summary">
                        {selected.profile.authMethod !== 'auth/smsCheckCode' && <>
                        <p>
                          <LockKeyhole size={13} />
                          {passwordSaved
                            ? '密码已加密保存，下次连接可留空'
                            : selected.profile.rememberPassword
                              ? '连接时自动加密保存密码'
                              : '密码仅用于本次连接'}
                        </p>
                        {!active && selected.profile.rememberPassword && !!password && (
                          <button
                            type="button"
                            className="vpn-text-button"
                            disabled={busy}
                            onClick={() => storePassword(true)}
                          >
                            保存密码
                          </button>
                        )}
                        </>}
                      </div>
                      {selectedActive ? (
                        <button
                          type="button"
                          className="vpn-button"
                          disabled={selectedState === 'stopping'}
                          onClick={() => void sessionAction(() => disconnect(selected.profile))}
                        >
                          <Unplug size={16} />
                          {selectedState === 'stopping' ? '正在断开' : '取消连接'}
                        </button>
                      ) : (
                        <button
                          type="submit"
                          className="vpn-button primary"
                          disabled={connectDisabled}
                        >
                          {pending === 'starting' ? <VpnSignal state="starting" size={16}/> : <Plug size={16} />}
                          {pending === 'starting' ? '正在准备' : '连接 VPN'}
                        </button>
                      )}
                    </div>}
                  </form>
                  <div className="vpn-diagnostics-bar">
                    <button type="button" className="vpn-text-button" onClick={()=>showRecord()}>
                      连接日志<ChevronRight size={13}/>
                    </button>
                    {selected.profile.protocol !== 'softether' && <div>
                      <button type="button" className="vpn-text-button"
                        onClick={()=>showRecord(true)}>HTTP 收发</button>
                      <button type="button" className="vpn-text-button" aria-label="诊断设置"
                        title={selected.profile.diagnosticMode === 'full' ? 'HTTP 正文记录已开启' : '诊断设置'}
                        onClick={() => openEditor(selected.profile, 'advanced')}><Settings2 size={14}/></button>
                    </div>}
                    {selectedDiagnostic?.error && <p role="alert">{selectedDiagnostic.error}</p>}
                  </div>
                </div>
              </section>
              <VpnAddressPanel key={selected.id} profile={selected.profile} snapshot={snapshot} rows={resourceRows}
                busy={busy || authLookup?.pending === true || (selectedActive && state.state !== 'connected')} running={coreState==='running'} value={addressCheck.id===selected.id ? addressCheck.value : ''}
                change={value=>setAddressCheck({id:selected.id,value})} add={addWebsite} select={showProfile}/>
              <section className="vpn-routing-overview" aria-label="当前流量去向">
                <div className="vpn-routing-overview-heading">
                  <div><span className="vpn-eyebrow">流量去向</span>
                    <h3>{vpnTrafficModes.find((m) => m.id === (selected.profile.trafficMode || 'split'))?.name}</h3></div>
                  <button className="vpn-button compact" disabled={busy} onClick={() => openEditor(selected.profile, 'routing')}
                    title={active ? '查看高级分流（连接期间只读）' : '调整流量去向、域名、IP 和固定解析'}>
                    <Settings2 size={14} />高级分流
                  </button>
                </div>
                {defaultProfile && defaultProfile.id !== selected.id && <p className="vpn-field-hint" role="status">
                  公网目前使用「{defaultProfile.name}」的策略。公司地址按各接入的规则处理。
                </p>}
                <div className="vpn-outlet-grid">
                  {([
                    { label: '公司资源', icon: Network, outlet: 'vpn' as const },
                    { label: '国内公网', icon: Globe2, outlet: vpnRouting(effectivePublicPolicy!, publicProxy.enabled).domestic },
                    { label: '国外网站', icon: Waypoints, outlet: vpnRouting(effectivePublicPolicy!, publicProxy.enabled).foreign },
                  ]).map(({ label, icon: Icon, outlet }) => {
                    const connected = selectedState === 'connected';
                    const actual = !connected && label === '公司资源' && !selectedProtected ? 'normal' : !defaultProfile && !connected && label !== '公司资源'
                      ? (publicProxy.enabled && (label === '国外网站' || publicProxy.mode === 'global') ? 'proxy' : 'direct') : outlet;
                    return <div className={`vpn-outlet-item ${actual}`} key={label}>
                      <span className="vpn-outlet-icon"><Icon size={18} /></span><span className="vpn-outlet-label">{label}</span>
                      <strong>{actual === 'normal' ? '普通分流' : actual === 'vpn' ? 'VPN 隧道' : actual === 'proxy' ? '公网代理' : '本机直连'}</strong>
                      <small>{actual === 'normal' ? '此接入未接管流量' : actual === 'vpn' ? label !== '公司资源' && defaultProfile ? defaultProfile.name : connected ? selected.name : '连接未就绪 · 已知目标受保护'
                        : actual === 'proxy' ? `${publicProxy.name || '当前节点'}${coreState !== 'running' ? ' · 未启动' : ''}` : '保留本地网络出口'}</small>
                    </div>;
                  })}
                </div>
                <div className="vpn-discovery-note"><ShieldCheck size={15} /><p>
                  {(selected.profile.trafficMode || 'split') === 'split' && selected.profile.autoDiscoverPrivate !== false
                    ? selected.profile.protocol === 'softether'
                      ? linux ? 'TCP 会在连接时自动选择出口。' : '内网地址会自动识别。使用 UDP 或 ping 时，请先开启 TUN。'
                      : '内网地址会自动识别。可在上方检查具体地址，按需添加。'
                    : selected.profile.protocol === 'softether' ? 'SoftEther 自动发现部分网络，公司其他资源可手动补充。'
                    : resources?.targets.length ? `已读取 ${resources.targets.length} 条网关资源；手动补充规则优先。`
                    : '连接后自动读取公司资源；只知道业务网址或服务器 IP，也可以手动添加。'}
                </p></div>
                {!!snapshot.discoveredTargets?.[selected.id]?.length && (
                  <div className="vpn-learned-summary">
                    <span>此接入已自动识别 {snapshot.discoveredTargets[selected.id].length} 个 TCP 目标；新会话会重新验证路径。</span>
                    <button className="vpn-button compact" disabled={active || busy}
                      title={active ? '断开 VPN 后可清空自动识别记录' : '清空此接入的自动识别记录，保留手动规则'}
                      onClick={() => run(async () => { await window.electronAPI.corporateVpn.clearDiscoveredTargets(selected.id); await refresh(); })}>清空识别记录</button>
                  </div>
                )}
              </section>
              <section className="vpn-resource-card">
                <div
                  ref={tabStrip} className="vpn-detail-tabs bw-sliding"
                  role="tablist"
                  aria-label="接入详情"
                >
                  <button
                    type="button"
                    role="tab"
                    id="vpn-resources-tab"
                    aria-controls="vpn-resources-panel"
                    aria-selected={detailTab === 'resources'}
                    onClick={() => setDetailTab('resources')}
                  >
                    <Waypoints size={15} />
                    接入资源<span>{resourceRows.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    id="vpn-help-tab"
                    aria-controls="vpn-help-panel"
                    aria-selected={detailTab === 'help'}
                    onClick={() => setDetailTab('help')}
                  >
                    <HelpCircle size={15} />
                    连接说明
                  </button>
                </div>
                {detailTab === 'resources' ? (
                  <VpnResourceList key={selected.id} rows={resourceRows} dns={resources?.dnsServers}
                    connected={selectedState==='connected'} softEther={selected.profile.protocol==='softether'}/>
                ) : (
                  <div
                    id="vpn-help-panel"
                    role="tabpanel"
                    aria-labelledby="vpn-help-tab"
                    className="vpn-help-body"
                  >
                    <div>
                      <span>01</span>
                      <section>
                        <h4>保存配置，直接连接</h4>
                        <p>
                          保存不会重连当前代理。点击连接时自动准备必要的分流配置；配置未变化时直接连接。
                        </p>
                      </section>
                    </div>
                    <div>
                      <span>02</span>
                      <section>
                        <h4>连接并完成身份验证</h4>
                        <p>动态码、短信和图片验证码会在连接时弹出。</p>
                      </section>
                    </div>
                    <div>
                      <span>03</span>
                      <section>
                        <h4>让更多应用自动分流</h4>
                        <p>
                          {linux ? '浏览器、curl 或 SSH 可通过本机代理入口访问企业 IPv4 TCP 资源。' : <>浏览器可使用系统代理；无参数 curl、SSH
                          等软件需在首页开启 TUN。{selected.profile.protocol === 'softether'
                            ? 'SoftEther 支持 IPv4 TCP、UDP 和 ping，首次访问无需预先学习目标。'
                            : '当前支持 IPv4 TCP，ping 不作为连通性判断依据。'}</>}
                        </p>
                      </section>
                    </div>
                  </div>
                )}
              </section>
              <details className="vpn-proxy-card">
                <summary className="vpn-proxy-toggle"><span>单独为应用设置代理</span><ChevronDown size={16} /></summary>
                <div className="vpn-proxy-heading">
                  <div>
                    <p>{linux ? '在应用的代理设置中填写以下信息。' : '如果 Xshell 等应用没有使用系统代理，可以在应用内填写以下信息。'}</p>
                  </div>
                  <span
                    className={`vpn-state-badge ${coreState === 'running' ? 'connected' : ''}`}
                    role="status"
                  >
                    <Circle size={11} />
                    {coreState === 'running'
                      ? '代理运行中'
                      : coreState === 'starting'
                        ? '代理启动中'
                        : coreState === 'stopping'
                          ? '代理停止中'
                          : '代理未运行'}
                  </span>
                </div>
                <dl className="vpn-proxy-fields">
                  <div>
                    <dt>类型</dt>
                    <dd>SOCKS5</dd>
                  </div>
                  <div>
                    <dt>地址</dt>
                    <dd>
                      <code>127.0.0.1</code>
                      <button
                        className="vpn-icon-button"
                        type="button"
                        aria-label="复制代理地址"
                        title="复制代理地址"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText('127.0.0.1');
                            toast.success('代理地址已复制');
                          } catch {
                            toast.error('复制失败，请手动复制代理地址');
                          }
                        }}
                      >
                        <Copy size={15} />
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>端口</dt>
                    <dd aria-live="polite">
                      <code>{settings.mixedPort}</code>
                      <button
                        className="vpn-icon-button"
                        type="button"
                        aria-label="复制代理端口"
                        title="复制代理端口"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              String(settings.mixedPort),
                            );
                            toast.success('代理端口已复制');
                          } catch {
                            toast.error('复制失败，请手动复制代理端口');
                          }
                        }}
                      >
                        <Copy size={15} />
                      </button>
                    </dd>
                  </div>
                </dl>
                <p className="vpn-proxy-hint">
                  {settings.inboundAuth
                    ? '已启用代理认证，账号和密码见「设置」。'
                    : '无需代理账号密码。'}
                  {coreState !== 'running'
                    ? '连接 VPN 时会自动启动本地分流服务，无需代理节点。'
                    : '访问公司资源前，请保持 VPN 已连接。'}
                </p>
                <p className="vpn-proxy-hint">
                  {settings.tunEnabled
                    ? '已开启 TUN，使用自动接管的软件可以不单独设置代理。'
                    : linux ? '请在应用中选择 SOCKS5，并填写以上地址和端口。' : '未开启 TUN，Xshell 需要在会话中选择 SOCKS5 并填写以上地址和端口。'}
                </p>
              </details>
            </div>
          )}
        </div>
      )}
      {editor && (
        <VpnProfileEditor
          profile={editor}
          initialTab={editorTab}
          readOnly={!['idle', 'failed'].includes(stateFor(editor.id).state)}
          passwordSaved={!!snapshot.passwordSaved?.[editor.id]}
          encryptionAvailable={snapshot.encryptionAvailable}
          onClose={() => setEditor(undefined)}
          canConnect={snapshot.state.coreAvailable !== false}
          onSaved={async (profile, { keepOpen, connectPassword } = {}) => {
            const updated = await refresh();
            // A filter for the previous company can otherwise hide the newly saved login.
            setSearch('');
            setMissingPassword(false);
            setPassword('');
            setReveal(false);
            setActionError('');
            setSelectedId(profile.id);
            setEditor(keepOpen ? profile : undefined);
            if (connectPassword && !keepOpen) {
              const saved = updated.profiles.find(p => p.id === profile.id);
              if (!saved || saved.username !== profile.username || saved.protocol !== profile.protocol ||
                saved.gateway.host !== profile.gateway.host || saved.gateway.port !== profile.gateway.port ||
                saved.loginDomain !== profile.loginDomain || saved.authMethod !== profile.authMethod) {
                toast.error('接入配置已变化，请核对后重新连接');
                return;
              }
              void sessionAction(() => connect(profile.id, connectPassword), profile.id);
            }
          }}
        />
      )}
      {addPickerOpen && (
        <Portal>
          <AddTypePicker
            onClose={() => setAddPickerOpen(false)}
            onPickCorporate={(protocol) => {
              setAddPickerOpen(false);
              openEditor(newVpnProfile(protocol));
            }}
            onPickEngine={() => {
              setAddPickerOpen(false);
              setEngineEditorFor(null);
            }}
          />
        </Portal>
      )}
      {engineEditorFor !== undefined && (
        <VpnProfileEditorModal
          profile={engineEditorFor}
          onSave={async (profile) => {
            const ok = await window.electronAPI.vpn.saveProfile(profile);
            if (ok) {
              await refreshEngineProfiles();
              setSelectedId(engineKey(profile.id));
              toast.success('VPN 账号已保存');
            } else {
              toast.warn('保存失败:名称与服务器为必填项');
            }
            setEngineEditorFor(undefined);
          }}
          onClose={() => setEngineEditorFor(undefined)}
        />
      )}
    </div>
  );
};

function CompanyProviders({ onPick }: { onPick: (protocol: VpnProtocol) => void }) {
  return (
    <div className="vpn-type-primary-grid">
      {vpnProviderList.map((provider) => (
        <button
          key={provider.id}
          type="button"
          className="vpn-provider-option vpn-type-primary"
          onClick={() => onPick(provider.id)}
        >
          <span className={`vpn-provider-mark ${provider.tone}`} aria-hidden="true">{provider.mark}</span>
          <span className="vpn-type-copy">
            <strong>{provider.name}</strong>
            <small>{provider.description}</small>
          </span>
          <ArrowRight className="vpn-type-arrow" size={16} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

/** 类型选择弹层:独立组件——useModalExit 的开/关状态随挂载/卸载自然复位。
 *  若放在常驻页面组件体内,关闭一次后 exiting/closingRef 残留,再次打开会
 *  以收场隐身终态渲染(弹层在 DOM 里但不可见)。 */
const AddTypePicker: React.FC<{
  onClose: () => void;
  onPickCorporate: (protocol: VpnProtocol) => void;
  onPickEngine: () => void;
}> = ({ onClose, onPickCorporate, onPickEngine }) => {
  const { exiting, requestClose, exitRef } = useModalExit(onClose);
  const backdrop = useBackdrop(requestClose);
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const experimentalId = useId();
  const [showExperimental, setShowExperimental] = useState(false);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => previous?.focus();
  }, []);
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
    }
    if (event.key !== 'Tab') return;
    const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []);
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first?.focus();
    }
  };
  // 防双击穿透:刚打开 350ms 内忽略类型行点击(第二击可能落在位置重叠的行上)
  const openedAtRef = useRef(0);
  if (openedAtRef.current === 0) openedAtRef.current = Date.now();
  const clickGuard = () => Date.now() - openedAtRef.current < 350;
  return (
    <div
      ref={exitRef}
      {...backdrop}
      className={`vpn-modal-backdrop no-drag ${modalOverlayClass(exiting)}`}
    >
      <div ref={root} className={`vpn-surface vpn-type-picker ${modalPopClass(exiting)}`} role="dialog" aria-modal="true" aria-label="选择接入类型" aria-labelledby={titleId} aria-describedby={descriptionId} onKeyDown={handleKeyDown}>
        <div className="vpn-type-picker-header">
          <span className="vpn-type-picker-icon"><Network size={21} /></span>
          <div>
            <h2 id={titleId}>选择接入类型</h2>
            <p id={descriptionId}>选择公司提供的接入方式，继续填写网关和账号。</p>
          </div>
          <ModalCloseX onClick={requestClose} label="关闭接入类型选择" />
        </div>
        <div className="vpn-type-picker-body">
          <section aria-label="企业接入">
            <div className="vpn-type-section-heading"><h3>企业接入</h3><span>按公司网关类型选择</span></div>
            <CompanyProviders onPick={protocol => { if (!clickGuard()) onPickCorporate(protocol); }} />
          </section>
          <section className="vpn-type-experimental" aria-label="更多接入方式">
            <button className="vpn-type-disclosure" type="button" aria-expanded={showExperimental} aria-controls={experimentalId} onClick={() => setShowExperimental(value => !value)}>
              <span className="vpn-type-disclosure-copy"><strong>更多接入方式 <span className="vpn-type-experimental-badge">实验功能</span></strong><small>使用密钥配置 WireGuard 隧道</small></span>
              <ChevronDown size={17} className={showExperimental ? 'is-expanded' : ''} aria-hidden="true" />
            </button>
            <div id={experimentalId} hidden={!showExperimental}>
              {showExperimental && <>
                <p className="vpn-type-experimental-note" role="note">WireGuard 为实验功能，启用配置后请确认内网资源可用。</p>
                <div className="vpn-type-engine-grid">
                  <button
                    type="button"
                    className="vpn-provider-option vpn-type-engine"
                    onClick={() => { if (clickGuard()) return; onPickEngine(); }}
                  >
                    <span className="vpn-provider-mark neutral" aria-hidden="true">WG</span>
                    <span className="vpn-type-copy">
                      <strong>WireGuard</strong>
                      <small>使用密钥和内网网段配置隧道</small>
                    </span>
                    <ChevronRight className="vpn-type-arrow" size={15} aria-hidden="true" />
                  </button>
                </div>
              </>}
            </div>
          </section>
        </div>
        <p className="vpn-type-picker-footer"><HelpCircle size={14} aria-hidden="true" />不确定接入类型？请向网络管理员确认。</p>
      </div>
    </div>
  );
};

export const VpnAccessStatus: React.FC<{
  onOpen: () => void;
  showSummary?: boolean;
}> = ({ onOpen, showSummary = true }) => {
  const { snapshot, transition } = useVpnSnapshot();
  const { state } = snapshot;
  const pending = snapshot.profiles.map(profile => transition(profile.id)).find(Boolean);
  const connectedCount = Object.values(snapshot.states).filter(s => s.state === 'connected').length;
  const status = state.challenge ? 'waiting_user' : pending ??
    (connectedCount > 0 && state.state === 'idle' ? 'connected' : state.state);
  const challengeName = snapshot.profiles.find(p => p.id === state.challenge?.profileId)?.name;
  const [challengeOpen, setChallengeOpen] = useState(true);
  const challengeRoot = useRef<HTMLDivElement>(null);
  // 保留最后一帧直到验证弹窗收起。用户已收起的验证不再闪现。
  const [challengeView, setChallengeView] = useState(state.challenge);
  const challengeExiting = !!challengeView && !state.challenge;
  const challengeExitRef = useFinishExit(challengeExiting, () => setChallengeView(undefined));
  const challengeBackdrop = useBackdrop(() => setChallengeOpen(false));
  useEffect(() => {
    if (state.challenge) setChallengeView(state.challenge);
  }, [state.challenge]);
  useEffect(() => {
    if (state.challenge) setChallengeOpen(true);
  }, [state.challenge?.profileId, state.challenge?.generation, state.challenge?.id]);
  useEffect(() => {
    if (!state.challenge || !challengeOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setChallengeOpen(false);
      }
      if (event.key !== 'Tab') return;
      const elements = Array.from(
        challengeRoot.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled)',
        ) || [],
      );
      const first = elements[0],
        last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    (challengeRoot.current?.querySelector<HTMLElement>('input') || challengeRoot.current?.querySelector<HTMLElement>('button'))?.focus();
    document.addEventListener('keydown', listener);
    return () => {
      document.removeEventListener('keydown', listener);
      previous?.focus();
    };
  }, [challengeOpen, state.challenge?.profileId, state.challenge?.generation, state.challenge?.id]);
  return (
    <>
      {(showSummary || (state.challenge && !challengeOpen)) && (state.profileId || snapshot.profiles.length > 0) && (
        <button onClick={() => state.challenge ? setChallengeOpen(true) : onOpen()} className="vpn-surface vpn-global-status">
          <VpnSignal state={status} size={14}/>
          <span>企业 VPN</span>
          {state.challenge ? <span className="vpn-global-hint">继续填写验证码</span> :
            connectedCount > 0 && status === 'connected'
              ? <span className="bw-tag" data-status="connected">已连接 {connectedCount} 个</span>
              : <ConnectionBadge state={status} showIcon={!inProgress(status)}/>}
          <ArrowRight size={13} />
        </button>
      )}
      {challengeView && (
        <Portal>
          <div
            ref={challengeExitRef}
            {...challengeBackdrop}
            className={`vpn-modal-backdrop vpn-challenge-backdrop no-drag ${modalOverlayClass(challengeExiting)}`}
            style={{ display: challengeOpen ? undefined : 'none' }}
          >
            <div
              className={`vpn-surface vpn-auth-dialog ${modalPopClass(challengeExiting)}`}
              ref={challengeRoot}
              role="dialog"
              aria-modal="true"
              aria-label="VPN 身份验证"
            >
              <div className="vpn-auth-label">
                <ShieldCheck size={16} />
                <span className="flex-1">VPN 身份验证{challengeName ? ` · ${challengeName}` : ''}</span>
                <button type="button" className="vpn-icon-button" aria-label="收起身份验证" title="稍后继续填写" onClick={() => setChallengeOpen(false)}><X size={17} /></button>
              </div>
              <ChallengeForm
                key={`${challengeView.profileId}:${challengeView.generation}:${challengeView.id}`}
                challenge={challengeView}
                onDismiss={() => setChallengeOpen(false)}
                onSubmit={(value) =>
                  window.electronAPI.corporateVpn
                    .respond(challengeView.id, challengeView.generation, value, challengeView.profileId)
                }
              />
            </div>
          </div>
        </Portal>
      )}
    </>
  );
};

function ChallengeForm({
  challenge,
  onSubmit,
  onDismiss,
}: {
  challenge: VpnChallenge;
  onSubmit: (value: string) => Promise<void>;
  onDismiss: () => void;
}) {
  const [value, setValue] = useState('');
  const [points, setPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [time, setTime] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const pending = useRef(false);
  const mounted = useRef(true);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => setTime(Date.now()), 1000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, []);
  const expired = time >= challenge.expiresAt;
  const submit = async (answer: () => string) => {
    if (pending.current) return;
    if (Date.now() >= challenge.expiresAt) {
      setTime(Date.now());
      return;
    }
    pending.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      await onSubmit(answer());
    } catch (error) {
      if (mounted.current) {
        pending.current = false;
        setSubmitting(false);
        setSubmitError(error instanceof Error ? error.message : String(error));
      }
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (challenge.kind === 'structured' ? !points.length : challenge.kind !== 'confirm-sms' && !value) return;
        void submit(() => challenge.kind === 'confirm-sms'
          ? 'confirm'
          : challenge.kind === 'structured'
            ? captchaAnswer(points, dimensions.width, dimensions.height)
            : value);
      }}
      className="space-y-4"
    >
      <h3 className="text-base font-semibold">{challenge.title}</h3>
      <p className="text-xs text-slate-600 dark:text-slate-400" role="timer" aria-label="本轮验证剩余时间">
        本轮验证剩余 {Math.max(0, Math.ceil((challenge.expiresAt - time) / 1000))} 秒
      </p>
      <p className="vpn-field-hint">可先收起，稍后继续填写。取消连接后重试会开始新一轮计时。</p>
      {expired && <p className="vpn-inline-error" role="status">本轮验证已超时，请取消后重新连接。</p>}
      {submitError && <p className="vpn-inline-error" role="alert">{submitError}</p>}
      {challenge.imageBase64 && (
        <div>
          <div className="relative inline-block">
            <img
              alt="服务器验证码"
              onLoad={(e) =>
                setDimensions({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight,
                })
              }
              className="max-w-full"
              src={`data:${['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(challenge.mime || '') ? challenge.mime : 'image/jpeg'};base64,${challenge.imageBase64}`}
              onClick={
                challenge.kind === 'structured'
                  ? (e) => {
                      const img = e.currentTarget,
                        r = img.getBoundingClientRect();
                      setPoints([
                        ...points,
                        {
                          x: Math.max(
                            0,
                            Math.min(
                              img.naturalWidth - 1,
                              Math.round(
                                ((e.clientX - r.left) * img.naturalWidth) /
                                  r.width,
                              ),
                            ),
                          ),
                          y: Math.max(
                            0,
                            Math.min(
                              img.naturalHeight - 1,
                              Math.round(
                                ((e.clientY - r.top) * img.naturalHeight) /
                                  r.height,
                              ),
                            ),
                          ),
                        },
                      ]);
                    }
                  : undefined
              }
            />
            {challenge.kind === 'structured' &&
              points.map((point, i) => (
                <span
                  key={i}
                  className="absolute pointer-events-none w-6 h-6 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center -translate-x-1/2 -translate-y-1/2"
                  style={{
                    left: `${(point.x / dimensions.width) * 100}%`,
                    top: `${(point.y / dimensions.height) * 100}%`,
                  }}
                >
                  {i + 1}
                </span>
              ))}
          </div>
          {challenge.kind === 'structured' && (
            <p className="text-xs mt-2">
              已选择 {points.length} 个点{' '}
              <button
                type="button"
                className="text-blue-500"
                onClick={() => setPoints([])}
              >
                重新选择
              </button>
            </p>
          )}
        </div>
      )}
      {!['structured', 'confirm-sms'].includes(challenge.kind) && (
        <input
          aria-label="验证码"
          autoFocus
          autoComplete="off"
          className={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      {challenge.kind === 'otp-or-sms' && (
        <button
          type="button"
          className="vpn-text-button"
          disabled={expired || submitting}
          onClick={() => void submit(() => SWITCH_TO_SMS)}
        >
          切换到短信认证
        </button>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={button}
          onClick={() =>
            window.electronAPI.corporateVpn
              .disconnect(challenge.profileId)
              .catch((e) => toast.error(String(e)))
          }
        >
          取消连接
        </button>
        <button type="button" className={button} onClick={onDismiss}>稍后填写</button>
        <button
          type="submit"
          className={button + ' primary'}
          disabled={
            expired ||
            submitting ||
            (challenge.kind === 'structured' && !points.length) ||
            (!['structured', 'confirm-sms'].includes(challenge.kind) && !value)
          }
        >
          {submitting ? '正在提交…' : challenge.kind === 'confirm-sms' ? '发送短信' : '提交验证码'}
        </button>
      </div>
    </form>
  );
}
