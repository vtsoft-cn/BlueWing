import {useEffect, useRef, useState} from 'react';
import {Activity, Check, ChevronDown, Loader2, Play, Square, Star} from 'lucide-react';
import { Segment } from '../components/Segment';
import { purposes, type Comparison, type ComparisonAPI, type Purpose } from '../../types/quality';
import { metric, recommend, score } from '../../utils/quality';
import type { ProxyNode } from '../../types';
import './quality.css';

type NodeChoice=Pick<ProxyNode,'id'|'name'|'starred'|'type'|'credentialsUnavailable'|'rawOutbound'>;

export function useQuality(api?:ComparisonAPI) {
  const [run,set]=useState<Comparison>();
  const [error,report]=useState('');
  const [waiting,wait]=useState(false);
  const [kind,choose]=useState<Purpose>('long');
  const [selected,select]=useState<string[]>();
  const serial=useRef(0);
  const active=!!run&&!run.endedAt;
  useEffect(()=>{
    if(!run?.endedAt)return;
    const timer=window.setTimeout(()=>set(old=>old?.id===run.id?undefined:old),
      Math.max(0,600_000-(Date.now()-run.startedAt)));
    return ()=>window.clearTimeout(timer);
  },[run?.endedAt,run?.id]);
  useEffect(()=>{
    if(!api||!run||!active)return;
    const id=run.id;
    let handle:number,closed=false;
    async function poll(){
      if(closed)return;
      try {
        const next=await api!.read(id);
        if(closed)return;
        set(old=>old?.id===id&&!old.endedAt?next:old);
        report('');
        if(next.endedAt)return;
      }catch(e){
        if(closed)return;
        report('未能读取实测结果，请停止后重试。');
        if(Date.now()-run!.startedAt>300_000){set(undefined);return;}
      }
      handle=window.setTimeout(poll,1100);
    }
    handle=window.setTimeout(poll,500);
    return ()=>{closed=true;window.clearTimeout(handle);};
  },[run?.id,active,api]);
  const toggle=async(ids:string[])=>{
    if(!api||waiting)return;
    const token=++serial.current;
    report('');wait(true);
    try{
      const next=run&&active?await api.cancel(run.id):await api.start({kind,ids});
      if(token===serial.current)set(next);
    }catch(e){
      if(active)set(undefined);
      report((e as Error).message.replace(/^Error invoking remote method .+?: (?:\w+Error: |Error: )?/,''));
    }finally{wait(false);}
  };
  return {run,active,error,waiting,kind,choose,selected,select,toggle};
}

const hint={
  long:'两次独立采样，均在空闲 60 秒后复用原连接，比较复用延迟。结果不代表已登录的 Codex 会话。',
  download:'每条线路下载两次，每次 1 MiB。比较较慢的一次，结果仅代表短时下载。',
  upload:'每条线路上传两次，每次 512 KiB。只发送生成的测试数据，比较较慢的一次。',
};

