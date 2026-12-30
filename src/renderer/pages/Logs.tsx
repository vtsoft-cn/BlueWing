import { Segment } from '../components/Segment';
import { NativeSelect } from '../components/Select';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, Circle, Copy, Download, FolderOpen, Pause, Play, Search, Square, Trash2, X } from 'lucide-react';
import { LOG_WINDOW, type RecordingState } from '../../types';
import type { LogFocus } from '../../types/networkCare';
import { asLine, levels, matchLog } from '../../utils/logQuery';
import { entryModel, LogLines, type LogRow, type LogScroll } from './LogLines';
import { HttpInspector } from '../components/HttpInspector';
import { confirmDialog } from '../components/ConfirmDialog';
import { toast } from '../components/Toast';

function Recorder({state}: {state: RecordingState}) {
  const [busy, setBusy] = useState(false);
  const recording = state.status === 'recording';
  const action = async (command: 'start' | 'stop' | 'reveal') => {
    setBusy(true);
    try { await window.electronAPI.logs.record(command); }
    catch { toast.error('录制操作失败，请检查目录权限。'); }
    finally { setBusy(false); }
  };
  return <div className="bw-log-recorder">
    {state.file && <button className="bw-link" title={state.file} onClick={() => action('reveal')}><FolderOpen size={14}/>定位文件</button>}
    <button className="bw-button" disabled={busy} data-recording={recording} onClick={() => action(recording ? 'stop' : 'start')}
      title="持续写入新产生的原始记录，不受搜索或暂停刷新影响。最多 64 MiB，退出时停止。">
      {recording ? <Square size={12} fill="currentColor"/> : <Circle size={12}/>}
      {recording ? '停止录制' : '录制原始日志'}
    </button>
  </div>;
}

