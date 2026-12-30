import { linux } from '../platform';
import React, { useLayoutEffect } from 'react';
import { useMenuMarker } from '../hooks/useMenuMarker';
import { useSelectionMotion } from '../hooks/motion';
import { NavigationLens } from '../appearance/NavigationLens';
import { listenForIconMotion } from '../appearance/iconMotion';
import { SplitRoute, SplitApps } from './NetworkGlyphs';
import {
  Activity, CheckCircle2, Download, Globe, Home,
  Network, Rss, Server, Settings, Terminal,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { useAppUpdates } from '../hooks/useAppUpdates';

function UpdateRing() {
  const { received = 0, size = 0 } = useAppUpdates();
  const percent = size ? Math.min(100, received / size * 100) : 0;
  return <svg viewBox="0 0 20 20" className="bw-update-ring" role="img" aria-label={'已下载 ' + Math.floor(percent) + '%'}>
    <circle cx="10" cy="10" r="8" opacity=".24"/>
    <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - percent}/>
  </svg>;
}

const groups = [
  { name: '连接', items: [
    ['dashboard', '首页', Home], ['nodes', '节点', Server], ['vpn-access', 'VPN 接入', Network],
    ['subscriptions', '订阅', Rss],
  ] },
  { name: '分流', items: [
    ['routing', '网站分流', SplitRoute], ['app-routing', '应用分流', SplitApps], ['dns', 'DNS', Globe],
  ] },
  { name: '工具', items: [
    ['paths', '网络工具', Activity], ['logs', '日志', Terminal],
  ] },
  { name: '偏好', items: [['settings', '设置', Settings]] },
] as const;

const tools = [['paths', '流量路径'], ['website', '网站实测'], ['speedtest', '测速'], ['diagnostics', '连接诊断'], ['history', '故障回看']] as const;
const preferences = [
  ['settings', '常规'], ['appearance', '主题'], ['system-proxy', '系统代理'], ['tun', 'TUN'],
  ['advanced', '高级'], ['backup', '备份'], ['about', '关于'],
] as const;
export type NavTab = typeof groups[number]['items'][number][0] | typeof tools[number][0] | typeof preferences[number][0];

export function primaryPage(page: NavTab) {
  if (preferences.some(([id]) => id === page)) return 'settings';
  if (tools.some(([id]) => id === page)) return 'paths';
  return page;
}

interface SidebarProps {
  currentTab: NavTab;
  recording?: boolean;
  updateBadge?: string;
  onSelectTab: (tab: NavTab) => void;
}


export function Sidebar({ currentTab, onSelectTab, updateBadge, recording }: SidebarProps) {
  const selected = primaryPage(currentTab);
  const [pending, open] = React.useTransition();
  const { root, marker } = useMenuMarker(selected);
  useLayoutEffect(() => listenForIconMotion(root.current!), [root]);
  return <aside className="bw-sidebar">
    <div className="bw-brand drag-region">
      <BrandMark size={35}/>
      <h1>BlueWing<span>Connect</span></h1>
    </div>
    <nav aria-label="主导航" className="no-drag">
      <div className="bw-nav-list" ref={root} aria-busy={pending || undefined}>
        <span className="bw-nav-marker" aria-hidden="true" ref={marker}><NavigationLens/></span>
        {groups.map(group =>
      <section key={group.name} aria-label={group.name}>
        <h2>{group.name}</h2>
        {group.items.map(([id, label, Icon]) =>
          <button key={id} type="button" data-nav={id} aria-current={id === selected ? 'page' : undefined}
            onClick={() => open(() => onSelectTab(id))}><Icon size={17} strokeWidth={1.8}/>{label}
            {id === 'logs' && recording && <i className="bw-log-recording" title="正在录制原始日志" aria-label="正在录制原始日志"/>}
          </button>
        )}
        {group.name === '偏好' && updateBadge && (
          <button type="button" className="bw-update-badge" data-new={updateBadge === '新版本'} aria-label={updateBadge + '，查看应用更新'}
            title={updateBadge + ' · 查看应用更新'} onClick={() => onSelectTab('about')}>
            {updateBadge === '下载中' ? <UpdateRing/>
              : updateBadge === '待安装' ? <CheckCircle2 aria-hidden="true"/> : <Download aria-hidden="true"/>}
          </button>
        )}
      </section>
        )}
      </div>
    </nav>
  </aside>;
}

export function SectionNavigation({currentTab, onSelectTab, updateBadge}: SidebarProps) {
  const track = useSelectionMotion<HTMLElement>(currentTab);
  const [pending, open] = React.useTransition();
  const section = primaryPage(currentTab);
  if (section !== 'paths' && section !== 'settings') return null;
  const tabs = section === 'paths' ? tools : linux ? preferences.filter(([id]) => id !== 'tun') : preferences;
  const title = section === 'paths' ? '网络工具' : '设置';
  return <div className="bw-titlebar bw-section-head">
    <h2>{title}</h2>
    <nav ref={track} aria-label={title} aria-busy={pending || undefined} className="bw-section-tabs" style={{'--count': tabs.length} as React.CSSProperties}>
      <span aria-hidden="true"/>
      {tabs.map(([id, label]) => <button type="button" key={id} data-target={id}
        aria-current={id === currentTab ? 'page' : undefined} onClick={() => {
          // Choosing the visible page again supersedes a still-loading page.
          if (id !== currentTab || pending) open(() => onSelectTab(id));
        }}>
        {label}
        {id === 'about' && updateBadge && <i className="bw-update-dot" title={updateBadge} aria-label={updateBadge}>
          {updateBadge === '下载中' && <UpdateRing/>}
        </i>}
      </button>)}
    </nav>
  </div>;
}
