import React, { useState } from 'react';
import { AlertCircle, ChevronDown, Clock3, Pencil, Plus, RefreshCw, Rss, Trash2 } from 'lucide-react';
import type { ProxyNode, Subscription, SubscriptionView } from '../../types';
import { SubscriptionPreview } from './SubscriptionPreview';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { formatBytes } from '../components/TrafficRanking';
import { QuickImport } from '../components/QuickImport';
import { requestRemoval } from '../components/nodeRemoval';
import { toast } from '../components/Toast';
import './subscriptions.css';

type Draft = Pick<Subscription,'name'|'url'|'autoUpdate'|'updateIntervalHours'> & { id?:string };
function host(url: string) {
  try { return new URL(url).hostname; } catch { return '待填写地址'; }
}
const date = (time: number) => new Date(time).toLocaleDateString('zh-CN',{year:'numeric',month:'short',day:'numeric'});
function Usage({ sub }: { sub: Subscription }) {
  const info = sub.userInfo;
  if (!info) return null;
  const used = (info.upload || 0) + (info.download || 0);
  const pct = info.total ? Math.min(100, Math.round(100 * used / info.total)) : 0;
  const expiry = info.expire * 1000;
  return <div className="bw-usage">
    <div><span>已用 {formatBytes(used)}{info.total > 0 ? ' / ' + formatBytes(info.total) : ''}</span>
      {expiry > 0 && <span className={expiry < Date.now() ? 'issue' : ''}>{date(expiry)} {expiry < Date.now() ? '已到期' : '到期'}</span>}</div>
    {info.total > 0 && <progress value={pct} max={100} aria-label="订阅流量使用比例"/>}
  </div>;
}

