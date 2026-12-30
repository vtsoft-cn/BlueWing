import { useMemo, useRef, useState } from 'react';
import { ArrowRight, Bookmark, ChevronDown, Globe2, Layers, Plus, Search, X } from 'lucide-react';
import type { VpnProfile, VpnSnapshot, VpnTarget } from '../../types/corporateVpn';
import { formatEndpoint } from '../../utils/ip';
import { parseDestination, vpnMatches, vpnPrediction, vpnServiceTarget } from '../overview/diagnosis';
import { useTargetPins } from '../overview/useTargetPins';
import { checkResource, type ResourceRow, type ResourceOverlap, resourceOverlaps } from './resourceCatalog';

function Overlaps({ snapshot, profile, select, check }: {
  snapshot: VpnSnapshot; profile: VpnProfile;
  select: (id:string) => void; check: (value:string) => void;
}) {
  const {examples, limited} = useMemo(() => resourceOverlaps(snapshot,profile.id),[snapshot,profile.id]);
  if (!examples.length && !limited) return null;
  return <details className="vpn-overlaps">
    <summary>
      <Layers size={15}/>
      <span>{examples.length ? '与其他接入重复的地址' : '资源较多，仅核对了部分规则'}</span>
      <ChevronDown size={14}/>
    </summary>
    <p>同时连接时先用优先级数字较小的接入，同级按原始配置顺序。断线保护可能拦截请求。</p>
    <div className="vpn-overlap-list">
      {examples.map((row,i) => <OverlapRow key={i} row={row} select={select} check={check}/>)}
    </div>
    {limited && <p>只显示部分重叠规则。可在上方输入具体地址核对 TCP 端口。</p>}
  </details>;
}

function OverlapRow({row, select, check}: {
  row: ResourceOverlap; select: (id:string) => void; check: (value:string) => void;
}) {
  const {peer,target,ports:[start,end],network,first} = row;
  const port = start <= 443 && 443 <= end ? 443 : start;
  const service = start === 1 && end === 65535 ? '全部端口' : start === end ? start : start + '–' + end;
  const query = formatEndpoint(target.split('/')[0], port);
  return <div>
    <div><b>{target}</b> <small>{network.toUpperCase()} · {service}</small>
      <p title={row.ownSource + ' 与「' + peer.name + '」的' + row.peerSource}>
        {first.id===peer.id ? '先检查「' + peer.name + '」' : '本接入优先于「' + peer.name + '」'} · {row.peerSource}
      </p>
    </div>
    {network === 'tcp' && !target.includes('/') &&
      <button type="button" className="vpn-text-button" title={query} onClick={()=>check(query)}>查此地址</button>}
    <button type="button" className="vpn-text-button" aria-label={'查看接入 ' + peer.name}
      onClick={()=>select(peer.id)}>查看接入<ArrowRight size={13}/></button>
  </div>;
}

