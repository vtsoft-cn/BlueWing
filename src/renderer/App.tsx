import React, { useState, useEffect, useRef, useLayoutEffect, useMemo } from 'react';
import { quickLatency } from '../utils/nodeSpeed';
import { usePageHandoff } from './hooks/handoff';
import { listenForChoiceDrags } from './hooks/choiceDrag';
import { useWingFlight } from './appearance/wingFlight';
import { Sidebar, NavTab, primaryPage, SectionNavigation } from './components/Sidebar';
import { CredentialStorageNotice } from './components/CredentialStorageNotice';
import { PageHeader } from './components/PageHeader';
import { ToastHost, toast } from './components/Toast';
import { ConfirmDialogHost, confirmDialog } from './components/ConfirmDialog';
import { DEFAULT_SCENE, type Appearance } from '../types/appearance';
import { PhotoEditor, WindowBackdrop, type PreviewPage } from './appearance/WindowBackdrop';
import { useWindowPhoto } from './appearance/useWindowPhoto';
import { connectionLook } from '../utils/windowPhoto';
import { AppearancePanel } from './appearance/AppearancePanel';
import { normalizeAppearance } from '../utils/appearance';
import { applyAppearance } from './appearance/applyAppearance';
import { PathExplorer } from './overview/PathExplorer';
import { NetworkHistory, ProxyStatus, useNetworkCare, type HistoryFilter } from './overview/NetworkHistory';
import { PendingChanges, useTaskGuard } from './overview/TaskGuard';
import { DiagnosticReturn, focusDiagnosticMatch, type DiagnosticMatch } from './overview/DiagnosticMatch';
import { WindowActivities } from './overview/WindowActivities';
import { useWebsiteTest } from './overview/useWebsiteTest';
import { QualityPanel, useQuality } from './overview/QualityPanel';
import { useExitChange, ExitNotice } from './overview/ExitNotice';
import { OutletSwitcher, useOutletShortcut, useOutletStatus } from './overview/OutletSwitcher';
import { createTrafficFeed, noTrafficUpdates } from './overview/history';
import { knownApplication } from './components/AppIdentity';
import { Dashboard } from './pages/Dashboard';
import { useRecording } from './hooks/useRecording';
import './pages/logs.css';
import type { ApplyChoice, LogFocus } from '../types/networkCare';
import { settingsReload } from '../utils/networkSettings';
import { useUpdateBadge } from './hooks/useAppUpdates';
import { VpnAccess, VpnAccessStatus } from './pages/VpnAccess';
import {
  ProxyNode,
  SubscriptionView,
  RouteRule,
  AppRule,
  DnsConfig,
  AppSettings,
  TrafficStats,
} from '../types';

const Nodes = React.lazy(() => import('./pages/Nodes').then(page => ({ default: page.Nodes })));
const Subscriptions = React.lazy(() => import('./pages/Subscriptions').then(page => ({ default: page.Subscriptions })));
const Diagnostics = React.lazy(() => import('./overview/Diagnostics').then(page => ({ default: page.Diagnostics })));
const Routing = React.lazy(() => import('./pages/Routing').then(page => ({ default: page.Routing })));
const AppRouting = React.lazy(() => import('./pages/AppRouting').then(page => ({ default: page.AppRouting })));
const DNS = React.lazy(() => import('./pages/DNS').then(page => ({ default: page.DNS })));
const Backup = React.lazy(() => import('./pages/Backup').then(page => ({ default: page.Backup })));
const Settings = React.lazy(() => import('./pages/Settings').then(page => ({ default: page.Settings })));
const SpeedTest = React.lazy(() => import('./pages/SpeedTest').then(page => ({ default: page.SpeedTest })));
const About = React.lazy(() => import('./pages/About').then(page => ({ default: page.About })));
const Logs = React.lazy(() => import('./pages/Logs').then(page => ({ default: page.Logs })));
const WebsiteTest = React.lazy(() => import('./overview/WebsiteTest').then(page => ({ default: page.WebsiteTest })));

