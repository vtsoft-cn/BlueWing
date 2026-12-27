import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useModalExit } from '../../renderer/hooks/useModalExit';

export function Switch({title, description, checked, change, disabled}: {
  title: string; description: string; checked: boolean; change: (next: boolean) => void; disabled?: boolean;
}) {
  return <button type="button" className="record option" role="switch" aria-checked={checked} aria-label={title}
    disabled={disabled} onClick={() => change(!checked)}>
    <span className="grow"><b>{title}</b><small>{description}</small></span>
    <span className="bw-switch" />
  </button>;
}

// Native focus containment and Escape handling, with the same exit timing as desktop.
export function Sheet({children, close, busy, className = ''}: {
  children: (dismiss: () => void) => ReactNode; close: () => void; busy?: boolean; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const {exiting, requestClose} = useModalExit(close);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={'bw-card sheet ' + className} data-exiting={exiting || undefined}
    aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) requestClose(); }}
    onClick={e => { if (!busy && e.target === ref.current) requestClose(); }}>
    <div inert={exiting}>{children(requestClose)}</div>
  </dialog>;
}