export function Subscriptions({subscriptions, nodes, running, navigate}: {
  subscriptions: SubscriptionView[]; nodes: ProxyNode[]; running: boolean;
  navigate: (page: 'nodes' | 'routing' | 'dashboard') => void;
}) {
  const [draft, edit] = useState<Draft>();
  const [preview, view] = useState<string>();
  const selected = subscriptions.find(s => s.id === preview);
  const [pending, setPending] = useState<string[]>([]);
  const [saving, save] = useState(false);
  const [error, setError] = useState('');
  const api = window.electronAPI.subscriptions;
  const close = () => { if (!saving) { edit(undefined); setError(''); } };
  async function update(ids: string[], preview = false) {
    const todo = ids.filter(id => !pending.includes(id));
    setPending(p => p.concat(todo));
    let count = 0;
    const reviews: string[] = [];
    for (const id of todo) {
      try {
        const result = await api.update(id, preview);
        if (result === 'review') reviews.push(id);
        else if (result) count++;
      }
      catch { /* The last good set of nodes stays available. */ }
      finally { setPending(p => p.filter(i => i !== id)); }
    }
    if (reviews.length === 1) view(reviews[0]);
    if (reviews.length > 1) toast.info(reviews.length + ' 个订阅待确认，请分别查看变更。');
    if (count && count === todo.length) toast.success(todo.length === 1 ? '订阅已更新' : '已更新 ' + count + ' 个订阅');
    if (count + reviews.length < todo.length) toast.error('订阅更新失败，原有节点已保留');
  }
  async function submit(event:React.FormEvent) {
    event.preventDefault();
    if (saving || !draft) return;
    let url;
    try {
      url = new URL(draft.url);
      if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw Error();
    } catch { setError('请粘贴完整的 HTTP 或 HTTPS 订阅地址。'); return; }
    if (subscriptions.some(s => s.id !== draft.id && s.url === url.href)) { setError('此地址已添加，可直接更新。'); return; }
    save(true);
    try {
      const res = await api.upsert({ ...draft, url:url.href });
      setError(''); edit(undefined);
      if (res.refresh) void update([res.id]);
    } catch { setError('无法保存，请检查订阅是否重复。'); }
    finally { save(false); }
  }

  return <div className="bw-subscriptions">
    <div className="bw-sources-head">
      <div><strong>{subscriptions.length} 个订阅</strong><span>共 {subscriptions.reduce((a,s)=>a + (s.nodeCount || 0),0)} 个节点</span></div>
      {!!subscriptions.length && <button className="bw-button" disabled={!!pending.length}
        onClick={() => update(subscriptions.map(s=>s.id))}><RefreshCw size={14}/>全部更新</button>}
      <button className="bw-primary" onClick={() => edit({name:'',url:'',autoUpdate:true,updateIntervalHours:24})}><Plus size={16}/>添加订阅</button>
    </div>
    <div className="bw-source-grid">
      {subscriptions.map(s => {
        const updating = pending.includes(s.id) || s.status === 'updating';
        return <article className="bw-card bw-source" key={s.id}>
          <div className="bw-source-title">
            <span className="bw-import-glyph"><Rss size={19}/></span>
            <div><h3>{s.name}</h3><small>{host(s.url)} · {s.nodeCount || 0} 个节点</small></div>
            <span data-status={s.review ? 'review' : s.status}>{updating ? '更新中' : s.review ? '待确认' : s.status === 'success' ? '已同步' : s.status === 'error' ? '更新失败' : '待更新'}</span>
          </div>
          <Usage sub={s}/>
          {s.review ? <div className="bw-review-strip">
            <span>新增 {s.review.added} · 保留 {s.review.retained} · 移除 {s.review.removed}</span>
            <button className="bw-link" disabled={updating} onClick={() => update([s.id], true)}>查看变更</button>
          </div> : s.status === 'error' && <p className="issue"><AlertCircle size={14}/>{s.errorMessage || '请检查订阅链接。'}</p>}
          <div className="bw-source-bottom">
            <div><Clock3 size={14}/><span>{s.autoUpdate ? '每 ' + s.updateIntervalHours + ' 小时' : '手动更新'}
              <small>{s.lastUpdate ? date(s.lastUpdate) + ' 更新' : '尚未更新'}</small></span></div>
            {!s.review && s.nodeCount > 0 && <button className="bw-preview-action" disabled={updating} aria-label="预览订阅更新"
              title="先看变更，再决定是否更新" onClick={() => update([s.id],true)}>预览</button>}
            {!s.review && <button disabled={updating} aria-label="立即更新订阅" title="立即更新订阅" onClick={() => update([s.id])}><RefreshCw className={updating ? 'animate-spin' : ''} size={16}/></button>}
            <button disabled={updating} aria-label="编辑订阅" title="编辑订阅" onClick={() => edit({ id:s.id,name:s.name,url:s.url,autoUpdate:s.autoUpdate,updateIntervalHours:s.updateIntervalHours })}><Pencil size={16}/></button>
            <button aria-label="删除订阅" title="删除订阅" onClick={() => requestRemoval({kind:'subscription',id:s.id}, navigate)}><Trash2 size={16}/></button>
          </div>
        </article>;
      })}
    </div>
    {subscriptions.length > 0 && <p className="bw-sub-hint">更新时自动保留本机设置。要移除节点时，会先请你确认。</p>}
    {selected?.review && <SubscriptionPreview key={selected.review.token} name={selected.name} id={selected.id}
      review={selected.review} running={running} navigate={navigate} nodes={nodes} close={() => view(undefined)}/>}
    {!subscriptions.length ? <QuickImport/> : <details className="bw-card"><summary>从文件或剪贴板导入<ChevronDown size={15}/></summary><QuickImport/></details>}
    {draft && <Portal><ModalShell busy={saving} onClose={close} overlayClassName="bg-slate-950/45">{dismiss => (
      <form className="bw-restore bw-card bw-sub-edit" role="dialog" onSubmit={submit}>
        <h3>{draft.id ? '编辑订阅' : '添加订阅'}<ModalCloseX onClick={dismiss}/></h3>
        <label>订阅链接<input type="url" required spellCheck={false} autoComplete="off" autoFocus placeholder="https://"
          value={draft.url} onChange={e=>edit({...draft,url:e.target.value})}/></label>
        <label>名称（可选）<input placeholder="默认使用服务商域名" maxLength={128} value={draft.name} onChange={e=>edit({...draft,name:e.target.value})}/></label>
        <label><input type="checkbox" checked={draft.autoUpdate} onChange={e=>edit({...draft,autoUpdate:e.target.checked})}/>自动更新</label>
        {draft.autoUpdate && <label>更新间隔（小时）<input type="number" min={1} max={168} required value={draft.updateIntervalHours || ''} onChange={e=>edit({...draft,updateIntervalHours:Number(e.target.value)})}/></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="bw-import-actions"><button type="button" className="bw-button" disabled={saving} onClick={dismiss}>取消</button>
          <button className="bw-primary" disabled={saving}>{draft.id ? '保存' : '保存并更新'}</button></div>
      </form>
    )}</ModalShell></Portal>}
  </div>;
}
