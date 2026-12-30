import {useMemo,useState} from 'react';
import {Activity,ArrowRight,Bookmark,Clock3,Globe2,RefreshCw,Search,Waypoints} from 'lucide-react';
import type {ApplicationTraffic,ProxyNode} from '../../types';
import type {VpnSnapshot} from '../../types/corporateVpn';
import type {NetworkSnapshot,LogFocus} from '../../types/networkCare';
import type {PublicPolicy,RuleLookup} from '../../types/publicPolicy';
import {targetChoices} from './targetPins';
import {useTargetPins} from './useTargetPins';
import {websiteInput} from '../../utils/website';
import {NativeSelect} from '../components/Select';
import {useRuleLookup} from './useRuleLookup';
import type {RecoveryStatus} from '../../types/recovery';
import {describeRecovery} from '../../types/recovery';
import {inspectProcess,inspectPolicy,nearbyEvents,reportAppChoices,type ReportEvent} from './reportEvidence';
import {parseDestination,type vpnPrediction,type Destination} from './diagnosis';
import {describeOutlet} from './outlets';
import './connection-report.css';

export type DesktopEvidence={
  apps:ApplicationTraffic[];nodes:ProxyNode[];network:NetworkSnapshot;vpn:VpnSnapshot;
  company:ReturnType<typeof vpnPrediction>;
  focus?:string;paths:(name?:string)=>void;appLabel:(name:string)=>string;
};

function ReportAppSelect({desktop,value,change}:{desktop:DesktopEvidence;value:string;change:(value:string)=>void}) {
  const [held,hold]=useState<ReturnType<typeof reportAppChoices>>();
  const latest=()=>reportAppChoices(desktop.apps.map(a=>a.name),value,desktop.appLabel);
  const options=held ?? latest();
  const freeze=(target:HTMLSelectElement)=>{
    if(!held)hold(options);
    else if(!target.matches(':open'))hold(latest());
  };
  // Do not move or remove the item underneath a pointer or keyboard cursor
  // when another sample arrives or Windows resolves a display name.
  return <NativeSelect aria-label="排查应用" value={value}
    onPointerDown={e=>freeze(e.currentTarget)} onBlur={()=>hold(undefined)}
    onClick={e=>{if(e.target instanceof HTMLOptionElement)hold(undefined);}}
    onKeyDown={e=>{
      if(e.key==='Escape')hold(undefined);
      else if(e.key===' '||e.key==='Enter'||e.key==='F4'||(e.altKey && e.key==='ArrowDown'))freeze(e.currentTarget);
    }}
    onChange={e=>{hold(undefined);change(e.target.value);}}>
    <option value="">选择应用</option>
    {options.map(item=><option key={item.value} value={item.value} title={item.value}>{item.title}</option>)}
  </NativeSelect>;
}

