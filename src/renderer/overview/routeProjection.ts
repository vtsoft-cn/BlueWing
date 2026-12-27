import type { RouteRule } from '../../types';
import type { PublicPolicy, RuleMatches } from '../../types/publicPolicy';
import { matchingRecords } from '../../utils/hostMappings';
import { modeIncludesRule, validSiteRule } from '../../utils/sitePatterns';
import { configuredMatches, containsAddress, parseDestination } from './diagnosis';

export type PolicyContext = {hasProxy:boolean; names:Record<string,string>; matches?:RuleMatches|null};
export type Change = {label:string; before:string; after:string};
const modes = {rule:'规则分流',global:'全局代理',direct:'直连'};
const same = (a:unknown,b:unknown) => JSON.stringify(a) === JSON.stringify(b);
const enabled = (p:PublicPolicy,id:string) => modeIncludesRule(p.mode,id) && p.sites.find(r => r.id === id)?.enabled !== false;
const onOff = (v:boolean) => v ? '开启' : '关闭';

function outlet(p:PublicPolicy, target:string, ctx:PolicyContext) {
  if (target === 'block') return '拦截';
  if (target === 'direct' || p.mode === 'direct' || !ctx.hasProxy) return '直连';
  if (target === 'proxy') return '当前代理';
  return ctx.names[target] || '节点不可用';
}

function siteAction(p:PublicPolicy,r:RouteRule|undefined,ctx:PolicyContext) {
  if (!r) return '无规则';
  if (!r.enabled) return '已停用';
  if (!validSiteRule(r)) return '规则无效';
  if (!modeIncludesRule(p.mode,r.id)) return '跳过';
  return outlet(p,r.outbound,ctx) + (r.independentConnection && p.mode !== 'direct' ? ' · 独立' : '');
}

export function projectSite(p:PublicPolicy, query:string, ctx:PolicyContext) {
  const d=parseDestination(query);
  if (!d) return {label:'地址无效', reason:'请输入域名、IP 或网址'};
  if (ctx.matches===null) return {label:'正在匹配',reason:'正在核对接入范围和本机规则库'};
  if (ctx.matches?.unavailable) return {label:'待验证',reason:'暂时无法核对接入范围，请稍后再试'};
  if (ctx.matches?.managed) return {label:'专用隧道保护范围',reason:'受企业 VPN 或专用隧道策略保护，不推算公网出口。请查看接入详情。'};
  const mappings=matchingRecords(p.dns.hosts,d.host);
  if(mappings?.length)return {label:'直连 · 固定解析',reason:mappings.map(m=>m.ip).join('、')};
  const candidates = configuredMatches(d,p.sites);
  const privateIp = d.ip && ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','127.0.0.0/8','fc00::/7','::1'].some(c=>containsAddress(c,d.host));
  const missing={label:'待验证',reason:'本机规则库不可用或存在额外匹配条件'};
  const defaults:RouteRule[]=[
    {id:'rule-lan',name:'局域网',ip:['geoip:private'],outbound:'direct',enabled:true},
    {id:'rule-adblock',name:'广告拦截',domains:['geosite:category-ads-all'],outbound:'block',enabled:true},
    {id:'rule-cn-domains',name:'国内域名',domains:['geosite:cn'],outbound:'direct',enabled:true},
    {id:'rule-cn-ips',name:'国内 IP',ip:['geoip:cn'],outbound:'direct',enabled:true},
  ];
  for (const r of p.sites.concat(defaults.filter(x=>!p.sites.some(y=>y.id===x.id)))) {
    if (!r.enabled || !validSiteRule(r) || !modeIncludesRule(p.mode,r.id) || (r.network && r.network!=='tcp')) continue;
    if (r.id === 'rule-lan' && privateIp) return {label:'直连',reason:'局域网'};
    if (!candidates.includes(r)) {
      const patterns=(d.ip?r.ip:r.domains)??[];
      if (patterns.some(v=>v.startsWith('regexp:'))) return missing;
      const tags=patterns.filter(v=>v.startsWith(d.ip?'geoip:':'geosite:')).map(v=>v.replace(':','-'));
      if (!tags.length || ctx.matches===undefined) continue;
      if (!tags.some(t=>ctx.matches?.[t])) {
        if (tags.some(t=>ctx.matches?.[t]===undefined)) return missing;
        continue;
      }
      if (r.port) return missing;
    }
    if (r.protocol || r.processName?.length || r.sourcePort || r.processPath?.length ||
        (!!r.domains?.length && !!r.ip?.length)) return {label:'待验证',reason:r.name + ' 还有限定条件'};
    return {label:siteAction(p,r,ctx),reason:r.name};
  }
  const fallback=outlet(p,'proxy',ctx);
  return {label:fallback + '（默认）',reason:ctx.matches ? d.ip?'未命中 IP 规则':'未命中域名规则，解析后的 IP 仍可能影响出口' :
    '未核对本地规则库和解析后的 IP'};
}

