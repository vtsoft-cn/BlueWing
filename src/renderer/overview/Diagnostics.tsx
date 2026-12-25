import React, { useState } from 'react';
import { Activity, ArrowRight, CheckCircle2, ChevronRight, CircleAlert, Globe2, Plus, Search } from 'lucide-react';
import type { AppRule, AppSettings, DnsConfig, ProxyNode, RouteRule } from '../../types';
import type { NavTab } from '../components/Sidebar';
import { matchingRecords } from '../../utils/hostMappings';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { configuredMatches, type Destination, parseDestination, vpnMatches } from './diagnosis';

export function Diagnostics({ nodes, rules, settings, activeNodeId, coreState, appRules, dns, onAccess, onNavigate, onRule }: {
  nodes: ProxyNode[]; rules: RouteRule[]; settings: AppSettings; activeNodeId: string; coreState: string;
  appRules: AppRule[]; dns: DnsConfig; onAccess: (id?: string, website?: string) => void;
  onNavigate: (tab: NavTab) => void; onRule: (host: string) => void;
}) {
  const {snapshot, error, loading} = useVpnSnapshot();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Destination>();
  const [invalid, setInvalid] = useState(false);
  const [selected, setSelected] = useState('');
  const profile = snapshot.profiles.find(p => p.id === selected) || snapshot.profiles[0];
  const active = nodes.find(n => n.id === activeNodeId) || nodes[0];
  const running = coreState === 'running';
  const direct = !active || settings.routingMode === 'direct';
  const nodeLabel = (r: RouteRule) => r.outbound === 'block' ? '阻止'
    : r.outbound === 'direct' || direct ? '本机直连' : r.outbound === 'proxy' ? active.name
    : nodes.find(n => n.id === r.outbound)?.name || '未找到指定节点';
  const hits = result ? configuredMatches(result, rules) : [];
  const profiles = result ? vpnMatches(result, snapshot) : [];
  const hosts = matchingRecords(dns.hosts, result?.host || '');
  const checks = [
    [running, '分流服务', running ? '正在运行' : '尚未启动', 'dashboard'],
    [settings.systemProxyEnabled || settings.tunEnabled, '接管方式', settings.tunEnabled ? 'TUN 模式' : settings.systemProxyEnabled ? '系统代理' : '应用手动配置', 'settings'],
    [true, '公网出口', direct ? '本机直连' : active.name, 'nodes'],
    [!error, '企业 VPN', error ? '无法读取' : loading ? '正在读取' :
      Object.values(snapshot.states ?? {main: snapshot.state}).filter(s => s.state === 'connected').length + ' 个已连接', 'vpn-access'],
    [true, '分流规则', rules.filter(r => r.enabled).length + ' 条已启用', 'routing'],
    [true, '应用分流', appRules.filter(a => a.enabled).length + ' 条已启用', 'app-routing'],
    [true, 'DNS 策略', dns.mode === 'fakeip' ? 'Fake IP' : '标准解析', 'dns'],
  ] as const;
  return <div className="bw-insights">
    <div className="bw-titlebar">
      <p>检查本机设置和分流规则，不会访问网站或发起 VPN 连接。</p>
      <button className="bw-button" onClick={() => onNavigate('logs')}><Activity size={16}/>查看日志</button>
    </div>
    <div className="bw-diagnostics">
      <section className="bw-card bw-test">
        <h3>网站和 IP 分流</h3>
        <form className="bw-test-form" onSubmit={e => {
          e.preventDefault();
          const target = parseDestination(query);
          setInvalid(!target);
          setResult(target);
          if (target) setQuery(target.origin);
        }}>
          <label className="bw-search"><Globe2 size={17}/><input aria-label="网站或 IP 地址" autoComplete="off" spellCheck={false}
            type="text" value={query} onChange={e => { setResult(undefined); setQuery(e.target.value); setInvalid(false); }}
            aria-invalid={invalid} placeholder="粘贴网址、域名或 IP 地址"/></label>
          <button className="bw-primary" type="submit" disabled={!query.trim()}><Search size={16}/>检查</button>
        </form>
        {invalid && <p className="bw-caution" role="alert">请输入有效的 HTTP 或 HTTPS 地址、域名或 IP，请勿包含账号或密码。</p>}
        {!result ? <div className="bw-test-hint">
          <h4>网站打不开时</h4>
          <p>粘贴地址，查看是否已有对应规则、固定解析或企业 VPN 资源。</p>
          <p>检查结果可以带入路由或 VPN 配置，确认后再保存。</p>
          <button className="bw-link" onClick={() => onNavigate('paths')}>查看应用实际使用的出口 <ArrowRight size={14}/></button>
        </div> : <>
          <h4 role="status">{result.host} · TCP {result.port}</h4>
          <div className="bw-match-list">
            {hosts?.map(h => <button key={h.id} onClick={() => onNavigate('dns')}>
              <span>地址映射<small>{h.domain}</small></span>{h.ip}<ChevronRight size={15}/>
            </button>)}
            {profiles.map(({profile, connected, sources}) => <button key={profile.id} onClick={() => onAccess(profile.id)}>
              <span>{profile.name}<small>企业 VPN · {sources.join('、')}</small></span>
              <span className="bw-tag" data-status={connected ? 'connected' : 'idle'}>{connected ? '已连接' : '未连接'}</span>
              <ChevronRight size={15}/>
            </button>)}
            {hits.map(r => <button key={r.id} onClick={() => onNavigate('routing')}>
              <span>{r.name}<small>路由规则{r.processName?.length || r.processPath?.length || r.protocol ? ' · 另有应用或协议条件' : ''}</small></span>
              <strong>{nodeLabel(r)}</strong><ChevronRight size={15}/>
            </button>)}
            {!hits.length && !profiles.length && !hosts?.length && <p>已读取的配置中没有匹配的显式地址规则。</p>}
          </div>
          <p className="bw-fine">本地检查域名、网段及端口。未解析域名，也未匹配在线规则集、地理库、正则和进程条件。实际出口以流量路径为准。</p>
          <div className="bw-send">
            <button className="bw-button" type="button" onClick={() => onRule(result.host)}><Plus size={15}/>新建分流规则</button>
            {!result.ip && profile && <div>
              <select aria-label="选择企业 VPN" value={profile.id} onChange={e => setSelected(e.target.value)}>
                {snapshot.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button className="bw-primary" onClick={() => onAccess(profile.id,result.origin)}>配置 VPN 分流<ArrowRight size={15}/></button>
            </div>}
          </div>
        </>}
      </section>
      <section className="bw-card bw-checks">
        <h3>本机状态</h3>
        {checks.map(([ok,label,value,tab]) => <button key={tab} onClick={() => onNavigate(tab)}>
          {ok ? <CheckCircle2 size={16}/> : <CircleAlert size={16}/>}
          {label}<span title={value}>{value}</span><ChevronRight size={15}/>
        </button>)}
      </section>
    </div>
  </div>;
}