// The rest of the app receives traffic counters every second. They do not
// change the log viewer and should never trigger a second pass over its rows.
export const Logs = React.memo(function Logs({initialFocus,initialAttempt,recording,back}: {initialFocus?: LogFocus; initialAttempt?: string; recording: RecordingState; back: () => void}) {
  const [original, setOriginal] = useState(true);
  const [at, setAt] = useState(initialFocus?.at);
  const [inspect, setInspect] = useState(false);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const cursor = useRef<string>(undefined);
  const [clearing, setClearing] = useState(false);
  const [missing, setMissing] = useState(false);
  const [level, setLevel] = useState('all');
  const [key, setKey] = useState('');
  const [attempt, setAttempt] = useState(initialAttempt || '');
  const [mode, setMode] = useState<'all'|'operations'|'issues'>(initialAttempt ? 'operations' : 'all');
  const [paused, pause] = useState(false);
  const [copied, setCopied] = useState(false);
  const scroll = useRef<LogScroll>(null);
  const blocked = paused || clearing || inspect;
  const term = useDeferredValue(key.trim().toLowerCase());
  const query = useMemo(() => term || attempt || level !== 'all' || mode !== 'all'
    ? { term, attempt, level, mode } : undefined, [term, attempt, level, mode]);
  const search = original ? query : undefined;
  const lastSearch = useRef(search);
  const focusId = at !== undefined ? initialFocus?.logId : undefined;
  useEffect(() => {
    const api = window.electronAPI?.logs;
    if (blocked || !api) return;
    if (lastSearch.current !== search) {
      cursor.current = undefined;
      lastSearch.current = search;
    }
    let valid = true, reading = false, timer: number | undefined;
    // Pull only while this page is visible. A slow renderer has at most one
    // request in flight and never accumulates a backlog of per-line messages.
    const read = async () => {
      window.clearTimeout(timer);
      if (!valid || reading || document.hidden) return;
      reading = true;
      let delay = 750;
      try {
        const { reset, entries } = await api.read(cursor.current, original, at, search, focusId);
        if (!valid || document.hidden) return;
        setMissing(false);
        if (reset || entries.length) {
          const fresh = entries.map(entryModel);
          cursor.current = entries.at(-1)?.id;
          setLogs(previous => reset ? fresh : previous.concat(fresh).slice(-LOG_WINDOW));
          if (entries.length) delay = 350;
        }
      } catch {
        if (valid) setMissing(true);
        delay = 2500;
      } finally {
        reading = false;
        if (valid && !document.hidden) timer = window.setTimeout(read, delay);
      }
    };
    void read();
    document.addEventListener('visibilitychange', read);
    return () => {
      valid = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [blocked, original, at, search, focusId]);

  function switchLog(isOriginal: boolean, time?: number) {
    cursor.current = undefined;
    setLogs([]);
    setOriginal(isOriginal);
    setAt(time);
    setAttempt(''); setMode('all'); setKey(''); setLevel('all');
    pause(false);
    toLatest();
  }

  const rows = useMemo(() => {
    if (!query) return logs;
    const matches = matchLog(query);
    return logs.filter(({entry}) => matches(entry));
  }, [logs, query]);

  const toLatest = () => scroll.current?.latest();
  const showAttempt = useCallback((id: string) => {
    setKey(''); setLevel('all'); setMode('operations'); setAttempt(id);
  }, []);
  const copiedTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rows.map(({entry}) => asLine(entry)).join('\n'));
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch { toast.error('无法复制，请检查剪贴板权限'); }
  };
  const save = async () => {
    const ids = paused || (!original && query) ? rows.map(r => r.entry.id) : undefined;
    const scope = original && !paused && (at !== undefined || query) ? {at, query} : undefined;
    try {
      const res = await window.electronAPI.logs.exportLogs(ids, original, scope);
      if (res.success) toast.success('日志已导出');
      else if (res.error) toast.error(res.error);
    } catch { toast.error('导出失败，请检查目标位置'); }
  };
  const clear = async () => {
    if (!await confirmDialog({ title: '清空运行日志？', message: '停止录制并清除本机运行日志。已录制或导出的文件、单独保存的 VPN 诊断文件不受影响。', danger: true, confirmText: '清空' })) return;
    try {
      setClearing(true);
      await window.electronAPI.logs.clear();
      cursor.current = undefined;
      setLogs([]);
      pause(false); setAt(undefined); setAttempt(''); setKey(''); setMode('all'); setLevel('all'); toLatest();
    } catch { toast.error('未能清空运行日志'); }
    finally { setClearing(false); }
  };

  return <div className="bw-log">
    <div className="bw-titlebar">
      <div><h2>运行日志</h2>
        <p>{original ? '本次启动的原始记录，包含实际地址、进程路径和错误原文。' : '自动保存的历史记录，常见凭据已隐藏。'}</p></div>
      <div className="bw-head-actions">
        {inspect && <HttpInspector onClose={()=>setInspect(false)}/>}
        {initialAttempt && <button className="bw-link" onClick={back}><ArrowLeft size={14}/>返回订阅</button>}
        {at !== undefined ? <button className="bw-link" onClick={back}><ArrowLeft size={14}/>返回故障回看</button> :
          <button className="bw-button" onClick={()=>setInspect(true)}>HTTP 收发</button>}
        <button className="bw-button" disabled={!rows.length || term !== key.trim().toLowerCase()} onClick={save}
          title={paused || (!original && query) ? '只导出当前列表' : at !== undefined ? '导出事件前后各 30 秒内保留的全部匹配记录' : '导出保留的全部匹配记录'}><Download size={15}/>{at !== undefined ? '导出这段日志' : '导出日志'}</button>
        {at === undefined && <button aria-label="清空日志" title="清空日志" disabled={clearing} onClick={clear}><Trash2 size={16}/></button>}
      </div>
    </div>
    <section className="bw-card bw-log-panel">
      <div className="bw-log-sources">
        <Segment value={original ? 'session' : 'history'} aria-label="日志来源">
          <button aria-pressed={original} onClick={() => !original && switchLog(true)}>原始日志</button>
          <button aria-pressed={!original} onClick={() => original && switchLog(false)}>历史日志</button>
        </Segment>
        {at !== undefined ? <><button className="bw-link" onClick={() => switchLog(true)} title="取消事件时间范围">
          <X size={14}/>{new Date(at).toLocaleTimeString('zh-CN', {hour12:false})} 前后 30 秒</button>
          {initialFocus?.app && <button className="bw-link" onClick={() => setKey(key === initialFocus.app ? '' : initialFocus.app!)}>
            <Search size={14}/>{key === initialFocus.app ? '全部应用' : '只看 ' + initialFocus.app}</button>}</>
          : <span>{recording.status === 'recording' ? '正在录制全部原始日志 · 64 MiB 或退出时停止' :
            original ? '可搜索本次启动的记录 · 最多 10,000 条或 16 MiB' : '本机磁盘 · 自动滚动保存'}</span>}
        <Recorder state={recording}/>
      </div>
      <div className="bw-log-toolbar">
        <Segment value={mode}  aria-label="记录类型">
          {([['all','全部记录'],['operations','操作过程'],['issues','警告与错误']] as const).map(([id, title]) =>
            <button key={id} aria-pressed={mode === id} onClick={() => {
              setMode(id); setAttempt(''); setLevel('all');
            }}>{title}</button>)}
        </Segment>
        <label className="bw-search"><Search size={15}/><input type="search" maxLength={512} aria-label="搜索日志" placeholder="搜索应用、地址、时间或错误码"
          value={key} onChange={e => setKey(e.target.value)} /></label>
        {mode !== 'issues' && <NativeSelect aria-label="日志级别" value={level} onChange={e=>setLevel(e.target.value)}>
          <option value="all">所有级别</option>
          {Object.entries(levels).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
        </NativeSelect>}
        <button title={paused ? '继续刷新' : '暂停刷新'} aria-label={paused ? '继续刷新' : '暂停刷新'}
          onClick={() => { if (paused) toLatest(); pause(!paused); }}>{paused ? <Play size={16}/> : <Pause size={16}/>}</button>
        <button aria-label="复制当前列表" title="复制当前列表" onClick={copy} disabled={!rows.length}>{copied ? <Check size={16}/> : <Copy size={16}/>}</button>
      </div>
      {attempt && <div className="bw-record-filter"><button className="bw-link" onClick={() => setAttempt('')}>
        <X size={15}/>{'#' + attempt}</button>
        <span>+ 表示距上一步的耗时，右侧为累计耗时。</span>
      </div>}
      <LogLines ref={scroll} rows={rows} onAttempt={showAttempt} focus={focusId}
        empty={attempt && attempt === initialAttempt && !term && level === 'all'
          ? '本次更新的日志已清空或超出保留范围，可返回订阅重试。'
          : at !== undefined && !query ? '未找到这段时间的原文，较早的记录可能已被移出。可以在下次复现前录制原始日志。' : undefined}
        key={JSON.stringify([mode, attempt, level, term, original, at])}/>
      <div className="bw-log-status">
        <span>{missing ? '读取失败，正在重试' : paused ? '已暂停刷新' : '实时更新'} · {rows.length === LOG_WINDOW ? (at === undefined ? '显示最近 ' : '显示附近 ') : '显示 '}{rows.length} 条{recording.status === 'recording' && ' · 正在录制'}</span>
        <span>{original ? '复制和导出保留原文，请勿公开。' : '分享前请检查地址等信息。'}</span>
        <button className="bw-link" onClick={() => at === undefined ? toLatest() : switchLog(true)}>最新记录 <ChevronDown size={14}/></button>
      </div>
    </section>
  </div>;
});
