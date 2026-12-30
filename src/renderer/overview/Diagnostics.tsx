import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, ChevronRight, CircleAlert, Plus } from 'lucide-react';
import type { AppRule, AppSettings, DnsConfig, ProxyNode, RouteRule } from '../../types';
import type { NavTab } from '../components/Sidebar';
import { NativeSelect } from '../components/Select';
import { useAppDirectory } from '../components/AppIdentity';
import { matchingRecords } from '../../utils/hostMappings';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { configuredMatches, vpnMatches, vpnPrediction } from './diagnosis';

import { ConnectionReport, type ReportCheck } from './ConnectionReport';
import type { DiagnosticMatch } from './DiagnosticMatch';
import type { NetworkSnapshot,LogFocus } from '../../types/networkCare';
import type { PublicPolicy } from '../../types/publicPolicy';
import type { ApplicationTraffic } from '../../types';
import { toast } from '../components/Toast';
import { modeIncludesRule } from '../../utils/sitePatterns';

export function Diagnostics({ network,apps,focus,paths,logs,nodes, rules, settings, activeNodeId, coreState, appRules, dns, onAccess, onNavigate, onRule, onTest, testing, previous, inspect }: {
  network:NetworkSnapshot;apps:ApplicationTraffic[];focus?:string;paths:(name?:string)=>void;logs:(event?:LogFocus)=>void;
  nodes: ProxyNode[]; rules: RouteRule[]; settings: AppSettings; activeNodeId: string; coreState: string;
  appRules: AppRule[]; dns: DnsConfig; onAccess: (id?: string, website?: string) => void;
  onNavigate: (tab: NavTab) => void; onRule: (host: string) => void;
  onTest: (origin: string) => void; testing: boolean;
  previous?: DiagnosticMatch; inspect: (match: DiagnosticMatch) => void;
}) {
  const {snapshot, error, loading} = useVpnSnapshot();
  const appInfo = useAppDirectory(apps.map(a => a.name));
  const [live,setLive]=useState<PublicPolicy>();
  useEffect(()=>{
    let stale=false;
    void window.electronAPI?.routing?.policy?.().then(p=>{if(!stale)setLive(p.live);}).catch(()=>{if(!stale)setLive(undefined);});
    return ()=>{stale=true;};
  },[coreState,rules,appRules,dns,settings.routingMode,network.pending?.phase]);
  const policy=live??(!network.pending?{mode:settings.routingMode,sites:rules,apps:appRules,dns,adaptive:!!settings.adaptivePublicRouting}:undefined);
  const [check, setCheck] = useState<ReportCheck | undefined>(previous?.check);
  const result = check?.destination;
  function match(page: DiagnosticMatch['page'], id: string) {
    return {
      onClick: () => { if (check) inspect({page, id, check}); },
      'data-diagnostic-match': previous?.page === page && previous.id === id && check === previous.check || undefined,
    };
  }
  const [selected, setSelected] = useState<{origin:string; id:string}>();
  const active = nodes.find(n => n.id === activeNodeId) || nodes[0];
  const running = coreState === 'running';
  const direct = !active || settings.routingMode === 'direct';
  const nodeLabel = (r: RouteRule) => r.outbound === 'block' ? '阻止'
    : r.outbound === 'direct' || direct ? '本机直连' : r.outbound === 'proxy' ? active.name
    : nodes.find(n => n.id === r.outbound)?.name || '未找到指定节点';
  const hits = result ? configuredMatches(result, policy?.sites??[]).filter(r=>modeIncludesRule(policy!.mode,r.id)) : [];
  const profiles = useMemo(() => result ? vpnMatches(result, snapshot) : [], [result, snapshot]);
  const company = vpnPrediction(profiles, running);
  const profile = snapshot.profiles.find(p => selected && selected.origin === result?.origin && p.id === selected.id)
    ?? profiles.find(m => m.profile.id === company?.id)?.profile ?? profiles[0]?.profile ?? snapshot.profiles[0];
  const hosts = useMemo(() => matchingRecords(policy?.dns.hosts, result?.host || ''), [policy?.dns.hosts,result?.host]);
  const checks = [
    [running, '分流服务', running ? '正在运行' : '尚未启动', 'dashboard'],
    [settings.systemProxyEnabled || settings.tunEnabled, '接管方式', settings.tunEnabled ? 'TUN 模式' : settings.systemProxyEnabled ? '系统代理' : '应用手动配置', 'settings'],
    [true, '公网出口', direct ? '本机直连' : active.name, 'nodes'],
    [!error, '企业 VPN', error ? '无法读取' : loading ? '正在读取' :
      Object.values(snapshot.states).filter(s => s.state === 'connected').length + ' 个已连接', 'vpn-access'],
    [true, '分流规则', rules.filter(r => r.enabled).length + ' 条已启用', 'routing'],
    [true, '应用分流', appRules.filter(a => a.enabled).length + ' 条已启用', 'app-routing'],
    [true, 'DNS 策略', dns.mode === 'fakeip' ? 'Fake IP' : '标准解析', 'dns'],
  ] as const;
  return <div className="bw-insights">
    <ConnectionReport policy={policy} lookup={window.electronAPI?.routing?.lookup} running={running} recovery={network.recovery} logs={logs}
      ctx={{hasProxy:!!active,names:Object.fromEntries(nodes.map(n=>[n.id,n.name]))}}
      desktop={{apps,nodes,network,vpn:snapshot,company,focus,paths,appLabel:name=>appInfo(name).label}}
      initialCheck={previous?.check} onCheck={setCheck} onTest={onTest} testing={testing}
      retry={()=>void window.electronAPI.care.retryNetwork().then(ok=>{if(!ok)toast.warn('请确认公网代理正在运行，企业接入期间暂停自检。');}).catch(()=>toast.warn('暂时无法复查网络。'))}/>
    <div className="bw-diagnostics">
      <section className="bw-card bw-test">
        <h3>网站和 IP 分流</h3>
        {!result ? <div className="bw-test-hint">
          <h4>网站打不开时</h4>
          <p>在上方粘贴地址并检查，查看是否已有对应规则、固定解析或企业 VPN 资源。</p>
          <p>检查结果可以带入路由或 VPN 配置，确认后再保存。</p>
        </div> : <>
          <h4 role="status">{result.host} · TCP {result.port}</h4>
          <div className="bw-match-list">
            {hosts?.map(h => <button key={h.id} {...match('dns',h.id)}>
              <span>地址映射<small>{h.domain}</small></span>{h.ip}<ChevronRight size={15}/>
            </button>)}
            {profiles.map(({profile, connected, sources, priority, status, guarded}) => <button key={profile.id}
              data-first-match={profiles.length > 1 && company?.id === profile.id || undefined}
              title={profile.name + ' · ' + sources.join('、') + ' · 优先级 ' + priority} onClick={() => onAccess(profile.id)}>
              <span>{profile.name}<small>企业 VPN · {profiles.length > 1 && '优先级 ' + priority + ' · '}{sources.join('、')}</small></span>
              <span className="bw-tag" data-status={guarded ? 'protected' : connected ? 'connected' : 'idle'}>{status}</span>
              <ChevronRight size={15}/>
            </button>)}
            {hits.map(r => <button key={r.id} {...match('routing',r.id)}>
              <span>{r.name}<small>路由规则{r.processName?.length || r.processPath?.length || r.protocol ? ' · 另有应用或协议条件' : ''}</small></span>
              <strong>{nodeLabel(r)}</strong><ChevronRight size={15}/>
            </button>)}
            {!hits.length && !profiles.length && !hosts?.length && <p>已读取的配置中没有匹配的显式地址规则。</p>}
          </div>
          <p className="bw-fine">{profiles.length > 1 ? '多个接入覆盖此地址。企业规则按优先级从小到大检查，同级按原始配置顺序。应用拦截等规则也会影响实际出口。'
            : '这里列出显式地址规则，地区规则见上方推算。未解析域名，实际出口请在流量路径核对。'}</p>
          <div className="bw-send">
            <button className="bw-button" type="button" onClick={() => onRule(result.host)}><Plus size={15}/>新建分流规则</button>
            {profile && <div>
              <NativeSelect aria-label="选择企业 VPN" value={profile.id} onChange={e => setSelected({origin:result.origin,id:e.target.value})}>
                {snapshot.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </NativeSelect>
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
