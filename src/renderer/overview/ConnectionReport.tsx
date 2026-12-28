import {useState} from 'react';
import {Activity,ArrowRight,Clock3,Globe2,RefreshCw,Search,Waypoints} from 'lucide-react';
import type {ApplicationTraffic,ProxyNode} from '../../types';
import type {VpnSnapshot} from '../../types/corporateVpn';
import type {NetworkSnapshot,LogFocus} from '../../types/networkCare';
import type {PublicPolicy,RuleLookup} from '../../types/publicPolicy';
import {targets} from '../../utils/website';
import {useRuleLookup} from './useRuleLookup';
import type {RecoveryStatus} from '../../types/recovery';
import {describeRecovery} from '../../types/recovery';
import {inspectProcess,inspectPolicy,nearbyEvents,type ReportEvent} from './reportEvidence';
import {parseDestination,vpnMatches,type Destination} from './diagnosis';
import {describeOutlet} from './outlets';
import './connection-report.css';

export type DesktopEvidence={
  apps:ApplicationTraffic[];nodes:ProxyNode[];network:NetworkSnapshot;vpn:VpnSnapshot;
  focus?:string;paths:(name?:string)=>void;
};
const time=(at:number)=>new Date(at).toLocaleTimeString('zh-CN',{hour12:false});
export function ConnectionReport({policy,running,ctx,desktop,events,recovery,logs,onTest,onCheck,retry,lookup,now=Date.now()}:{
  lookup?:RuleLookup;
  policy?:PublicPolicy;running:boolean;ctx:{hasProxy:boolean;names:Record<string,string>};
  desktop?:DesktopEvidence;events?:ReportEvent[];recovery?:RecoveryStatus;now?:number;
  logs:(event?:LogFocus)=>void;onTest:(origin:string)=>void;onCheck?:(d?:Destination)=>void;retry:()=>void;
}){
  const [chosenApp,pick]=useState(desktop?.focus||'');
  const [suggestedApp,suggest]=useState('');
  const processName=chosenApp||suggestedApp;
  const [query,edit]=useState('');
  const [dest,update]=useState<Destination>();
  const [invalid,show]=useState(false);
  const select=(raw:string)=>{
    const next=parseDestination(raw);
    show(!next);update(next);onCheck?.(next);edit(next?.origin??raw);
  };
  const list=desktop?.apps??[];
  const process=inspectProcess(processName,list);
  const names=Array.from(new Set([processName,...list.map(a=>a.name),'Codex','chrome','msedge','firefox'].filter(Boolean)));
  const routes=running&&desktop?process?.paths?.map(path=>{
    const outlet=describeOutlet(path.tag,desktop.nodes,desktop.vpn);
    return {key:path.tag,label:outlet.name,active:path.active,source:path.matched?'命中规则':path.final?'默认出口':outlet.kind};
  }):undefined;
  const corp=dest&&desktop?vpnMatches(dest,desktop.vpn):[];
  const matches=useRuleLookup(!corp.length?dest?.host:undefined,lookup);
  const predicted=corp.length?{label:'企业 VPN 资源',reason:corp.map(r=>r.profile.name+' · '+(r.connected?'已连接':'未连接')).join('、')}:
    policy?inspectPolicy(policy,dest?.origin||'',processName,{...ctx,matches}):{label:'正在读取',reason:'等待生效配置'};
  const history=desktop?nearbyEvents(desktop.network.events,processName,now):
    (events??[]).filter(e=>e.at>=now-300000).slice(-4).reverse();
  return <section className="bw-card bw-report" aria-label="连接排查">
    <header><h3><Activity size={18}/>连接排查</h3>
      <button className="bw-link" onClick={()=>logs()}>查看原始日志<ArrowRight size={14}/></button></header>
    <form onSubmit={e=>{e.preventDefault();select(query);}}>
      {desktop&&<select aria-label="排查应用" value={processName} onChange={e=>{pick(e.target.value);suggest('');}}>
        <option value="">选择应用</option>
        {names.map(name=><option key={name} value={name}>{name}</option>)}</select>}
      <label><Globe2 size={16}/><input aria-label="网站或 IP 地址" value={query} autoComplete="off" spellCheck={false}
        placeholder="域名、网址或 IP 地址" aria-invalid={invalid}
        onChange={e=>{edit(e.target.value);suggest('');update(undefined);onCheck?.();show(false);}}/></label>
      <button className="bw-primary" disabled={!query.trim()} type="submit"><Search size={15}/>检查</button>
    </form>
    {invalid&&<small role="alert">请输入有效的域名、网站或 IP 地址，请勿包含账号密码。</small>}
    <div className="bw-report-presets">
      {[...targets,['国内网站','www.baidu.com']].map(([label,host])=><button key={label} type="button" onClick={()=>{
        // Preselect only when the user hasn't explicitly pinned an application.
        suggest(!desktop||chosenApp?'':label==='Codex'?inspectProcess(label,list)?.name||label:
          label==='Figma'?inspectProcess(label,list)?.name||'':'');
        select(host);
      }}>{label}</button>)}
      <span>{desktop?'本机':'服务器'}匹配，不访问网站</span>
    </div>
    <div className="bw-report-columns">
      <article><h4><Waypoints size={15}/>实际观察</h4>
        {routes?.length?routes.map(r=><div key={r.key}><b>{r.label}</b>
          <small>{r.active?'活动连接 '+r.active:'本次会话'} · {r.source}</small></div>):<b>未观察到</b>}
        <p>{!desktop?'服务器无法识别客户端应用，未采集到的连接无法判断出口。':
          !processName?'选择应用查看本次会话的出口。没有记录时无法判断是否直连。':
          '按应用汇总，无法据此确认某个网站的实际出口。'}</p>
        {desktop&&<button className="bw-link" onClick={()=>desktop.paths(process?.name)}>流量路径<ArrowRight size={14}/></button>}
      </article>
      <article><h4><Globe2 size={15}/>规则推算 <small>{running?'使用中':'已保存'}</small></h4>
        <b>{predicted.label}</b><p>{predicted.reason}</p>
        {desktop?.network.pending&&<small>暂存更改尚未生效</small>}
        {dest&&!corp.length&&matches!==null&&!matches?.managed&&!matches?.unavailable&&!dest.ip&&[80,443].includes(dest.port)&&
          <button className="bw-link" onClick={()=>onTest(dest.origin)}>独立测试<ArrowRight size={14}/></button>}
      </article>
      <article><h4><Clock3 size={15}/>最近 5 分钟</h4>
        {!history.length?<p>暂无相关连接事件</p>:history.map((e,i)=>
          <button type="button" key={i} onClick={()=>logs({at:e.at,logId:e.logId,app:process?.name})}>
            <time>{time(e.at)}</time>{e.message}</button>)}
      </article>
    </div>
    {running&&ctx.hasProxy&&policy?.mode!=='direct'&&<footer>
      <span role="status">{recovery?time(recovery.at)+' · '+describeRecovery(recovery):'换网后会自动检查公网节点'}</span>
      <button className="bw-link" disabled={recovery?.stage==='checking'} onClick={retry}><RefreshCw size={14}/>复查网络和节点</button>
    </footer>}
  </section>;
}
