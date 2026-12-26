import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3, Monitor, PauseCircle, ShieldCheck, Undo2, Zap } from 'lucide-react';
import { areaTitle } from '../../types/networkCare';
import type { ApplyChoice, DeferredStatus, RoutingArea, TaskImpact } from '../../types/networkCare';
import { connectionAge } from '../../utils/networkReview';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { confirmDialog } from '../components/ConfirmDialog';
import { toast } from '../components/Toast';


const scope = (areas: RoutingArea[]) => areas.map(a => areaTitle[a]).join('、');
type Resolve = (value?: ApplyChoice) => void;

/** One prompt for a user-initiated edit, before either UI or disk is changed. */
export function useTaskGuard(running: boolean, pending?: DeferredStatus) {
  const [request, setRequest] = useState<{area: RoutingArea; impact: TaskImpact}>();
  const active = useRef<Resolve | undefined>(undefined);
  const checking = useRef(false);
  useEffect(() => () => { active.current?.(); }, []);
  const close = (result?: ApplyChoice) => {
    const resolve = active.current;
    active.current = undefined;
    setRequest(undefined);
    resolve?.(result);
  };
  const choose = async (area: RoutingArea): Promise<ApplyChoice | undefined> => {
    if (!running || !window.electronAPI?.care) return { when: 'now' };
    if (active.current || checking.current) return;
    if (pending) return { when: 'continue' };
    checking.current = true;
    try {
      const impact = await window.electronAPI.care.inspect();
      if (impact.pending.length) return { when: 'continue' };
      if (impact.available && !impact.count) return { when: 'now' };
      return new Promise<ApplyChoice | undefined>(resolve => {
        active.current = resolve;
        setRequest({ area, impact });
      });
    } catch {
      toast.warn('暂时无法检查活动连接，本次未保存。');
    } finally { checking.current = false; }
  };
  // These controls represent the current connection. Ask before reloading
  // instead of displaying a new port or TUN state that is not yet in use.
  const confirmReload = async (kind: 'mode' | 'network' | 'exit' | 'node') => {
    if (!running || !window.electronAPI?.care) return true;
    if (active.current || checking.current) return false;
    checking.current = true;
    try {
      const report = await window.electronAPI.care.inspect();
      if (report.available && !report.count) return true;
      const summary = report.available ? report.apps.map(a => a.name).join('、') + ' 有 ' + report.count + ' 条长连接或大流量连接。'
        : '当前无法读取连接列表。';
      return await confirmDialog({
        title: {mode:'现在切换公网分流策略？',network:'现在应用网络设置？',exit:'切换出口需要重载，继续吗？',node:'现在更新使用中的节点？'}[kind],
        message: summary + '重载路由核心可能中断这些连接。' + (pending ? '已暂存的更改保持不变。' : ''),
        confirmText: {mode:'切换策略',network:'立即应用',exit:'切换出口',node:'保存并应用'}[kind],
      });
    } catch {
      toast.warn('暂时无法检查活动连接，本次未切换。');
      return false;
    } finally { checking.current = false; }
  };
  return { choose, confirmReload, dialog: request && <GuardDialog {...request} close={close}/> };
}

