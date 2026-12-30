import React, { useEffect, useId, useState } from 'react';
import { Portal } from './Portal';
import { useFinishExit } from '../hooks/useModalExit';
import { modalOverlayClass, modalPopClass, useBackdrop } from './ModalShell';

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** 危险操作(删除/恢复出厂/覆盖还原)时确认按钮为红色 */
  danger?: boolean;
}

type Ask = (options: ConfirmOptions) => Promise<boolean>;
let askFn: Ask | null = null;

/** 自定义确认对话框:替代原生 confirm,用法 const ok = await confirmDialog({ message, danger: true }) */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (!askFn) return Promise.resolve(false);
  return askFn(options);
}

interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (v: boolean) => void;
}

/** 全局确认宿主:在 App 根部挂载一次即可 */
export const ConfirmDialogHost: React.FC = () => {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  // 收场动画:resolve 立即放行调用方,蒙版/面板播完 overlay-exit/pop-exit 再卸载
  const [exiting, setExiting] = useState(false);
  const closingRef = React.useRef(false);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const active = React.useRef<PendingConfirm | null>(null);
  const titleId = useId();
  const messageId = useId();
  const backdrop = useBackdrop(() => close(false));
  const exitRef = useFinishExit(!!pending && exiting, () => {
    setPending(current => current === pending ? null : current);
  });

  useEffect(() => {
    askFn = (options) =>
      new Promise<boolean>((resolve) => {
        // Keep the original caller's promise alive on overlapping requests.
        if (active.current) { resolve(false); return; }
        closingRef.current = false;
        setExiting(false);
        active.current = { options, resolve };
        setPending(active.current);
      });
    return () => {
      askFn = null;
      active.current?.resolve(false);
      active.current = null;
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => previous?.focus({preventScroll: true});
  }, [pending]);

  if (!pending) return null;
  const { options, resolve } = pending;
  function close(v: boolean) {
    if (closingRef.current) return;
    closingRef.current = true;
    active.current = null;
    setExiting(true);
    resolve(v);
  }

  // Match ModalShell's portal root. The app's own stacking context can
  // otherwise place the confirmation underneath an open node editor.
  return (
    <Portal><div
      ref={exitRef}
      {...backdrop}
      className={`no-drag fixed inset-0 z-[250] bg-black/60 flex items-center justify-center p-4 ${modalOverlayClass(exiting)}`}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={options.title ? titleId : undefined}
        aria-label={options.title ? undefined : '确认操作'}
        aria-describedby={messageId}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close(false);
          }
          if (event.key === 'Tab') {
            const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button');
            const first = buttons?.[0], last = buttons?.[buttons.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
        className={`bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full max-h-[calc(100dvh-2rem)] flex flex-col p-5 border border-slate-200 dark:border-slate-800 shadow-2xl ${modalPopClass(exiting)}`}
      >
        {options.title && (
          <h4 id={titleId} className="font-semibold text-sm text-slate-900 dark:text-slate-100 mb-1.5 break-words">{options.title}</h4>
        )}
        <p id={messageId} className="min-h-0 overflow-y-auto text-xs text-slate-500 dark:text-slate-400 leading-relaxed break-words whitespace-pre-line">
          {options.message}
        </p>
        <div className="flex shrink-0 justify-end gap-2 mt-4">
          <button
            onClick={() => close(false)}
            className="bw-button"
          >
            {options.cancelText || '取消'}
          </button>
          <button
            onClick={() => close(true)}
            className={options.danger
              ? 'px-3 py-2 rounded-lg text-[13px] font-medium text-white bg-red-600 hover:bg-red-700 transition-colors'
              : 'bw-primary'}
          >
            {options.confirmText || '确定'}
          </button>
        </div>
      </div>
    </div></Portal>
  );
};