// Summarize the same ordered public policy consumed by ConfigGenerator. Never
// resolve a hostname here, or infer geography from the spelling of its name.
export function policyDelta(a:PublicPolicy,b:PublicPolicy,ctx:PolicyContext) {
  const changes:Change[]=[];
  const add=(label:string,before:string,after:string,force=false) => {
    if (before !== after || force) changes.push({label,before,after});
  };
  add('分流模式',modes[a.mode],modes[b.mode]);
  add('默认出口',outlet(a,'proxy',ctx),outlet(b,'proxy',ctx));
  add('可尝试直连',onOff(a.adaptive),onOff(b.adaptive));
  for (const [id,label] of [['rule-cn-domains','国内域名'],['rule-cn-ips','国内 IP'],['rule-adblock','广告拦截'],['rule-lan','局域网']]) {
    const value = (p:PublicPolicy) => enabled(p,id) ? (id==='rule-adblock'?'拦截':'直连') : '跳过此规则';
    add(label,value(a),value(b));
  }
  const sites = (p:PublicPolicy) => new Map(p.sites.map(r => [r.id,r]));
  const s1=sites(a), s2=sites(b);
  for (const id of new Set([...s1.keys(), ...s2.keys()])) {
    if (['rule-cn-domains','rule-cn-ips','rule-adblock','rule-lan'].includes(id)) continue;
    const x=s1.get(id),y=s2.get(id);
    const title=(r?:RouteRule)=>r && [...r.domains||[],...r.ip||[],...r.processName||[],...r.processPath||[]].join('、');
    const from=siteAction(a,x,ctx),to=siteAction(b,y,ctx);
    if (x && y && title(x)!==title(y)) add(y.name,(title(x)||x.name)+' · '+from,(title(y)||y.name)+' · '+to);
    else if (!same(x,y) && from===to) add(title(y)||y?.name||'规则条件',from,to+' · 条件已改');
    else add(title(y)||title(x)||y?.name||x?.name||'规则',from,to);
  }
  const order = (p:PublicPolicy)=>p.sites.filter(r=>s1.has(r.id)&&s2.has(r.id)).map(r=>r.id);
  const from=order(a),to=order(b),first=from.findIndex((id,i)=>id!==to[i]);
  if(first>=0) add('优先匹配',s1.get(from[first])!.name,s2.get(to[first])!.name,true);
  const beforeApps=new Map(a.apps.map(r=>[r.id,r])),afterApps=new Map(b.apps.map(r=>[r.id,r]));
  for (const id of new Set([...beforeApps.keys(),...afterApps.keys()])) {
    const x=beforeApps.get(id),y=afterApps.get(id);
    add(y?.name||x?.name||'应用',x?.enabled ? outlet(a,x.action,ctx) : '跟随规则',
      y?.enabled ? outlet(b,y.action,ctx) : '跟随规则',!same(x,y));
  }
  for(const [key,label] of [['mode','DNS 模式'],['directDns','直连 DNS'],['remoteDns','代理 DNS'],
      ['fakeIpRange','虚拟地址段'],['enableDnsRouting','DNS 分流']] as const) {
    const text=(v:string|boolean)=>typeof v==='boolean'?onOff(v):key==='mode'?(v==='fakeip'?'虚拟 IP':'标准解析'):v;
    add(label,text(a.dns[key]),text(b.dns[key]));
  }
  const hosts=(p:PublicPolicy)=>new Map((p.dns.hosts||[]).map(h=>[h.domain,h.enabled?h.ip:'已停用']));
  const h1=hosts(a),h2=hosts(b);
  for(const name of new Set([...h1.keys(),...h2.keys()])) add(name,h1.get(name)||'DNS 解析',h2.get(name)||'DNS 解析');
  if (!same(a.dns.servers,b.dns.servers)) add('解析服务器','当前配置','更新配置');
  return changes;
}
