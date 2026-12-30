import React, { useRef, useState } from 'react';
import { ClipboardPaste, FolderOpen, TriangleAlert, X } from 'lucide-react';
import type { ImportDecision, QuickImportResult, SubscriptionView } from '../../types';
import { MAX_BACKUP_FILE_BYTES } from '../../utils/backupFormat';
import { SyncButton } from './sync/SyncButton';
import { useSubscriptionUpdates } from '../hooks/SubscriptionUpdates';
import { Portal } from './Portal';
import { Sheet } from './Sheet';
import { quickSubscriptionUrl, subscriptionUrl } from '../../utils/subscriptionLink';

type Preview = Extract<QuickImportResult, { state: 'preview' }>;
type Receipt = Extract<QuickImportResult, { state: 'done' }>;
type Phase = 'reading' | 'applying' | 'updating';
type FeedSummary = { updated: number; waiting: number; failedIds: string[] };
type Destinations = {
  sources: SubscriptionView[];
  nodes: (id: string) => void;
  subscription: (id: string, review?: boolean) => void;
};

export function ImportSheet({close, destinations}: {close: () => void; destinations?: Destinations}) {
  const [committing, setCommitting] = useState(false);
  const afterClose = useRef<(() => void) | null>(null);
  return <Portal><Sheet className="bw-import-modal" busy={committing} close={() => {
    close();
    afterClose.current?.();
  }}>
    {dismiss => <QuickImport onClose={dismiss} destinations={destinations && {
      sources: destinations.sources,
      nodes: id => { afterClose.current = () => destinations.nodes(id); dismiss(); },
      subscription: (id, review) => { afterClose.current = () => destinations.subscription(id, review); dismiss(); },
    }} onCommitting={setCommitting}/>}
  </Sheet></Portal>;
}

function ImportMark({done}: {done: boolean}) {
  return <span className="bw-import-glyph" aria-hidden="true">
    <svg className="bw-import-mark" width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
      <path d="M3 19v3q0 2 2 2h18q2 0 2-2v-3"/>
      <g className="bw-import-page">
        <path d="M8 18V5q0-1.5 1.5-1.5H16l4.5 4.4V18M16 4v4h4"/>
        {done ? <path className="bw-import-tick" pathLength="1" d="m10.8 14 2.4 2.3 4-4.7"/>
          : <path d="M11.5 12H17m-5.5 3.2h3.2"/>}
      </g>
      <path className="bw-import-scan" d="M5 8h18"/>
    </svg>
  </span>;
}

function ImportCounts({review}: {review: Preview}) {
  const {nodes, groups, corporateVpn, rules, appRules} = review.counts;
  const labels = [
    nodes && nodes + ' 个节点', groups && groups + ' 个订阅', corporateVpn && corporateVpn + ' 个企业接入',
    rules && rules + ' 条网站规则', appRules && appRules + ' 条应用规则',
  ].filter(Boolean);
  return <div className="bw-import-counts">
    {labels.length > 0 && <span>新增 {labels.join('、')}</span>}
    {review.duplicate > 0 && <span>跳过 {review.duplicate} 项重复配置</span>}
    {review.skipped > 0 && <span>忽略 {review.skipped} 项不完整配置</span>}
  </div>;
}

