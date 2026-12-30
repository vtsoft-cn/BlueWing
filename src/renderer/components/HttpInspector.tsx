import { Segment } from '../components/Segment';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Copy, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { ExchangeIndex, HttpExchange } from '../../types/exchanges';
import type { VpnDiagnosticReport, VpnProfile } from '../../types/corporateVpn';
import { clock, VpnRecord, type VpnLogFocus } from './VpnRecord';
import type { AttemptComparison } from './VpnAttemptComparison';
import { vpnErrorText } from '../vpn/connection';
import { confirmDialog } from './ConfirmDialog';
import { ModalShell, ModalCloseX } from './ModalShell';
import { Portal } from './Portal';
import { NativeSelect } from './Select';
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
    '',response,'',data.responseBody || '',...notes].join('\n');
  const notes = [data.error,data.responseReadError,data.requestReadError,data.requestNote,data.responseNote].filter((v): v is string => !!v);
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
      {text ? <RawText value={text}/> : !(page==='response' && data.error) &&
        <p>{page === 'response' ? '响应正文为空' : page === 'headers' ? '未收到响应头' : '请求正文为空'}</p>}
      {notes.length>0 && <div className="bw-http-notes" role="alert">
        {notes.map((note,i)=><RawText key={i} value={note}/>)}
      </div>}
    </div>
  </div>;
});

