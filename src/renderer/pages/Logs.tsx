import { Segment } from '../components/Segment';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Download, Pause, Play, Search, Trash2, X } from 'lucide-react';
import { LOG_WINDOW } from '../../types';
import { asLine, entryModel, levels, sources, LogLines, type LogRow, type LogScroll } from './LogLines';
import { HttpInspector } from '../components/HttpInspector';
import { confirmDialog } from '../components/ConfirmDialog';
import { toast } from '../components/Toast';
import './logs.css';

// The rest of the app receives traffic counters every second. They do not
// change the log viewer and should never trigger a second pass over its rows.
export const Logs = React.memo(function Logs() {
  const [inspect, setInspect] = useState(false);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const cursor = useRef<string>(undefined);
  const [clearing, setClearing] = useState(false);
  const [missing, setMissing] = useState(false);
  const [level, setLevel] = useState('all');
  const [key, setKey] = useState('');
  const [attempt, setAttempt] = useState('');
  const [mode, setMode] = useState<'all'|'operations'|'issues'>('all');
  const [paused, pause] = useState(false);
  const [copied, setCopied] = useState(false);
  const scroll = useRef<LogScroll>(null);
  const blocked = paused || clearing || inspect;
  useEffect(() => {
    const api = window.electronAPI?.logs;
    if (blocked || !api) return;
    let valid = true, reading = false, timer: number | undefined;
    // Pull only while this page is visible. A slow renderer has at most one
    // request in flight and never accumulates a backlog of per-line messages.
    const read = async () => {
      window.clearTimeout(timer);
      if (!valid || reading || document.hidden) return;
      reading = true;
      let delay = 750;
      try {
        const { reset, entries } = await api.read(cursor.current);
        if (!valid || document.hidden) return;
        setMissing(false);
        if (reset || entries.length) {
          const fresh = entries.map(entryModel);
          cursor.current = entries.at(-1)?.id;
          setLogs(previous => reset ? fresh : previous.concat(fresh).slice(-LOG_WINDOW));
          delay = 350;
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
  }, [blocked]);

  const term = useDeferredValue(key.trim().toLowerCase());
  const rows = useMemo(() => {
    if (!term && !attempt && level === 'all' && mode === 'all') return logs;
    return logs.filter(({entry, id}) => {
      if (attempt && id !== attempt) return false;
      if (mode === 'operations' && !id) return false;
      if (mode === 'issues' && entry.level !== 'error' && entry.level !== 'warn') return false;
      if (level !== 'all' && level !== entry.level) return false;
      return !term || asLine(entry).toLowerCase().includes(term) || sources[entry.source]?.includes(term);
    });
  }, [logs, mode, attempt, level, term]);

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
    const filtered = attempt || level !== 'all' || mode !== 'all' || key.trim() || paused;
    try {
      const res = await window.electronAPI.logs.exportLogs(filtered ? rows.map(r => r.entry.id) : undefined);
      if (res.success) toast.success('日志已导出');
      else if (res.error) toast.error('导出失败，请检查目标位置');
    } catch { toast.error('导出失败，请检查目标位置'); }
  };
  const clear = async () => {
    if (!await confirmDialog({ title: '清空运行日志？', message: '清除本机运行日志，单独保存的 VPN 诊断文件不受影响。', danger: true, confirmText: '清空' })) return;
    try {
      setClearing(true);
      await window.electronAPI.logs.clear();
      cursor.current = undefined;
      setLogs([]);
      pause(false); setAttempt(''); setKey(''); setMode('all'); setLevel('all'); toLatest();
    } catch { toast.error('未能清空运行日志'); }
    finally { setClearing(false); }
  };

  return <div className="bw-log">
    <div className="bw-titlebar">
      <div><h2>运行日志</h2>
        <p>点击记录编号，查看同一次操作的各个阶段和耗时。</p></div>
      <div className="bw-head-actions">
        {inspect && <HttpInspector onClose={()=>setInspect(false)}/>}
        <button className="bw-button" onClick={()=>setInspect(true)}>HTTP 收发</button>
        <button className="bw-button" disabled={!rows.length} onClick={save}><Download size={15}/>导出日志</button>
        <button aria-label="清空日志" title="清空日志" disabled={clearing} onClick={clear}><Trash2 size={16}/></button>
      </div>
    </div>
    <section className="bw-card bw-log-panel">
      <div className="bw-log-toolbar">
        <Segment value={mode}  aria-label="记录类型">
          {([['all','全部记录'],['operations','操作过程'],['issues','警告与错误']] as const).map(([id, title]) =>
            <button key={id} aria-pressed={mode === id} onClick={() => {
              setMode(id); setAttempt(''); setLevel('all');
            }}>{title}</button>)}
        </Segment>
        <label className="bw-search"><Search size={15}/><input type="search" aria-label="搜索日志" placeholder="搜索内容或错误码"
          value={key} onChange={e => setKey(e.target.value)} /></label>
        {mode !== 'issues' && <select aria-label="日志级别" value={level} onChange={e=>setLevel(e.target.value)}>
          <option value="all">所有级别</option>
          {Object.entries(levels).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
        </select>}
        <button title={paused ? '继续刷新' : '暂停刷新'} aria-label={paused ? '继续刷新' : '暂停刷新'}
          onClick={() => { if (paused) toLatest(); pause(!paused); }}>{paused ? <Play size={16}/> : <Pause size={16}/>}</button>
        <button aria-label="复制当前列表" title="复制当前列表" onClick={copy} disabled={!rows.length}>{copied ? <Check size={16}/> : <Copy size={16}/>}</button>
      </div>
      {attempt && <div className="bw-record-filter"><button className="bw-link" onClick={() => setAttempt('')}>
        <X size={15}/>{'#' + attempt}</button>
        <span>+ 表示距上一步的耗时，右侧为累计耗时。</span>
      </div>}
      <LogLines ref={scroll} rows={rows} onAttempt={showAttempt}
        key={JSON.stringify([mode, attempt, level, term])}/>
      <div className="bw-log-status">
        <span>{missing ? '读取失败，正在重试' : paused ? '已暂停刷新' : '实时更新'} · 显示 {rows.length} 条</span>
        <span>导出前已过滤常见凭据，分享前请检查地址等信息。</span>
        <button className="bw-link" onClick={toLatest}>最新记录 <ChevronDown size={14}/></button>
      </div>
    </section>
  </div>;
});
