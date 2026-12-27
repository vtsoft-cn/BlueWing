import React, { useRef, useState } from 'react';
import { CheckCircle2, ClipboardPaste, FileUp, FolderOpen, Loader2, TriangleAlert, X } from 'lucide-react';
import type { ImportDecision, QuickImportResult } from '../../types';
import { MAX_BACKUP_FILE_BYTES } from '../../utils/backupFormat';
import { SyncButton } from './sync/SyncButton';

export function QuickImport({ onClose }: { onClose?: () => void }) {
  const [result, show] = useState<QuickImportResult>();
  const [text, setText] = useState('');
  const [typing, type] = useState(false);
  const [drop, highlight] = useState(false);
  const [busy, spin] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const preview = useRef('');
  const [pairIds, selectPairs] = useState<string[]>([]);

  function failure(message: string) { show({ state: 'error', message }); }
  async function read(source: string | File | 'clipboard', decision?: ImportDecision) {
    if (pending.current) return;
    if (source instanceof File && source.size > MAX_BACKUP_FILE_BYTES) return failure('文件超过 46 MiB，请拆分后导入。');
    pending.current = true;
    preview.current = '';
    show(undefined);
    spin(true);
    try {
      const content = source instanceof File ? await source.text() : source === 'clipboard' ? await navigator.clipboard.readText() : source;
      const review = source instanceof File || content.trimStart().startsWith('{');
      const res = await window.electronAPI.backup.quickImport(content, decision || (review ? 'review' : undefined));
      show(res);
      if (res.state === 'preview') {
        preview.current = content;
        selectPairs(res.pairs.map(p => p.id));
        setText(''); type(false);
      }
      if (res.state === 'done') { type(false); setText(''); }
    } catch {
      if (source === 'clipboard') type(true);
      failure(source === 'clipboard' ? '无法读取剪贴板，请粘贴到下方。' : '未能读取配置，请检查文件是否完整。');
    } finally { pending.current = false; spin(false); }
  }

  async function update() {
    if (result?.state !== 'done' || pending.current) return;
    pending.current = true;
    spin(true);
    let ok = 0, reviews = 0;
    for (const id of result.subscriptions) {
      try {
        const status = await window.electronAPI.subscriptions.update(id);
        if (status === 'review') reviews++;
        else if (status) ok++;
      } catch { /* Keep every source available for retry. */ }
    }
    const failed = result.subscriptions.length - ok - reviews;
    show({ ...result, subscriptions: [], notes: [
      '已更新 ' + ok + ' 个订阅。' + (reviews ? reviews + ' 个等待在订阅页确认。' : '') +
      (failed ? failed + ' 个更新失败，可在订阅页重试。' : ''),
    ] });
    pending.current = false;
    spin(false);
  }

  return <section className={'bw-import' + (drop ? ' dragging' : '')} aria-label="直接导入"
      onDragOver={e => { e.preventDefault(); highlight(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) highlight(false); }}
      onDrop={e => { e.preventDefault(); highlight(false);
        const files = e.dataTransfer.files;
        if (files.length > 1) failure('每次请选择一个文件。');
        else void read(files[0] || e.dataTransfer.getData('text/plain')); }}>
    <div className="bw-import-head">
      <span className="bw-import-glyph">{busy ? <Loader2 className="animate-spin"/> : <FileUp/>}</span>
      <div><h3>直接导入</h3><p>拖入配置文件或粘贴链接，重复项会自动跳过。</p></div>
      {onClose && <button className="bw-link" onClick={onClose} aria-label="关闭导入"><X size={18}/></button>}
    </div>
    {result?.state !== 'preview' && <div className="bw-import-actions">
      <button className="bw-primary" disabled={busy} onClick={() => input.current?.click()}><FolderOpen size={16}/>选择文件导入</button>
      <input type="file" hidden data-quick-import ref={input} accept=".json,.yaml,.yml,.txt,.bluewingbackup,.conf,.bw"
        onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void read(file); }}/>
      <button className="bw-button" disabled={busy} onClick={() => read('clipboard')}><ClipboardPaste size={15}/>从剪贴板导入</button>
      <SyncButton api={window.electronAPI.sync} disabled={busy}/>
      <button className="bw-link" disabled={busy} onClick={() => type(!typing)}>{typing ? '收起输入框' : '手动粘贴'}</button>
    </div>}
    {result?.state === 'preview' && <div className="bw-import-review">
      <b>{result.message}</b>
      <p>可新增 {result.counts.nodes} 个节点、{result.counts.groups} 个订阅
        {!!result.counts.corporateVpn && '、' + result.counts.corporateVpn + ' 个企业接入'}
        {!!(result.counts.rules + result.counts.appRules) && '、' + (result.counts.rules + result.counts.appRules) + ' 条规则'}
        {' · '}{result.duplicate} 项重复 · {result.skipped} 项不支持</p>
      {!!result.pairs.length && <strong>主节点已存在，勾选要补上的备用线路</strong>}
      <div className="bw-import-diff">
        {result.pairs.map(pair => <label key={pair.id}>
          <input type="checkbox" checked={pairIds.includes(pair.id)} disabled={busy}
            onChange={e => selectPairs(e.target.checked ? [...pairIds, pair.id] : pairIds.filter(id => id !== pair.id))}/>
          {pair.primary} → {pair.backup}
        </label>)}
        {result.notes.map((note,i) => <p key={i}>{note}</p>)}
      </div>
      <div className="bw-import-actions">
        <button className="bw-button" disabled={busy} onClick={() => { preview.current = ''; show(undefined); }}>取消</button>
        <button className="bw-primary" disabled={busy} onClick={() => read(preview.current, {revision:result.revision, pairIds})}>
          {pairIds.length ? '确认导入并补配对' : result.pairs.length ? '保留原配对并导入' : '确认导入'}</button>
      </div>
    </div>}
    {typing && <div className="bw-import-text">
      <textarea rows={4} autoFocus spellCheck={false} value={text} onChange={e => setText(e.target.value)}
        aria-label="待导入内容" placeholder="粘贴节点、订阅链接或配置内容。多个链接请换行。" />
      <button className="bw-primary" disabled={busy || !text.trim()} onClick={() => read(text)}>导入</button>
    </div>}
    {result && result.state !== 'preview' && <div className={'bw-import-result ' + result.state} role="status">
      {result.state === 'error' ? <TriangleAlert size={16}/> : <CheckCircle2 size={16}/>}
      <div><b>{result.message}</b>{result.state === 'done' && result.notes.map((n,i) => <p key={i}>{n}</p>)}</div>
      {result.state === 'done' && !!result.subscriptions.length && <button disabled={busy} className="bw-link" onClick={update}>更新订阅</button>}
      {onClose && result.state === 'done' && <button className="bw-link" onClick={onClose}>完成</button>}
    </div>}
  </section>;
}
