import React, { useEffect, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight, Clock3, Pencil, Plus, RefreshCw, Rss, Search, Server, Trash2 } from 'lucide-react';
import type { ProxyNode, Subscription, SubscriptionView } from '../../types';
import { SubscriptionPreview } from './SubscriptionPreview';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { subscriptionUsage } from '../overview/subscriptionUsage';
import { QuickImport } from '../components/QuickImport';
import { requestRemoval } from '../components/nodeRemoval';
import { toast } from '../components/Toast';
import { useSubscriptionClock, useSubscriptionUpdates } from '../hooks/SubscriptionUpdates';
import { revealItem, useListMotion } from '../hooks/motion';
import { subscriptionUrl } from '../../utils/subscriptionLink';
import './subscriptions.css';

type Draft = Pick<Subscription,'name'|'url'|'autoUpdate'|'updateIntervalHours'> & { id?:string };
function host(url: string) {
  try { return new URL(url).hostname; } catch { return '待填写地址'; }
}
const date = (time: number) => new Date(time).toLocaleDateString('zh-CN',{year:'numeric',month:'short',day:'numeric'});
const lastSync = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const stamp = (time: number) => Number.isFinite(new Date(time).getTime()) ? lastSync.format(time) : '时间未知';

function Usage({ sub, now }: { sub: Subscription; now: number }) {
  const usage = subscriptionUsage(sub.userInfo, now);
  if (!usage) return null;
  const { traffic, balance, time, low, expiry, soon, fraction } = usage;
  return <div className="bw-sub-usage" title={sub.lastUpdate ? '订阅源上次提供于 ' + new Date(sub.lastUpdate).toLocaleString('zh-CN') : undefined}>
    {traffic && <div><span>{traffic}</span>{balance && <strong data-low={low}>{balance}</strong>}</div>}
    {fraction !== undefined && <progress value={fraction} max={1} data-low={low} aria-label="订阅流量使用比例" aria-valuetext={traffic + '，' + balance}/>}
    {expiry && <div><span>到期时间 {date(expiry)}</span><strong data-low={soon}>{time}</strong></div>}
  </div>;
}

