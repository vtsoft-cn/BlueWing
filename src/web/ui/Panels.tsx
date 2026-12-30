import { useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRight, Check, ChevronRight, ClipboardList, Globe2, ListFilter,
  Pencil, Plus, RotateCcw, Search, Server, Trash2, X } from 'lucide-react';
import { Segment } from '../../renderer/components/Segment';
import { NativeSelect } from '../../renderer/components/Select';
import { useListMotion } from '../../renderer/hooks/motion';
import { Sheet, Switch } from './Controls';
import { inspectTransfer, sync } from './client';
import { SyncButton } from '../../renderer/components/sync/SyncButton';
import type { Command, Event, Mode, Preferences, PublicNode, Site, Snapshot } from '../contract';

export type Run = (command: Command) => Promise<Snapshot>;
export type Open = (dialog: DialogState) => void;
type Edit = { type: 'import' | 'rule' } | { type: 'rename' | 'remove'; node: PublicNode };
export type DialogState = Edit | { type: 'appearance' } | { type: 'outlet' };
export const modes = { rule: '规则分流', global: '全局代理', direct: '直连' };
const actions = { proxy: '代理', direct: '直连', block: '拦截' };
const when = (date: number) => new Date(date).toLocaleTimeString('zh-CN', { hour12: false });
export const endpoint = (node: Pick<PublicNode,'server'|'port'>) => (node.server.includes(':') ? '[' + node.server + ']' : node.server) + ':' + node.port;

export function ModePicker({ mode, set, busy }: { mode: Mode; set: (value: Mode) => void; busy: boolean }) {
  return <Segment aria-label="路由模式" className="options" value={mode}>
    {(Object.keys(modes) as Mode[]).map(value =>
      <button key={value} disabled={busy} aria-pressed={mode === value} onClick={() => { if (mode !== value) set(value); }}>{modes[value]}</button>)}
  </Segment>;
}

function search(nodes: PublicNode[], term: string) {
  const query = term.toLowerCase().trim();
  return nodes.filter(node => [node.name, node.server, node.type].some(field => field.toLowerCase().includes(query)));
}

function NodeSearch({term, filter}: { term:string; filter:(text:string)=>void }) {
  return <label className="field"><Search size={17}/><input type="search" placeholder="搜索名称、服务器或协议"
    aria-label="搜索节点" value={term} onChange={e => filter(e.target.value)} /></label>;
}

export function Nodes({ data, open, act, busy, more, children, refreshed }: {
  refreshed?: () => void;
  data: Snapshot; open: Open; act: (cmd: Command) => void; busy: boolean; more?: () => void; children?: React.ReactNode;
}) {
  const [term, filter] = useState('');
  const matching = search(data.nodes, term);
  const [forget,confirmForget] = useState(false);
  const nodes = more ? matching.sort((a,b) => Number(b.id === data.selected) - Number(a.id === data.selected)).slice(0,3) : matching;
  const rows = useListMotion<HTMLDivElement>(nodes.map(node => node.id).join(','));
  return <section className="bw-card panel node-panel">
    <div className="bw-line"><h3>代理节点 <small>{data.nodes.length}</small></h3>
      {more ? <button className="bw-link" onClick={more}>管理节点<ChevronRight size={14}/></button> :
        <div className="bw-sync-entry">
          <SyncButton api={sync} web disabled={busy} done={()=>{filter('');refreshed?.();}}/>
          <button className="bw-primary" onClick={() => open({ type: 'import' })}><Plus size={16}/>导入节点</button>
        </div>}</div>
    {!more && data.savedSync && !!(data.savedSync.groups || data.savedSync.pairs) && <div className="bw-sync-saved">
      <p>已保留 {data.savedSync.groups} 个订阅和 {data.savedSync.pairs} 组主备，供再次扫码同步。网页端使用独立节点。</p>
      <button className="bw-link" onClick={()=>confirmForget(true)}>清除保留信息</button>
      {forget && <Sheet close={()=>confirmForget(false)}>{dismiss=><>
        <h2 id="dialog-title">清除保留信息？</h2><p>将移除所有保留的订阅地址和主备关系，保留节点与分流设置。</p>
        <div className="bw-sync-actions"><button className="bw-button" onClick={dismiss}>取消</button>
          <button className="bw-primary" disabled={busy} onClick={()=>{dismiss();act({op:'forgetSync'});}}>确认清除</button>
        </div>
      </>}</Sheet>}
    </div>}
    {!more && data.nodes.length > 0 && <NodeSearch term={term} filter={filter}/>}
    {data.mode === 'direct' && !more && <p>目前为直连模式。切换到规则分流或全局代理后，将使用已选节点。</p>}
    {!nodes.length && <div className="empty"><Server /><strong>{data.nodes.length ? '没有匹配的节点' : '还没有代理节点'}</strong>
      {data.nodes.length ? <button className="bw-link" onClick={() => filter('')}>清除搜索</button> :
        <button className="bw-link" onClick={() => open({ type: 'import' })}><ArrowDownToLine size={16}/>粘贴分享链接导入</button>}</div>}
    <div className="node-list" ref={rows}>
    {nodes.map(n => <div className="record" key={n.id} data-chosen={n.id===data.selected}>
      <span className="bw-tool-tile"><Server size={18}/></span>
      <div className="grow"><b title={n.name}>{n.name}</b><p title={endpoint(n)}>{n.type.toUpperCase()} · {endpoint(n)}</p></div>
      {n.id === data.selected ? <span className="chosen"><Check size={14}/>已选</span> :
        <button className="choose" aria-label={'选择 ' + n.name} disabled={busy} onClick={() => act({ op:'select', id:n.id })}>选择</button>}
      {!more && <div className="tools">
        <button className="icon" aria-label={'重命名 ' + n.name} onClick={() => open({type:'rename',node:n})}><Pencil /></button>
        <button className="icon delete" aria-label={'删除 ' + n.name} onClick={() => open({type:'remove',node:n})}><Trash2 /></button>
      </div>}
    </div>)}
    </div>
    {children}
  </section>;
}