export function QuickImport({ onClose, onCommitting, destinations }: {
  onClose?: () => void; onCommitting?: (value: boolean) => void; destinations?: Destinations;
}) {
  const updates = useSubscriptionUpdates();
  const [result, show] = useState<Preview | Receipt>();
  const [summary, setSummary] = useState<FeedSummary>();
  const [error, fail] = useState('');
  const [text, setText] = useState('');
  const [typing, type] = useState(!!destinations);
  const feed = React.useMemo(() => destinations ? quickSubscriptionUrl(text) : undefined, [text, destinations]);
  const existing = feed && destinations?.sources.find(s => subscriptionUrl(s.url)?.href === feed.href);
  const [drop, highlight] = useState(false);
  const [phase, setPhase] = useState<Phase>();
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const pending = useRef(false);
  const preview = useRef('');
  const [pairIds, selectPairs] = useState<string[]>([]);
  const review = result?.state === 'preview' ? result : undefined;
  const receipt = result?.state === 'done' ? result : undefined;
  const pendingIds = summary?.failedIds ?? receipt?.subscriptions ?? [];
  const sourceId = receipt?.subscriptions.length === 1 ? receipt.subscriptions[0] : undefined;
  const source = sourceId ? destinations?.sources.find(s => s.id === sourceId) : undefined;
  const busy = !!phase;
  const pasteInSheet = !!onClose && typing && !review;
  React.useEffect(() => {
    // The native dialog takes focus in its parent layout effect.
    if (pasteInSheet) field.current?.focus({preventScroll:true});
  }, [pasteInSheet]);
  const canDrop = !busy && !review;

  function reset() {
    preview.current = '';
    show(undefined);
    fail('');
    setSummary(undefined);
    selectPairs([]);
  }

  async function fetchNodes(ids: string[]) {
    setPhase('updating');
    // Once saved, the window-level queue can finish after the sheet is closed.
    onCommitting?.(false);
    try {
      const { updated, reviews, failedIds } = await updates.update(ids);
      setSummary(prev => ({updated: updated + (prev?.updated ?? 0), waiting: reviews.length + (prev?.waiting ?? 0), failedIds}));
    } catch {
      fail('订阅更新未完成，请重试。');
    }
  }

  // null means "read clipboard". Pasted text is always treated as data.
  async function read(source: string | File | null, decision?: ImportDecision, fetchSingle = false) {
    if (pending.current || (review && !decision)) return;
    if (decision) fail('');
    else reset();
    if (source instanceof File && source.size > MAX_BACKUP_FILE_BYTES) return fail('文件超过 46 MiB，请拆分后导入。');
    pending.current = true;
    setPhase(decision ? 'applying' : 'reading');
    onCommitting?.(true);
    try {
      let content: string;
      try {
        content = source instanceof File ? await source.text() : source === null ? await navigator.clipboard.readText() : source;
      } catch {
        if (source === null) type(true);
        return fail(source === null ? '无法读取剪贴板，请粘贴到下方。' : '无法读取文件，请检查文件和访问权限。');
      }
      if (!content.trim()) return fail(source === null ? '剪贴板中没有文本。' : '没有可导入的内容。');
      // A clipboard click or a drop may contain a private URL. Show the
      // provider before a separate, explicit save/download action.
      if (destinations && !decision && !(source instanceof File) && quickSubscriptionUrl(content)
        && (source === null || !typing || content !== text)) {
        setText(content.trim());
        type(true);
        return;
      }
      const check = source instanceof File || content.trimStart().startsWith('{');
      const res = await window.electronAPI.backup.quickImport(content, decision ?? (check ? 'review' : undefined));
      // An error must not discard the reviewed payload or change the selected pairs.
      if (res.state === 'error') return fail(res.message);
      if (res.state === 'preview') {
        preview.current = content;
        selectPairs(res.pairs.filter(p => !decision || decision.pairIds.includes(p.id)).map(p => p.id));
      } else {
        preview.current = '';
        setText('');
        type(false);
      }
      if (res.state === 'done' && fetchSingle && feed && existing && res.duplicate && !res.subscriptions.length) {
        show({...res, subscriptions:[existing.id]});
        await fetchNodes([existing.id]);
      } else {
        show(res);
        if (res.state === 'done' && fetchSingle && feed && res.subscriptions.length === 1) {
          await fetchNodes(res.subscriptions);
        }
      }
    } catch {
      fail('导入未完成，请检查配置后重试。');
    } finally {
      pending.current = false;
      setPhase(undefined);
      onCommitting?.(false);
    }
  }

  async function update() {
    if (!pendingIds.length || pending.current) return;
    pending.current = true;
    fail('');
    try {
      await fetchNodes(pendingIds);
    } finally {
      pending.current = false;
      setPhase(undefined);
    }
  }

  const stage = phase || (drop ? 'drop' : error ? 'error' : result?.state || 'idle');
  const hint = phase === 'reading' ? '正在读取并检查配置…' : phase === 'applying' ? '正在写入已确认的配置…' :
    review ? '确认下方内容后导入，已有配置会保留。' : drop ? '松开鼠标导入，重复项会自动跳过。' :
    receipt ? '可在下方查看导入结果。' : '拖入配置文件或粘贴链接，重复项会自动跳过。';
  return <section className={'bw-import' + (drop ? ' dragging' : '')} data-stage={stage} aria-label="直接导入"
      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = canDrop ? 'copy' : 'none'; highlight(canDrop); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) highlight(false); }}
      onDrop={e => { e.preventDefault(); highlight(false);
        if (!canDrop) return;
        const files = e.dataTransfer.files;
        if (files.length > 1) { reset(); fail('每次请选择一个文件。'); }
        else void read(files[0] || e.dataTransfer.getData('text/plain')); }}>
    <div className="bw-import-head">
      <ImportMark done={!!receipt}/>
      <div><h3 id={onClose ? 'dialog-title' : undefined}>直接导入</h3><p role="status">{hint}</p></div>
      {onClose && <button className="bw-link" disabled={busy && phase !== 'updating'} onClick={onClose} aria-label="关闭导入"><X size={18}/></button>}
    </div>
    {!review && <div className="bw-import-actions">
      <button className={destinations ? 'bw-button' : 'bw-primary'} disabled={busy} onClick={() => input.current?.click()}><FolderOpen size={16}/>选择文件导入</button>
      <input type="file" hidden data-quick-import ref={input} accept=".json,.yaml,.yml,.txt,.bluewingbackup,.conf,.bw"
        onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void read(file); }}/>
      <button className="bw-button" disabled={busy} onClick={() => read(null)}><ClipboardPaste size={15}/>从剪贴板导入</button>
      <SyncButton api={window.electronAPI.sync} disabled={busy}/>
      {(!typing || !destinations) && <button className="bw-link" disabled={busy} aria-expanded={typing}
        onClick={() => { if (!typing) reset(); type(!typing); }}>{typing ? '收起输入框' : destinations ? '继续粘贴' : '手动粘贴'}</button>}
    </div>}
    {review && <div className="bw-import-review" aria-busy={phase === 'applying'}>
      <b>{review.message}</b>
      <ImportCounts review={review}/>
      {!!review.pairs.length && <strong>主节点已存在，勾选要补上的备用线路</strong>}
      <div className="bw-import-diff">
        {review.pairs.map(pair => <label key={pair.id}>
          <input type="checkbox" checked={pairIds.includes(pair.id)} disabled={busy}
            onChange={e => selectPairs(e.target.checked ? [...pairIds, pair.id] : pairIds.filter(id => id !== pair.id))}/>
          {pair.primary} → {pair.backup}
        </label>)}
        {review.notes.map((note,i) => <p key={i}>{note}</p>)}
      </div>
      <div className="bw-import-actions">
        <button className="bw-button" disabled={busy} onClick={reset}>取消</button>
        <button className="bw-primary" disabled={busy} onClick={() => read(preview.current, {revision:review.revision, pairIds})}>
          {pairIds.length ? '确认导入并补配对' : review.pairs.length ? '保留原配对并导入' : '确认导入'}</button>
      </div>
    </div>}
    {typing && !review && <div className="bw-import-text">
      <textarea rows={4} ref={field} autoFocus={!onClose && !destinations} spellCheck={false} value={text} readOnly={busy} onChange={e => { fail(''); setText(e.target.value); }}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim()) {
            e.preventDefault(); void read(text, undefined, !!feed);
          }
        }} aria-label="待导入内容" placeholder="粘贴节点、订阅链接或配置内容。多个链接请换行。" />
      <div className="bw-import-actions bw-paste-actions">
        {feed ? <small title={feed.hostname}>{existing ? '已添加 · ' : '订阅 · '}{feed.hostname}</small> : <small>Ctrl + Enter</small>}
        {feed && !existing && <button className="bw-link" disabled={busy} onClick={() => read(text)}>仅保存</button>}
        {existing && <button className="bw-link" disabled={busy}
          onClick={() => destinations?.subscription(existing.id)}>管理订阅</button>}
        <button className="bw-primary" disabled={busy || !text.trim()} onClick={() => read(text, undefined, !!feed)}>
          {feed ? existing ? '更新已有订阅' : '保存并获取节点' : '导入'}
        </button>
      </div>
    </div>}
    {error && <div className="bw-import-result error" role="alert"><TriangleAlert size={16}/><div>{error}</div></div>}
    {receipt && <div className="bw-import-result done" role="status">
      <div><b>{receipt.message}</b>
        {receipt.notes.map((note,i) => <p key={i}>{note}</p>)}
        {!summary && !!pendingIds.length && !busy && <p>订阅已保存，更新后获取最新节点。</p>}
        {summary && <p>已更新 {summary.updated} 个订阅
          {summary.waiting > 0 && ' · ' + summary.waiting + ' 个待在订阅页确认'}
          {!!pendingIds.length && ' · ' + pendingIds.length + ' 个更新失败'}</p>}
        {!!pendingIds.length && source?.status === 'error' && !busy && <p className="error">{source.errorMessage}</p>}
      </div>
      {!busy && source && destinations && <button className="bw-link" onClick={() => {
        if (source.status === 'success' && !source.review && source.nodeCount) destinations.nodes(source.id);
        else destinations.subscription(source.id, !!source.review);
      }}>{source.review ? '查看变更' : source.status === 'success' && source.nodeCount ? '查看节点' : '管理订阅'}</button>}
      {!!pendingIds.length && <button disabled={busy} className="bw-link" onClick={update}>
        {phase === 'updating' ? '订阅更新中' + (updates.progress ? ' ' + updates.done + '/' + updates.progress.total : '') :
          summary ? '重试失败项' : '更新订阅'}
      </button>}
      {onClose && <button className="bw-link" onClick={onClose}>完成</button>}
    </div>}
  </section>;
}
