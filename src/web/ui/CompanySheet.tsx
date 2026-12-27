import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff, LockKeyhole, Network, Search, ShieldCheck, X } from 'lucide-react';
import { Segment } from '../../renderer/components/Segment';
import { vpnProviderList, vpnProviders } from '../../renderer/vpn/providers';
import { captchaAnswer, SWITCH_TO_SMS } from '../../utils/vpnChallenge';
import type { VpnChallenge, VpnProtocol, VpnResources } from '../../types/corporateVpn';
import type { Company, CompanyProfile, Snapshot, VpnCommand } from '../contract';
import { Sheet } from './Controls';
import { readResources } from './client';
import { endpoint, type Run } from './Panels';

export type CompanyDialog =
  | {action:'create'; protocol:VpnProtocol}
  | {action:'edit'|'connect'|'disconnect'|'release'|'remove'|'verify'|'resources'; item:Company};
export type Prompt = (dialog: CompanyDialog)=>void;
type Send = (command: VpnCommand)=>Promise<void>;

const titles = {create:'新增企业接入',edit:'编辑企业接入',connect:'连接企业 VPN',disconnect:'断开企业接入',
  remove:'删除企业接入',verify:'完成身份验证',resources:'企业资源清单',release:'恢复普通分流'};
const initial = (protocol:VpnProtocol):CompanyProfile => ({
  id:'',name:'',protocol,username:'',gateway:{host:'',port:protocol==='softether'?5555:10443},
  loginDomain:protocol==='softether'?'VPN':'',authMethod:'auth/psw',routingPriority:100,targets:[],tls:{},
});

function gateway(host:string, port:number) {
  const value = host.trim();
  if (!value.includes('://') && !/^(?:\[[\da-f:]+\]|[^:]+):\d+$/i.test(value)) return {host:value,port};
  const url = new URL(value.includes('://') ? value : 'https://' + value);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password)
    throw Error('请填写网关域名或 IP，可以带端口。');
  return {host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port || 443)};
}