export function HttpInspector({initialId, focus, onClose}: {initialId?:string; focus?:VpnLogFocus; onClose:()=>void}) {
  const api: import('../../types/corporateVpn').CorporateVpnAPI = window.electronAPI.corporateVpn;
  const scope=focus?.profile;
  const [profiles,setProfiles]=useState<VpnProfile[]>([]);
  const [id,select]=useState(scope?.id || initialId || '');
  const [rows,setRows]=useState<ExchangeIndex[]>([]);
  const [report,setReport]=useState<VpnDiagnosticReport>();
  const [comparison,setComparison]=useState<AttemptComparison>();
  const [previousRequest,setPreviousRequest]=useState(false);
  const [showSteps,steps]=useState(!!focus && !focus.requests);
  const [history,all]=useState(false);
  const [name,choose]=useState('');
  const [term,search]=useState('');
  const [error,fail]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [record,view]=useState<{id:string;name:string;value?:HttpExchange;error?:string}>();
  const sequence=useRef(0);
  const profile=scope || profiles.find(p=>p.id===id);
  const http=profile?.protocol!=='softether';
  const locked=!!focus && !history;
  const attempt=previousRequest ? comparison?.previous?.attempt : focus?.attempt || report?.attempt;
  const previousFiles=useMemo(()=>new Set(rows.filter(row=>row.attempt===comparison?.previous?.attempt)
    .map(row=>row.name)),[rows,comparison]);
  const availableRecords=useMemo(()=>new Set(rows.filter(row=>row.attempt===report?.attempt).map(row=>row.name)),[rows,report?.attempt]);
  const scoped=locked ? rows.filter(row=>!!attempt && row.attempt===attempt) : rows;
  const needle=term.trim().toLowerCase();
  const filtered=needle ? scoped.filter(row=>[row.attempt,row.route,row.method,String(row.status)].join(' ').toLowerCase().includes(needle)) : scoped;
  const activeName=showSteps?'':(filtered.find(row=>row.name===name) || filtered[0])?.name || '';
  // Never display the previous body under a different selection, even for a
  // single render while a rapid click or a cross-profile load is in flight.
  const current=record?.id===id && record.name===activeName ? record : undefined;
  const load=useCallback(async (target:string)=>{
    const n=++sequence.current;
    setLoading(true);fail('');
    setComparison(undefined);
    setPreviousRequest(false);
    try {
      if(scope) {
        const [result,saved]=await Promise.allSettled([
          api.readDiagnostics(scope.id,focus?.attempt),
          scope.protocol==='softether' ? Promise.resolve([]) : api.listHttp(scope.id),
        ]);
        if(n!==sequence.current)return;
        setReport(result.status==='fulfilled'?result.value:undefined);
        setRows(saved.status==='fulfilled'?saved.value:[]);
        const failures=[result,saved].flatMap(v=>v.status==='rejected'?[vpnErrorText(v.reason)]:[]);
        fail(failures.join('\n'));
      } else {
        const {profiles:list}=await api.snapshot();
        if(n!==sequence.current)return;
        const available=list.filter(p=>p.protocol!=='softether');
        setProfiles(available);
        const next=available.some(p=>p.id===target)?target:available[0]?.id||'';
        const saved=next?await api.listHttp(next):[];
        if(n!==sequence.current)return;
        select(next);setRows(saved);
      }
    } catch(e) { if(n===sequence.current)fail(vpnErrorText(e)); }
    finally { if(n===sequence.current)setLoading(false); }
  },[api,scope,focus]);
  useEffect(()=>{ void load(scope?.id || initialId || ''); return ()=>{sequence.current++;}; },[initialId,scope,load]);
  useEffect(()=>{
    if(!activeName || !id){view(undefined);return;}
    let active=true;
    const timer=window.setTimeout(()=>{
      api.readHttp(id,activeName).then(value=>{if(active)view({id,name:activeName,value});})
        .catch(error=>{if(active)view({id,name:activeName,error:vpnErrorText(error)});});
    },80);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[api,id,activeName]);
  const compare=async()=>{
    const target=report?.previousSuccess;
    if (!target || loading || busy) return;
    const n=++sequence.current;
    if (comparison) {
      setComparison(undefined);
      return;
    }
    setComparison({});
    try {
      const previous=await api.readDiagnostics(id,target);
      if (n!==sequence.current) return;
      // Never use a nearby session after clear, rotation or a refresh.
      if (previous.attempt!==target || previous.steps[0]?.event!=='connection-start' ||
          !previous.steps.some(step=>step.event==='connection-ready')) {
        setComparison({error:'上次成功的记录已不完整。请刷新记录。'});
        return;
      }
      setComparison({previous});
    } catch(e) {
      if (n===sequence.current) setComparison({error:vpnErrorText(e)});
    }
  };
  const toggle=async()=>{
    if(!profile||busy)return;
    setBusy(true);
    try {
      await api.save({...profile,diagnosticMode:profile.diagnosticMode==='full'?'detail':'full'});
      await load(id);
      toast.success(profile.diagnosticMode==='full'?'已停止记录正文':'下次连接将记录 HTTP 收发');
    } catch(e){fail(vpnErrorText(e));}
    finally {setBusy(false);}
  };
  const clear=async()=>{
    if(!scope||busy)return;
    if(!await confirmDialog({title:'清空「'+scope.name+'」的日志？',
      message:'此接入的连接记录和 HTTP 收发将一并删除。其他接入不受影响。',confirmText:'清空日志',cancelText:'取消',danger:true}))return;
    setBusy(true);
    try{
      await api.clearDiagnostics(scope.id);
      setRows([]);view(undefined);setReport(undefined);search('');choose('');
      await load(scope.id);
    } catch(e){fail(vpnErrorText(e));}
    finally{setBusy(false);}
  };
  const selectRecord=(file:string)=>{choose(file);steps(false);};
  const overview=()=>{steps(true);all(false);search('');setPreviousRequest(false);};
  const title=focus?.discovery?'登录方式记录':scope?'连接日志':'HTTP 收发';
  const empty=needle?'没有匹配的请求':locked && profile?.diagnosticMode !== 'full'
    ? '本次没有保存报文。要记录下次连接的请求和响应，可在「诊断设置」选择「记录 HTTP 收发」。'
    :locked?'本次操作没有可用的 HTTP 报文。':
    !profile?'此处展示 EasyConnect 和 aTrust 接入的 HTTP 收发。':
      profile.diagnosticMode==='full'?'当前没有记录，连接后可刷新。':'本次未开启正文记录，可在接入设置中开启。';
  return <Portal><ModalShell overlayClassName="bg-slate-950/50 z-[210]" onClose={onClose} busy={busy}>
    <section role="dialog" aria-modal="true" aria-label={title} className="bw-card bw-http">
      <header><h3>{title}</h3>
        {scope ? <strong title={scope.name}>{scope.name}</strong> :
          profiles.length>0 && <NativeSelect aria-label="选择接入" value={id} onChange={e=>{
            const target=e.target.value;search('');setRows([]);view(undefined);choose('');select(target);void load(target);
          }}>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</NativeSelect>}
        {!scope && profile && <button disabled={busy||loading} className="bw-button" onClick={toggle}>{profile.diagnosticMode==='full'?'停止记录正文':'开启记录正文'}</button>}
        <button className="bw-link" title="刷新记录" aria-label="刷新记录" disabled={loading||busy} onClick={()=>{if(previousRequest) overview();void load(id);}}><RefreshCw size={15}/></button>
        <ModalCloseX autoFocus/>
      </header>
      <div className="bw-http-grid" data-steps-only={!http||undefined}>
        {http && <aside>
          {scope && <button className="bw-http-overview" aria-pressed={showSteps} onClick={overview}>
            <span><b>{comparison?.previous && !showSteps ? '返回对比' : focus?.discovery?'获取登录方式':'连接过程'}</b><ChevronRight size={14}/></span>
            {attempt && <small>{previousRequest?'上次成功 · ':''}#{attempt}</small>}
          </button>}
          {scope && <div className="bw-http-scope">
            <b>{previousRequest?'上次成功的收发':history?'全部收发':'本次收发'} · {scoped.length}</b>
            <button className="bw-link" onClick={()=>{
              all(previousRequest ? false : !history);setPreviousRequest(false);choose('');search('');steps(false);
            }}>
              {history || previousRequest?'回到本次':'查看全部'}
            </button>
          </div>}
          {(!scope||scoped.length>0||needle) && <label className="bw-search"><Search size={14}/><input aria-label="过滤请求" placeholder="路径或状态码" type="search" value={term}
            onChange={e=>{search(e.target.value);steps(false);}}/></label>}
          {filtered.map(row=><button key={row.name} aria-pressed={row.name===activeName} onClick={()=>selectRecord(row.name)}>
            <span><strong>{row.method} · {row.status || '未收到响应'}</strong><time>{clock(row.timestamp)}</time></span>
            <div>{row.route}</div><small>{new Date(row.timestamp).toLocaleDateString()} · {row.durationMs} ms · #{row.attempt.slice(-6)}</small>
          </button>)}
          {!filtered.length && !loading && <p>{empty}</p>}
        </aside>}
        {showSteps && report ? <VpnRecord report={report}
          openFile={()=>{void api.openDiagnostics(id).catch(e=>fail(vpnErrorText(e)));}}
          comparison={comparison} compare={compare}
          available={availableRecords} previousFiles={previousFiles}
          selectPrevious={file=>{setPreviousRequest(true);all(false);search('');selectRecord(file);}}
          select={file=>{setPreviousRequest(false);all(false);search('');selectRecord(file);}}/> :
        current?.value ? <Exchange key={activeName} data={current.value}/> :
        <div className="bw-quiet">{current?.error || (loading || activeName ? '正在读取…' : showSteps?'暂无连接记录':empty)}</div>}
      </div>
      <footer>
        {error ? <span role="alert">{error}</span> :
          <span>{previousRequest?'正在查看上次成功的收发。':scope && !history && !(comparison?.previous && showSteps)?'仅显示当前操作。':''}{http?'每个接入最多保留 80 条收发记录。登录凭据已隐藏，复制前请核对内部信息。':'SoftEther 使用隧道协议，连接过程记录在本机。'}</span>}
        {scope && <button className="bw-link" title="清空此接入的日志" aria-label="清空此接入的日志" disabled={busy||loading} onClick={clear}><Trash2 size={14}/></button>}
      </footer>
    </section>
  </ModalShell></Portal>;
}
