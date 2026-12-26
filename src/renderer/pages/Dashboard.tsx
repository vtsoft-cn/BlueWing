import { linux, proxyAvailable } from '../platform';
import { Copy } from 'lucide-react';
import { toast } from '../components/Toast';
import React, { useState, useEffect } from 'react';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { canPairUdp, supportsTcpPrimary } from '../../utils/routingPools';
import { TransportOverview, useRouteHealth } from './ProtocolRouting';
import { Portal } from '../components/Portal';
import { ControlMount } from '../appearance/ControlMount';
import { ConnectEmblem } from '../appearance/ConnectEmblem';
import { Scene } from '../appearance/Scene';
import { getScene, normalizeAppearance } from '../../utils/appearance';
import { TrafficBoard } from '../overview/TrafficBoard';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { AccessCard } from '../overview/AccessCard';
import type { NavTab } from '../components/Sidebar';
import type { Appearance } from '../../types/appearance';
import type { TrafficPoint } from '../overview/history';
import {
  Activity, AlertTriangle, History, ChevronDown, ChevronRight, Clock3, Check, Gauge,
  GitFork, LayoutGrid, Rss, Server, ShieldCheck, Signal, Search,
} from 'lucide-react';
import type { ProxyNode, TrafficStats, SubscriptionView, AppSettings } from '../../types';

interface DashboardProps {
  coreState: string;
  onToggleConnect: () => void;
  nodes: ProxyNode[];
  activeNodeId: string;
  onSelectNode: (id: string) => void;
  onSelectDirect: () => void;
  traffic: TrafficStats;
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => void;
  onNavigate: (tab: NavTab) => void;
  onRequestTunElevation: () => void;
  history?: TrafficPoint[];
  subscriptions?: SubscriptionView[];
  onAccess?: (id?: string) => void;
  onAddAccess?: () => void;
  onPaths?: (name?: string, company?: boolean) => void;
  appearance?: Appearance;
  dark?: boolean;
  switching?: boolean;
}

const actions = [
  ['routing', GitFork, '网站分流', '排除代理或指定节点'],
  ['app-routing', LayoutGrid, '应用分流', '为指定程序选择线路'],
  ['speedtest', Gauge, '网络测速', '对比节点延迟与速度'],
] as const;

