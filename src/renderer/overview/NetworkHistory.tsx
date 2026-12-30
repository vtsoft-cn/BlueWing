import { proxyLabel } from '../platform';
import React, { useEffect, useState } from 'react';
import { Activity, ArrowRight, Bookmark, BookmarkPlus, CheckCircle2, ChevronRight, CircleAlert, Clock3, FileText,
  History, Monitor, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { areaTitle, proxyConflict, timelineLabels, type LogFocus, type NetworkEvent, type NetworkSnapshot, type ProxyCheck, type TimelineKind } from '../../types/networkCare';
import { connectionAge, reviewBookmark, reviewConnection } from '../../utils/networkReview';
import { confirmDialog } from '../components/ConfirmDialog';
import { toast } from '../components/Toast';
import { Segment } from '../components/Segment';
import { NativeSelect } from '../components/Select';
import './network-care.css';

const empty: NetworkSnapshot = { proxy: { condition: 'inactive' }, events: [], revision: -1 };

export function useNetworkCare() {
  const [snapshot, set] = useState(empty);
  useEffect(() => {
    const api = window.electronAPI?.care;
    if (!api) return;
    let alive = true;
    const receive = (next: NetworkSnapshot) => {
      if (alive) set(previous => next.revision > previous.revision ? next : previous);
    };
    const off = api.onChanged(receive);
    void api.get().then(receive).catch(() => {});
    return () => { alive = false; off(); };
  }, []);
  const phase = snapshot.pending?.phase;
  useEffect(() => {
    if (phase === 'ready') toast.info('受保护的连接已结束，可在首页确认应用配置。');
  }, [phase]);
  return snapshot;
}

const time = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });
function describeProxy(proxy: ProxyCheck) {
  const { expectedPort: port, localPort: actual } = proxy;
  return {
    inactive: '当前未使用系统代理', checking: '正在核对 ' + proxyLabel + ' 代理', ok: proxyLabel + ' 代理指向 BlueWing',
    unknown: '暂时无法读取 ' + proxyLabel + ' 代理', disabled: proxyLabel + ' 系统代理已关闭',
    other: actual ? '系统代理已改用本机端口 ' + actual : '系统代理指向其他地址',
    automatic: proxyLabel + ' 已启用自动代理配置', partial: '部分连接的代理设置不同',
  }[proxy.condition] + (proxy.condition === 'ok' ? ' · ' + port : '');
}

export function ProxyStatus({proxy, open, full = false}: {proxy: ProxyCheck; open?: () => void; full?: boolean}) {
  const [busy, setBusy] = useState(false);
  const conflict = proxyConflict(proxy.condition);
  const alert = conflict || proxy.condition === 'unknown';
  if (!full && !alert) return null;
  async function check(reclaim: boolean) {
    if (busy) return;
    if (reclaim && !await confirmDialog({
      title: '让 BlueWing 重新接管系统代理？',
      message: proxyLabel + ' 代理将改为 127.0.0.1:' + proxy.expectedPort +
        '，包括拨号连接。可能影响其他代理或自动配置脚本。断开后将尝试恢复接管前的设置。',
      confirmText: '重新接管',
    })) return;
    setBusy(true);
    try {
      if (reclaim) {
        if (await window.electronAPI.care.reclaim()) toast.success('已核对系统代理，BlueWing 接管成功');
        else toast.warn('未能确认接管，请检查系统代理和运行日志。');
      } else await window.electronAPI.care.check();
    } catch { toast.warn('系统代理检查失败，请查看运行日志。'); }
    finally { setBusy(false); }
  }
  const detail = conflict ? 'BlueWing 监听 127.0.0.1:' + proxy.expectedPort + '，部分应用可能未使用当前线路。'
    : proxy.condition === 'inactive' ? '使用系统代理时自动核对系统设置。'
    : proxy.condition === 'unknown' ? '保留现有设置，稍后自动复查。'
    : proxy.checkedAt ? '上次核对 ' + time(proxy.checkedAt) + ' · 每 20 秒自动检查' : '检查只读取代理设置。';
  return <aside className="bw-care-notice" data-tone={alert ? 'warn' : proxy.condition === 'ok' ? 'ok' : 'info'}
    aria-label="系统代理检查">
    <i>{alert ? <CircleAlert size={19}/> : proxy.condition === 'ok' ? <CheckCircle2 size={19}/> : <Monitor size={18}/>}</i>
    <div role="status"><strong>{describeProxy(proxy)}</strong><small>{detail}</small></div>
    {open && <button className="bw-link" onClick={open}><History size={14}/>故障回看</button>}
    {full && proxy.expectedPort && <button className="bw-button" disabled={busy} onClick={() => check(false)}>
      <RefreshCw size={14} className={busy ? 'animate-spin' : ''}/>重新检查</button>}
    {conflict && <button className="bw-button" disabled={busy} onClick={() => check(true)}><ShieldCheck size={15}/>重新接管</button>}
  </aside>;
}