function GuardDialog({area, impact, close}: {area: RoutingArea; impact: TaskImpact; close: Resolve}) {
  const dialog = useDialogFocus();
  const recommended = impact.count ? 'remind' : 'next';
  const [when, set] = useState<Exclude<ApplyChoice['when'], 'continue'>>(recommended);
  const options = [
    {id: 'remind', label: '等这些连接结束后提醒我', icon: Clock3, help: '任务结束时提醒你，再由你决定何时应用。'},
    {id: 'next', label: '下次启动代理时应用', icon: PauseCircle, help: '先保存，当前连接继续使用原配置。'},
    {id: 'now', label: '立即应用', icon: Zap, help: '现有连接可能中断。'},
  ] as const;
  return <Portal><ModalShell z={235} onClose={() => close()}>{dismiss =>
    <section {...dialog} className="bw-care-dialog bw-card" role="dialog" aria-modal="true" aria-label="长任务保护">
      <header><i><ShieldCheck size={21}/></i><div><h3>长任务保护</h3><p>{areaTitle[area]} · 何时应用更改？</p></div>
        <ModalCloseX onClick={dismiss}/></header>
      <div className="bw-care-body">
        <div className="bw-risk">
          <strong>{!impact.available ? '暂时无法读取活动连接' : impact.count ?
            '正在使用的连接 · ' + impact.count + ' 条' : '暂时无法确认连接状态'}</strong>
          {!!impact.count && <div className="bw-risk-list">{impact.apps.map(app =>
            <span key={app.name}><Monitor size={14}/>{app.name}<small>{app.count} 条 · 最长 {connectionAge(app.oldest * 1000)}</small></span>)}</div>}
          <p>{!impact.available ? '请确认本地控制接口已开启。稍后应用可以避免打断正在进行的任务。' :
            impact.count ? '先保存更改，避免打断这些任务。' : '这次选择也会用于之前保存的配置。'}</p>
        </div>
        <div className="bw-care-choices" role="radiogroup" aria-label="生效时间">
          {options.map(({id, label, icon: Icon, help}) => id === 'remind' && !impact.count ? null :
            <label key={id} data-picked={when === id} data-danger={id === 'now'}>
              <Icon size={18}/><span><strong>{label}</strong>{id === recommended && <em>推荐</em>}<small>{help}</small></span>
              <input type="radio" name="apply-time"
                value={id} checked={when === id} onChange={() => set(id)}/>
            </label>)}
        </div>
      </div>
      <footer><button className="bw-button" onClick={dismiss}>取消</button>
        <button className="bw-primary" onClick={() => close({when, ticket: impact.ticket})}>
          <Check size={16}/>{when === 'now' ? '立即应用' : when === 'remind' ? '保存并提醒我' : '保存到下次启动'}</button></footer>
    </section>
  }</ModalShell></Portal>;
}

export function PendingChanges({pending}: {pending: DeferredStatus}) {
  const [busy, setBusy] = useState(false);
  const action = async (apply: boolean) => {
    if (busy) return;
    const confirmed = await confirmDialog(apply ? {
      title: '应用待生效的配置？', message: '将重载路由核心。即使原任务已经结束，新建立的连接也可能中断。',
      confirmText: '立即应用',
    } : {
      title: '撤销待应用的更改？', message: scope(pending.areas) + '将恢复为当前运行的配置。', danger: true, confirmText: '撤销更改',
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      const ok = await window.electronAPI.care.pending(apply ? 'apply' : 'discard');
      if (ok) toast.success(apply ? '已应用配置' : '已撤销待应用的更改');
      else toast.error('操作未完成，请检查连接状态和日志。');
    } catch { toast.error('操作失败，请查看日志。'); }
    finally { setBusy(false); }
  };
  const status = {
    next: '下次启动代理时生效，当前仍使用原配置。',
    ready: '原连接已结束，可以确认是否应用。',
    waiting: '还有 ' + pending.remaining + ' 条原连接，结束后提醒你。',
    unknown: '暂时无法读取连接，保持原配置并继续检查。',
  }[pending.phase];
  return <aside className="bw-care-notice" data-tone={pending.phase === 'ready' ? 'ok' : 'info'} aria-label="待应用配置">
    <i><Clock3 size={18}/></i><div role="status"><strong>{scope(pending.areas)}待应用</strong><small>{status}</small></div>
    <button className="bw-link" disabled={busy} onClick={() => action(false)}><Undo2 size={14}/>撤销</button>
    <button className="bw-button" disabled={busy} onClick={() => action(true)}>立即应用<ArrowRight size={14}/></button>
  </aside>;
}
