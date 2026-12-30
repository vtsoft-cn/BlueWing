import {useMemo, useState} from 'react';
import { ArrowRight, Bookmark, ChevronDown } from 'lucide-react';
import type { PublicPolicy,RuleLookup } from '../../types/publicPolicy';
import { useRuleLookup } from './useRuleLookup';
import {parseDestination} from './diagnosis';
import {readPins, targetChoices} from './targetPins';
import { policyDelta, projectSite, type PolicyContext } from './routeProjection';
import './route-preview.css';

export interface PreviewData {
  before: PublicPolicy; after: PublicPolicy; ctx:PolicyContext;
  running:boolean; pending?:boolean; reverting?:boolean; live?:PublicPolicy;
}

export function RoutePreview({view,lookup,server=false}:{view:PreviewData;lookup?:RuleLookup;server?:boolean}) {
  const {before,after,ctx,reverting,pending,running,live}=view;
  const changes = useMemo(()=>policyDelta(before,after,ctx),[before,after,ctx]);
  const [query,setQuery] = useState('chatgpt.com');
  const [checked,check] = useState(query);
  const [opened,open]=useState(false);
  const [choices]=useState(() => targetChoices(server ? [] : readPins()));
  const target=parseDestination(checked);
  const projection={...ctx,matches:useRuleLookup(opened?target?.host:undefined,lookup)};
  const [expanded,expand]=useState(false);
  const left=projectSite(before,checked,projection),right=projectSite(after,checked,projection);
  const changed=left.label !== right.label;
  const kept=after.sites.filter(r => r.enabled && r.id!=='rule-lan' && r.id!=='rule-adblock' &&
    !r.id.startsWith('rule-cn-') && (r.outbound==='direct'||r.outbound==='block')).length;
  return <div className="bw-route-preview">
    <div className="bw-route-grid">
      <div className="bw-route-grid-head"><span>变更内容</span><span>{running&&!pending?'使用中':'已保存'}</span><span>{reverting?'撤销后':'更改后'}</span></div>
      {changes.slice(0,expanded?undefined:4).map(({label,before,after},i)=>
        <div key={i}><span>{label}</span><span>{before}</span><strong><ArrowRight size={14}/>{after}</strong></div>)}
    </div>
    {!changes.length && <p>匹配条件或优先级将更新，默认出口不变。</p>}
    {changes.length>4&&<button type="button" className="bw-link" onClick={()=>expand(!expanded)}>{expanded?'收起':'查看全部 '+changes.length+' 项'}</button>}
    {after.mode==='global'&&<p>局域网规则和 {kept} 条自定义直连、拦截规则保留。</p>}
    <details onToggle={e=>open(e.currentTarget.open)}><summary><ChevronDown size={15}/>查看常用网站的预计出口</summary>
      <div className="bw-route-query">
        <input aria-label="预览访问目标" value={query} onChange={e=>setQuery(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();check(query);}}}
          placeholder="输入域名、IP 或网址" maxLength={500}/>
        <button type="button" className="bw-button" onClick={()=>check(query)}>检查</button>
      </div>
      <div className="bw-route-targets">{choices.map(({host,origin,pinned})=>
        <button type="button" key={origin} title={origin} aria-pressed={checked===query && target?.origin===origin}
          onClick={()=>{setQuery(host);check(host);}}>
          {pinned && <Bookmark size={12} fill="currentColor" aria-label="已固定"/>}<span>{host}</span>
        </button>)}</div>
      {checked===query&&<div className="bw-route-outcome" aria-live="polite" aria-busy={projection.matches===null}>
        <strong>{left.label}{changed && <> → <span key={checked}>{right.label}</span></>}</strong>
        <p>{left.reason===right.reason?right.reason:left.reason+' → '+right.reason}</p>
        {pending&&live&&<p>正在使用 · {projectSite(live,checked,projection).label}</p>}
      </div>}
      <p>按{server?'服务器':'本机'}公网规则推算，不访问目标网站。企业资源优先匹配。</p>
    </details>
    {!running?<p>保存后，下次启动公网代理时生效。</p>:pending?
      <p>将并入待应用的更改，当前连接保持原配置。</p>:<p>立即应用会重载公网分流，可能中断现有请求。企业接入配置保持不变。</p>}
  </div>;
}
