import React, { useRef, useState } from 'react';
import { CheckCircle2, ClipboardPaste, FileUp, FolderOpen, Loader2, TriangleAlert, X } from 'lucide-react';
import type { QuickImportResult } from '../../types';
import { MAX_BACKUP_FILE_BYTES } from '../../utils/backupFormat';

export function QuickImport({ onClose }: { onClose?: () => void }) {
  const [result, show] = useState<QuickImportResult>();
  const [text, setText] = useState('');
  const [typing, type] = useState(false);
  const [drop, highlight] = useState(false);
  const [busy, spin] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);

  function failure(message: string) { show({ state: 'error', message }); }
  async function read(source: string | File | 'clipboard') {
    if (pending.current) return;
    if (source instanceof File && source.size > MAX_BACKUP_FILE_BYTES) return failure('文件超过 46 MiB，请拆分后导入。');
    pending.current = true;
    show(undefined);
    spin(true);
    try {
      const content = source instanceof File ? await source.text() : source === 'clipboard' ? await navigator.clipboard.readText() : source;
      const res = await window.electronAPI.backup.quickImport(content);
      show(res);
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
    <div className="bw-import-actions">
      <button className="bw-primary" disabled={busy} onClick={() => input.current?.click()}><FolderOpen size={16}/>选择文件导入</button>
      <input type="file" hidden data-quick-import ref={input} accept=".json,.yaml,.yml,.txt,.bluewingbackup,.conf,.bw"
        onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void read(file); }}/>
      <button className="bw-button" disabled={busy} onClick={() => read('clipboard')}><ClipboardPaste size={15}/>从剪贴板导入</button>
      <button className="bw-link" disabled={busy} onClick={() => type(!typing)}>{typing ? '收起输入框' : '手动粘贴'}</button>
    </div>
    {typing && <div className="bw-import-text">
      <textarea rows={4} autoFocus spellCheck={false} value={text} onChange={e => setText(e.target.value)}
        aria-label="待导入内容" placeholder="粘贴节点、订阅链接或配置内容。多个链接请换行。" />
      <button className="bw-primary" disabled={busy || !text.trim()} onClick={() => read(text)}>导入</button>
    </div>}
    {result && <div className={'bw-import-result ' + result.state} role="status">
      {result.state === 'error' ? <TriangleAlert size={16}/> : <CheckCircle2 size={16}/>}
      <div><b>{result.message}</b>{result.state === 'done' && result.notes.map(n => <p key={n}>{n}</p>)}</div>
      {result.state === 'done' && !!result.subscriptions.length && <button disabled={busy} className="bw-link" onClick={update}>更新订阅</button>}
      {onClose && result.state === 'done' && <button className="bw-link" onClick={onClose}>完成</button>}
    </div>}
  </section>;
}
