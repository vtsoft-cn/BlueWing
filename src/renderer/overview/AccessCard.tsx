import React, { useMemo } from 'react';
import { ChevronRight, Plus, ArrowDown, ArrowUp } from 'lucide-react';
import { QuickVpn } from './QuickVpn';
import { displayProfiles, readProfileOrder } from '../vpn/profileOrder';
import type { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { formatSpeed } from '../components/TrafficRanking';
import type { TrafficStats } from '../../types';
import { protocolName, vpnState, companyTraffic } from './outlets';

export function AccessCard({ onOpen, onAdd, onPaths, traffic, vpn }: {
  onOpen: (id?: string) => void; onAdd: () => void; onPaths: () => void;
  traffic: TrafficStats; vpn: ReturnType<typeof useVpnSnapshot>;
}) {
  const { snapshot, error, loading } = vpn;
  const [order] = React.useState(readProfileOrder);
  const profiles = useMemo(() => displayProfiles(snapshot.profiles, order).map(profile => {
    const state = vpnState(snapshot, profile.id);
    const targets = [...profile.targets, ...(state?.resources?.targets ?? []),
      ...(snapshot.discoveredTargets?.[profile.id] ?? [])].filter(t => !t.guardOnly);
    const domains = new Set([...targets.flatMap(t => t.domains), ...Object.keys(profile.hosts ?? {}),
      ...Object.keys(state?.resources?.hosts ?? {})]);
    const ranges = new Set(targets.flatMap(t => t.cidrs));
    const detail = [protocolName[profile.protocol], domains.size && domains.size + ' 个域名',
      ranges.size && ranges.size + ' 个网段'].filter(Boolean).join(' · ');
    return {profile, state, detail};
  }), [snapshot, order]);
  const apps = companyTraffic(traffic.applications);
  const down = apps.reduce((sum, app) => sum + app.downloadSpeed, 0);
  const up = apps.reduce((sum, app) => sum + app.uploadSpeed, 0);
  const count = profiles.filter(p => p.state?.state === 'connected').length;
  return <section className="bw-card bw-vpn-summary">
    <div className="bw-line">
      <h3>企业 VPN {count > 0 && <small>{count} 个已连接</small>}</h3>
      <button className="bw-link" onClick={() => onOpen()}>全部接入<ChevronRight size={14}/></button>
    </div>
    {loading || error ? <div role="status" className="bw-quiet">{loading ? '读取接入配置中…' : '无法读取接入配置'}</div>
      : !profiles.length ? <button className="bw-add-access" onClick={onAdd}>
        <span className="bw-tool-tile"><Plus size={19}/></span>
        <span><strong>添加 VPN 接入</strong><small>EasyConnect · aTrust · SoftEther</small></span>
      </button> : <>
        <div className="bw-company-list" data-many={profiles.length > 2}>
          {profiles.map(({profile, state, detail}, i) =>
            <QuickVpn key={profile.id} profile={profile} state={state} first={i === 0}
              detail={detail} saved={!!snapshot.passwordSaved?.[profile.id]}
              available={(state?.coreAvailable ?? snapshot.state.coreAvailable) !== false}
              onOpen={onOpen}/>)}
        </div>
        {count > 0 ? <button type="button" className="bw-company-footer" onClick={onPaths}
          aria-label="查看企业 VPN 流量路径">
          <span>企业流量</span>
          {traffic.applicationStatus === 'ready' ? <>
            <b><ArrowDown size={14}/>{formatSpeed(down)}</b>
            <b><ArrowUp size={14}/>{formatSpeed(up)}</b>
          </> : <span>查看流量路径</span>}
          <ChevronRight size={15}/>
        </button> : <button type="button" className="bw-company-footer" onClick={onAdd}>
          <Plus size={16}/>新增接入<ChevronRight size={15}/>
        </button>}
      </>}
  </section>;
}
