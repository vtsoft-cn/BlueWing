import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, Crosshair, Plus, Search, Trash2 } from 'lucide-react';
import type { DnsConfig, HostsRecord } from '../../types';
import { activeHostMappings, hostName, isHostName, matchingActiveRecords, validateRecord } from '../../utils/hostMappings';
import { addressPattern } from '../../utils/sitePatterns';
import { parseDnsAddress } from '../../utils/dnsAddress';
import { Row, SettingField, Toggle } from '../components/Preferences';
import { Segment } from '../components/Segment';
import { reduceMotion, useListMotion } from '../hooks/motion';
import './dns.css';

type Props = { dns:DnsConfig; onSaveDns:(value:DnsConfig)=>Promise<boolean>; matchId?:string; initialName?:string };
function validateServer(input:string) {
  try { parseDnsAddress(input); } catch (error) { return (error as Error).message; }
}
function validateRange(input:string) {
  try {
    const result=addressPattern(input);
    if (result.kind==='network' && !input.includes(':') && input.includes('/') &&
        Number(input.split('/')[1])>0 && Number(input.split('/')[1])<=30) return;
  } catch { /* Inline feedback below. */ }
  return '请填写 IPv4 网段，例如 198.18.0.0/15';
}
type LookupState =
  | {state:'reading'}
  | {state:'answer'; host:string; addresses:string; latency?:number}
  | {state:'error'; reason:string};

function Lookup({rows,initialName = '',locate}: {
  rows: HostsRecord[]; initialName?: string; locate:(id:string)=>void;
}) {
  const [name,setName] = useState(initialName);
  const [result,setResult] = useState<LookupState>();
  const request = useRef(0);
  const records = useMemo(() => activeHostMappings(rows), [rows]);
  const matches = useMemo(() => matchingActiveRecords(records,name), [records,name]);
  const mapped = matches[0];
  const busy = !mapped && result?.state === 'reading';

  async function lookup(event:React.FormEvent) {
    event.preventDefault();
    if (mapped) { locate(mapped.id); return; }
    if (busy) return;
    const host = hostName(name);
    if (!isHostName(name)) { setResult({state:'error',reason:'请填写具体域名'}); return; }
    const id = ++request.current;
    setResult({state:'reading'});
    try {
      const res = await window.electronAPI.dns.testResolve(host);
      if (request.current !== id) return;
      const addresses = res.allIps?.join('、') || res.ip;
      if (res.success && addresses) setResult({state:'answer',host,addresses,latency:res.latency});
      else setResult({state:'error',reason:res.error || '未返回解析结果'});
    } catch (e) {
      if (request.current === id) setResult({state:'error',reason:(e as Error).message || '查询失败，请重试'});
    }
  }

  return <section className="bw-card bw-dns-lookup">
    <h3>解析测试</h3>
    <p>输入域名预览地址映射，未匹配时可手动查询本机 DNS。企业 VPN 下发的解析规则优先。</p>
    <form className="bw-dns-form" onSubmit={lookup} aria-busy={busy}>
      <label className="bw-search">
        <svg className="bw-lookup-globe" width="17" height="17" viewBox="0 0 24 24"
          stroke="currentColor" strokeWidth="1.9" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19"/>
          <ellipse cx="12" cy="12" rx="4.4" ry="9.5"/>
        </svg>
        <input aria-label="测试域名" spellCheck={false} autoComplete="off" placeholder="api.example.com" value={name}
          onChange={e => { request.current++; setName(e.target.value); setResult(undefined); }}/>
      </label>
      <button className="bw-button" disabled={!name.trim() || busy}>
        {mapped ? <><Crosshair size={15}/>定位映射</> :
          <><Search size={15}/>{busy ? '正在查询' : '查询本机'}</>}
      </button>
    </form>
    <div className="bw-lookup-result" data-open={!!mapped || result?.state === 'answer' || result?.state === 'error'}>
      <div>
        {mapped ? <p className="bw-dns-match" role="status">
          <strong>匹配 {mapped.domain}</strong> → {matches.map(r=>r.ip).join('、')}
        </p> : result?.state === 'answer' ? <p role="status">
          <strong>{result.host}</strong> → {result.addresses}
          {result.latency !== undefined && <> <span>{result.latency} ms</span></>}
        </p> : result?.state === 'error' && <p role="alert">{result.reason}</p>}
      </div>
    </div>
  </section>;
}