export function Rules({ data, open, act, busy }: {data: Snapshot; open: Open; act: (cmd: Command) => void; busy: boolean}) {
  return <>
    <section className="bw-card panel modes">
      <div className="row"><h3>路由模式</h3>
        <ModePicker mode={data.mode} busy={busy} set={mode => act({op:'mode', mode})}/></div>
      <p>{{
        rule: '局域网优先直连，再按下方规则从上到下匹配。国内域名和 IP 默认直连，其余走代理。',
        direct: '公网流量经服务器直连，拦截规则仍然生效。',
        global: '默认经所选节点转发，局域网直连，自定义直连和拦截仍然生效。',
      }[data.mode]}{data.prefs.blockAds && ' 已启用内置广告拦截规则。'}</p>
      {data.companies.length > 0 && <p>企业接入的资源优先走对应 VPN。{data.vpnOnly && '当前仅启用企业接入，启动公网代理后才会应用以上模式。'}</p>}
    </section>
    <section className="bw-card panel">
      <div className="bw-line"><h3>自定义规则 <small>{data.rules.length}</small></h3>
        <button className="bw-primary" onClick={() => open({type:'rule'})}><Plus size={16}/>添加规则</button></div>
      {!data.rules.length && <div className="empty"><ListFilter /><strong>尚未添加规则</strong><p>可单独指定某个域名或网段的出口。</p></div>}
      {data.rules.map(rule => <div key={rule.id} className="record">
        <span className="bw-tool-tile"><Globe2 size={18}/></span><b className="grow">{rule.pattern}</b><span data-action={rule.action}>{actions[rule.action]}</span>
        <button className="icon delete" aria-label={'删除规则 ' + rule.pattern} disabled={busy}
          onClick={() => act({op:'deleteRule',id:rule.id})}><Trash2 /></button>
      </div>)}
    </section>
  </>;
}

