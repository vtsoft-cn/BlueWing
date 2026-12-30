import { quickLatency } from '../../utils/nodeSpeed';
import { linux, proxyAvailable } from '../platform';
import { Copy } from 'lucide-react';
import { toast } from '../components/Toast';
import React from 'react';
import type { useOutletStatus } from '../overview/OutletSwitcher';
import { SplitRoute, SplitApps, SpeedDial } from '../components/NetworkGlyphs';
import { normalizeAppearance } from '../../utils/appearance';
import { QuickWebsiteTest } from '../overview/QuickWebsiteTest';
import type { useWebsiteTest } from '../overview/useWebsiteTest';
import { Gateway, formatUptime } from '../overview/Gateway';
import { connectionLabel } from '../overview/format';
import { TrafficBoard } from '../overview/TrafficBoard';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { useSubscriptionClock, useSubscriptionUpdates } from '../hooks/SubscriptionUpdates';
import { subscriptionUsage } from '../overview/subscriptionUsage';
import { AccessCard } from '../overview/AccessCard';
import type { NavTab } from '../components/Sidebar';
import type { Appearance } from '../../types/appearance';
import type { TrafficPoint } from '../overview/history';
import {
  Activity, AlertTriangle, History, ChevronRight, Rss, Signal,
} from 'lucide-react';
import type { ProxyNode, TrafficStats, SubscriptionView, AppSettings } from '../../types';

interface DashboardProps {
  coreState: string;
  powerState: string;
  website?: ReturnType<typeof useWebsiteTest>;
  onToggleConnect: () => void;
  nodes: ProxyNode[];
  outlet: ReturnType<typeof useOutletStatus>;
  onChoose: React.MouseEventHandler<HTMLButtonElement>;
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
  ['routing', SplitRoute, '网站分流', '排除代理或指定节点'],
  ['app-routing', SplitApps, '应用分流', '为指定程序选择线路'],
  ['speedtest', SpeedDial, '网络测速', '对比节点延迟与速度'],
] as const;

export const Dashboard: React.FC<DashboardProps> = ({
  coreState, powerState, website, onToggleConnect, nodes, outlet, onChoose,
  traffic, settings, onUpdateSettings, onNavigate, onRequestTunElevation,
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
  const pending = powerState === 'starting' || powerState === 'stopping';
  const isConnecting = switching || pending;
  const {displayed: activeNode, backup: secondary, udp: onUdp} = outlet;
  const directOnly = !activeNode;

  const label = switching && !pending ? '正在切换' : connectionLabel(powerState);
  const callToAction = isConnecting ? label : isConnected ? (directOnly ? '停止分流' : '断开代理')
    : directOnly ? '启动直连分流' : '连接代理';
  const latency = activeNode && quickLatency(activeNode);
  const activeName = activeNode?.name ?? '本机直连';
  const { progress, done } = useSubscriptionUpdates();
  const source = activeNode && subscriptions.find(s => s.id === activeNode.groupId);
  const now = useSubscriptionClock(!!source?.userInfo?.expire);
  const alert = source?.status === 'success' && subscriptionUsage(source.userInfo, now)?.alert;
  const subscriptionStatus = progress && progress.total > 1 ? '订阅更新 ' + done + '/' + progress.total
    : progress?.preview ? '获取订阅预览'
    : progress || subscriptions.some(s => s.status === 'updating') ? '正在更新订阅'
    : subscriptions.some(s => s.review) ? '订阅更新待确认'
    : subscriptions.some(s => s.status === 'error' || s.credentialsUnavailable) ? '订阅需检查'
    : alert ? alert
    : subscriptions.length ? subscriptions.length + ' 个订阅' : '添加订阅';
  return (
    <div className="bw-dashboard" data-power-failed={(powerState==='error' || powerState==='crashed') || undefined}>
      <div className="bw-titlebar">
        <h2>网络概览</h2>
        <div className="bw-head-actions">
          <button type="button" className="bw-link" onClick={() => onNavigate('subscriptions')}
            data-warning={subscriptionStatus === alert}
            title={subscriptionStatus === alert ? source?.name + ' · 根据上次订阅更新，点击查看详情' : undefined}>
            <Rss size={15}/>{subscriptionStatus}</button>
          <button type="button" className="bw-link" onClick={() => onNavigate('history')}><History size={15}/>故障回看</button>
          <button type="button" className="bw-button" onClick={() => onNavigate('diagnostics')}><Activity size={16}/>连接诊断</button>
        </div>
      </div>
      <div className="bw-home-grid">
        <Gateway appearance={appearance} dark={dark} running={isConnected} busy={isConnecting}
          powerPending={pending} switching={switching && !pending}
          stopping={powerState === 'stopping'} direct={directOnly} status={label} action={callToAction}
          name={activeName}
          protocol={directOnly ? 'DIRECT' : onUdp ? 'Hysteria 2' : activeNode.type.toUpperCase() + (activeNode.reality ? ' · Reality' : activeNode.tls ? ' · TLS' : '')}
          latency={latency && latency > 0 ? <span title="上次测得的节点延迟"><Signal size={14}/>{latency} ms</span> : null}
          probe={website && <QuickWebsiteTest test={website} node={outlet.probe?.name} more={() => onNavigate('website')}/>}
          elapsed={formatUptime(traffic.uptime)} down={traffic.downloadSpeed} up={traffic.uploadSpeed}
          hint={!directOnly && secondary && (onUdp ? 'UDP 备用中 · 自动回切' : '双协议 · TCP 优先')}
          choose={onChoose} toggle={onToggleConnect}>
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
        </Gateway>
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

    </div>
  );
};