function ProfileForm({initialValue,send,busy,close}: {
  initialValue:CompanyProfile; send:Send; busy:boolean; close:()=>void;
}) {
  const [p,set] = useState(initialValue);
  const [resources,setResources] = useState(p.targets.join('\n'));
  const [error,invalid] = useState('');
  const hub = p.protocol === 'softether';
  const sms = p.authMethod==='auth/smsCheckCode';
  const change = (fields:Partial<CompanyProfile>) => set(prev=>({...prev,...fields}));
  const tls = (fields:CompanyProfile['tls']) => change({tls:{...p.tls,...fields}});
  function normalize() {
    try { change({gateway:gateway(p.gateway.host,p.gateway.port)}); invalid(''); }
    catch { invalid('请填写网关域名或 IP，可以带端口。'); }
  }
  const field = (name:'pinSha256'|'tunnelPinSha256', title:string) => <label>{title}
    <input autoComplete="off" spellCheck={false} maxLength={100} placeholder="64 位 SHA-256 指纹"
      value={p.tls[name]||''} onChange={e=>tls({[name]:e.target.value.replace(/[:\s]/g,'')||undefined})}/></label>;
  return <form className="vpn-edit" autoComplete="off" onSubmit={e=>{
    e.preventDefault();
    try {
      const targets = resources.split(/[,，;\s]+/).filter(Boolean);
      const address = gateway(p.gateway.host,p.gateway.port);
      invalid('');
      void send({op:'vpn.save',profile:{...p,gateway:address,targets}});
    } catch { invalid('网关地址无效，请填写域名或 IP。'); }
  }}>
    <Segment value={p.protocol} className="options" aria-label="VPN 协议">
      {vpnProviderList.map(method=><button key={method.id} type="button" aria-pressed={method.id===p.protocol}
        onClick={()=>{
          if(method.id===p.protocol) return;
          const defaults = initial(method.id);
          change({protocol:method.id,loginDomain:defaults.loginDomain,authMethod:defaults.authMethod,
            gateway:{host:p.gateway.host, port:defaults.gateway.port}, tls:{}});
        }}>{method.name}</button>)}
    </Segment>
    <div className="vpn-fields">
      <label className="full-field">接入名称<input required value={p.name} onChange={e=>change({name:e.target.value})}
        placeholder="例如 总部办公" maxLength={100} autoFocus/></label>
      <div className="full-field address-row">
        <label>网关地址<input required value={p.gateway.host} maxLength={272} placeholder="vpn.example.com"
          spellCheck={false} onBlur={normalize} onChange={e=>change({gateway:{...p.gateway,host:e.target.value}})}/></label>
        <label>端口<input type="number" required min={1} max={65535} value={p.gateway.port || ''}
          onChange={e=>change({gateway:{...p.gateway,port:Number(e.target.value)}})}/></label>
      </div>
      <label className={p.protocol==='easyconnect'?'full-field':''}>{sms?'手机号':'登录账号'}
        <input required value={p.username} maxLength={256} placeholder={sms?'用于接收短信':'公司账号'} autoComplete="off"
          onChange={e=>change({username:e.target.value})}/></label>
      {p.protocol!=='easyconnect' && <>
        <label>认证方式<span className="vpn-auth"><select value={p.authMethod} onChange={e=>change({authMethod:e.target.value as CompanyProfile['authMethod']})}>
          <option value="auth/psw">账号密码</option>
          {hub?<option value="softether/radius">RADIUS</option>:<option value="auth/smsCheckCode">短信验证码</option>}
        </select><ChevronDown size={16}/></span></label>
        <label className="full-field">{hub?'Virtual HUB':'登录域（可选）'}<input required={hub} maxLength={100}
          placeholder={hub?'VPN':'保存后也可获取认证入口'} value={p.loginDomain} onChange={e=>change({loginDomain:e.target.value})}/></label>
      </>}
    </div>
    <details open={!!initialValue.targets.length}>
      <summary><Network size={16}/>补充公司资源与优先级</summary>
      <p>默认使用网关下发的资源。可补充域名及其子域、IP 或网段，每行一条。</p>
      <textarea aria-label="补充公司资源" spellCheck={false} maxLength={16384} placeholder={'office.example.com\n10.20.0.0/16'}
        value={resources} onChange={e=>setResources(e.target.value)}/>
      <label className="row">优先级（数字小的优先）<input type="number" min={1} max={9999} required
        value={p.routingPriority||''} onChange={e=>change({routingPriority:Number(e.target.value)})}/></label>
    </details>
    <details>
      <summary><LockKeyhole size={16}/>网关证书与高级设置</summary>
      <p>默认使用 Linux 系统信任的证书。使用公司证书时，请向管理员核对 CA 或证书指纹。</p>
      <label>证书服务器名称<input placeholder="与网关域名不同时填写" value={p.tls.serverName||''}
        maxLength={253} onChange={e=>tls({serverName:e.target.value||undefined})}/></label>
      {field('pinSha256','网关证书指纹')}
      {p.protocol==='atrust' && field('tunnelPinSha256','aTrust 隧道证书指纹')}
      <label>公司 CA 证书（PEM）<textarea spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----"
        value={p.tls.caPem||''} maxLength={65536} onChange={e=>tls({caPem:e.target.value||undefined})}/></label>
    </details>
    <p>保存后再验证身份。企业密码和验证码不写入配置文件。</p>
    {error && <p role="alert">{error}</p>}
    <div className="buttons"><button type="button" className="bw-button" disabled={busy} onClick={close}>取消</button>
      <button type="submit" className="bw-primary" disabled={busy}>保存接入</button></div>
  </form>;
}