export function Settings({ data, run, busy }: { data: Snapshot; run: Run; busy: boolean }) {
  const [pending, change] = useState<Preferences>();
  const [baseline, base] = useState('');
  const [error, report] = useState('');
  const value = pending || data.prefs;
  const edit = (fields: Partial<Preferences>) => {
    if (!pending) base(JSON.stringify(data.prefs));
    change({ ...value, ...fields });
    report('');
  };
  return <form className="bw-card panel settings" onSubmit={async e => {
    e.preventDefault();
    if (baseline !== JSON.stringify(data.prefs)) return report('设置已在其他页面更改，请点还原并重新编辑。');
    try { await run({op:'save',prefs:value}); change(undefined); } catch (e) { report((e as Error).message); }
  }}>
    <h3>代理服务</h3>
    <label className="record"><div className="grow"><b>HTTP / SOCKS5 端口</b><p>只在服务器的 127.0.0.1 上监听。</p></div>
      <input type="number" required disabled={busy} min="1024" max="65535" value={value.port || ''} onChange={e => edit({port:Number(e.target.value)})}/></label>
    <Switch title="自动启动代理" description="下次启动管理端时自动运行公网代理，企业 VPN 需手动连接。" checked={value.autoStart}
      disabled={busy} change={autoStart => edit({autoStart})}/>
    <Switch title="拦截广告与恶意域名" description="使用 BlueWing 随包提供的域名规则。" checked={value.blockAds}
      disabled={busy} change={blockAds => edit({blockAds})}/>
    <div className="dns">
      <label>直连 DNS<input type="text" required disabled={busy} maxLength={300} value={value.directDns} onChange={e => edit({directDns:e.target.value})}/></label>
      <label>代理 DNS<input type="text" required disabled={busy} maxLength={300} value={value.remoteDns} onChange={e => edit({remoteDns:e.target.value})}/></label>
    </div>
    <p>端口、规则或 DNS 变化时，正在运行的代理会短暂重启。管理入口和密码只能从服务器终端调整。</p>
    {error && <p role="alert">{error}</p>}
    <div className="buttons">
      <button type="button" className="bw-button" disabled={!pending || busy} onClick={() => {change(undefined); report('');}}><RotateCcw size={16}/>还原</button>
      <button disabled={!pending || busy} className="bw-primary">保存设置</button>
    </div>
  </form>;
}

export function Logs({ events }: {events: Event[]}) {
  const [filter, setFilter] = useState(false);
  const items = filter ? events.filter(e => e.level !== 'info') : events;
  return <section className="bw-card panel logs">
    <div className="bw-line"><h3>最近 250 条事件</h3>
      <Segment value={filter} aria-label="日志筛选">
        <button aria-pressed={!filter} onClick={() => setFilter(false)}>全部</button>
        <button aria-pressed={filter} onClick={() => setFilter(true)}>仅异常</button>
      </Segment></div>
    {!items.length && <div className="empty"><ClipboardList />{filter ? '暂无异常' : '暂无记录'}</div>}
    {items.map((e,i) => <div className="event" key={e.at + '-' + i}>
      <time>{when(e.at)}</time><span data-level={e.level}>{{info:'信息',warn:'警告',error:'错误'}[e.level]}</span>
      <code>{e.message}</code></div>)}
  </section>;
}

type EditorProps = {dialog: Edit | {type:'outlet'}; data: Snapshot; close: () => void; run: Run; busy: boolean};

export function Editor({dialog, data, close, run, busy}: EditorProps) {
  return <Sheet close={close} busy={busy}>
    {dismiss => dialog.type === 'outlet' ? <Outlet data={data} run={run} busy={busy} close={dismiss}/> :
      <EditForm dialog={dialog} data={data} run={run} busy={busy} close={dismiss}/>}
  </Sheet>;
}

function Outlet({data, run, close, busy}: Omit<EditorProps, 'dialog'>) {
  const [term, filter] = useState('');
  const [error, report] = useState('');
  const nodes = search(data.nodes, term);
  async function choose(command: Command) {
    try { await run(command); close(); } catch (e) { report((e as Error).message); }
  }
  return <>
    <div className="row"><h2 id="dialog-title">选择网络出口</h2>
      <button className="icon" aria-label="关闭" disabled={busy} onClick={close}><X/></button></div>
    {data.nodes.length > 5 && <NodeSearch term={term} filter={filter}/>}
    <ModePicker mode={data.mode} busy={busy} set={mode => void choose({op:'mode',mode})}/>
    {data.mode === 'direct' && <p>当前使用服务器本机网络。要使用已选节点，请切换至规则分流或全局代理。</p>}
    {error && <p role="alert">{error}</p>}
    <div className="bw-outlet-list">
      {nodes.map(n => <button key={n.id} type="button" disabled={busy} aria-pressed={n.id === data.selected}
        onClick={() => n.id === data.selected ? close() : void choose({op:'select',id:n.id})}>
        <span className="bw-tool-tile"><Server size={18}/></span>
        <span><strong>{n.name}</strong><small>{n.type.toUpperCase()} · {endpoint(n)}</small></span>
        {n.id === data.selected && <Check size={18}/>}
      </button>)}
      {!nodes.length && <p>{term ? '没有匹配的节点' : '可在节点页导入节点分享链接。'}</p>}
    </div>
  </>;
}

