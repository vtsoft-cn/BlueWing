import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRight, Check, ChevronRight, ClipboardList, Globe2, ListFilter,
  Pencil, Plus, RotateCcw, Search, Server, Trash2, X } from 'lucide-react';
import type { Command, Event, Mode, Preferences, PublicNode, Site, Snapshot } from '../contract';

export type Run = (command: Command) => Promise<void>;
export type Open = (dialog: DialogState) => void;
export type DialogState = { type: 'import' | 'rule' } | { type: 'rename' | 'remove'; node: PublicNode };
export const modes = { rule: '规则分流', global: '全局代理', direct: '直连' };
const actions = { proxy: '代理', direct: '直连', block: '拦截' };
const when = (date: number) => new Date(date).toLocaleTimeString('zh-CN', { hour12: false });
export const endpoint = (node: PublicNode) => (node.server.includes(':') ? '[' + node.server + ']' : node.server) + ':' + node.port;

export function ModePicker({ mode, set, busy }: { mode: Mode; set: (value: Mode) => void; busy: boolean }) {
  return <div role="group" aria-label="路由模式" className="segments" data-selected={mode}>
    {(Object.keys(modes) as Mode[]).map(value =>
      <button key={value} disabled={busy} aria-pressed={mode === value} onClick={() => { if (mode !== value) set(value); }}>{modes[value]}</button>)}
  </div>;
}

export function Nodes({ data, open, act, busy, more }: {
  data: Snapshot; open: Open; act: (cmd: Command) => void; busy: boolean; more?: () => void;
}) {
  const [term, filter] = useState('');
  const matching = data.nodes.filter(node => (node.name + ' ' + node.server + ' ' + node.type).toLowerCase().includes(term.toLowerCase().trim()));
  const nodes = more ? matching.sort((a,b) => Number(b.id === data.selected) - Number(a.id === data.selected)).slice(0,4) : matching;
  return <section className="panel">
    <div className="row"><h2>代理节点 <small>{data.nodes.length}</small></h2>
      {more ? <button className="link" onClick={more}>管理节点<ChevronRight /></button> :
        <button className="primary" onClick={() => open({ type: 'import' })}><Plus />导入节点</button>}</div>
    {!more && data.nodes.length > 0 && <label className="field"><Search /><input type="search" placeholder="搜索名称、服务器或协议"
      aria-label="搜索节点" value={term} onChange={e => filter(e.target.value)} /></label>}
    {!nodes.length && <div className="empty"><Server /><strong>{data.nodes.length ? '没有匹配的节点' : '还没有代理节点'}</strong>
      {data.nodes.length ? <button className="link" onClick={() => filter('')}>清除搜索</button> :
        <button className="link" onClick={() => open({ type: 'import' })}><ArrowDownToLine />粘贴分享链接导入</button>}</div>}
    {nodes.map(n => <div className="record" key={n.id}>
      <span className="glyph"><Server /></span>
      <div className="grow"><b>{n.name}</b><p>{n.type.toUpperCase()} · {endpoint(n)}</p></div>
      {n.id === data.selected ? <span className="chosen"><Check />已选</span> :
        <button className="light" disabled={busy} onClick={() => act({ op:'select', id:n.id })}>选择</button>}
      {!more && <div className="tools">
        <button className="icon" aria-label={'重命名 ' + n.name} onClick={() => open({type:'rename',node:n})}><Pencil /></button>
        <button className="icon delete" aria-label={'删除 ' + n.name} onClick={() => open({type:'remove',node:n})}><Trash2 /></button>
      </div>}
    </div>)}
  </section>;
}

