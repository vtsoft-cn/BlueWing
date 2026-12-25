import { Segment } from '../components/Segment';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, RefreshCw, Search } from 'lucide-react';
import type { ExchangeIndex, HttpExchange } from '../../types/exchanges';
import type { VpnProfile } from '../../types/corporateVpn';
import { ModalShell, ModalCloseX } from './ModalShell';
import { Portal } from './Portal';
import { toast } from './Toast';
import { formatBytes } from './TrafficRanking';
import './http.css';

const headers = (map: HttpExchange['responseHeaders']) => Object.entries(map || {}).flatMap(([key,values]) =>
  (Array.isArray(values) ? values : [values]).map(value => key + ': ' + value)).join('\n');

const pageSize = 24 * 1024;
function RawText({ value }: { value: string }) {
  const [page, go] = useState(0);
  const el = useRef<HTMLPreElement>(null);
  if (value.length <= pageSize) return <pre>{value}</pre>;
  const count = Math.ceil(value.length / pageSize);
  // Adjacent slices share the same boundary. Never split a surrogate pair.
  const edge = (n: number) => /[\udc00-\udfff]/.test(value[n] || '') ? n - 1 : n;
  const change = (next: number) => {
    go(next);
    el.current?.parentElement?.scrollTo(0,0);
  };
  return <>
    <div className="bw-http-pages">
      <span>大段内容分段显示，复制时保留全文</span>
      <button disabled={!page} onClick={()=>change(page-1)}>上一段</button>
      <span>{page+1} / {count}</span>
      <button disabled={page+1===count} onClick={()=>change(page+1)}>下一段</button>
      <button disabled={page+1===count} onClick={()=>change(count-1)}>末段</button>
    </div>
    <pre ref={el}>{value.slice(edge(page*pageSize),edge((page+1)*pageSize))}</pre>
  </>;
}

const Exchange = React.memo(function Exchange({ data }: { data:HttpExchange }) {
  const [page, setPage] = useState<'response'|'request'|'headers'>('response');
  const status = [data.responseProtocol, data.statusText || data.status].filter(Boolean).join(' ');
  const request = headers(data.requestHeaders);
  const response = [status,headers(data.responseHeaders),headers(data.trailers)].filter(Boolean).join('\n');
  const text = page === 'response' ? data.responseBody : page === 'request' ? data.requestBody : response;
  const copy = async (value:string) => {
    try { await navigator.clipboard.writeText(value); toast.success('已复制'); }
    catch { toast.error('复制失败，可在正文中选择文本复制。'); }
  };
  const all = () => [data.method + ' ' + data.url + ' ' + (data.protocol || ''),request,'',data.requestBody || '',
    '',response,'',data.responseBody || '',data.error || data.responseReadError || data.requestReadError || ''].join('\n');
  const notes = [data.error,data.responseReadError,data.requestReadError,data.requestNote,data.responseNote].filter(Boolean);
  return <div className="bw-http-content">
    <div className="bw-http-url"><b>{data.method}</b> {data.url}</div>
    <p>{status || '未收到 HTTP 响应'} · {data.durationMs} ms{data.firstByteMs ? ' · 首字节 ' + data.firstByteMs + ' ms' : ''}
      {data.remoteAddress && ' · ' + data.remoteAddress} · {formatBytes(data.responseBytes || 0)}
      {data.responseEOF === false && ' · 响应未读完'}{data.uncompressed && ' · 已解压'}</p>
    <div className="bw-http-actions">
      <Segment value={page}>
        {([['response','响应正文'],['request','请求'],['headers','响应头']] as const).map(([id,label]) =>
          <button key={id} aria-pressed={page===id} onClick={()=>setPage(id)}>{label}</button>)}
      </Segment>
      <button className="bw-link" onClick={()=>copy(all())}><Copy size={13}/>复制本次收发</button>
    </div>
    <div className="bw-http-raw" tabIndex={0} key={page} aria-label="原始 HTTP 内容">
      {page==='request' && <><b>请求头</b><RawText value={request || '无请求头'}/><b>请求正文</b></>}
      <RawText value={text || (page === 'response' ? data.error || '响应正文为空' : page === 'headers' ? '未收到响应头' : '请求正文为空')}/>
    </div>
    {notes.length>0 && <p role="alert">{notes.join(' · ')}</p>}
  </div>;
});

