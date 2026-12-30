import { useLayoutEffect, useState } from 'react';
import { ArrowUpRight, Building2, Check, ChevronRight, CircleAlert, Globe2, KeyRound, LoaderCircle,
  LockKeyhole, Network, Pencil, Plug, Plus, RefreshCw, Search, ShieldCheck, Terminal, Trash2, Unplug } from 'lucide-react';
import { useSelectionMotion } from '../../renderer/hooks/motion';
import { vpnLoginEntry } from '../../utils/vpnLogin';
import { vpnProviders, vpnProviderList } from '../../renderer/vpn/providers';
import { aTrustWarning, labels, quickAction } from '../../renderer/vpn/connection';
import { endpoint, modes } from './Panels';
import type { Command, Company, Snapshot } from '../contract';
import type { Prompt } from './CompanySheet';

const idle = (item:Company) => ['idle','failed'].includes(item.status.state);
const pending = (item:Company) => !idle(item) && item.status.state !== 'connected';
const actionName = (item:Company) => item.status.challenge ? '继续验证' : quickAction(item.status.state);
const action = (item:Company, prompt:Prompt) =>
  prompt({action:item.status.challenge ? 'verify' : idle(item) ? 'connect' : 'disconnect', item});
const caption = (item:Company) => vpnProviders[item.profile.protocol].name + ' · ' + labels[item.status.state];

export function CompanySummary({companies, busy, show, prompt}: {
  companies:Company[]; busy:boolean; show:(id?:string)=>void; prompt:Prompt;
}) {
  const count = companies.filter(c=>c.status.state === 'connected').length;
  const add = () => prompt({action:'create',protocol:'easyconnect'});
  return <section className="bw-card bw-vpn-summary">
    <div className="bw-line">
      <h3>企业 VPN {count > 0 && <small>{count} 个已连接</small>}</h3>
      <button className="bw-link" onClick={() => show()}>全部接入<ChevronRight size={14}/></button>
    </div>
    {!companies.length ? <button className="bw-add-access" onClick={add}>
      <span className="bw-tool-tile"><Plus size={19}/></span>
      <span><strong>添加 VPN 接入</strong><small>EasyConnect · aTrust · SoftEther</small></span>
    </button> : <>
      <div className="bw-company-list" data-many={companies.length>2}>
        {companies.map((item,i) => {
          const {profile:p,status:s} = item;
          const chooseLogin = idle(item) && p.protocol==='atrust' && item.methods.length>0 &&
            !vpnLoginEntry(item.methods,p)?.supported;
          const captionAction = chooseLogin ? '选入口' : actionName(item);
          return <div key={p.id} className="bw-access-row" data-status={s.state} data-warning={!!s.atrustHealth?.failedGroups}>
            <span className="bw-tool-tile">{i===0 ? <Building2 size={19}/> : <Network size={19}/>}</span>
            <div>
              <div className="bw-access-name"><strong title={p.name}>{p.name}</strong><span className="bw-access-dot"/></div>
              <small>{caption(item)}</small>
            </div>
            <button className="bw-access-action" disabled={busy} aria-label={captionAction+' '+p.name}
              title={chooseLogin?'选择登录方式':undefined}
              onClick={() => chooseLogin ? show(p.id) : action(item,prompt)}>{captionAction}</button>
            <button className="bw-access-detail" aria-label={'查看'+p.name+'详情'} onClick={() => show(p.id)}><ChevronRight size={16}/></button>
          </div>;
        })}
      </div>
      <button className="bw-company-footer" onClick={add}><Plus size={16}/>新增接入<ChevronRight size={15}/></button>
    </>}
  </section>;
}

type Props = {
  data:Snapshot; busy:boolean; prompt:Prompt; act:(cmd:Command)=>void; logs:()=>void;
};