export function VpnAddressPanel({snapshot, profile, rows, running, value, change, add, select, busy}:{
  snapshot: VpnSnapshot; profile: VpnProfile; rows: ResourceRow[];
  running: boolean; busy: boolean; value:string; change:(value:string)=>void;
  add:(target:VpnTarget, endpoint:string, other?:string)=>void;
  select:(id:string, origin?:string)=>void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [invalid,setInvalid] = useState(false);
  const address = useMemo(()=>parseDestination(value),[value]);
  const matches = useMemo(()=>address ? vpnMatches(address,snapshot) : [],[address,snapshot]);
  const {covered:coverage, other} = useMemo(()=>address ? checkResource(rows,address) : {},[rows,address]);
  const target = address && vpnServiceTarget(address);
  const endpoint = address && formatEndpoint(address.host,address.port);
  const prediction = vpnPrediction(matches,running);
  const others = matches.filter(m=>m.profile.id!==profile.id);
  const {pins,pinned,togglePin,pinError,setPinError} = useTargetPins(true,address?.origin);
  const update = (next:string)=>{
    setInvalid(false);
    setPinError('');
    change(next);
  };
  const inspect = (next:string) => {
    update(next);
    field.current?.focus({preventScroll:true});
    field.current?.scrollIntoView({block:'nearest'});
  };
  const validate = () => {
    setInvalid(!!value.trim() && !address);
    if (address && /[/?#]/.test(value)) change(address.origin);
  };
  // Enter and bookmark clicks only read local rules. A change requires
  // an explicit Add, even if the URL was passed in from diagnostics.
  return <section className="vpn-resource-card vpn-address-panel" aria-label="公司地址检查">
    <header>
      <label htmlFor="vpn-website-address"><Search size={16}/>查公司网址或 IP</label>
      <span>本机匹配，不访问网站</span>
    </header>
    <form className="vpn-website-route" onSubmit={e=>{e.preventDefault();validate();}}>
      <div className="vpn-address-field">
        <input ref={field} className="vpn-input" id="vpn-website-address" aria-label="网站地址"
          placeholder="例如 intranet.example.com 或 10.0.0.8:8443"
          autoComplete="off" spellCheck={false} maxLength={4096}
          aria-describedby={value.trim() ? 'vpn-address-preview' : undefined}
          aria-invalid={invalid} value={value} onBlur={validate} onChange={e=>update(e.target.value)}
          onKeyDown={e=>{if(e.key==='Escape' && value){e.stopPropagation();update('');}}}/>
        <div className="vpn-address-tools">
          {value && <button type="button" aria-label="清空网站地址" onClick={()=>inspect('')}><X size={15}/></button>}
          <button type="button" aria-pressed={pinned} disabled={!address} aria-label="固定常用地址"
            title={pinned?'取消固定 ' + address?.origin:'固定到 VPN 接入、连接排查和分流预览，只保留协议、主机和端口'}
            onClick={e=>togglePin(e.currentTarget)}><Bookmark size={15} fill={pinned?'currentColor':'none'}/></button>
        </div>
      </div>
      <button type="button" className="vpn-button compact vpn-service-add" disabled={busy || !target || !!coverage}
        onClick={()=>{
          if(target && endpoint && !coverage) add(target,endpoint,others.find(m=>!m.automatic)?.profile.name);
        }}>{coverage ? '已包含' : <><Plus size={14}/>加入 VPN</>}</button>
    </form>
    {pinError && <p role="alert">{pinError}</p>}
    {!!pins.length && <div className="vpn-address-pins" aria-label="常用地址">
      {pins.map(origin=><button type="button" key={origin} aria-pressed={origin===address?.origin}
        title={origin} onClick={()=>inspect(origin)}><Bookmark size={12}/><span>{origin.replace(/^https:\/\//,'')}</span></button>)}
    </div>}
    {!!value.trim() && <div id="vpn-address-preview" role="status">
      {address && target ? <>
        <div className="vpn-result-label">
          <Globe2 size={15}/>
          <strong>{prediction?.label || '未匹配企业 VPN 规则'}</strong>
          <span>TCP · {address.port}</span>
        </div>
        {prediction && <p>{!prediction.id && running && !matches.some(m=>m.automatic)
          ? '匹配的接入尚未连接。' : prediction.reason}</p>}
        {other && <p>「{profile.name}」的{other}</p>}
        <p>{coverage ? '「' + profile.name + '」已有 VPN 规则 · ' + coverage.source + ' · ' + endpoint :
          '添加后，' + (address.ip ? '此 IP' : '此域名及子域') + '的 TCP ' + address.port + ' 会加入「' + profile.name + '」，优先级不变。'}</p>
        {others.map(m=><button className="vpn-text-button" type="button" key={m.profile.id}
          onClick={()=>select(m.profile.id,address.origin)}>
          {m.profile.name} · {m.status} · {m.sources.join('、')}<ArrowRight size={13}/>
        </button>)}
      </> : <p>{address ? '企业隧道目前只支持 IPv4，请填写业务域名或 IPv4 地址。'
        : /^\s*(?:\d+\.){3}\d+\/\d+\s*$/.test(value) ? '这里检查单个 IP。添加整个网段请打开「高级分流」。'
        : invalid ? '请填写公司网址或完整 IP，端口用冒号隔开。' : '请输入完整地址，端口可省略。'}</p>}
    </div>}
    <Overlaps profile={profile} snapshot={snapshot} select={select} check={inspect}/>
  </section>;
}