// 首帧主题初始值:与 index.html 的早期脚本一致——优先取上次使用的主题设置,首次启动跟随系统
const initialTheme: AppSettings['theme'] = (() => {
  try {
    const t = localStorage.getItem('bluewing:theme');
    if (t === 'dark' || t === 'light' || t === 'system') return t;
  } catch {}
  return 'system';
})();

// Cache only the current look for the first paint. Named themes and all
// authoritative preferences are reloaded from the main-process database.
const lookKey='bluewing:current-look';
function initialAppearance(){
  try{return normalizeAppearance(JSON.parse(localStorage.getItem(lookKey)||'null'));}
  catch{return normalizeAppearance(undefined);}
}
function rememberLook(value:Partial<AppSettings>){
  try{
    if(value.theme) localStorage.setItem('bluewing:theme',value.theme);
    if(value.appearance) localStorage.setItem(lookKey,JSON.stringify({...normalizeAppearance(value.appearance),saved:[]}));
  }catch{ /* The database remains available if browser storage is disabled. */ }
}

const emptyTraffic: TrafficStats = {
  downloadSpeed: 0, uploadSpeed: 0, totalDownload: 0, totalUpload: 0,
  latency: 0, uptime: 0, activeConnections: 0,
};

type SubscriptionTarget = { id: string; review?: boolean; attempt?: string };