function Verification({challenge:c,now,busy,send,close}: {
  challenge:VpnChallenge; now:number; busy:boolean; send:Send; close:()=>void;
}) {
  const [seconds,tick] = useState(0);
  const [code,enter] = useState('');
  const [size,measure] = useState({width:0,height:0});
  const [points,mark] = useState<{x:number;y:number}[]>([]);
  useEffect(()=>{
    const base = performance.now();
    const update = () => tick(Math.max(0,Math.ceil((c.expiresAt-now-performance.now()+base)/1000)));
    update();
    const timer = window.setInterval(update,500);
    return ()=>clearInterval(timer);
  },[c.expiresAt,now]);
  const confirm = c.kind==='confirm-sms';
  const coordinates = c.kind==='structured';
  const submit = (value:string) => void send({op:'vpn.respond',id:c.profileId,challengeId:c.id,generation:c.generation,value});
  const valid = !coordinates || (size.width>0 && size.height>0 && size.width<=8192 && size.height<=8192);
  return <form onSubmit={e=>{
    e.preventDefault();
    if (!seconds || !valid || busy) return;
    submit(confirm?'confirm':coordinates?captchaAnswer(points,size.width,size.height):code.trim());
    enter('');
  }}>
    <p>{c.title}</p>
    <p role="timer">{seconds ? '本轮验证剩余 '+seconds+' 秒' : '本轮已结束，请查看连接状态。'}</p>
    {c.imageBase64 && <div className="vpn-check-image">
      <img alt="网关验证码" src={'data:'+c.mime+';base64,'+c.imageBase64}
        onLoad={e=>measure({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})}
        onClick={e=>{
          if (!coordinates || !valid || points.length>=16 || !seconds) return;
          const r=e.currentTarget.getBoundingClientRect();
          mark([...points,{
            x:Math.max(0,Math.min(size.width-1, Math.round((e.clientX-r.left)*size.width/r.width))),
            y:Math.max(0,Math.min(size.height-1, Math.round((e.clientY-r.top)*size.height/r.height))),
          }]);
        }}/>
      {points.map((point,i)=><span key={i} style={{top:point.y/size.height*100+'%',left:point.x/size.width*100+'%'}}>{i+1}</span>)}
    </div>}
    {coordinates && <button type="button" className="bw-link" onClick={()=>mark([])}>重新选择</button>}
    {!coordinates && !confirm && <label>验证码<input autoFocus autoComplete="one-time-code" required
      value={code} onChange={e=>enter(e.target.value)} maxLength={256}/></label>}
    {c.kind==='otp-or-sms' && <button className="bw-link" type="button" disabled={busy||!seconds}
      onClick={()=>submit(SWITCH_TO_SMS)}>切换到短信验证</button>}
    <div className="buttons">
      <button type="button" className="bw-link" onClick={()=>void send({op:'vpn.disconnect',id:c.profileId,generation:c.generation})}
        disabled={busy}>取消连接</button>
      <button type="button" className="bw-button" onClick={close} disabled={busy}>稍后填写</button>
      <button type="submit" className="bw-primary" disabled={busy || !seconds || !valid || (coordinates ? !points.length : !confirm&&!code.trim())}>
        {confirm?'发送短信':'提交验证'}</button>
    </div>
  </form>;
}

// These lists can have thousands of entries. Fetch once per open sheet,
// rather than including an intranet directory in every dashboard poll.
function Resources({item}: {item:Company}) {
  const [resources,show] = useState<VpnResources>();
  const [error,report] = useState('');
  const [query,filter] = useState('');
  const [limit,expand] = useState(40);
  const {profile,status} = item;
  useEffect(()=>{
    let active = true;
    readResources(profile.id,status.generation).then(
      value=>{ if (active) show(value); },
      err=>{ if (active) report(err.message); },
    );
    return ()=>{ active=false; };
  },[profile.id,status.generation]);
  const rows = useMemo(()=>resources && [
    ...resources.targets.map(t=>({
      label:t.guardOnly?'仅保护':'网关下发',
      address:[...t.domains,...t.cidrs].join('、'),
      detail:[t.network?.toUpperCase(),t.ports?.includes('1:65535') ? '全部端口' :
        t.ports?.length ? '端口 '+t.ports.map(port=>port.replace(':','–')).join('、') : ''].filter(Boolean).join(' · '),
    })),
    ...Object.entries(resources.hosts).map(([address,values])=>({label:'域名映射',address,detail:values.join(', ')})),
    ...resources.dnsServers.map(address=>({label:'公司 DNS',address,detail:''})),
    ...profile.targets.map(address=>({label:'手动补充',address,detail:''})),
  ],[resources,profile]);
  if (error) return <p role="alert">{error}</p>;
  if (!rows) return <p role="status">正在读取企业资源…</p>;
  const term=query.trim().toLowerCase();
  const matches=rows.filter(row=>(row.address+' '+row.detail+' '+row.label).toLowerCase().includes(term));
  return <>
    <label className="field"><Search size={16}/><input type="search" autoFocus aria-label="搜索企业资源"
      placeholder="搜索域名、网段或端口" value={query} onChange={e=>{filter(e.target.value);expand(40);}}/></label>
    <p>匹配 {matches.length} / {rows.length} 条 · 清单显示配置范围，实际访问取决于网关授权。</p>
    <ul className="vpn-catalog">{matches.slice(0,limit).map(({address,detail,label},index)=>
      <li key={index}><span>{label}</span><div><code>{address}</code>{detail && <small>{detail}</small>}</div></li>)}</ul>
    {matches.length>limit && <button className="bw-link" onClick={()=>expand(limit+40)}>显示更多</button>}
  </>;
}

type Props = {
  dialog:CompanyDialog; data:Snapshot; run:Run; busy:boolean; close:()=>void; select:(id:string)=>void;
};