export function HttpInspector({initialId, onClose}: {initialId?:string; onClose:()=>void}) {
  const api:import('../../types/corporateVpn').CorporateVpnAPI=window.electronAPI.corporateVpn;
  const [profiles, setProfiles] = useState<VpnProfile[]>([]);
  const [id,select] = useState(initialId || '');
  const [rows, setRows] = useState<ExchangeIndex[]>([]);
  const [name, choose] = useState('');
  const [record, view] = useState<HttpExchange>();
  const [term, search] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const profile=profiles.find(p=>p.id===id);
  const load=useCallback(async (target:string)=>{
    const n=++sequence.current;
    fail('');
    try {
      const { profiles:list }=await api.snapshot();
      if(n!==sequence.current) return;
      const available=list.filter(p=>p.protocol!=='softether');
      setProfiles(available);
      const next=available.some(p=>p.id===target) ? target : available[0]?.id || '';
      const saved=next ? await api.listHttp(next) : [];
      if(n!==sequence.current)return;
      select(next);setRows(saved);choose(saved[0]?.name || '');
    } catch { if(n===sequence.current)fail('读取失败，请重新加载或查看本机凭据存储状态。'); }
  },[api]);
  useEffect(()=>{ void load(initialId || ''); return ()=>{sequence.current++;}; },[initialId,load]);
  useEffect(()=>{
    view(undefined);
    if (!name || !id) return;
    let active=true;
    const timer = window.setTimeout(() => {
      api.readHttp(id,name).then(value=>{ if(active) {view(value);fail('');} })
        .catch(()=>{ if(active) fail('记录已被清理，或当前 Windows 账户无法解锁。'); });
    }, 100);
    return ()=>{active=false; window.clearTimeout(timer);};
  },[api,id,name]);
  const toggle = async () => {
    if(!profile||busy)return;
    setBusy(true);
    try {
      await api.save({...profile, diagnosticMode: profile.diagnosticMode==='full'?'detail':'full'});
      await load(id);
      toast.success(profile.diagnosticMode==='full' ? '已停止记录正文' : '下次连接将记录 HTTP 收发');
    } catch {fail('未能修改记录方式，连接中的接入需先断开才能修改。');}
    finally {setBusy(false);}
  };
  const filtered=rows.filter(row=>[row.attempt,row.route,row.method,String(row.status)].join(' ').toLowerCase().includes(term.trim().toLowerCase()));
  return <Portal><ModalShell overlayClassName="bg-slate-950/50 z-[210]" onClose={onClose}>
    <section role="dialog" aria-modal="true" aria-label="HTTP 收发" className="bw-card bw-http">
      <header><h3>HTTP 收发</h3>
        {profiles.length>0 && <select aria-label="选择接入" value={id} onChange={e=>{search('');setRows([]);choose('');void load(e.target.value);}}>
          {profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        {profile && <button disabled={busy} className="bw-button" onClick={toggle}>{profile.diagnosticMode==='full'?'停止记录正文':'开启记录正文'}</button>}
        <button className="bw-link" title="刷新记录" aria-label="刷新记录" onClick={()=>load(id)}><RefreshCw size={15}/></button>
        <ModalCloseX/></header>
      <div className="bw-http-grid"><aside>
        <label className="bw-search"><Search size={14}/><input aria-label="过滤请求" placeholder="路径或状态码" type="search" value={term}
          onChange={e=>search(e.target.value)}/></label>
        {filtered.map(row=><button key={row.name} aria-pressed={row.name===name} onClick={()=>choose(row.name)}>
          <span><strong>{row.method} · {row.status || '失败'}</strong><time>{new Date(row.timestamp).toLocaleTimeString('zh-CN',{hour12:false})}</time></span>
          <div>{row.route}</div><small>{new Date(row.timestamp).toLocaleDateString()} · {row.durationMs} ms · #{row.attempt.slice(-6)}</small>
        </button>)}
        {!filtered.length && <p>暂无匹配的请求</p>}
      </aside>
      {error ? <div role="alert" className="bw-quiet">{error}</div> : record ? <Exchange key={name} data={record}/> :
        <div className="bw-quiet">{!profile ? '此处展示 EasyConnect 和 aTrust 接入的 HTTP 收发。'
          : name ? '正在打开本机记录…' : profile.diagnosticMode==='full' ? '已开启记录。下次连接后点击刷新即可查看。' : '点击上方“开启记录正文”，下次连接后即可查看。'}</div>}
      </div>
      <footer>仅记录本机客户端的接入请求。每个接入最多保留 80 条，登录凭据已隐藏。正文可能包含企业内部信息，复制前请核对。</footer>
    </section>
  </ModalShell></Portal>;
}