function Details({item, data, busy, prompt, logs, act}:Props & {item:Company}) {
  const {profile:p,status:s,resources,methods} = item;
  const connected = s.state === 'connected';
  const health = s.atrustHealth;
  const warning = health && aTrustWarning(health, data.serverTime);
  const method = vpnLoginEntry(methods,p);
  const needsChoice = p.protocol === 'atrust' && methods.length > 0 && !method?.supported;
  const route = data.startedAt && !data.vpnOnly ? modes[data.mode] : '本机直连';
  const auth = p.authMethod === 'auth/smsCheckCode' ? '短信验证码' : p.authMethod === 'softether/radius' ? 'RADIUS' : '账号密码';
  const reason = (s.state==='failed' || s.state==='reconnect_wait') && (s.reason || s.error);
  const info = s.state === 'failed' ? labels.failed
    : s.state === 'reconnect_wait' ? '正在等待下一次重连。' : s.state === 'waiting_user' ?
      s.challenge ? '网关要求额外验证，请在本轮倒计时结束前完成。' : '请回到发起连接的页面完成验证。'
    : connected ? '分流已验证，访问公司资源的请求会走这条连接。'
    : s.state === 'idle' ? '连接后会自动获取网关授权的公司资源。' : '正在建立隧道并验证分流，请稍候。';
  return <div className="vpn-details">
    <section className="bw-card panel vpn-main">
      <div className="row">
        <span className="bw-tool-tile"><Building2 size={21}/></span>
        <div className="grow"><h3>{p.name}</h3><p>{vpnProviders[p.protocol].name} · {endpoint({server:p.gateway.host,port:p.gateway.port})}</p></div>
        {idle(item) && <div className="tools">
          <button className="icon" aria-label="编辑企业接入" title="编辑" disabled={busy}
            onClick={()=>prompt({action:'edit',item})}><Pencil/></button>
          <button className="icon delete" aria-label="删除企业接入" title="删除" disabled={busy}
            onClick={()=>prompt({action:'remove',item})}><Trash2/></button>
        </div>}
      </div>
      <div className="vpn-meta">
        <span><KeyRound/>{p.username} · {method?.authName || auth}</span>
        <span><LockKeyhole/>{p.tls.pinSha256 ? '固定证书指纹' : p.tls.caPem ? '公司 CA 证书' : '系统证书校验'}</span>
      </div>
      {p.protocol==='atrust' && <div className="vpn-method">
        <div className="row">
          <span className="grow">认证入口 · {needsChoice ? '请选择登录方式' : method?.authName || method?.loginDomain || p.loginDomain || '自动'}</span>
          {idle(item) && <button className="bw-link" disabled={busy} onClick={()=>act({op:'vpn.discover',id:p.id})}>
            <RefreshCw size={14}/>{methods.length?'重新获取':'获取认证入口'}</button>}
        </div>
        {idle(item) && methods.length>0 && <div className="vpn-methods">{methods.map((m,i)=>
          <button className="bw-button" key={i} disabled={busy || !m.supported || m===method}
            onClick={()=>act({op:'vpn.save',profile:{...p,loginDomain:m.loginDomain,
              authMethod:m.authType === 'auth/smsCheckCode'?'auth/smsCheckCode':'auth/psw'}})}>
            {m===method && <Check size={14}/>}{m.authName || m.loginDomain}{!m.supported && ' · 暂不支持'}
          </button>)}</div>}
      </div>}
      <div className="vpn-state" data-phase={s.state} aria-live="polite">
        <span>{pending(item)?<LoaderCircle className="spin"/>:s.state==='failed'?<CircleAlert/>:<ShieldCheck/>}
          <b>{labels[s.state]}</b></span>
        {reason ? <pre>{reason}</pre> : <p>{info}</p>}
        {!connected && s.trafficProtected && <p>已保护已知公司资源，避免流量转入公网。
          {s.state==='failed' && <button className="bw-link" disabled={busy}
            onClick={()=>prompt({action:'release',item})}>恢复普通分流</button>}
        </p>}
      </div>
      {health && connected && <div className="row vpn-health">
        <span>{warning || '线路正常'} · {health.groups-health.failedGroups}/{health.groups} 组可达</span>
        <button className="bw-link" disabled={busy||health.checking} onClick={()=>act({op:'vpn.reprobe',id:p.id,generation:s.generation})}>
          <RefreshCw size={14} className={health.checking?'spin':''}/>立即复测</button>
      </div>}
      <div className="row vpn-buttons">
        <button className="bw-link" onClick={logs}><Terminal size={15}/>运行日志</button>
        {s.challenge && <button className="bw-link" disabled={busy} onClick={()=>prompt({action:'disconnect',item})}>取消连接</button>}
        <button className={idle(item)||s.challenge?'bw-primary':'bw-button'} disabled={busy || (idle(item) && needsChoice)}
          onClick={()=>action(item,prompt)}>{idle(item)||s.challenge?<Plug size={16}/>:<Unplug size={16}/>}{actionName(item)}</button>
      </div>
    </section>
    <section className="bw-card panel vpn-resources">
      <div className="bw-line"><h3>企业资源</h3><span>优先级 {p.routingPriority}</span></div>
      <div className="vpn-paths">
        <div><Network size={17}/><span>公司内网</span><ArrowUpRight size={13}/><b>{connected?'企业隧道':s.trafficProtected?'保护中':'待接入'}</b></div>
        <div><Globe2 size={17}/><span>公网流量</span><ArrowUpRight size={13}/><b>{route}</b></div>
      </div>
      {connected && <div className="row vpn-counts">
        <span>来自网关 · {resources.rules} 条规则，{resources.hosts} 条域名映射，{resources.dns} 个 DNS 服务器</span>
        <button className="bw-link" onClick={()=>prompt({action:'resources',item})}>查看清单<ChevronRight size={14}/></button>
      </div>}
      {!!p.targets.length && <details><summary>手动补充 · {p.targets.length} 条</summary>
        {p.targets.map((target,i)=><code key={i}>{target}</code>)}</details>}
      <p>使用 Linux 本机的 HTTP / SOCKS5 代理 <code>127.0.0.1:{data.prefs.port}</code> 访问。分流只对经过该端口的应用生效。</p>
    </section>
  </div>;
}

