import React, { useState } from 'react';
import { AlertCircle, Check, RefreshCw, ShieldCheck } from 'lucide-react';
import type { ProxyNode, SubscriptionReview } from '../../types';
import { Portal } from '../components/Portal';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { toast } from '../components/Toast';
import { removalAdvice } from '../components/nodeRemoval';

interface PreviewProps {
  id: string; name: string; review: SubscriptionReview; running: boolean;
  nodes: ProxyNode[]; close: () => void;
  navigate: (page: 'nodes' | 'routing' | 'dashboard') => void;
}

export function SubscriptionPreview({ id, name, review, running, nodes, close, navigate }: PreviewProps) {
  const dialog = useDialogFocus();
  const [busy, setBusy] = useState(false);
  const [keep, preserve] = useState(true);
  const { added, retained, removed, renamed, protectedIds, blockedIds, removedIds, paired, multiplex, favorites } = review;
  const bound = new Set(blockedIds);
  const removedSet = new Set(removedIds);
  const replaced = new Set(review.replacedIds);
  const names = new Map(nodes.map(n => [n.id,n.name]));
  const affected = nodes.filter(n => removedSet.has(n.id))
    .sort((a, b) => Number(bound.has(b.id)) - Number(bound.has(a.id)));
  const protectedSet = new Set(protectedIds);
  const preserved = nodes.filter(n => protectedSet.has(n.id));
  const locked = running && !!(paired || multiplex);
  const { binding } = review;
  const boundName = binding && names.get(binding.node);
  const next = removalAdvice(binding, boundName, review.activeRemoved && running ? '当前出口' : undefined);
  const reset = !locked && !keep;
  async function apply(cancel: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await window.electronAPI.subscriptions.resolve(id, review.token, cancel ? 'cancel' : reset ? 'reset' : 'keep');
      if (result === 'applied') toast.success('已更新「' + name + '」，共 ' + (retained + added) + ' 个节点');
      if (result === 'changed') { toast.info('本机配置已有变化，请重新核对预览。'); return; }
      if (result === 'running') { toast.warn('当前线路正在使用，请保留线路设置或先切换出口。'); return; }
      if (result === 'bound') { toast.warn('待移除的节点仍有绑定，请先解除绑定。'); return; }
      if (result === 'expired') toast.info('预览已过期，请重新更新订阅。');
      close();
    } catch { toast.error('订阅未能更新，请查看日志。'); }
    finally { setBusy(false); }
  }

  return <Portal><ModalShell busy={busy} onClose={close} overlayClassName="bg-slate-950/45">{dismiss =>
    <section {...dialog} className="bw-care-dialog bw-card" role="dialog" aria-modal="true" aria-label="订阅更新预览">
      <header><i><RefreshCw size={19}/></i><div><h3>订阅更新预览</h3><p>{name} · {removed ? `将移除 ${removed} 个节点，请先核对` : '已有节点都会保留'}</p></div>
        <ModalCloseX onClick={dismiss}/></header>
      <div className="bw-care-body">
        <dl className="bw-review-tally">
          <div><dt>保留</dt><dd>{retained}</dd></div>
          <div><dt>新增</dt><dd>{added}</dd></div>
          <div><dt>移除</dt><dd data-loss={removed > 0}>{removed}</dd></div>
          <div><dt>更名</dt><dd>{renamed}</dd></div>
        </dl>
        {!!protectedIds.length && <label className="bw-review-keep"><ShieldCheck size={18}/><span>
          <strong>保留本机设置</strong>
          <small>收藏 {favorites} · 备用线路 {paired} · 连接复用 {multiplex}</small>
          {reset && <small>本次将清除上述本机设置。</small>}</span>
          {locked ? <Check size={18}/> : <input type="checkbox" checked={!reset} disabled={busy} onChange={e => preserve(e.target.checked)}/>}
        </label>}
        {next && <p role="alert" className="bw-review-warning"><AlertCircle size={16}/>{next.text}</p>}
        {!!replaced.size && <p className="bw-review-warning">有 {replaced.size} 个地址的账号或连接参数已变更。将按新节点导入，原有分流和备用线路不会自动转移。</p>}
        {!!affected.length && <ul className="bw-review-nodes" aria-label="将移除的节点">
          {affected.map(n => {
            const current = [n.starred && '已收藏', n.protocolFallbackId && '备用 ' + (names.get(n.protocolFallbackId) || '已失效'),
              n.smuxMode && (n.smuxMode === 'parallel' ? '并发优先' : '复用优先')].filter(Boolean).join(' · ');
            return <li key={n.id}>
              <span><strong>{n.name}</strong><small>{n.type.toUpperCase()} · {n.server}:{n.port}</small>
                {current && <small>{current}</small>}</span>
              <span data-loss>{bound.has(n.id) ? '仍有绑定' : replaced.has(n.id) ? '需重新绑定' : '将移除'}</span>
            </li>;
          })}
        </ul>}
        {(!!review.changes.length || !!preserved.length) && <details className="bw-review-diff">
          <summary>查看更新明细{added + renamed > review.changes.length ? '（新增和更名显示前 50 条）' : ''}</summary>
          <ul className="bw-review-nodes">{preserved.map(n => <li key={n.id}>
            <span><strong>{n.name}</strong><small>{[n.starred && '已收藏', n.protocolFallbackId && '备用 ' + (names.get(n.protocolFallbackId) || '已失效'),
              n.smuxMode && (n.smuxMode === 'parallel' ? '并发优先' : '复用优先')].filter(Boolean).join(' · ')}</small></span>
            <span data-loss={reset}>{reset ? '重置设置' : '保留设置'}</span>
          </li>)}{review.changes.map((n,i)=><li key={i}>
            <span><strong>{n.id && (names.get(n.id) || '原节点') + ' → '}{n.name}</strong>
              <small>{n.type.toUpperCase()} · {n.server}:{n.port}</small></span><span>{n.id ? '更名' : '新增'}</span>
          </li>)}</ul>
        </details>}
        <p>选择「稍后处理」可在 15 分钟内回来确认。</p>
      </div>
      <footer><button className="bw-link" disabled={busy} onClick={() => apply(true)}>放弃更新</button>
        <button className="bw-button" disabled={busy} onClick={dismiss}>稍后处理</button>
        {next ? <button className="bw-primary" disabled={busy} onClick={() => { close(); navigate(next.page); }}>{next.action}</button> :
          <button className="bw-primary" disabled={busy || !!blockedIds.length} onClick={() => apply(false)}><Check size={16}/>确认更新</button>}
      </footer>
    </section>
  }</ModalShell></Portal>;
}
