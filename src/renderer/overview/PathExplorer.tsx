import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowDownWideNarrow, ArrowUp, Building2, ChevronDown, CircleHelp,
  Globe2, LockKeyhole, Monitor, Search, Server, ShieldBan, Waypoints,
} from 'lucide-react';
import type { ApplicationTraffic, OutletTraffic, ProxyNode, TrafficStats } from '../../types';
import { formatBytes, formatSpeed } from '../components/TrafficRanking';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { useListMotion } from '../hooks/motion';
import { Segment } from '../components/Segment';
import { trafficMessage } from './TrafficBoard';
import { AppMark, useTrafficApps } from '../components/AppIdentity';
import { describeOutlet, companyTraffic } from './outlets';

type Traffic = OutletTraffic | ApplicationTraffic;
const value = (item: Traffic, live: boolean) => live
  ? item.downloadSpeed + item.uploadSpeed : item.totalDownload + item.totalUpload;

// A sample can arrive in a different map order. Preserve ties and remember
// positions, never old samples: speeds and the open detail stay live even
// when the user is pointing at a row or has pinned the order.
function useAppOrder(source: ApplicationTraffic[], live: boolean, hold: boolean) {
  const previous = useRef(new Map<string, number>());
  const rows = useMemo(() => {
    const position = (app: ApplicationTraffic) => previous.current.get(app.name) ?? Number.MAX_SAFE_INTEGER;
    return [...source].sort((a, b) =>
      (hold ? 0 : value(b, live) - value(a, live)) ||
      position(a) - position(b) ||
      value(b, false) - value(a, false) || a.name.localeCompare(b.name));
  }, [source, live, hold]);
  useLayoutEffect(() => {
    previous.current = new Map(rows.map((app, index) => [app.name, index]));
  }, [rows]);
  return rows;
}

// Both highlights live on the scrolling track. Measure layout coordinates,
// independent of the screen, the scroll offset and a row's transient transform.
function markRow(list: HTMLElement, layer: 'selected' | 'hover', row?: HTMLElement | null) {
  const flag = 'data-' + layer + '-row';
  if (!row) {
    list.removeAttribute(flag);
    list.style.removeProperty('--' + layer + '-y');
    list.style.removeProperty('--' + layer + '-h');
    return;
  }
  const y = row.offsetTop, h = row.offsetHeight;
  list.style.setProperty('--' + layer + '-y', y + 'px');
  list.style.setProperty('--' + layer + '-h', h + 'px');
  // Create the surface only after measuring it. Reading offsetTop while
  // :hover alone creates it would animate the first visit from row zero.
  list.toggleAttribute(flag, true);
}