export function Subscriptions({subscriptions, nodes, activeNode, running, navigate, openNodes, openLogs, initial}: {
  initial?: {id: string; review?: boolean};
  activeNode?: ProxyNode;
  openNodes: (id: string) => void;
  openLogs: (id: string, attempt: string) => void;
  subscriptions: SubscriptionView[]; nodes: ProxyNode[]; running: boolean;
  navigate: (page: 'nodes' | 'routing' | 'dashboard') => void;
}) {
  const [draft, edit] = useState<Draft>();
  const [importOpen, setImportOpen] = useState(!subscriptions.length);
  useEffect(() => { if (!subscriptions.length) setImportOpen(true); }, [subscriptions.length]);
  const [preview, view] = useState<string | undefined>(initial?.review ? initial.id : undefined);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState(initial);
  const focused = React.useRef<HTMLElement>(null);
  const counts = React.useMemo(() => {
    const result = new Map<string, number>();
    for (const node of nodes) if (node.groupId) result.set(node.groupId, (result.get(node.groupId) || 0) + 1);
    return result;
  }, [nodes]);
  const totalNodes = subscriptions.reduce((n,s)=>n+(counts.get(s.id) || 0),0);
  const search = query.trim().toLowerCase();
  const visible = search ? subscriptions.filter(s =>
    s.name.toLowerCase().includes(search) || host(s.url).toLowerCase().includes(search)) : subscriptions;
  const cards = useListMotion<HTMLDivElement>(JSON.stringify(visible.map(s=>s.id)),'grid');
  const hasTarget = visible.some(s => s.id === target?.id);
  const lastFocus = React.useRef<typeof target>(undefined);
  const focusSource = (id:string, review=false) => {
    setQuery('');
    setTarget({id});
    setImportOpen(false);
    if (review) view(id);
  };
  React.useLayoutEffect(() => {
    if (!target || !hasTarget || search || lastFocus.current === target) return;
    const frame = requestAnimationFrame(() => {
      if (!focused.current) return;
      lastFocus.current = target;
      focused.current.focus({preventScroll:true});
      revealItem(focused.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [target,hasTarget,search]);
  const selected = subscriptions.find(s => s.id === preview);
  const { progress, done, update: enqueue } = useSubscriptionUpdates();
  const now = useSubscriptionClock(subscriptions.some(s => !!s.userInfo?.expire));
  const eligible = visible.filter(s => !s.review && s.status !== 'updating' && !!s.url && !s.credentialsUnavailable);
  const failed = visible.filter(s => s.status==='error' && !s.review && !!s.url && !s.credentialsUnavailable);
  const [saving, save] = useState(false);
  const [error, setError] = useState('');
  const api = window.electronAPI.subscriptions;
  const afterSave = React.useRef('');
  const close = () => {
    edit(undefined);
    setError('');
    if (afterSave.current) {
      focusSource(afterSave.current);
      afterSave.current = '';
    }
  };
  async function update(ids: string[], preview = false) {
    const { updated, failed, reviews } = await enqueue(ids, preview);
    if (reviews.length === 1) view(reviews[0]);
    if (reviews.length > 1) toast.info(reviews.length + ' 个订阅待确认，请分别查看变更。');
    if (failed) toast.error((updated ? '已更新 ' + updated + ' 个，' : '') + failed + ' 个订阅未更新，请查看对应卡片。');
    else if (updated) toast.success(ids.length === 1 ? '订阅已更新' : '已更新 ' + updated + ' 个订阅');
  }
  const address = draft && subscriptionUrl(draft.url.trim());
  const duplicate = address && subscriptions.find(s => s.id !== draft?.id && subscriptionUrl(s.url)?.href === address.href);
  const existing = draft?.id && subscriptions.find(s => s.id === draft.id);
  const different = !existing || existing.url !== address?.href;
  async function submit(fetchNow: boolean, dismiss: () => void) {
    if (saving || !draft) return;
    if (!address) { setError('请粘贴完整的 HTTP 或 HTTPS 订阅地址。'); return; }
    if (duplicate) {
      if (draft.id) { setError('此地址已添加，请在对应的订阅卡片上修改。'); return; }
      afterSave.current = duplicate.id;
      dismiss();
      return;
    }
    save(true);
    try {
      const res = await api.upsert({ ...draft, url:address.href });
      afterSave.current = res.id;
      dismiss();
      if (fetchNow && res.refresh) void update([res.id]);
    } catch (e) {
      const detail = e instanceof Error ? e.message.replace(/^Error invoking remote method 'subs:upsert': (?:Error: )?/, '') : '';
      setError(detail || '保存失败，请稍后重试。');
    }
    finally { save(false); }
  }

  return <div className="bw-subscriptions">
    <div className="bw-sources-head bw-titlebar">
      <div><h2>订阅</h2><span>{subscriptions.length} 个来源 · {totalNodes} 个节点</span></div>
      {!!subscriptions.length && <button className="bw-button bw-show-import" aria-expanded={importOpen}
        aria-controls="subscription-import" onClick={() => setImportOpen(open => !open)}>
        批量导入<ChevronDown size={14}/>
      </button>}
      {!!subscriptions.length && <button className="bw-button bw-refresh-all" disabled={!!progress || !eligible.length}
        title={search ? '只更新当前匹配的订阅' : '更新所有无需确认的订阅'} onClick={() => update(eligible.map(s=>s.id))}>
        {progress && progress.total > 1 ? <>
          <span role="status">已处理 {done}/{progress.total}</span>
          <progress aria-label="批量更新进度" value={done} max={progress.total}/>
        </> : <><RefreshCw size={14}/>{search ? '更新匹配项' : '全部更新'}</>}
      </button>}
      <button className="bw-primary" onClick={() => edit({name:'',url:'',autoUpdate:true,updateIntervalHours:24})}><Plus size={16}/>添加订阅</button>
    </div>
    {/* The first subscription can arrive via IPC before the import receipt. Keep its owner mounted. */}
    <div id="subscription-import" className="bw-sub-import" inert={!importOpen}>
      <div><QuickImport destinations={{sources:subscriptions, nodes:openNodes, subscription:focusSource}}/></div>
    </div>
    {(subscriptions.length > 4 || !!query || failed.length > 1) && <div className="bw-find-source">
      <label><Search size={15}/><input type="search" placeholder="搜索订阅名或服务商域名" value={query}
        aria-label="搜索订阅" onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
          if (e.key==='Escape' && !e.nativeEvent.isComposing) setQuery('');
        }}/></label>
      {failed.length > 1 && <button className="bw-button" disabled={!!progress}
        onClick={()=>update(failed.map(s=>s.id))}><RefreshCw size={14}/>重试失败的 {failed.length} 项</button>}
    </div>}
    {!!subscriptions.length && !visible.length && <div className="bw-node-empty">
      <span>没有匹配的订阅</span><button className="bw-button" onClick={()=>setQuery('')}>查看全部</button>
    </div>}
    <div className="bw-source-grid" ref={cards}>
      {visible.map(s => {
        const count = counts.get(s.id) || 0;
        const present = activeNode?.groupId === s.id;
        const active = progress?.active === s.id;
        const updating = active || s.status === 'updating';
        const queued = !updating && progress?.pending.has(s.id);
        const busy = !!queued || updating;
        const missing = s.credentialsUnavailable || !s.url;
        const status = updating ? 'updating' : queued ? 'queued' : s.review ? 'review' : missing ? 'error' : s.status;
        const syncLabel = missing ? '补全链接' : status === 'error' ? '重试' : count ? '更新' : '获取节点';
        const editSource = () => edit({ id:s.id,name:s.name,url:s.url,autoUpdate:s.autoUpdate,updateIntervalHours:s.updateIntervalHours });
        return <article className="bw-card bw-source" key={s.id} aria-busy={updating} data-source-focus={s.id===target?.id || undefined}
          tabIndex={-1} ref={s.id===target?.id ? focused : undefined} aria-label={s.name}>
          <div className="bw-source-title">
            <span className="bw-import-glyph" aria-hidden="true"><Rss size={19}/></span>
            <div><h3 title={s.name}>{s.name}</h3><small title={host(s.url)}>{host(s.url)}</small></div>
            <span data-status={status}>{updating ? (active && progress.preview ? '获取预览' : '更新中')
              : queued ? '等待更新' : s.review ? '待确认' : missing ? '缺少地址' :
                s.status === 'success' ? '已同步' : s.status === 'error' ? '更新失败' : '待更新'}</span>
          </div>
          {count > 0 ? <button className="bw-source-nodes" data-handoff="nodes" onClick={()=>openNodes(s.id)} aria-label={'查看节点 ' + s.name}>
            <Server size={15}/><b>{count} 个节点</b>
            <span>{present && <small title={activeNode.name}>{running ? '使用中' : '已选'} · {activeNode.name}</small>}</span>
            查看节点<ChevronRight size={15}/>
          </button> : <div className="bw-source-nodes"><Server size={15}/>尚未获取节点</div>}
          <Usage sub={s} now={now}/>
          {s.review ? <div className="bw-review-strip">
            <span>新增 {s.review.added} · 保留 {s.review.retained} · 移除 {s.review.removed}</span>
            <button className="bw-link" disabled={busy} onClick={() => update([s.id], true)}>查看变更</button>
          </div> : status === 'error' && <div className="bw-source-failure">
            <p className="issue"><AlertCircle size={14}/>{s.errorMessage || (missing ? '请重新填写订阅链接。' : '未获取到节点。')}</p>
            <div>{count > 0 && <span>已保留上次的 {count} 个节点</span>}
              {s.failureAttempt && <button className="bw-link" onClick={()=>openLogs(s.id,s.failureAttempt!)}>
                本次更新日志<ChevronRight size={13}/>
              </button>}
            </div>
          </div>}
          <div className="bw-source-bottom">
            <div><Clock3 size={14}/><span>{s.autoUpdate ? '每 ' + s.updateIntervalHours + ' 小时更新' : '手动更新'}
              <small title={s.lastUpdate ? new Date(s.lastUpdate).toLocaleString('zh-CN') : undefined}>
                {s.lastUpdate ? '上次成功 ' + stamp(s.lastUpdate) : '尚未同步'}</small></span></div>
            {!s.review && count > 0 && !missing && <button className="bw-preview-action" disabled={busy} aria-label="预览订阅更新"
              title="先看变更，再决定是否更新" onClick={() => update([s.id],true)}>预览</button>}
            {!s.review && <button className="bw-source-update" disabled={busy} aria-label={missing ? '补全订阅链接' : '立即更新订阅'}
              title={missing ? '补全订阅链接' : '立即更新订阅'} onClick={missing ? editSource : () => update([s.id])}>
              {!missing && <RefreshCw size={14}/>}{syncLabel}
            </button>}
            {!missing && <button disabled={busy} aria-label="编辑订阅" title="编辑订阅" onClick={editSource}><Pencil size={15}/></button>}
            <button disabled={busy} aria-label="删除订阅" title="删除订阅" onClick={() => requestRemoval({kind:'subscription',id:s.id}, navigate)}><Trash2 size={15}/></button>
          </div>
        </article>;
      })}
    </div>
    {subscriptions.length > 0 && <p className="bw-sub-hint">更新会保留本机设置。涉及移除节点时，先查看变更再确认。</p>}
    {selected?.review && <SubscriptionPreview key={selected.review.token} name={selected.name} id={selected.id}
      review={selected.review} running={running} navigate={navigate} nodes={nodes} close={() => view(undefined)}/>}
    {draft && <Portal><ModalShell busy={saving} onClose={close} overlayClassName="bg-slate-950/45">{dismiss => (
      <form className="bw-restore bw-card bw-sub-edit" role="dialog" onInput={()=>setError('')}
        onSubmit={event=>{event.preventDefault(); void submit(true,dismiss);}}>
        <h3>{draft.id ? '编辑订阅' : '添加订阅'}<ModalCloseX onClick={dismiss}/></h3>
        <label>订阅链接<input type="url" required spellCheck={false} autoComplete="off" autoFocus placeholder="https://"
          value={draft.url} onChange={e=>edit({...draft,url:e.target.value})}/></label>
        <label>名称（可选）<input placeholder="默认使用服务商域名" maxLength={128} value={draft.name} onChange={e=>edit({...draft,name:e.target.value})}/></label>
        <div>
          <button type="button" className="bw-feed-auto" role="switch" aria-label="自动更新" aria-checked={draft.autoUpdate}
            aria-controls="feed-interval" onClick={()=>edit({...draft,autoUpdate:!draft.autoUpdate})}>
            自动更新<i className="bw-switch"/>
          </button>
          <div className="bw-feed-interval" id="feed-interval" inert={!draft.autoUpdate}>
            <div><label>更新间隔（小时）
              <input type="number" min={1} max={168} required disabled={!draft.autoUpdate}
                value={draft.updateIntervalHours || ''} onChange={e=>edit({...draft,updateIntervalHours:Number(e.target.value)})}/>
            </label></div>
          </div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="bw-import-actions"><button type="button" className="bw-button" disabled={saving} onClick={dismiss}>取消</button>
          {different && !duplicate && <button type="button" className="bw-link" disabled={saving} onClick={e=>{
            if (e.currentTarget.form?.reportValidity()) void submit(false,dismiss);
          }}>仅保存</button>}
          <button className="bw-primary" disabled={saving}>
            {duplicate && !draft.id ? '查看已有订阅' : different ? '保存并获取节点' : '保存'}
          </button></div>
      </form>
    )}</ModalShell></Portal>}
  </div>;
}