export const App: React.FC = () => {
  useEffect(listenForChoiceDrags, []);
  const [currentTab, showTab] = useState<NavTab>('dashboard');
  const [inspection, inspect] = useState<DiagnosticMatch>();
  const [sourceTarget, setSourceTarget] = useState<SubscriptionTarget>();
  // Keep the current page visible while loading a local chunk. A stable
  // boundary outside the keyed page avoids a flash on rapid tab changes.
  const setCurrentTab = React.useCallback((tab: NavTab, visit?: DiagnosticMatch, target?: SubscriptionTarget) => {
    React.startTransition(() => { showTab(tab); inspect(visit); setSourceTarget(target); });
  }, []);
  const updateBadge = useUpdateBadge();
  const photo = useWindowPhoto();
  const [previewPage, setPreviewPage] = useState<PreviewPage | null>(null);
  const editor = currentTab === 'appearance' && photo.active ? previewPage : null;
  const visibleTab = editor ?? currentTab;
  const page = primaryPage(currentTab);
  const scroller = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [currentTab]);
  const rememberHandoff = usePageHandoff(scroller, currentTab);
  useLayoutEffect(() => {
    const area = scroller.current;
    if (!area || !inspection) return;
    if (area.querySelector('[data-diagnostic-match]')) return focusDiagnosticMatch(area);
    // A second locate may first need to clear the local rules filter.
    const frame = requestAnimationFrame(() => focusDiagnosticMatch(area));
    return () => cancelAnimationFrame(frame);
  }, [currentTab, inspection]);
  const previewScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    const area = scroller.current;
    if (editor && area) {
      if (previewScroll.current === null) previewScroll.current = area.scrollTop;
      area.scrollTop = 0;
    } else if (previewScroll.current !== null) {
      if (area && currentTab === 'appearance') {
        area.scrollTop = previewScroll.current;
        area.querySelector<HTMLButtonElement>('.bw-photo-open')?.focus({preventScroll:true});
      }
      previewScroll.current = null;
      setPreviewPage(null);
    }
  }, [editor, currentTab]);
  const [access, setAccess] = useState<{id?: string; website?: string; add?: boolean}>({});
  const openAccess = (id?: string, website?: string) => {
    setAccess({ id, website });
    setCurrentTab('vpn-access');
  };
  const [ruleDraft, setRuleDraft] = useState<string>();
  const openRule = (host?: string) => { setRuleDraft(host); setCurrentTab('routing'); };
  const website = useWebsiteTest(window.electronAPI?.website);
  const quality=useQuality(window.electronAPI?.quality);
  const [focusApp, setFocusApp] = useState<string>();
  const [companyPaths, setCompanyPaths] = useState(false);
  const openPaths = (name?: string, company = false) => {
    setFocusApp(name);
    setCompanyPaths(company);
    setCurrentTab('paths');
  };
  const openSource = (id?:string, review = false) => setCurrentTab('subscriptions', undefined, id ? {id,review} : undefined);
  const openGroup = (id:string) => setCurrentTab('nodes', undefined, {id});
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>({filter:'all',app:''});
  const [logFocus, setLogFocus] = useState<LogFocus>();
  const openLogs = (event?: LogFocus) => { setLogFocus(event); setCurrentTab('logs'); };
  const openSourceLog = (id:string, attempt:string) => {
    setLogFocus(undefined);
    setCurrentTab('logs', undefined, {id,attempt});
  };
  const navigate = (tab: NavTab) => {
    if (tab === 'logs') return openLogs();
    if (tab === 'diagnostics') setFocusApp(undefined);
    if (tab === 'vpn-access') openAccess();
    else if (tab === 'paths') openPaths();
    else if (tab === 'routing') openRule();
    else setCurrentTab(tab);
  };

  const [coreState, setCoreState] = useState<string>('stopped');
  // Reflect preparation immediately, including the time spent restoring the
  // system proxy before the core itself starts stopping. Never fake success.
  const [preparing, setPreparing] = useState<{phase:'starting' | 'stopping'}>();
  const network = useNetworkCare();
  const recording = useRecording();
  const guard = useTaskGuard(coreState === 'running', network.pending);
  // stateChange 事件序号:loadAllData 的 core:getState 快照仅在拉取窗口内无新事件时应用
  const coreEventSeqRef = useRef(0);
  const [coreVersion, setCoreVersion] = useState<string>('1.14.3');
  const [nodes, setNodes] = useState<ProxyNode[]>([]);
  const [activeNodeId, setActiveNodeId] = useState<string>('');
  const [subscriptions, setSubscriptions] = useState<SubscriptionView[]>([]);
  const [rules, setRules] = useState<RouteRule[]>([]);
  const [appRules, setAppRules] = useState<AppRule[]>([]);
  const [dns, setDns] = useState<DnsConfig>({
    mode: 'standard',
    remoteDns: 'https://1.1.1.1/dns-query',
    directDns: '223.5.5.5',
    fakeIpRange: '198.18.0.0/15',
    enableDnsRouting: true,
    servers: [],
  });
  const settingsRevision=useRef(0);
  const [initialLook]=useState(initialAppearance);
  const [settings, setSettings] = useState<AppSettings>({
    theme: initialTheme,appearance:initialLook,
    language: 'zh-CN',
    startOnBoot: false,
    startMinimized: false,
    autoConnectOnLaunch: false,
    closeToTray: true,
    mixedPort: 2080,
    allowLan: false,
    inboundAuth: false,
    systemProxyEnabled: true,
    systemProxyBypassLan: true,
    tunEnabled: false,
    tunMtu: 9000,
    tunStack: 'system',
    tunAutoRoute: true,
    tunStrictRoute: false,
    tunDnsHijack: true,
    tunIPv6: false,
    routingMode: 'rule',
    logLevel: 'info',
    clashApiEnabled: true,
    clashApiPort: 9090,
    testUrl: 'http://cp.cloudflare.com/generate_204',
    testTimeoutMs: 5000,
    testConcurrent: 8,
    webdav: {
      serverUrl: '',
      username: '',
      password: '',
      remotePath: 'BlueWingConnect',
      autoSync: false,
    },
  });

  const [feed] = useState(() => createTrafficFeed(emptyTraffic, knownApplication));
  const showsTraffic = visibleTab === 'dashboard' || currentTab === 'paths' || currentTab === 'app-routing' || currentTab === 'diagnostics';
  const {traffic, history} = React.useSyncExternalStore(showsTraffic ? feed.subscribe : noTrafficUpdates, feed.snapshot);

  // 系统深浅色模式实时跟随(修复:此前无监听,系统切换主题需重启应用才生效)
  const [systemDark, setSystemDark] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  // Load initial data
  const loadAllData = async () => {
    if (!window.electronAPI) return;
    const seqBeforeFetch = coreEventSeqRef.current;
    const oldRevision=settingsRevision.current;
    try {
      const [
        loadedNodes,
        loadedActiveId,
        loadedSubs,
        loadedRules,
        loadedAppRules,
        loadedDns,
        loadedSettings,
        loadedState,
        loadedVer,
      ] = await Promise.all([
        window.electronAPI.nodes.getAll(),
        window.electronAPI.nodes.getActiveId(),
        window.electronAPI.subscriptions.getAll(),
        window.electronAPI.routing.getRules(),
        window.electronAPI.routing.getAppRules(),
        window.electronAPI.dns.get(),
        window.electronAPI.settings.get(),
        window.electronAPI.core.getState(),
        window.electronAPI.core.getVersion(),
      ]);

      if (loadedNodes) setNodes(loadedNodes);
      if (loadedActiveId) setActiveNodeId(loadedActiveId);
      if (loadedSubs) setSubscriptions(loadedSubs);
      if (loadedRules) setRules(loadedRules);
      if (loadedAppRules) setAppRules(loadedAppRules);
      if (loadedDns) setDns(loadedDns);
      if (loadedSettings && oldRevision===settingsRevision.current) {
        setSettings(loadedSettings);
        rememberLook(loadedSettings);
      }
      // coreState 快照仅在拉取期间没有任何 stateChange 事件到达时才应用:
      // 事件是推送语义、必然不旧于快照;否则会出现"删除订阅触发停止→事件已到 stopped,
      // 而被 getVersion 拖慢的 Promise.all 随后用过期的 starting/stopping 快照覆盖",
      // 首页永久卡"连接中"且按钮禁用无法停止(主进程实际早已 stopped)。
      if (loadedState && coreEventSeqRef.current === seqBeforeFetch) setCoreState(loadedState);
      if (loadedVer) setCoreVersion(loadedVer);
    } catch (e) {
      console.error('Error loading initial data:', e);
    }
  };

  useEffect(() => {
    loadAllData();

    if (window.electronAPI) {
      const unsubState = window.electronAPI.core.onStateChange((state) => {
        coreEventSeqRef.current++;
        setPreparing(undefined);
        setCoreState(state);
        if (state !== 'running') feed.clear();
      });
      const unsubTraffic = window.electronAPI.core.onTraffic(feed.publish);
      // 托盘发起的变更(节点切换/系统代理/TUN)同步到 UI
      const unsubNode = window.electronAPI.nodes.onNodeChanged((id) => {
        setActiveNodeId(id);
      });
      // 主进程为节点列表唯一事实源:订阅更新(含后台自动)/备份导入/增删改后统一刷新
      const unsubNodes = window.electronAPI.nodes.onNodesChanged((list) => {
        setNodes(list);
      });
      const unsubSubs = window.electronAPI.subscriptions.onSubsChanged((subs) => {
        setSubscriptions(subs);
      });
      const unsubRules = window.electronAPI.routing.onRulesChanged((rules) => {
        setRules(rules);
      });
      const unsubAppRules = window.electronAPI.routing.onAppRulesChanged((appRules) => {
        setAppRules(appRules);
      });
      const unsubDns = window.electronAPI.dns.onDnsChanged((dnsCfg) => {
        setDns(dnsCfg);
      });
      const unsubSettings = window.electronAPI.settings.onSettingsChanged((s) => {
        ++settingsRevision.current;
        rememberLook(s);
        setSettings(s);
      });

      return () => {
        unsubState();
        unsubTraffic();
        unsubNode();
        unsubNodes();
        unsubSubs();
        unsubRules();
        unsubAppRules();
        unsubDns();
        unsubSettings();
      };
    }
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Theme effect
  const isDark = settings.theme === 'dark' || (settings.theme === 'system' && systemDark);

  const [stylePreview,previewStyle] = useState<Appearance | null>(null);
  const savedAppearance = useMemo(() => normalizeAppearance(settings.appearance), [settings.appearance]);
  const appearance = currentTab==='appearance' && stylePreview ? stylePreview : savedAppearance;
  const dashboardLook = useMemo(() => connectionLook(appearance, photo.hideArt), [appearance, photo.hideArt]);
  useEffect(()=>{if(currentTab!=='appearance')previewStyle(null);},[currentTab]);
  useLayoutEffect(() => applyAppearance(appearance, isDark), [isDark, settings.theme, appearance]);
  const powerState = preparing?.phase ?? coreState;
  const { beginFlight, previewFlight } = useWingFlight(powerState, currentTab === 'dashboard' && !editor, appearance);

  // Connect Toggle
  const handleToggleConnect = async () => {
    if (!window.electronAPI) return;
    const connect = coreState !== 'running';
    const cancelFlight = beginFlight(connect);
    const request = {phase:connect ? 'starting' : 'stopping'} as const;
    if (connect) setPreparing(request);
    let ok = false;
    try {
      ok = connect ? await window.electronAPI.core.start()
        : await window.electronAPI.core.stop(() => setPreparing(request));
    } finally {
      if (!ok) cancelFlight?.();
      // An earlier IPC call may resolve while the opposite action is starting.
      setPreparing(current => current===request ? undefined : current);
    }
  };

  const { change, recent, selectNode: handleSelectNode, selectRecommendation, selectDirect: handleSelectDirect, undo } = useExitChange({
    nodes, activeNodeId, settings, setActiveNodeId, setSettings, confirmReload: guard.confirmReload,
  });


  // Save Routing Rules
  const handleSaveRules = async (newRules: RouteRule[]) => {
    const choice = await guard.choose('sites',{sites:newRules});
    if (!choice) return false;
    setRules(newRules);
    if (window.electronAPI) {
      try {
        const applied = await window.electronAPI.routing.saveRules(newRules, choice);
        guard.refreshUndo();
        if (applied === false) {
          toast.error('规则已保存但未生效，请检查日志');
          return false;
        }
      } catch {
        setRules(await window.electronAPI.routing.getRules());
        toast.error('规则未能应用，请检查日志');
        return false;
      }
    }
    return true;
  };

  // Save App Rules
  const handleSaveAppRules = async (newRules: AppRule[]) => {
    const choice = await guard.choose('apps',{apps:newRules});
    if (!choice) return false;
    setAppRules(newRules);
    if (!window.electronAPI) return true;
    try {
      const applied = await window.electronAPI.routing.saveAppRules(newRules, choice);
      guard.refreshUndo();
      if (applied === false) toast.error('应用规则已保存但未生效，请查看日志');
      return applied !== false;
    } catch {
      const saved = await window.electronAPI.routing.getAppRules().catch(() => null);
      setAppRules(saved ?? appRules);
      toast.error('应用规则未能保存，请重试');
      return false;
    }
  };

  // Save DNS
  const handleSaveDns = async (newDns: DnsConfig) => {
    const choice = await guard.choose('dns',{dns:newDns});
    if (!choice) return false;
    setDns(newDns);
    if (!window.electronAPI) return true;
    try {
      const applied = await window.electronAPI.dns.save(newDns, choice);
      guard.refreshUndo();
      if (applied === false) toast.error('DNS 已保存但未生效，请查看日志');
      return applied !== false;
    } catch {
      const saved = await window.electronAPI.dns.get().catch(() => null);
      setDns(saved ?? dns);
      toast.error('未能保存 DNS 配置，请重试');
      return false;
    }
  };

  // Update Settings
  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    const reload = settingsReload(settings, partial);
    let choice: ApplyChoice | undefined;
    if (partial.routingMode !== undefined || partial.adaptivePublicRouting !== undefined) {
      choice = await guard.choose('sites',{mode:partial.routingMode??settings.routingMode,
        adaptive:partial.adaptivePublicRouting??!!settings.adaptivePublicRouting});
      if (!choice) return false;
    } else if (reload === 'logLevel') {
      choice = await guard.choose('logLevel');
      if (!choice) return false;
    } else if (reload && !await guard.confirmReload(reload)) return false;
    const revision=++settingsRevision.current;
    setSettings(prev => ({ ...prev, ...partial }));
    try {
      if (window.electronAPI && await window.electronAPI.settings.save(partial, choice) === false) {
        toast.error('设置已保存，代理未能应用更改，请查看日志');
        return false;
      }
      if(partial.routingMode!==undefined||partial.adaptivePublicRouting!==undefined)guard.refreshUndo();
      if(revision===settingsRevision.current)rememberLook(partial);
      return true;
    } catch {
      const saved = await window.electronAPI?.settings.get().catch(() => null);
      if(revision===settingsRevision.current){
        setSettings(saved || settings);
        rememberLook(saved||settings);
      }
      toast.error('未能保存设置，请重试');
      return false;
    }
  };

  const policyPage=['routing','app-routing','dns'].includes(currentTab);
  useEffect(() => {
    if (policyPage) guard.refreshUndo();
  }, [policyPage, coreState, network.pending?.phase]);

  // TUN 提权引导:统一走应用内自定义确认框(不使用系统原生对话框)。
  // 覆盖入口:Dashboard/设置页开 TUN 的预检、托盘勾选、主进程兜底拦截事件,
  // 以及连接门禁(context='connect':TUN 已开启但非管理员时点连接,主进程拒绝
  // 启动并弹窗——取消即关闭 TUN 改用系统代理连接,不让 TUN 开关"假开启")
  const handleRequestTunElevation = async (context?: string) => {
    const isConnect = context === 'connect';
    const ok = await confirmDialog({
      title: '启用 TUN 需要管理员权限',
      message: isConnect
        ? '当前 TUN 模式已开启,但应用以普通用户权限运行,连接无法启用 TUN。可以管理员身份重启应用后启用 TUN;或关闭 TUN,本次连接改用系统代理。'
        : '当前应用以普通用户权限运行,TUN 无法生效。可以管理员身份重启应用后启用 TUN(若系统开启 UAC 提示会请求确认一次,静默提升的系统则直接重启);选择取消则不开启 TUN,继续使用系统代理。',
      confirmText: '以管理员身份重启',
      cancelText: isConnect ? '改用系统代理连接' : '取消',
    });
    if (ok) {
      if (window.electronAPI?.tun) {
        await window.electronAPI.tun.enableElevated();
      }
      return;
    }
    if (isConnect && window.electronAPI) {
      // 改用系统代理:以主进程最新设置为基准仅翻转 TUN(订阅闭包里的渲染层
      // settings 可能过期,直接回写会连旧字段一起落库),连接意图保护会自动
      // 补开系统代理;先 await 设置落库再连接,避免门禁重读到旧 tunEnabled
      const cur = await window.electronAPI.settings.get();
      await window.electronAPI.settings.save({ ...cur, tunEnabled: false });
      await window.electronAPI.core.start();
    }
  };

  useEffect(() => {
    const unsubscribe = window.electronAPI?.tun?.onElevationRequired((context) => {
      handleRequestTunElevation(context);
    });
    return unsubscribe;
  }, []);

  const activeNode = nodes.find((n) => n.id === activeNodeId) || nodes[0];
  const outlet = useOutletStatus(nodes, activeNode, settings, coreState === 'running');
  const outletBusy = powerState === 'starting' || powerState === 'stopping' || change?.state === 'switching';
  const picker = useOutletShortcut(outletBusy || !!editor);

  return (
    <div className="bw-workspace h-screen w-screen flex flex-col overflow-hidden">
      <WindowBackdrop scene={appearance.scene || DEFAULT_SCENE} dark={isDark}/>
      {/* Workspace Body: Sidebar 通顶 + 右侧(页头 + 内容);空白区域可拖动窗口 */}
      <div className="bw-layout flex-1 flex overflow-hidden" inert={!!editor || !!picker.source}>
        <Sidebar
          recording={recording.status === 'recording'}
          currentTab={visibleTab}
          updateBadge={updateBadge}
          onSelectTab={navigate}
        />

        {/* Right Column: PageHeader + Main Content */}
        <div className="bw-desk flex-1 flex flex-col overflow-hidden min-w-0">
          <div className="bw-top-frame">
            <PageHeader coreState={powerState} outlet={
              <ExitNotice change={change} undo={undo} name={outlet.displayed?.name ?? '本机直连'}
                latency={powerState === 'running' && outlet.displayed ? quickLatency(outlet.displayed) : undefined}
                choose={picker.launch} busy={outletBusy} expanded={!!picker.source}/>
            }/>
            <WindowActivities page={currentTab} website={website} navigate={navigate}/>
            <VpnAccessStatus onOpen={() => openAccess()} />
          </div>
          <CredentialStorageNotice />

          <React.Suspense fallback={<p role="status">正在打开页面…</p>}>
          {inspection && inspection.page === currentTab && <DiagnosticReturn match={inspection}
            present={((currentTab === 'dns' ? dns.hosts : rules) ?? []).some(row => row.id === inspection.id)}
            back={() => setCurrentTab('diagnostics', inspection)} locate={() => inspect({...inspection})}
            clear={() => inspect(undefined)}/>}
          <main ref={scroller} key={page} data-page={visibleTab} onClickCapture={rememberHandoff}
            className={`flex-1 min-h-0 no-drag ${currentTab === 'vpn-access' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          <div className={`bw-content bw-page-enter ${currentTab === 'vpn-access' ? 'h-full min-h-0' : ''}`}>
            <SectionNavigation currentTab={visibleTab} updateBadge={updateBadge} onSelectTab={navigate}/>
            {['dashboard','diagnostics','system-proxy'].includes(currentTab) &&
              <ProxyStatus proxy={network.proxy} full={currentTab !== 'dashboard'} open={currentTab === 'dashboard' ? undefined : () => navigate('history')}/>}
            {network.pending && ['dashboard','routing','app-routing','dns','history','advanced','website'].includes(currentTab) &&
              <PendingChanges pending={network.pending}/>}
            {policyPage && guard.undo}
            {currentTab === 'history' && <NetworkHistory state={network} control={settings.clashApiEnabled} logs={openLogs}
              value={historyFilter} change={setHistoryFilter}/>}
            {currentTab === 'appearance' && <AppearancePanel hidden={editor === 'dashboard'} onAdjustPhoto={() => setPreviewPage('dashboard')}
              value={savedAppearance} preview={stylePreview} onPreview={previewStyle} mode={settings.theme}
              dark={isDark} onHome={() => navigate('dashboard')} onPreviewFlight={outletBusy ? undefined : previewFlight}
              onChange={(appearance, theme) => handleUpdateSettings({ appearance, theme })} />}
            {currentTab === 'paths' && <PathExplorer nodes={nodes} traffic={traffic}
              running={coreState === 'running'} initialApp={focusApp} initialCompany={companyPaths}
              inspect={name=>{setFocusApp(name);setCurrentTab('diagnostics');}} />}
            {currentTab === 'website' && <WebsiteTest test={website} node={activeNode?.name}
                onNodes={() => navigate('nodes')} onRules={openRule} onDns={() => navigate('dns')}/>}
            {currentTab === 'diagnostics' && <Diagnostics nodes={nodes} rules={rules} settings={settings}
              previous={inspection} inspect={match => { setRuleDraft(undefined); setCurrentTab(match.page, match); }}
              apps={traffic.applications??[]} network={network} paths={openPaths} focus={focusApp} logs={openLogs}
              testing={website.busy || website.pending} onTest={origin => { website.edit(origin); navigate('website'); }}
              activeNodeId={activeNodeId} coreState={coreState} appRules={appRules}
              onAccess={openAccess} onNavigate={navigate} dns={dns} onRule={openRule} />}
            {visibleTab === 'dashboard' && (
              <Dashboard
                website={website}
                coreState={coreState}
                powerState={powerState}
                onToggleConnect={handleToggleConnect}
                nodes={nodes}
                outlet={outlet}
                onChoose={picker.launch}
                traffic={traffic}
                settings={settings}
                onUpdateSettings={handleUpdateSettings}
                onNavigate={navigate}
                onAccess={openAccess}
                onAddAccess={() => { setAccess({ add: true }); setCurrentTab('vpn-access'); }}
                onPaths={openPaths}
                switching={change?.state === 'switching'}
                history={history}
                subscriptions={subscriptions}
                appearance={dashboardLook}
                dark={isDark}
                onRequestTunElevation={handleRequestTunElevation}
              />
            )}

            {currentTab === 'nodes' && (
              <Nodes
                initialGroup={sourceTarget?.id} openSource={openSource}
                navigate={navigate}
                confirmReload={guard.confirmReload}
                running={coreState === 'running'}
                nodes={nodes}
                activeNodeId={activeNodeId}
                onSelectNode={handleSelectNode}
                onSelectDirect={handleSelectDirect}
                directSelected={settings.routingMode === 'direct' || nodes.length === 0}
                pendingExit={change?.state === 'switching' ? change.to : undefined}
                selectionDisabled={change?.state === 'switching' || coreState === 'starting' || coreState === 'stopping'}
                subscriptions={subscriptions}
              />
            )}

            {currentTab === 'subscriptions' && (
              <Subscriptions subscriptions={subscriptions} navigate={navigate} nodes={nodes} running={coreState === 'running'}
                activeNode={settings.routingMode === 'direct' ? undefined : activeNode}
                openNodes={openGroup} openLogs={openSourceLog} initial={sourceTarget}/>
            )}

              {currentTab === 'routing' && (
                <Routing initialHost={ruleDraft} match={inspection}
                  rules={rules}
                  activeNodeId={activeNodeId}
                  onSaveRules={handleSaveRules}
                  settings={settings}
                  onUpdateSettings={handleUpdateSettings}
                  nodes={nodes}
                />
              )}

              {currentTab === 'app-routing' && (
                <AppRouting appRules={appRules} nodes={nodes} applications={traffic.applications} onSaveAppRules={handleSaveAppRules} onOpenRouting={() => openRule()} />
              )}

              {currentTab === 'dns' && <DNS dns={dns} onSaveDns={handleSaveDns}
                matchId={inspection?.id} initialName={inspection?.check.destination.host}/>}
              {currentTab === 'vpn-access' && (
                <VpnAccess initialAdd={access.add} initialProfileId={access.id} initialWebsite={access.website} settings={settings} coreState={coreState}
                  publicProxy={{ enabled: !!activeNode && settings.routingMode !== 'direct', name: activeNode?.name, mode: settings.routingMode }} />
              )}


              {currentTab === 'speedtest' && (
                <div className="space-y-4">
                <QualityPanel test={quality} nodes={nodes} selected={activeNodeId} onSelect={selectRecommendation}/>
                <SpeedTest
                  running={coreState === 'running'}
                  nodes={nodes}
                  subscriptions={subscriptions}
                  activeNodeId={activeNodeId}
                  onSelectNode={handleSelectNode}
                />
                </div>
              )}

              {currentTab === 'logs' && (
                <Logs key={logFocus?.logId ?? sourceTarget?.attempt} initialFocus={logFocus} initialAttempt={sourceTarget?.attempt}
                  recording={recording} back={() => sourceTarget ? openSource(sourceTarget.id) : setCurrentTab('history')}/>
              )}

              {currentTab === 'backup' && (
                <Backup
                  settings={settings}
                  onUpdateSettings={handleUpdateSettings}
                  onRefreshAllData={loadAllData}
                />
              )}

              {page === 'settings' && (
                <Settings
                  onRouting={() => openRule()}
                  activeCategory={currentTab === 'settings' ? 'general' : currentTab === 'system-proxy' ? 'proxy' :
                    currentTab === 'advanced' ? 'core' : currentTab === 'tun' ? 'tun' : undefined}
                  settings={settings}
                  onUpdateSettings={handleUpdateSettings}
                  coreVersion={coreVersion}
                  onRequestTunElevation={handleRequestTunElevation}
                />
              )}

              {currentTab === 'about' && (
                <About coreVersion={coreVersion} autoCheck={settings.autoCheckUpdates !== false}
                  onAutoCheck={autoCheckUpdates => handleUpdateSettings({ autoCheckUpdates })} />
              )}
          </div>
          </main>
          </React.Suspense>
        </div>
      </div>

      {editor && <PhotoEditor page={editor} onPreview={setPreviewPage}
        hasArt={appearance.scene !== 'minimal'} onClose={() => setPreviewPage(null)}/>}

      {picker.source && <OutletSwitcher nodes={nodes} groups={subscriptions} outlet={outlet} recent={recent}
        busy={outletBusy} running={coreState === 'running'} control={settings.clashApiEnabled !== false}
        picker={picker} select={id => id === undefined ? handleSelectDirect() : handleSelectNode(id)} visit={navigate}/>}

      {/* 全局轻提示与确认对话框 */}
      <ToastHost />
      {guard.dialog}
      <ConfirmDialogHost />
    </div>
  );
};

export default App;