function testable(origin: string) {
  try { websiteInput({url:origin,seconds:0}); return true; }
  catch { return false; }
}
const time=(at:number)=>new Date(at).toLocaleTimeString('zh-CN',{hour12:false});
export type ReportCheck = {destination: Destination; chosenApp: string; suggestedApp: string};
export function ConnectionReport({policy,running,ctx,desktop,events,recovery,logs,onTest,testing,onCheck,initialCheck,retry,lookup,now=Date.now()}:{
  lookup?:RuleLookup;
  policy?:PublicPolicy;running:boolean;ctx:{hasProxy:boolean;names:Record<string,string>};
  desktop?:DesktopEvidence;events?:ReportEvent[];recovery?:RecoveryStatus;now?:number;testing?:boolean;
  logs:(event?:LogFocus)=>void;onTest:(origin:string)=>void;onCheck?:(check?:ReportCheck)=>void;initialCheck?:ReportCheck;retry:()=>void;
}){
  const [chosenApp,pick]=useState(initialCheck?.chosenApp ?? desktop?.focus ?? '');
  const [suggestedApp,suggest]=useState(initialCheck?.suggestedApp ?? '');
  const processName=chosenApp||suggestedApp;
  const [query,edit]=useState(initialCheck?.destination.origin ?? '');
  const [dest,update]=useState<Destination | undefined>(initialCheck?.destination);
  const [invalid,show]=useState(false);
  const canPin = !!desktop;
  const origin=useMemo(() => canPin ? parseDestination(query)?.origin : undefined, [query,canPin]);
  const {pins,pinned,togglePin,pinError,setPinError}=useTargetPins(canPin,origin);
  const select=(raw:string, suggestion = suggestedApp)=>{
    const next=parseDestination(raw);
    setPinError('');
    show(!next); update(next); suggest(suggestion); edit(next?.origin??raw);
    onCheck?.(next ? {destination:next, chosenApp, suggestedApp:suggestion} : undefined);
  };
  const list=desktop?.apps??[];
  const process=inspectProcess(processName,list);
  const canTest=useMemo(()=>!!dest && testable(dest.origin),[dest]);
  const routes=running&&desktop?process?.paths?.map(path=>{
    const outlet=describeOutlet(path.tag,desktop.nodes,desktop.vpn);
    return {key:path.tag,label:outlet.name,active:path.active,source:path.matched?'命中规则':path.final?'默认出口':outlet.kind};
  }):undefined;
  const company=dest && desktop?.company;
  const matches=useRuleLookup(!company?dest?.host:undefined,lookup);
  const predicted=policy?inspectPolicy(policy,dest?.origin||'',processName,{...ctx,matches},company)
    :company??{label:'正在读取',reason:'等待生效配置'};
  const history=desktop?nearbyEvents(desktop.network.events,processName,now):
    (events??[]).filter(e=>e.at>=now-300000).slice(-4).reverse();
  return <section className="bw-card bw-report" aria-label="连接排查">
    <header><h3><Activity size={18}/>连接排查</h3>
      <button className="bw-link" onClick={()=>logs()}>查看原始日志<ArrowRight size={14}/></button></header>
    <form onSubmit={e=>{e.preventDefault();select(query);}}>
      {desktop&&<ReportAppSelect desktop={desktop} value={processName} change={name=>{
        pick(name);suggest('');
        if (dest) onCheck?.({destination:dest, chosenApp:name, suggestedApp:''});
      }}/>}
      <div className="bw-report-address"><Globe2 size={16}/><input aria-label="网站或 IP 地址" value={query} autoComplete="off" spellCheck={false}
        placeholder="域名、网址或 IP 地址" aria-invalid={invalid}
        onChange={e=>{edit(e.target.value);suggest('');update(undefined);onCheck?.();show(false);setPinError('');}}/>
        {desktop && <button type="button" className="bw-pin-target" aria-pressed={pinned} disabled={!origin}
          aria-label="固定常用地址" onClick={e=>togglePin(e.currentTarget)}
          title={pinned ? '取消固定 ' + origin : '固定到连接排查、VPN 接入和分流预览，仅在本机保存协议、主机和端口'}>
          <Bookmark size={16} aria-hidden="true"/>
        </button>}
      </div>
      <button className="bw-primary" disabled={!query.trim()} type="submit"><Search size={15}/>检查</button>
    </form>
    {invalid&&<small role="alert">请输入有效的域名、网站或 IP 地址，请勿包含账号密码。</small>}
    {pinError&&<small role="alert">{pinError}</small>}
    <div className="bw-report-presets">
      {targetChoices(pins).map(({label,origin,pinned})=><button key={origin} type="button" title={origin}
        aria-pressed={dest?.origin===origin} onClick={()=>{
        // Preselect only when the user hasn't explicitly pinned an application.
        select(origin, !desktop||chosenApp?'':label==='Codex'?inspectProcess(label,list)?.name||label:
          label==='Figma'?inspectProcess(label,list)?.name||'':'');
      }}>{pinned && <Bookmark size={12} fill="currentColor" aria-label="已固定"/>}<span>{label}</span></button>)}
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
        {dest&&canTest&&!company&&matches!==null&&!matches?.managed&&!matches?.unavailable&&
          <button className="bw-link" onClick={()=>onTest(dest.origin)}>
            {testing?'查看进行中的实测':'独立测试'}<ArrowRight size={14}/>
          </button>}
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