function Form({dialog,data,run,busy,close,select}:Props) {
  const [error,report] = useState('');
  const [visible,reveal] = useState(false);
  const [sending,setSending] = useState(false);
  const secret = useRef<HTMLInputElement>(null);
  const item = dialog.action==='create'?undefined:dialog.item;
  const live = item && data.companies.find(c=>c.profile.id===item.profile.id);
  const stale = item && (!live || live.status.generation!==item.status.generation ||
    JSON.stringify(live.profile)!==JSON.stringify(item.profile) ||
    (dialog.action==='release' && (live.status.state!=='failed' || !live.status.trafficProtected)) ||
    (dialog.action==='verify' && (!item.status.challenge || live.status.challenge?.id!==item.status.challenge.id)));
  const send:Send = async command=>{
    if (busy || stale || sending) return;
    setSending(true);
    try {
      const after=await run(command);
      if (command.op==='vpn.save') {
        const created=after.companies.find(row=>!data.companies.some(old=>row.profile.id===old.profile.id));
        select(command.profile.id || created?.profile.id || '');
      }
      close();
    } catch (err) { setSending(false); report((err as Error).message); }
  };
  const p = item?.profile;
  const cancel = dialog.action==='disconnect' && item?.status.state!=='connected';
  const confirmLabel = {remove:'确认删除',connect:'连接',release:'确认恢复',disconnect:cancel?'确认取消连接':'确认断开'};
  return <>
    <div className="row">
      <h2 id="dialog-title">{cancel?'取消连接':titles[dialog.action]}</h2>
      <button type="button" className="icon" aria-label="关闭" onClick={close} disabled={busy}><X/></button>
    </div>
    {stale && !sending ? <p role="alert">这条接入的状态已变化，请关闭后重新查看。</p> :
      dialog.action==='edit' || dialog.action==='create' ?
        <ProfileForm initialValue={dialog.action==='create'?initial(dialog.protocol):dialog.item.profile} send={send} busy={busy} close={close}/> :
        p && item && <>
          <div className="vpn-id row">
            <span className="bw-tool-tile"><ShieldCheck size={20}/></span>
            <div className="grow"><strong>{p.name}</strong><p>{vpnProviders[p.protocol].name} · {p.username} · {endpoint({server:p.gateway.host,port:p.gateway.port})}</p></div>
          </div>
          {dialog.action==='resources' ? <Resources item={item}/> : dialog.action==='verify' ?
            item.status.challenge && <Verification challenge={item.status.challenge} now={data.serverTime} send={send} busy={busy} close={close}/> :
            <form onSubmit={e=>{
              e.preventDefault();
              if (dialog.action==='connect') {
                const password = secret.current?.value || '';
                if (secret.current) secret.current.value='';
                void send({op:'vpn.connect',id:p.id,password});
              } else if (dialog.action==='remove') void send({op:'vpn.remove',id:p.id});
              else if (dialog.action==='disconnect' || dialog.action==='release')
                void send({op:'vpn.disconnect',id:p.id,generation:item.status.generation});
            }}>
              {dialog.action==='connect' ? <>
                {p.authMethod!=='auth/smsCheckCode' && <label>企业 VPN 密码
                  <span className="field">
                    <input aria-label="企业 VPN 密码" ref={secret} type={visible?'text':'password'} autoComplete="off"
                      placeholder="仅用于本次连接" required maxLength={4096} autoFocus/>
                    <button type="button" className="icon" aria-label={visible?'隐藏密码':'显示密码'} onClick={()=>reveal(v=>!v)}>
                      {visible?<EyeOff/>:<Eye/>}</button>
                  </span>
                </label>}
                <p>连接建立在 {data.host}，可通过这台 Linux 主机的本地代理端口访问公司资源。请只在可信的专用主机上使用。</p>
                <p>{!data.startedAt || data.vpnOnly ? '公网代理未开启，其他流量保持直连。':'其他流量继续使用当前公网出口。'}</p>
              </> : dialog.action==='release' ? <p>将解除这条接入的资源保护。访问这些资源的请求可能会直连、走公网代理或其他企业接入。若要继续保护，请返回并重新连接。</p>
              : <p>{dialog.action==='remove'?'将删除这条接入和手动添加的公司资源。此操作不可撤销。':
                '只关闭这条企业接入，其他企业连接和公网代理保持不变。'}</p>}
              <div className="buttons">
                <button type="button" className="bw-button" disabled={busy} onClick={close}>返回</button>
                <button type="submit" disabled={busy} className={dialog.action==='remove'||dialog.action==='release'?'bw-button danger':'bw-primary'}>
                  {confirmLabel[dialog.action]}
                </button>
              </div>
            </form>}
        </>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function CompanySheet(props:Props) {
  return <Sheet className={'vpn-sheet '+(['edit','create'].includes(props.dialog.action)?'editor':'')}
    busy={props.busy} close={props.close}>{dismiss=><Form {...props} close={dismiss}/>}</Sheet>;
}