export const Dashboard: React.FC<DashboardProps> = ({
  coreState, onToggleConnect, nodes, activeNodeId, onSelectNode,
  onSelectDirect, traffic, settings, onUpdateSettings, onNavigate, onRequestTunElevation,
  history = [], subscriptions = [], appearance = normalizeAppearance(undefined),
  dark = false, switching = false, onAddAccess, onAccess = () => onNavigate('vpn-access'), onPaths = () => onNavigate('paths'),
}) => {
  // 开 TUN 前预检权限:非管理员弹自定义提权引导,不改变开关状态
  const handleToggleTun = async () => {
    if (!settings.tunEnabled) {
      const admin = window.electronAPI ? await window.electronAPI.system.isAdmin() : true;
      if (!admin) {
        onRequestTunElevation();
        return;
      }
    }
    onUpdateSettings({ tunEnabled: !settings.tunEnabled });
  };

  const vpn = useVpnSnapshot();
  const isConnected = coreState === 'running';
  const isConnecting = switching || coreState === 'starting' || coreState === 'stopping';
  const activeNode = nodes.find((n) => n.id === activeNodeId) || nodes[0];
  const health = useRouteHealth();
  const tcpNode = activeNode && supportsTcpPrimary(activeNode);
  const candidates = tcpNode ? nodes.filter(n => canPairUdp(activeNode, n)) : [];
  const secondary = settings.clashApiEnabled !== false && activeNode?.protocolFallbackId
    ? candidates.find(n => n.id === activeNode.protocolFallbackId) : undefined;
  const primary = activeNode?.type === 'hysteria2'
    ? nodes.find(n => n.protocolFallbackId === activeNode.id && canPairUdp(n, activeNode)) : undefined;
  const onUdp = isConnected && secondary && health.some(h => h.ruleId === '@node-' + activeNode.id && h.path === 'backup');
  const directOnly = nodes.length === 0 || settings.routingMode === 'direct';

  const [showNodeSelector, setShowNodeSelector] = useState(false);
  const [query, setQuery] = useState('');
  const requestClose = () => { setShowNodeSelector(false); setQuery(''); };
  const visit = (tab: NavTab) => { requestClose(); onNavigate(tab); };
  const matching = showNodeSelector ? nodes.filter(n =>
    [n.name, n.type, n.server].some(s => s.toLowerCase().includes(query.trim().toLowerCase()))) : [];
  useEffect(() => {
    if (!showNodeSelector) return;
    const opener = document.querySelector<HTMLButtonElement>('[aria-label="选择网络出口"]');
    return () => opener?.focus({ preventScroll: true });
  }, [showNodeSelector]);

  const formatUptime = (sec: number): string => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const scene = getScene(appearance.scene, dark);
  const label = coreState === 'starting' ? '正在连接' : coreState === 'stopping' ? '正在断开'
    : switching ? '正在切换' : isConnected ? '已连接' : '未连接';
  const callToAction = isConnecting ? label : isConnected ? (directOnly ? '停止分流' : '断开代理')
    : directOnly ? '启动直连分流' : '连接代理';
  const animate = appearance.ambient && !appearance.reducedMotion && appearance.intensity>0;
  const phase = isConnecting ? 'pending' : isConnected ? 'online' : 'offline';
  const power = (
    <button type="button" className="bw-power" data-online={phase==='online'} data-state={phase}
      aria-busy={isConnecting} disabled={isConnecting}
      onClick={onToggleConnect} title={callToAction} aria-label={callToAction}>
      <ConnectEmblem value={appearance} dark={dark} phase={phase}/>
    </button>
  );
  const latency = !directOnly && (onUdp ? secondary?.ping : activeNode.ping);
  const activeName = directOnly ? '本机直连' : onUdp ? secondary?.name : activeNode.name;
  const subscriptionStatus = subscriptions.some(s => s.status === 'updating') ? '正在更新订阅'
    : subscriptions.some(s => s.review) ? '订阅更新待确认'
    : subscriptions.some(s => s.status === 'error' || s.credentialsUnavailable) ? '订阅需检查'
    : subscriptions.length ? subscriptions.length + ' 个订阅' : '添加订阅';
  return (
    <div className="bw-dashboard">
      <div className="bw-titlebar">
        <h2>网络概览</h2>
        <div className="bw-head-actions">
          <button type="button" className="bw-link" onClick={() => onNavigate('subscriptions')}><Rss size={15}/>{subscriptionStatus}</button>
          <button type="button" className="bw-link" onClick={() => onNavigate('history')}><History size={15}/>故障回看</button>
          <button type="button" className="bw-button" onClick={() => onNavigate('diagnostics')}><Activity size={16}/>连接诊断</button>
        </div>
      </div>
      <div className="bw-home-grid">
        <section className="bw-card bw-gateway" aria-label="公网出口" data-mode={directOnly ? 'direct' : 'proxy'}>
          <div className="bw-gateway-main">
            {appearance.intensity > 0 && <Scene key={scene.id} id={scene.id} active={animate}
              speed={appearance.details?.speed} signal={{ state: coreState==='stopping' ? 'disconnecting' : isConnecting ? 'connecting' : isConnected ? 'online' : 'offline',
                daylight: !dark, down:traffic.downloadSpeed, up:traffic.uploadSpeed }} />}
            <div className="bw-outlet-details">
              <div className="bw-kind"><ShieldCheck size={17}/>{directOnly ? '直连分流' + (isConnected && !isConnecting ? '已启动' : '') : '公网代理'}
                {!(directOnly && isConnected && !isConnecting) && <span data-online={isConnected} role="status">{label}</span>}
              </div>
              <button className="bw-select-outlet" aria-label="选择网络出口" aria-haspopup="dialog" disabled={isConnecting}
                title={directOnly ? '本机直连，无需代理节点' : activeName} onClick={() => setShowNodeSelector(true)}>
                <span key={activeName}>{activeName}</span><ChevronDown size={17}/>
              </button>
              <div className="bw-connection-details">
                <span>{directOnly ? 'DIRECT' : onUdp ? 'Hysteria 2' : activeNode.type.toUpperCase() + (activeNode.reality ? ' · Reality' : activeNode.tls ? ' · TLS' : '')}</span>
                {latency && latency > 0 ? <span title="上次测得的节点延迟"><Signal size={14}/>{latency} ms</span> : null}
                <span><Clock3 size={14}/>{isConnected ? formatUptime(traffic.uptime) : '00:00:00'}</span>
              </div>
              {!directOnly && secondary && <small>{onUdp ? 'UDP 备用中 · 自动回切' : '双协议 · TCP 优先'}</small>}
            </div>
            <ControlMount value={appearance} active={animate}>{power}</ControlMount>
          </div>
          <div className="bw-gateway-tools">
            {proxyAvailable && <button type="button" role="switch" aria-checked={settings.systemProxyEnabled} disabled={isConnecting}
              onClick={() => onUpdateSettings({systemProxyEnabled: !settings.systemProxyEnabled})}>系统代理<i className="bw-switch"/></button>}
            {linux ? <button type="button" className="bw-link" title="复制 HTTP / SOCKS5 代理地址" onClick={async () => {
              try { await navigator.clipboard.writeText('127.0.0.1:' + settings.mixedPort); toast.success('已复制本机代理地址'); }
              catch { toast.info('本机代理地址为 127.0.0.1:' + settings.mixedPort); }
            }}>127.0.0.1:{settings.mixedPort} <Copy size={14}/></button> :
            <button type="button" role="switch" aria-checked={settings.tunEnabled} disabled={isConnecting} onClick={handleToggleTun}>
              TUN 模式<i className="bw-switch"/>
            </button>}
            <button type="button" className="bw-link" onClick={() => onNavigate('routing')}>
              {{rule: '规则分流', global: '全局代理', direct: '直连模式'}[settings.routingMode]} <ChevronRight size={14}/>
            </button>
          </div>
        </section>
        <AccessCard vpn={vpn} onOpen={onAccess} onAdd={onAddAccess ?? (() => onAccess())}
          traffic={traffic} onPaths={() => onPaths(undefined, true)} />
        {isConnected && !settings.systemProxyEnabled && !settings.tunEnabled && (
          <div className="bw-caution"><AlertTriangle size={16}/>
            {linux ? '已启动分流服务。请在应用中将 HTTP 或 SOCKS5 代理设置为 127.0.0.1:' + settings.mixedPort + '。'
              : '已启动分流服务，只有手动设置本地代理的应用会使用它。开启系统代理或 TUN 可自动接管。'}
          </div>
        )}
        <TrafficBoard snapshot={vpn.snapshot} nodes={nodes} running={isConnected} history={history} traffic={traffic} onPaths={onPaths}/>
      </div>
      <div className="bw-quick-actions">
        {actions.map(([tab, Icon, title, desc]) =>
          <button className="bw-card" key={tab} type="button" onClick={() => onNavigate(tab)}>
            <span className="bw-tool-tile"><Icon size={19}/></span>
            <span><strong>{title}</strong><small>{desc}</small></span>
            <ChevronRight size={16}/>
          </button>
        )}
      </div>

      {showNodeSelector && (
        <Portal>
        <ModalShell overlayClassName="bg-black/50" onClose={requestClose}>{dismiss => (
          <div role="dialog" aria-modal="true" aria-label="选择网络出口" className="bw-card bw-outlets" onKeyDown={e => {
            if (e.key !== 'Tab') return;
            const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input'));
            const first = buttons[0], last = buttons[buttons.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
          }}>
            <div className="bw-line">
              <h3>选择网络出口</h3>
              <ModalCloseX onClick={dismiss} autoFocus />
            </div>
            {nodes.length > 5 && <label className="bw-outlet-filter">
              <Search size={16}/>
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索节点、协议或地址" aria-label="搜索节点"/>
            </label>}
            <div className="bw-outlet-list">
              {!query.trim() && <button type="button" aria-pressed={directOnly} disabled={isConnecting}
                onClick={() => { if (!directOnly) onSelectDirect(); dismiss(); }}>
                <span className="bw-tool-tile"><ShieldCheck size={18}/></span>
                <span><strong>本机直连</strong><small>公司资源仍按企业 VPN 规则访问</small></span>
                {directOnly && <Check size={18}/>}
              </button>}
              {matching.map(n => {
                const selected = !directOnly && n.id === activeNode?.id;
                return <button type="button" key={n.id} disabled={isConnecting} aria-pressed={selected}
                  onClick={() => { if (!selected) onSelectNode(n.id); dismiss(); }}>
                  <span className="bw-tool-tile"><Server size={18}/></span>
                  <span><strong title={n.name}>{n.name}</strong><small>{n.type.toUpperCase()} · {n.server}:{n.port}</small></span>
                  {n.ping != null && n.ping > 0 && <small>{n.ping} ms</small>}
                  {selected && <Check size={18}/>}
                </button>;
              })}
              {query.trim() && !matching.length && <p className="bw-quiet">没有匹配的节点</p>}
            </div>
            {!directOnly && tcpNode ? (
              <TransportOverview running={isConnected} udp={!!onUdp}
                state={secondary ? 'paired' : settings.clashApiEnabled === false ? 'disabled'
                  : candidates.length ? 'available' : activeNode.protocolFallbackId ? 'missing' : 'empty'}
                manage={() => visit('nodes')} restore={() => visit('backup')} />
            ) : <div className="bw-line">
              <button type="button" className="bw-link" onClick={() => visit('nodes')}>{nodes.length ? '管理节点' : '添加节点'}</button>
              {!directOnly && primary
                ? <button type="button" disabled={isConnecting} className="bw-button"
                    onClick={() => { onSelectNode(primary.id); dismiss(); }}>选择 TCP 主节点</button>
                : <button type="button" className="bw-link" onClick={() => visit('backup')}>导入节点备份 <ChevronRight size={14}/></button>}
            </div>}
          </div>
        )}</ModalShell>
        </Portal>
      )}
    </div>
  );
};
