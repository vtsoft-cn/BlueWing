import type {ApplicationTraffic} from '../../types';
import type {PublicPolicy} from '../../types/publicPolicy';
import type {NetworkEvent} from '../../types/networkCare';
import {timelineLabels} from '../../types/networkCare';
import {matchingRecords} from '../../utils/hostMappings';
import {projectSite,type PolicyContext} from './routeProjection';
import {parseDestination} from './diagnosis';

const processKey=(name:string)=>name.trim().replace(/^["']|["']$/g,'').split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.exe$/,'');
export function inspectProcess(name:string,apps:ApplicationTraffic[]) {
  return apps.find(app=>app.name===name)??apps.find(app=>processKey(app.name)===processKey(name));
}
export function inspectPolicy(p:PublicPolicy,query:string,app:string,ctx:PolicyContext){
  const dest=parseDestination(query);
  if(!dest)return {label:'等待输入',reason:'填写域名或 IP 后检查本地规则'};
  if(ctx.matches===null || ctx.matches?.unavailable || ctx.matches?.managed)return projectSite(p,query,ctx);
  const matched=p.apps.filter(r=>r.enabled&&!!app&&processKey(r.exePath||r.name)===processKey(app));
  const block=matched.find(r=>r.action==='block');
  if(block)return {label:'拦截',reason:'应用规则 · '+block.name};
  const hosts=matchingRecords(p.dns.hosts,dest.host);
  if(hosts?.length)return {label:'直连 · 固定解析',reason:'地址映射 · '+hosts.map(r=>r.ip).join('、')};
  const site=projectSite(p,dest.origin,ctx);
  if(!matched.length||!site.label.endsWith('（默认）'))return site;
  const rule=matched[0];
  return {label:rule.action==='direct'||p.mode==='direct'||!ctx.hasProxy?'直连（应用）':'代理（应用）',
    reason:rule.name+' · 仅在网站和地区规则未命中时生效'};
}

export type ReportEvent={at:number;message:string;logId?:string};
export function nearbyEvents(events:NetworkEvent[],name:string,at:number):ReportEvent[]{
  return events.filter(e=>e.at>=at-300_000&&e.at<=at+5000&&
    (!e.app||!name||processKey(e.app)===processKey(name)))
    .slice(-4).reverse().map(e=>({at:e.at,logId:e.logId,message:timelineLabels[e.kind]}));
}
