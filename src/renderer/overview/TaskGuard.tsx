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
import { RoutePreview, type PreviewData } from './RoutePreview';
import type { PolicyEdit, PreviousPolicy } from '../../types/publicPolicy';


const scope = (areas: RoutingArea[]) => areas.map(a => areaTitle[a]).join('、');
type Resolve = (value?: ApplyChoice) => void;

/** One prompt for a user-initiated edit, before either UI or disk is changed. */
export function useTaskGuard(running: boolean, pending?: DeferredStatus) {
  const [request, setRequest] = useState<{area: RoutingArea; impact?: TaskImpact; preview?:PreviewData; immediate?:boolean}>();
  const [previous, setPrevious] = useState<PreviousPolicy>();
  const active = useRef<Resolve | undefined>(undefined);
  const sequence=useRef(0);
  const checking = useRef(false);
  useEffect(() => () => { active.current?.(); }, []);
  const close = (result?: ApplyChoice) => {
    const resolve = active.current;
    active.current = undefined;
    setRequest(undefined);
    resolve?.(result);
  };
  const refreshUndo = () => {
    if (!window.electronAPI?.routing?.policy) return;
    const id=++sequence.current;
    void window.electronAPI.routing.policy().then(view => {
      if(id===sequence.current)setPrevious(view.previous);
    }).catch(() => {if(id===sequence.current)setPrevious(undefined);});
  };
  const choose = async (area: RoutingArea, edit?:PolicyEdit): Promise<ApplyChoice | undefined> => {
    if (!window.electronAPI?.care || (!running && !edit)) return { when: 'now' };
    if (active.current || checking.current) return;
    const immediate = !!edit && ('mode' in edit || 'adaptive' in edit || 'undo' in edit);
    if (pending && !edit) return { when: 'continue' };
    checking.current = true;
    try {
      const impact = running ? await window.electronAPI.care.inspect() : undefined;
      const held = !!pending || !!impact?.pending.length;
      let preview: PreviewData | undefined;
      if (edit) {
        const view = await window.electronAPI.routing.policy();
        const before=immediate?view.live:view.saved;
        const after='undo' in edit ? view.previous?.id===edit.undo?view.previous.before:undefined : {...before,...edit};
        if (!after) { refreshUndo(); toast.warn('分流配置已变化，请重新检查。'); return; }
        preview = {before,after,ctx:view,live:view.live,running,pending:held&&!immediate,reverting:'undo' in edit};
      } else if (held) return { when: 'continue' };
      else if (impact?.available && !impact.count) return { when: 'now' };
      const risk = impact && (!impact.available || impact.count) && (!held || immediate) ? impact : undefined;
      return new Promise<ApplyChoice | undefined>(resolve => {
        active.current = resolve;
        setRequest({area,impact:risk,preview,immediate});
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
  const undo = async () => {
    if (!previous || !await choose('sites',{undo:previous.id})) return;
    try {
      if (await window.electronAPI.routing.undo(previous.id)) toast.success('已撤销上次分流更改');
      else toast.warn('当前配置已变化或线路不可用，未撤销。');
    } catch { toast.error('撤销失败，请检查日志。'); }
    refreshUndo();
  };
  return { choose, confirmReload, refreshUndo, undo:previous&&!pending&&
    <aside className="bw-policy-undo"><span>{running?'公网分流已应用':'公网分流已保存 · 下次启动生效'}</span>
      <button className="bw-link" onClick={undo}><Undo2 size={14}/>撤销上次分流更改</button></aside>,
    dialog: request && <GuardDialog {...request} close={close}/> };
}

function GuardDialog({area, impact, close,preview,immediate}: {area: RoutingArea; impact?: TaskImpact; close: Resolve;
  preview?:PreviewData; immediate?:boolean}) {
  const dialog = useDialogFocus();
  const recommended = !impact || immediate ? 'now' : impact.count ? 'remind' : 'next';
  const [when, set] = useState<Exclude<ApplyChoice['when'], 'continue'>>(recommended);
  const title=impact?'长任务保护':preview?.reverting?'撤销上次分流更改':'分流预览';
  const options = [
    {id: 'remind', label: '等这些连接结束后提醒我', icon: Clock3, help: '任务结束时提醒你，再由你决定何时应用。'},
    {id: 'next', label: '下次启动代理时应用', icon: PauseCircle, help: '先保存，当前连接继续使用原配置。'},
    {id: 'now', label: '立即应用', icon: Zap, help: '现有连接可能中断。'},
  ] as const;
  return <Portal><ModalShell z={235} onClose={() => close()}>{dismiss =>
    <section {...dialog} className="bw-care-dialog bw-card" role="dialog" aria-modal="true" aria-label={title}>
      <header><i><ShieldCheck size={21}/></i><div><h3>{title}</h3>{impact&&!immediate&&<p>{areaTitle[area]} · 何时应用更改？</p>}</div>
        <ModalCloseX onClick={dismiss}/></header>
      <div className="bw-care-body">
        {preview&&<RoutePreview view={preview} lookup={window.electronAPI?.routing?.lookup}/>}
        {impact&&<div className="bw-risk">
          <strong>{!impact.available ? '暂时无法读取活动连接' : impact.count ?
            '正在使用的连接 · ' + impact.count + ' 条' : '暂时无法确认连接状态'}</strong>
          {!!impact.count && <div className="bw-risk-list">{impact.apps.map(app =>
            <span key={app.name}><Monitor size={14}/>{app.name}<small>{app.count} 条 · 最长 {connectionAge(app.oldest * 1000)}</small></span>)}</div>}
          <p>{!impact.available ? '请确认本地控制接口已开启。稍后应用可以避免打断正在进行的任务。' :
            impact.count ? '先保存更改，避免打断这些任务。' : '这次选择也会用于之前保存的配置。'}</p>
        </div>}
        {impact&&!immediate&&<div className="bw-care-choices" role="radiogroup" aria-label="生效时间">
          {options.map(({id, label, icon: Icon, help}) => id === 'remind' && !impact.count ? null :
            <label key={id} data-picked={when === id} data-danger={id === 'now'}>
              <Icon size={18}/><span><strong>{label}</strong>{id === recommended && <em>推荐</em>}<small>{help}</small></span>
              <input type="radio" name="apply-time"
                value={id} checked={when === id} onChange={() => set(id)}/>
            </label>)}
        </div>}
      </div>
      <footer><button className="bw-button" onClick={dismiss}>取消</button>
        <button className="bw-primary" onClick={() => close({when:preview?.pending?'continue':when, ticket: impact?.ticket})}>
          <Check size={16}/>{preview?.reverting?'确认撤销':preview?.pending?'继续暂存':preview&&!preview.running?'保存配置':
            when === 'now' ? '立即应用' : when === 'remind' ? '保存并提醒我' : '保存到下次启动'}</button></footer>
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