export function EnterprisePage(props: Props & {selected:string; select:(id:string)=>void}) {
  const {data, prompt, selected, select} = props;
  const [term,search] = useState('');
  const results = data.companies.filter(({profile:p}) =>
    [p.name, p.username, endpoint({server:p.gateway.host,port:p.gateway.port}), p.protocol].some(value=>value.toLowerCase().includes(term.trim().toLowerCase())));
  const item = results.find(c=>c.profile.id===selected) ?? results[0];
  const list = useSelectionMotion((item?.profile.id || '') + ':' + term + ':' + results.map(c=>c.profile.id).join());
  useLayoutEffect(() => {
    const root = list.current;
    const active = root?.querySelector<HTMLButtonElement>('button[aria-pressed=true]');
    if (!root || !active || root.scrollHeight <= root.clientHeight) return;
    const end = active.offsetTop + active.offsetHeight;
    if (active.offsetTop < root.scrollTop) root.scrollTop = active.offsetTop;
    else if (end > root.scrollTop + root.clientHeight) root.scrollTop = end - root.clientHeight;
  },[item?.profile.id, term, list]);
  const count = data.companies.filter(c=>c.status.state==='connected').length;
  if (!data.companies.length) return <section className="bw-card panel vpn-empty">
    <div className="row">
      <span className="bw-tool-tile"><Network size={22}/></span>
      <div className="grow"><h3>添加企业 VPN</h3><p>选择公司使用的客户端。连接后，公司资源走企业隧道，公网沿用当前出口。</p></div>
    </div>
    <div className="vpn-providers">{vpnProviderList.map(provider=>
      <button key={provider.id} onClick={()=>prompt({action:'create',protocol:provider.id})}>
        <span className="bw-tool-tile" data-protocol={provider.id}>{provider.mark}</span>
        <span className="grow"><b>{provider.name}</b><small>{provider.description}</small></span><Plus size={17}/>
      </button>)}</div>
    <p>企业 VPN 连接建立在 {data.host}。可以单独连接，无需添加公网节点。</p>
  </section>;
  return <>
    <div className="bw-card panel row vpn-bar">
      <span><Network size={17}/>已连接 <b>{count}</b> / {data.companies.length} 个接入</span>
      <button className="bw-primary" onClick={()=>prompt({action:'create',protocol:'easyconnect'})}><Plus size={16}/>新增接入</button>
    </div>
    <div className="vpn-split">
      <section className="vpn-picker">
        <label className="field"><Search size={16}/><input type="search" aria-label="搜索企业接入" placeholder="搜索名称或网关"
          value={term} onChange={e=>search(e.target.value)}/></label>
        <div className="vpn-list" ref={list}>{results.map(c=>{
          const {profile:p,status:s} = c;
          return <button key={p.id} aria-pressed={c===item} onClick={()=>select(p.id)}>
            <span className="bw-tool-tile" data-protocol={p.protocol}>{vpnProviders[p.protocol].mark}</span>
            <span className="grow"><b title={p.name}>{p.name}</b><small>{caption(c)}</small></span>
            {s.state==='connected'?<Check size={16}/>:pending(c)?<LoaderCircle className="spin" size={16}/>:
              s.state==='failed'?<CircleAlert size={16}/>:<ChevronRight size={16}/>}
          </button>;
        })}</div>
        {!results.length && <div className="empty">没有匹配的企业接入<button className="bw-link" onClick={()=>search('')}>清除搜索</button></div>}
      </section>
      {item && <div key={item.profile.id} className="vpn-article">
        <Details item={item} {...props}/></div>}
    </div>
  </>;
}