function LineUsage({ paths = [], nodes, live }: { paths?: OutletTraffic[]; nodes: ProxyNode[]; live: boolean }) {
  const { snapshot } = useVpnSnapshot();
  const body = useRef<HTMLDivElement>(null);
  // Measure just the routes. A new selection updates the existing title,
  // metrics and VPN subscription, even if a sample contains no route detail.
  useLayoutEffect(() => {
    const content = body.current!;
    const frame = content.parentElement!;
    const observer = new ResizeObserver(([entry]) => {
      frame.style.height = entry.contentRect.height + 'px';
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  // Each line has its own figures. There is no auto-selected "fastest" line.
  const lines = useMemo(() => paths.map(path => {
    const info = describeOutlet(path.tag, nodes, snapshot);
    const Icon = info.kind === '企业 VPN' ? Building2 : info.kind === '直连' ? Monitor
      : info.kind === '未识别' ? CircleHelp : info.kind === '阻止' ? ShieldBan
      : info.kind === '解析' ? Globe2 : Server;
    return {path, info, Icon};
  }).sort((a,b) => a.path.tag.localeCompare(b.path.tag)), [paths, nodes, snapshot]);
  const format = live ? formatSpeed : formatBytes;
  const table = <table className="bw-usage">
    <thead><tr>
      <th>网络线路</th><th>{live ? '下载速度' : '已下载'}</th><th>{live ? '上传速度' : '已上传'}</th><th>活动连接</th>
    </tr></thead>
    <tbody>{lines.map(({path, info, Icon}) => {
      const origin = path.matched && path.final ? '规则与默认线路' : path.matched ? '按规则分流' : path.final ? '默认线路' : '';
      const detail = info.kind === '未识别' ? '未上报具体线路' :
        [info.kind, origin].filter(Boolean).join(' · ');
      return <tr key={path.tag}>
        <th scope="row"><div className="bw-usage-line" data-kind={info.kind}>
          <span><Icon size={17}/></span>
          <div title={[info.name, info.detail, origin].filter(Boolean).join(' · ')}>
            <strong>{info.name}</strong><small>{detail}</small>
          </div>
        </div></th>
        <td>{format(live ? path.downloadSpeed : path.totalDownload)}</td>
        <td>{format(live ? path.uploadSpeed : path.totalUpload)}</td>
        <td>{path.active}</td>
      </tr>;
    })}</tbody>
  </table>;
  return <div className="bw-route-frame">
    <div ref={body}>{lines.length ? table : <p className="bw-fine">已统计应用流量，暂时无法区分具体线路。</p>}</div>
  </div>;
}

export function PathExplorer({ traffic, nodes, running, initialApp, inspect, initialCompany = false }: {
  inspect:(name:string)=>void;
  traffic: TrafficStats; nodes: ProxyNode[]; running: boolean; initialApp?: string; initialCompany?: boolean;
}) {
  const [live, setLive] = useState(true);
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState(initialApp);
  const [company, setCompany] = useState(initialCompany);
  const [automatic, setAutomatic] = useState(true);
  const [pointing, setPointing] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const searchFocus = useRef<string | undefined>(undefined);
  const source = useMemo(() => company ? companyTraffic(traffic.applications) : traffic.applications ?? [],
    [company, traffic.applications]);
  const { applications, appInfo, resolve } = useTrafficApps(source);
  const all = useAppOrder(applications, live, !automatic || pointing || browsing);
  const term = query.trim().toLowerCase();
  const rows = all.map(app => ({app, identity:appInfo(app.name)}))
    .filter(({identity}) => !term || identity.label.toLowerCase().includes(term) || identity.detail.toLowerCase().includes(term));
  const order = JSON.stringify(rows.map(({app}) => app.name));
  const list = useListMotion<HTMLDivElement>(order, 'viewport');
  useLayoutEffect(() => {
    const track = list.current!;
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') setPointing(true);
    };
    const leave = () => {
      markRow(track, 'hover');
      setPointing(false);
    };
    const preview = (event: PointerEvent) => {
      const row = event.target instanceof Element && event.target.closest('button');
      if (event.pointerType === 'touch') return;
      if (!row) { markRow(track, 'hover'); return; }
      if (event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
      markRow(track, 'hover', row);
    };
    track.addEventListener('pointerenter', enter);
    track.addEventListener('pointerover', preview);
    track.addEventListener('pointerleave', leave);
    track.addEventListener('pointercancel', leave);
    return () => {
      track.removeEventListener('pointerenter', enter);
      track.removeEventListener('pointerover', preview);
      track.removeEventListener('pointerleave', leave);
      track.removeEventListener('pointercancel', leave);
    };
  }, [list]);
  const match = focus === undefined ? undefined : rows.find(({app}) => app.name === resolve(focus));
  const current = match ?? (term ? rows.find(({app}) => app.name === searchFocus.current) ?? rows[0]
    : focus === undefined ? rows[0] : undefined);
  const selected = current?.app.name;
  useLayoutEffect(() => {
    searchFocus.current = running && term ? selected : undefined;
    if (!running) setFocus(undefined);
    else if (focus === undefined && !term && selected !== undefined) setFocus(selected);
  }, [focus, selected, term, running]);
  useLayoutEffect(() => {
    const track = list.current;
    if (!track) return;
    const active = track.querySelector<HTMLElement>('button[aria-pressed=true]');
    markRow(track, 'selected', active);
    markRow(track, 'hover', track.querySelector<HTMLElement>('button:hover'));
  }, [list, order, selected]);
  useLayoutEffect(() => {
    // Don't chase an app up and down the scroller on every sample.
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }, [list, selected, company]);
  const empty = !running || traffic.applicationStatus === 'unavailable' ? trafficMessage(running, traffic)
    : term ? '未找到匹配的应用' : company && traffic.applicationStatus === 'ready' ? '暂无企业 VPN 流量' : trafficMessage(running, traffic);
  const app = current?.app;
  const identity = current?.identity;
  const format = live ? formatSpeed : formatBytes;
  return <div className="bw-insights">
    <div className="bw-inspect-grid">
      <section className="bw-card bw-inspect-list">
        <div className="bw-line"><h3>应用 <small>{rows.length}</small></h3>
          <Segment value={live} aria-label="路径统计时段">
            <button aria-pressed={live} onClick={() => setLive(true)}>实时</button>
            <button aria-pressed={!live} onClick={() => setLive(false)}>累计</button>
          </Segment>
        </div>
        <label className="bw-search"><Search size={16}/><input aria-label="搜索应用" type="search" placeholder="搜索应用或进程"
          value={query} onChange={e => setQuery(e.target.value)}/></label>
        <div className="bw-usage-actions">
          <label className="bw-company-filter"><input type="checkbox" checked={company} onChange={e => {
            const checked = e.target.checked;
            setCompany(checked);
            if (checked) {
              const member = companyTraffic(traffic.applications).find(item => resolve(item.name) === selected);
              setFocus(member?.name);
            }
          }}/>仅企业 VPN</label>
          <button className="bw-link bw-auto-order" aria-label="自动排序" aria-pressed={automatic}
            onClick={() => setAutomatic(!automatic)}
            title={automatic ? '按下载与上传之和从高到低排列。悬停时暂缓重排，点击固定顺序。' : '点击恢复自动排序'}>
            {automatic ? <><ArrowDownWideNarrow size={15}/>自动排序</> : <><LockKeyhole size={14}/>顺序固定</>}
          </button>
        </div>
        <div ref={list} className="bw-app-list" role="group" aria-label="应用流量列表"
          onFocus={e => setBrowsing(e.target.matches(':focus-visible'))}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setBrowsing(false); }}>
          {rows.map(({app, identity}) => <button key={app.name} aria-pressed={selected === app.name}
            onClick={() => setFocus(app.name)}>
            <AppMark identity={identity}/>
            <span title={identity.detail}>{identity.label}</span>
            <small>{format(value(app, live))}</small>
          </button>)}
          {!rows.length && <div className="bw-quiet">{empty}</div>}
        </div>
      </section>
      <section className="bw-card bw-paths">
        {!app || !identity ? <div className="bw-quiet"><Waypoints size={32}/>
          {rows.length && focus !== undefined ? appInfo(focus).label + ' 暂无数据，可选择其他应用' : empty}
        </div> : <div className="bw-app-detail">
          <div className="bw-usage-title">
            <AppMark identity={identity}/>
            <div><h3 title={identity.detail}>{identity.label}</h3>
              <small>{company ? '企业 VPN 流量' : '本次连接'} · {app.paths?.length ? app.paths.length + ' 条线路' : '应用流量'}</small>
            </div>
            {identity.entries.length === 1 && <button className="bw-link" onClick={()=>inspect(app.name)}>排查</button>}
            {identity.process && <details>
              <summary>{identity.entries.length > 1 ? identity.entries.length + ' 个进程' : '进程信息'} <ChevronDown size={14}/></summary>
              <div>{identity.entries.map(entry => <div className="bw-process-entry" key={entry.app.name}>
                <div><strong>{entry.process}</strong>
                  {entry.paths.length > 1 && ' · 同名进程已合并'}
                  {identity.entries.length > 1 && <>
                    <span>↓ {format(live ? entry.app.downloadSpeed : entry.app.totalDownload)}</span>
                    <span>↑ {format(live ? entry.app.uploadSpeed : entry.app.totalUpload)}</span>
                    <button className="bw-link" aria-label={'排查 ' + entry.process} onClick={()=>inspect(entry.app.name)}>排查</button>
                  </>}
                </div>
                {entry.paths.map(path => <code key={path}>{path}</code>)}
              </div>)}</div>
            </details>}
          </div>
          <div className="bw-usage-metrics">
            <div><span><ArrowDown size={15}/>{live ? '下载速度' : '已下载'}</span>
              <strong>{format(live ? app.downloadSpeed : app.totalDownload)}</strong>
              <small>{live ? '已下载 ' + formatBytes(app.totalDownload) : '下载速度 ' + formatSpeed(app.downloadSpeed)}</small></div>
            <div><span><ArrowUp size={15}/>{live ? '上传速度' : '已上传'}</span>
              <strong>{format(live ? app.uploadSpeed : app.totalUpload)}</strong>
              <small>{live ? '已上传 ' + formatBytes(app.totalUpload) : '上传速度 ' + formatSpeed(app.uploadSpeed)}</small></div>
          </div>
          <LineUsage paths={app.paths} nodes={nodes} live={live}/>
          <p className="bw-fine">仅统计{company ? '经过企业 VPN' : '经过 BlueWing'}的流量。应用列表显示下载和上传之和。</p>
        </div>}
      </section>
    </div>
  </div>;
}