export function Rules({ data, open, act, busy }: {data: Snapshot; open: Open; act: (cmd: Command) => void; busy: boolean}) {
  return <>
    <section className="panel modes">
      <div className="row"><h2>路由模式</h2>
        <ModePicker mode={data.mode} busy={busy} set={mode => act({op:'mode', mode})}/></div>
      <p>{{
        rule: '局域网优先直连，再按下方规则从上到下匹配。国内域名和 IP 默认直连，其余走代理。',
        direct: '流量经服务器本机直连。自定义规则已暂停。',
        global: '除局域网外，流量默认经所选节点转发。自定义规则已暂停。',
      }[data.mode]}{data.prefs.blockAds && ' 已启用内置广告拦截规则。'}</p>
    </section>
    <section className="panel">
      <div className="row"><h2>自定义规则 <small>{data.rules.length}</small></h2>
        <button className="primary" onClick={() => open({type:'rule'})}><Plus />添加规则</button></div>
      {!data.rules.length && <div className="empty"><ListFilter /><strong>尚未添加规则</strong><p>可单独指定某个域名或网段的出口。</p></div>}
      {data.rules.map(rule => <div key={rule.id} className="record">
        <Globe2 /><b className="grow">{rule.pattern}</b><span data-action={rule.action}>{actions[rule.action]}</span>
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
  return <form className="panel settings" onSubmit={async e => {
    e.preventDefault();
    if (baseline !== JSON.stringify(data.prefs)) return report('设置已在其他页面更改，请点还原并重新编辑。');
    try { await run({op:'save',prefs:value}); change(undefined); } catch (e) { report((e as Error).message); }
  }}>
    <h2>代理服务</h2>
    <label className="record"><div className="grow"><b>HTTP / SOCKS5 端口</b><p>只在服务器的 127.0.0.1 上监听。</p></div>
      <input type="number" required min="1024" max="65535" value={value.port || ''} onChange={e => edit({port:Number(e.target.value)})}/></label>
    <label className="record"><div className="grow"><b>自动启动代理</b><p>下次启动网页管理端时自动运行代理。</p></div>
      <input type="checkbox" role="switch" checked={value.autoStart} onChange={e => edit({autoStart:e.target.checked})}/></label>
    <label className="record"><div className="grow"><b>拦截广告与恶意域名</b><p>使用 BlueWing 随包提供的域名规则。</p></div>
      <input type="checkbox" role="switch" checked={value.blockAds} onChange={e => edit({blockAds:e.target.checked})}/></label>
    <div className="dns">
      <label>直连 DNS<input type="text" required maxLength={300} value={value.directDns} onChange={e => edit({directDns:e.target.value})}/></label>
      <label>代理 DNS<input type="text" required maxLength={300} value={value.remoteDns} onChange={e => edit({remoteDns:e.target.value})}/></label>
    </div>
    <p>端口、规则或 DNS 变化时，正在运行的代理会短暂重启。管理入口和密码只能从服务器终端调整。</p>
    {error && <p role="alert">{error}</p>}
    <div className="buttons">
      <button type="button" disabled={!pending || busy} onClick={() => {change(undefined); report('');}}><RotateCcw />还原</button>
      <button disabled={!pending || busy} className="primary">保存设置</button>
    </div>
  </form>;
}

export function Logs({ events }: {events: Event[]}) {
  const [filter, setFilter] = useState(false);
  const items = filter ? events.filter(e => e.level !== 'info') : events;
  return <section className="panel logs">
    <div className="row"><h2>最近 250 条事件</h2>
      <button className={'light ' + (filter ? 'on' : '')} aria-pressed={filter} onClick={() => setFilter(!filter)}>
        <ListFilter />仅异常</button></div>
    {!items.length && <div className="empty"><ClipboardList />{filter ? '暂无异常' : '暂无记录'}</div>}
    {items.map((e,i) => <div className="event" key={e.at + '-' + i}>
      <time>{when(e.at)}</time><span data-level={e.level}>{{info:'信息',warn:'警告',error:'错误'}[e.level]}</span>
      <code>{e.message}</code></div>)}
  </section>;
}

export function Editor({ dialog, close, run, busy }: { dialog: DialogState; close: () => void; run: Run; busy: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, report] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <div className="row"><h2 id="dialog-title">{{import:'导入节点',rename:'重命名节点',remove:'删除节点',rule:'添加规则'}[dialog.type]}</h2>
      <button className="icon" aria-label="关闭" disabled={busy} onClick={close}><X /></button></div>
    <form onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const value = String(form.get('value') || '').trim();
      let command: Command;
      switch (dialog.type) {
        case 'import': command = { op:'import', links:value }; break;
        case 'rename': command = { op:'rename', id:dialog.node.id, name:value }; break;
        case 'remove': command = { op:'remove', id:dialog.node.id }; break;
        case 'rule': command = { op:'rule', pattern:value, action:form.get('action') as Site['action'] }; break;
      }
      try { await run(command); close(); } catch (e) { report((e as Error).message); }
    }}>
      {dialog.type === 'import' && <>
        <label>节点分享链接<textarea name="value" rows={6} maxLength={131072} placeholder="每行粘贴一个链接，如 vless://…" required
          autoComplete="off" spellCheck={false} /></label>
        <p>支持 VLESS、VMess、Trojan、Shadowsocks、Hysteria 2 等。节点凭据保存在这台 Linux 机器的私有配置文件中。</p></>}
      {dialog.type === 'rename' && <label>节点名称<input name="value" defaultValue={dialog.node.name} required maxLength={100}/></label>}
      {dialog.type === 'remove' && <p>确认删除「{dialog.node.name}」？删除后需要重新导入分享链接。</p>}
      {dialog.type === 'rule' && <>
        <label>域名、IP 或网段<input name="value" required maxLength={300} placeholder="例如 *.example.com"/></label>
        <label>匹配后<select name="action">{Object.entries(actions).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <p>保存后置于自定义规则首位，相同地址的旧规则会被替换。</p></>}
      {error && <p role="alert">{error}</p>}
      <div className="buttons"><button type="button" disabled={busy} onClick={close}>取消</button>
        <button className={dialog.type === 'remove' ? 'danger' : 'primary'} disabled={busy}>
          {{import:'确认导入',rename:'保存名称',remove:'删除',rule:'保存规则'}[dialog.type]}<ArrowRight /></button></div>
    </form>
  </dialog>;
}
