import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { reduceMotion } from '../hooks/motion';
import './toast.css';

export type ToastType = 'success' | 'error' | 'warn' | 'info';

interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  count: number;
}

type Listener = (item: ToastItem) => void;
const listeners = new Set<Listener>();
let seq = 0;

function push(type: ToastType, message: string): void {
  const item = { id: ++seq, count: 1, type, message };
  listeners.forEach((l) => l(item));
}


export const toast = {
  success: (message: string) => push('success', message),
  error: (message: string) => push('error', message),
  warn: (message: string) => push('warn', message),
  info: (message: string) => push('info', message),
};

const ICONS = {success: CheckCircle2, error: XCircle, warn: AlertTriangle, info: Info};

const DURATION: Record<ToastType, number> = {
  success: 3600,
  error: 6500,
  warn: 5000,
  info: 3600,
};

function ToastCard({item, remove}: {item: ToastItem; remove: (id: number) => void}) {
  const [hovered, hover] = useState(false);
  const [focused, focus] = useState(false);
  const [closing, close] = useState<number>();
  const {type, id, count} = item;
  const leaving = closing === count;
  const Icon = ICONS[type];

  // A new occurrence keeps the same card but gets a fresh reading interval.
  useEffect(() => {
    if (leaving) {
      if (reduceMotion()) { remove(id); return; }
      const exit = window.setTimeout(() => remove(id), 190);
      return () => clearTimeout(exit);
    }
    if (hovered || focused) return;
    const timer = window.setTimeout(() => close(count), DURATION[type]);
    return () => clearTimeout(timer);
  }, [hovered, focused, id, count, type, leaving, remove]);

  return <div className="bw-toast-slot" data-leaving={leaving || undefined} inert={leaving}>
    <div>
      <div className="bw-toast" data-kind={type}
        onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}
        onFocus={() => focus(true)} onBlur={() => focus(false)}>
        <Icon size={17} aria-hidden="true"/>
        <div className="bw-toast-message" role={type === 'error' ? 'alert' : 'status'}>
          {item.message}
        </div>
        {count > 1 && <span className="bw-toast-count" aria-label={'重复 ' + count + ' 次'}>×{count}</span>}
        <button className="bw-toast-close" type="button" aria-label="关闭提示" onClick={() => close(count)}>
          <X size={14}/>
        </button>
      </div>
    </div>
  </div>;
}

export const ToastHost: React.FC = () => {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const listener: Listener = item => setItems(prev => {
      const existing = prev.find(t => t.message === item.message && t.type === item.type);
      if (existing) return prev.map(t => t === existing ? {...t, count: t.count + 1} : t);
      return [...prev.slice(-2), item];
    });
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  const remove = useCallback((id: number) => setItems(prev => prev.filter(t => t.id !== id)), []);

  // Keep the non-draggable area registered even when there are no messages.
  return <div className="bw-toasts no-drag">
    {items.map(item => <ToastCard key={item.id} item={item} remove={remove}/>)}
  </div>;
};
