import { useLayoutEffect, type ReactNode } from 'react';
import { useModalExit } from '../hooks/useModalExit';
import { useBackdrop } from './ModalShell';
import './sheet.css';

// Native focus containment and Escape handling, with the same exit timing as desktop.
export function Sheet({children, close, busy, className = '', onExitStart}: {
  children: (dismiss: () => void) => ReactNode; close: () => void; busy?: boolean; className?: string;
  onExitStart?: () => void;
}) {
  const {exiting, requestClose, exitRef: ref} = useModalExit<HTMLDialogElement>(close);
  function dismiss() {
    if (exiting) return;
    onExitStart?.();
    requestClose();
  }
  const backdrop = useBackdrop(() => { if (!busy) dismiss(); });
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} {...backdrop} className={'bw-card bw-popup sheet ' + className} data-exiting={exiting || undefined}
    aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) dismiss(); }}>
    <div inert={exiting}>{children(dismiss)}</div>
  </dialog>;
}