function EditForm({dialog, data, close, run, busy}: EditorProps & {dialog: Edit}) {
  const [error, report] = useState('');
  const [content, setContent] = useState('');
  const [review, show] = useState<Awaited<ReturnType<typeof inspectTransfer>>>();
  const [checking, check] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  async function inspect(raw:string | File) {
    check(true); show(undefined); report(''); setContent('');
    try {
      if (raw instanceof File && raw.size > 131072) throw new Error('请选择 128 KiB 以内的配置文件。');
      const text = typeof raw === 'string' ? raw : await raw.text();
      const summary = await inspectTransfer(text);
      setContent(text); show(summary);
    } catch (e) { report((e as Error).message); }
    finally { check(false); }
  }
  return <>
    <div className="row"><h2 id="dialog-title">{{import:'导入节点',rename:'重命名节点',remove:'删除节点',rule:'添加规则'}[dialog.type]}</h2>
      <button className="icon" aria-label="关闭" disabled={busy} onClick={close}><X /></button></div>
    <form onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const value = String(form.get('value') || '').trim();
      let command: Command;
      switch (dialog.type) {
        case 'import':
          if (checking) return;
          if (review && review.revision !== data.revision) return void inspect(content);
          if (!review && value.startsWith('{')) return void inspect(value);
          command = { op:'import', links:review ? content : value }; break;
        case 'rename': command = { op:'rename', id:dialog.node.id, name:value }; break;
        case 'remove': command = { op:'remove', id:dialog.node.id }; break;
        case 'rule': command = { op:'rule', pattern:value, action:form.get('action') as Site['action'] }; break;
      }
      try { await run(command); close(); } catch (e) { report((e as Error).message); }
    }}>
      {dialog.type === 'import' && (review ? <div className="stack">
        <strong>换机检查 · 可新增 {review.added} 个节点</strong>
        <p>{review.duplicate} 项重复 · {review.unsupported} 项不支持</p>
        {!!(review.pairs || review.subscriptions) && <p>网页端仅使用独立节点，将跳过 {review.pairs} 组配对、{review.subscriptions} 个订阅。</p>}
        <p>保留现有节点、分流和企业接入。应用分流请在原设备管理。</p>
        {review.revision !== data.revision && <p role="alert">配置已变化，请重新检查。</p>}
        <button type="button" className="bw-link" onClick={() => {show(undefined); setContent(''); report('');}}>重新选择</button>
      </div> : <>
        <button type="button" className="bw-button" disabled={checking || busy}
          onClick={() => chooser.current?.click()}>
          <ArrowDownToLine size={16}/>{checking ? '检查中…' : '选择 BlueWing 配置文件'}</button>
        <input ref={chooser} hidden style={{display:'none'}} type="file" accept=".json" onChange={e => {
          const file = e.currentTarget.files?.[0]; e.currentTarget.value=''; if (file) void inspect(file);
        }}/>
        <label>节点分享链接<textarea name="value" rows={6} maxLength={131072} placeholder="每行粘贴一个链接，如 vless://…" required
          autoComplete="off" spellCheck={false} /></label>
        <p>支持 VLESS、VMess、Trojan、Shadowsocks、Hysteria 2 等。节点凭据保存在这台 Linux 机器的私有配置文件中。</p></>)}
      {dialog.type === 'rename' && <label>节点名称<input name="value" defaultValue={dialog.node.name} required maxLength={100}/></label>}
      {dialog.type === 'remove' && <p>确认删除「{dialog.node.name}」？删除后需要重新导入分享链接。</p>}
      {dialog.type === 'rule' && <>
        <label>域名、IP 或网段<input name="value" required maxLength={300} placeholder="例如 *.example.com"/></label>
        <label>匹配后<NativeSelect name="action">{Object.entries(actions).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</NativeSelect></label>
        <p>保存后置于自定义规则首位，相同地址的旧规则会被替换。</p></>}
      {error && <p role="alert">{error}</p>}
      <div className="buttons"><button type="button" className="bw-button" disabled={busy} onClick={close}>取消</button>
        <button className={dialog.type === 'remove' ? 'bw-primary danger' : 'bw-primary'} disabled={busy || checking || review?.added === 0}>
          {review && review.revision !== data.revision ? '重新检查' : {import:'确认导入',rename:'保存名称',remove:'删除',rule:'保存规则'}[dialog.type]}<ArrowRight size={16}/></button></div>
    </form>
  </>;
}