const warnings = new Set<TimelineKind>(['crashed','error','slow','fresh','rollback','proxy-conflict','proxy-unknown','control-offline']);
const paths = { proxy: '公网代理', tcp: 'VLESS · TCP', udp: 'Hysteria 2 · UDP', company: '企业 VPN', direct: '直连', other: '其他线路' };
const isTask = (e: NetworkEvent) => !!e.app;
const isIssue = (e: NetworkEvent) => warnings.has(e.kind) || ['udp-active','backup'].includes(e.kind);

export type HistoryFilter = { filter: 'all' | 'issues' | 'tasks' | 'marks'; app: string };

export function NetworkHistory({state, logs, control, value, change}: {
  state: NetworkSnapshot; logs: (event?: LogFocus) => void; control: boolean;
  value: HistoryFilter; change: (view: HistoryFilter) => void;
}) {
  const {filter, app} = value;
  const [limit, more] = useState(40);
  const apps = [...new Set(state.events.flatMap(e => e.app ? [e.app] : []))].sort();
  const showApp = filter === 'all' || filter === 'tasks';
  const selected = showApp && apps.includes(app) ? app : '';
  const latestIssue = state.events.slice().reverse().find(isIssue);
  const context = filter === 'all' && reviewConnection(state.events, selected);
  const rows = state.events.filter(e => {
    if (filter === 'marks') return e.kind === 'bookmark';
    if (filter === 'issues') return isIssue(e);
    if (selected && e.app && e.app !== selected) return false;
    return filter === 'all' || isTask(e);
  }).reverse();
  async function mark() {
    try {
      await window.electronAPI.care.mark();
      if (filter === 'issues' || filter === 'tasks') change({app:'',filter:'all'});
      more(40);
    } catch { toast.error('标记失败，请重试'); }
  }
  async function clear() {
    if (!await confirmDialog({title: '清空故障回看？', message: '只清除本次启动的时间线。活动连接、待应用配置和运行日志均保留。',
      danger: true, confirmText: '清空'})) return;
    try { await window.electronAPI.care.clear(); change({app:'',filter:'all'}); }
    catch { toast.error('清空失败，请重试'); }
  }
  return <div className="bw-chronicle">
    <ProxyStatus full proxy={state.proxy}/>
    <section className="bw-card">
      <header><div><h3>连接时间线</h3><p>本次启动最近 2 小时 · 最多 240 条 · 点击事件查看前后 30 秒的原始日志</p></div>
        <button className="bw-button" onClick={mark} title="在当前时间做标记，查看前后 30 秒的事件。不会切换线路。">
          <BookmarkPlus size={15}/>标记卡顿</button>
        <button className="bw-button" onClick={() => logs(latestIssue)} title={latestIssue && time(latestIssue.at) + ' · ' + timelineLabels[latestIssue.kind]}>
          <FileText size={15}/>{latestIssue ? '查看最近异常' : '原始日志'}</button>
        <button aria-label="清空故障回看" title="清空故障回看" className="bw-link" onClick={clear} disabled={!state.events.length}><Trash2 size={16}/></button>
      </header>
      <div className="bw-history-tools">
        <Segment value={filter} aria-label="筛选网络事件">
          {([['all','全部事件'],['issues','异常与切线'],['tasks','长连接'],['marks','我的标记']] as const).map(([id,title]) =>
            <button key={id} aria-pressed={filter === id} onClick={() => { change({app, filter:id}); more(40); }}>{title}</button>)}
        </Segment>
        {showApp && <NativeSelect aria-label="筛选应用" value={selected} onChange={e => { change({filter, app:e.target.value}); more(40); }}>
          <option value="">所有应用</option>{apps.map(name => <option key={name}>{name}</option>)}
        </NativeSelect>}
      </div>
      {!control && <p className="bw-history-help">本地控制接口已关闭，暂时无法观察应用连接。</p>}
      {context ? <div className="bw-history-context">
        <p>{context.hint}</p>
        <button className="bw-link" onClick={() => logs(context.event)}>{time(context.event.at)} 查看原文<ChevronRight size={14}/></button>
      </div> : filter !== 'issues' && selected && <p className="bw-history-help">
        {filter === 'all' ? '同时显示系统事件，便于核对时间。' : ''}连接消失也可能是正常结束，不能单凭采样判断应用报错。</p>}
      {filter === 'marks' && <p className="bw-history-help">点击标记查看前后 30 秒的日志。同期记录可用于排查，无法单独确定原因。</p>}
      {!rows.length ? <div className="bw-history-empty"><History size={28}/><strong>{state.events.length ? '没有符合条件的事件' : '还没有网络事件'}</strong>
        <p>{filter === 'marks' ? '遇到卡顿或重连时，点击「标记卡顿」即可记下时间。' : state.events.length ? '切换筛选条件查看其他记录。' : '启动代理后，连接变化、线路切换和代理冲突会按时间出现在这里。'}</p></div> :
        <ol>{rows.slice(0, limit).map(e => <li key={e.seq} data-alert={isIssue(e)}>
          <button onClick={() => logs(e)}>
            <time dateTime={new Date(e.at).toISOString()}>{time(e.at)}</time>
            <i>{e.kind === 'bookmark' ? <Bookmark size={14}/> : isIssue(e) ? <CircleAlert size={15}/> : e.app ? <Monitor size={14}/> :
              e.kind === 'deferred' ? <Clock3 size={14}/> : <Activity size={15}/>}</i>
            {e.kind === 'bookmark' ? <span className="bw-bookmark">
              <b>{timelineLabels.bookmark}</b>
              {e.sampledAt !== undefined && <small> · {time(e.sampledAt)} 采样 · {e.count} 条长连接</small>}
              <small>{reviewBookmark(state.events, e, selected)}</small>
            </span> : <span>{e.app && <b>{e.app} · </b>}{e.proxy ? describeProxy({condition:e.proxy,localPort:e.localPort}) : timelineLabels[e.kind]}
              {e.area && ' · ' + areaTitle[e.area]}</span>}
            {e.outlet && <small>{paths[e.outlet]} · {e.count} 条
              {e.elapsed !== undefined && ' · ' + ((e.count ?? 0) > 1 ? '最长 ' : '') + connectionAge(e.elapsed)}</small>}<ChevronRight size={15}/>
          </button>
        </li>)}</ol>}
      {rows.length > limit && <button className="bw-link" onClick={() => more(limit + 40)}>更早的记录<ArrowRight size={14}/></button>}
    </section>
    <p>按本机采样时间显示。长连接包含持续 30 秒或已传输至少 256 KiB 的 TCP 连接。切换线路只影响新连接。</p>
  </div>;
}