export function QualityPanel({test,nodes,selected,onSelect,server=false}:{
  test:ReturnType<typeof useQuality>;nodes:NodeChoice[];selected:string;onSelect:(id:string,comparison:string)=>void;server?:boolean;
}){
  const {kind,choose,select,active,waiting,error}=test;
  const [confirm,setConfirm]=useState('');
  const [filter,search]=useState('');
  const [expanded,open]=useState(false);
  const available=nodes.filter(n=>!n.credentialsUnavailable&&n.type!=='wireguard'&&!n.rawOutbound);
  const priority=(n:NodeChoice)=>n.id===selected?2:n.starred?1:0;
  const ordered=available.sort((a,b)=>priority(b)-priority(a));
  const ids=test.selected?.filter(id=>ordered.some(n=>n.id===id))??ordered.slice(0,3).map(n=>n.id);
  const run=test.run?.kind===kind&&(active||test.run.rows.length===ids.length&&test.run.rows.every(r=>ids.includes(r.id)))?test.run:undefined;
  const winner=run&&recommend(run);
  const valid=winner&&run?.rows.every(row=>available.some(n=>n.id===row.id&&n.name===row.name));
  const list=ordered.filter(n=>n.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <section className="bw-card bw-quality" aria-label="按用途选线">
    <div className="bw-quality-title">
      <h3><Activity size={18}/>按用途选线</h3>
      <Segment value={kind} aria-label="测试用途">{(Object.keys(purposes) as Purpose[]).map(k=>
        <button type="button" key={k} aria-pressed={kind===k} disabled={active||waiting} onClick={()=>{choose(k);setConfirm('');}}>{purposes[k]}</button>)}</Segment>
    </div>
    <p>{hint[kind]}{server?'从服务器':'从本机'}经候选节点访问 Cloudflare 测速服务，不切换当前线路。</p>
    <div className="bw-quality-controls">
      <button className="bw-button" type="button" aria-expanded={expanded} disabled={active||waiting||!ordered.length}
        onClick={()=>open(!expanded)}>候选节点 · {ids.length}/3<ChevronDown size={15}/></button>
      <span>{ordered.length?ordered.filter(n=>ids.includes(n.id)).map(n=>n.name).join('、')||'请选择节点':'请先导入支持独立实测的节点'}</span>
      <button className={active?'bw-button':'bw-primary'} type="button" disabled={waiting||(!ids.length&&!active)}
        onClick={()=>{setConfirm('');open(false);void test.toggle(ids);}}>{waiting?<Loader2 size={15} className="animate-spin"/>:active?<Square size={14}/>:<Play size={14}/>}
        {active?'停止对比':run?'重新对比':'开始对比'}</button>
    </div>
    {expanded&&<div className="bw-quality-pick">
      {ordered.length>5&&<input type="search" placeholder="搜索节点名称" aria-label="筛选候选节点" value={filter} onChange={e=>search(e.target.value)}/>}
      {list.map(n=><label key={n.id}><input type="checkbox" checked={ids.includes(n.id)}
        disabled={!ids.includes(n.id)&&ids.length>=3} onChange={e=>select(e.target.checked?[...ids,n.id]:ids.filter(id=>id!==n.id))}/>
        {n.starred&&<Star size={13}/>}<span>{n.name}</span><small>{n.id===selected?'当前 · ':''}{n.type.toUpperCase()}</small></label>)}
      {!list.length&&<p>没有匹配的节点</p>}
    </div>}
    {error&&<p role="alert">{error}</p>}
    {run&&<div className="bw-quality-result" role="status">
      <div className="bw-quality-summary">
        <strong>{!run.endedAt?(kind==='long'?'检测连接保持能力…':'正在交替采样…'):run.networkChanged?'网络已变化，请重新对比':run.cancelled?'已停止对比':
          winner?(valid?'推荐 · '+winner.name:'节点配置已变化，请重新测试'):'样本不足或成绩相同，暂不推荐'}</strong>
        <time>{new Date(run.startedAt).toLocaleTimeString('zh-CN',{hour12:false})}</time>
      </div>
      {run.rows.map(row=><div className="bw-quality-sample" key={row.id}>
        <b>{winner?.id===row.id&&<Check size={15}/>}{row.name}</b><small>{row.samples.filter(s=>!s.failure).length}/2</small>
        <span>{row.samples.map(sample=>metric(kind,sample)).join(' / ')|| (row.running?'实测中…':run.endedAt?'未采样':'等待采样')}
          {row.samples.length===2&&score(kind,row)===undefined&&' · 未计分'}</span>
      </div>)}
      <p>{run.cancelled?'仅保留已完成的样本。':'至少两条线路各有两次成功样本才推荐。'}{winner&&winner.id===selected?'当前已选中推荐节点。':''}</p>
      {valid&&winner&&winner.id!==selected&&(confirm===winner.id?
        <div className="bw-quality-controls"><span>切换公网节点可能中断当前请求。</span>
          <button className="bw-link" onClick={()=>setConfirm('')}>取消</button>
          <button className="bw-primary" onClick={()=>{setConfirm('');onSelect(winner.id,run.id);}}>确认切换</button></div>:
        <button className="bw-button" onClick={()=>setConfirm(winner.id)}>使用推荐节点</button>)}
    </div>}
  </section>;
}