export function DNS({dns,onSaveDns,matchId,initialName}:Props) {
  const [domain,setDomain]=useState('');
  const [ip,setIp]=useState('');
  const [error,setError]=useState('');
  const [adding,setAdding]=useState(false);
  const rows=dns.hosts ?? [];
  const list=useListMotion<HTMLDivElement>(JSON.stringify(rows.map(r=>r.id)));
  const apply=(change:Partial<DnsConfig>)=>onSaveDns({...dns,...change});
  const replace=(next:HostsRecord)=>{
    const issue=validateRecord(next,rows);
    setError(issue || '');
    if (!issue || !next.enabled) return apply({hosts:rows.map(r=>r.id===next.id?
      {...next,domain:hostName(next.domain),ip:next.ip.trim()}:r)});
  };
  async function add(e:React.FormEvent) {
    e.preventDefault();
    if (adding) return;
    const next={id:crypto.randomUUID(),domain,ip:ip.trim(),enabled:true};
    const issue=validateRecord(next,rows);
    if (issue) { setError(issue); return; }
    setAdding(true); setError('');
    try {
      if (await apply({hosts:[{...next,domain:hostName(domain)},...rows]})) { setDomain(''); setIp(''); }
    } finally { setAdding(false); }
  }
  return <div className="bw-dns">
    <div className="bw-titlebar"><div><h2>DNS</h2><p>管理域名解析方式和本机地址映射。企业域名优先使用 VPN 下发的解析规则。</p></div></div>
    <div className="bw-preferences">
      <section className="bw-card">
        <Row name="解析模式" help={dns.mode==='fakeip'?'用虚拟 IP 保留请求的域名信息':'返回域名对应的真实 IP 地址'}>
          <Segment value={dns.mode} aria-label="解析模式">
            {([['standard','标准'],['fakeip','FakeIP']] as const).map(([mode,label])=>
              <button key={mode} aria-pressed={dns.mode===mode} onClick={()=>mode!==dns.mode && apply({mode})}>{label}</button>)}
          </Segment>
        </Row>
        {dns.mode==='fakeip' && <Row name="虚拟地址池" help="避免与本地网段和公司网段重叠">
          <SettingField name="虚拟地址池" value={dns.fakeIpRange} validate={validateRange} commit={fakeIpRange=>apply({fakeIpRange})}/>
        </Row>}
        <Row name="代理 DNS" help="通过所选代理节点发送请求">
          <SettingField name="代理 DNS" value={dns.remoteDns} validate={validateServer} commit={remoteDns=>apply({remoteDns})}/>
        </Row>
        <Row name="直连 DNS" help="支持 IP、DoH、DoT、DoQ 或 local">
          <SettingField name="直连 DNS" value={dns.directDns} validate={validateServer} commit={directDns=>apply({directDns})}/>
        </Row>
        <Toggle name="国内域名使用直连 DNS" help="在规则分流模式下，国内常用域名优先在本地解析"
          checked={dns.enableDnsRouting!==false} update={enableDnsRouting=>apply({enableDnsRouting})}/>
      </section>
      <Lookup rows={rows} initialName={initialName} locate={id => {
        const row = list.current?.children[rows.findIndex(item => item.id === id)];
        if (!(row instanceof HTMLElement)) return;
        row.focus({preventScroll:true});
        const near = Math.abs(row.getBoundingClientRect().top) <= innerHeight * 1.5;
        row.scrollIntoView({block:'center', behavior:near && !reduceMotion() ? 'smooth' : 'instant'});
      }}/>
      <section className="bw-card">
        <h3>地址映射 <span>Hosts</span></h3>
        <p><strong>*.example.com</strong> 匹配主域及所有子域。精确域名优先，其次匹配最具体的通配符。</p>
        <form className="bw-dns-form" onSubmit={add}>
          <label className="bw-search"><input aria-label="映射域名" required placeholder="*.example.com 或具体域名" spellCheck={false}
            value={domain} onChange={e=>{setDomain(e.target.value); setError('');}}/></label>
          <ArrowRight size={15}/>
          <label className="bw-search"><input aria-label="映射 IP" required placeholder="IPv4 或 IPv6 地址" spellCheck={false}
            value={ip} onChange={e=>{setIp(e.target.value); setError('');}}/></label>
          <button className="bw-primary" disabled={adding || !ip.trim() || !domain.trim()}><Plus size={15}/>添加</button>
        </form>
        {error && <p role="alert">{error}</p>}
        <div className="bw-hosts" ref={list}>
          {rows.map(row=><div key={row.id} className="bw-host"
            data-diagnostic-match={row.id === matchId || undefined} tabIndex={-1}>
            <button role="switch" type="button" aria-label={'启用映射 '+row.domain} aria-checked={row.enabled}
              onClick={()=>replace({...row,enabled:!row.enabled})}><i className="bw-switch"/></button>
            <SettingField name={'域名 '+row.domain} value={row.domain}
              validate={value=>validateRecord({...row,domain:value},rows)}
              commit={value=>replace({...row,domain:value})}/>
            <ArrowRight size={15}/>
            <SettingField name={'IP '+row.domain} value={row.ip}
              validate={ip=>validateRecord({...row,ip},rows)} commit={ip=>replace({...row,ip})}/>
            <button className="bw-rule-button" aria-label={'删除映射 '+row.domain}
              onClick={()=>{setError('');void apply({hosts:rows.filter(r=>r!==row)});}}><Trash2 size={15}/></button>
          </div>)}
        </div>
      </section>
    </div>
  </div>;
}
