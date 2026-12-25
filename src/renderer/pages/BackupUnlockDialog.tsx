import React, { useRef, useState } from 'react';
import { AlertCircle, Eye, EyeOff, LockKeyhole, Loader2 } from 'lucide-react';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { validBackupPassphrase } from '../../utils/backupFormat';

interface BackupUnlockProps {
  filename: string;
  onUnlock: (passphrase: string) => Promise<string | undefined>;
  onCancel: () => void;
}

export function BackupUnlockDialog({ filename, onUnlock, onCancel }: BackupUnlockProps) {
  const input = useRef<HTMLInputElement>(null);
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const close = () => { if (!busy) onCancel(); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !input.current) return;
    const passphrase = input.current.value;
    if (!validBackupPassphrase(passphrase)) {
      setError(passphrase ? '口令应为 12～1024 个字符，请检查是否复制完整。' : '请填写原备份口令。');
      input.current.focus();
      return;
    }
    setError('');
    setShow(false);
    setBusy(true);
    const message = await onUnlock(passphrase);
    if (message) {
      setBusy(false);
      setError(message);
      input.current?.select();
    }
  };

  return <Portal>
    <ModalShell busy={busy} onClose={close} overlayClassName="bg-slate-950/45">
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="unlock-title"
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
            <LockKeyhole size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white" id="unlock-title">解锁加密备份</h3>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400" title={filename}>{filename}</p>
          </div>
          <ModalCloseX onClick={close} label="取消解锁" />
        </div>
        <p id="unlock-help" className="my-5 text-sm leading-6 text-slate-600 dark:text-slate-300">
          请输入在原电脑导出这份文件时使用的口令。解锁后可先预览内容，确认导入后才会更改本机配置。
        </p>
        <label htmlFor="unlock-passphrase" className="text-sm font-medium text-slate-800 dark:text-slate-200">原备份口令</label>
        <div className="relative mt-2">
          <input id="unlock-passphrase" autoFocus ref={input} type={show ? 'text' : 'password'}
            aria-describedby={error ? 'unlock-error' : 'unlock-help'} aria-invalid={!!error}
            autoComplete="off" spellCheck={false} readOnly={busy} onChange={() => setError('')}
            className="w-full rounded-xl border border-slate-300 bg-transparent py-2.5 pl-3 pr-11 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-600 dark:text-white" />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? '隐藏口令' : '显示口令'}
            disabled={busy} className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-500 hover:text-blue-500">
            {show ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
        {error && <p id="unlock-error" role="alert" className="mt-2 flex items-start gap-1.5 text-xs leading-5 text-red-600 dark:text-red-400">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />{error}
        </p>}
        <div className="mt-6 flex justify-end gap-3 text-sm">
          <button type="button" onClick={close} disabled={busy} className="rounded-xl border border-slate-200 px-4 py-2 dark:border-slate-700">取消</button>
          <button type="submit" disabled={busy} className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-60">
            {busy && <Loader2 size={15} className="animate-spin" />}{busy ? '正在解锁' : '解锁并预览'}
          </button>
        </div>
      </form>
    </ModalShell>
  </Portal>;
}
