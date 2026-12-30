import React from 'react';
import { X } from 'lucide-react';
import { useModalExit } from '../hooks/useModalExit';
import { createContext, useContext } from 'react';

/** 弹窗内组件经此拿到"带收场动画的关闭函数";由 ModalShell 提供 */
const ModalCloseContext = createContext<() => void>(() => {});
/** 获取当前弹窗的收场关闭函数(取消按钮/X 均应使用它而非直接调用 onClose prop) */
export const useModalClose = () => useContext(ModalCloseContext);

/** Only a click that starts and ends on the backdrop dismisses the top
 * dialog. A click may also target it after a drag out of a child (the
 * nearest common ancestor). Never capture the pointer or move the window. */
export function useBackdrop(dismiss: () => void) {
  const press = React.useRef<{ id: number; x: number; y: number } | null>(null);
  const clear = () => { press.current = null; };
  const track = (e: React.PointerEvent<HTMLElement>) => {
    const start = press.current;
    if (start && (e.pointerId !== start.id || e.target !== e.currentTarget ||
      Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6)) clear();
  };
  return {
    onPointerDownCapture(e: React.PointerEvent<HTMLElement>) {
      clear();
      if (e.target !== e.currentTarget || e.button !== 0 || !e.isPrimary) return;
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      // Keep focus inside the dialog until dismissal, even if it is vetoed.
      e.preventDefault();
      e.stopPropagation();
    },
    onPointerMoveCapture: track,
    onPointerUpCapture: track,
    onPointerCancelCapture: clear,
    onClick(e: React.MouseEvent<HTMLElement>) {
      const clicked = press.current !== null || e.detail === 0;
      clear();
      if (e.target !== e.currentTarget) return;
      e.stopPropagation();
      if (clicked && e.button === 0) dismiss();
    },
  };
}

/** 弹窗蒙版动画类:开=overlay-enter,收=overlay-exit */
export const modalOverlayClass = (exiting: boolean) =>
  exiting ? 'overlay-exit' : 'overlay-enter';
/** 弹窗面板动画类:开=pop-enter,收=pop-exit */
export const modalPopClass = (exiting: boolean) =>
  exiting ? 'pop-exit' : 'pop-enter';

interface ModalShellProps {
  onClose: () => void;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  /** 透传到蒙版的额外类(vpn-modal-backdrop 等定制皮肤) */
  overlayClassName?: string;
  /** Block dismissal before starting an exit, e.g. during an outstanding save. */
  busy?: boolean;
  z?: number;
}

/**
 * 弹窗头部关闭钮:32×32 图标钮,样式对齐 VPN 接入编辑器的 vpn-icon-button
 * (各页面弹窗统一用这个,不要再写各自的裸 X)。
 */
export const ModalCloseX: React.FC<{
  onClick?: () => void;
  label?: string;
  autoFocus?: boolean;
}> = ({ onClick, label = '关闭', autoFocus }) => {
  const requestClose = useModalClose();
  return (
  <button
    type="button"
    autoFocus={autoFocus}
    aria-label={label}
    onClick={onClick ?? requestClose}
    className="w-8 h-8 shrink-0 grid place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-800 dark:hover:text-blue-400 transition-colors"
  >
    <X size={18} />
  </button>
  );
};

/** The backdrop, Escape key and close buttons share the same exit path. */
export const ModalShell: React.FC<ModalShellProps> = ({
  onClose,
  children,
  overlayClassName = 'bg-black/60',
  z = 200,
  busy = false,
}) => {
  const { exiting, requestClose: exit, exitRef } = useModalExit(onClose);
  const requestClose = busy ? () => {} : exit;
  const backdrop = useBackdrop(requestClose);
  return (
    <ModalCloseContext.Provider value={requestClose}>
    <div
      ref={exitRef}
      {...backdrop}
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
          e.preventDefault(); e.stopPropagation(); requestClose();
        }
      }}
      className={`no-drag fixed inset-0 ${overlayClassName} flex items-center justify-center p-4 ${modalOverlayClass(exiting)}`}
      style={{ zIndex: z }}
    >
      {React.Children.map(typeof children === 'function' ? children(requestClose) : children, (child) => {
        if (!React.isValidElement(child)) return child;
        const el = child as React.ReactElement<{ className?: string }>;
        return React.cloneElement(el, {
          className: `${el.props.className ?? ''} ${exiting ? 'pop-exit' : 'pop-enter'}`,
        });
      })}
    </div>
    </ModalCloseContext.Provider>
  );
};
