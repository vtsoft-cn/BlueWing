import React from 'react';
import { Minus, X } from 'lucide-react';
import { connectionLabel } from '../overview/format';
import { usePointerDrag } from '../hooks/pointerDrag';

interface PageHeaderProps {
  coreState: string;
  outlet: React.ReactNode;
}

/** 页头:左侧连接状态(原侧边栏底部状态卡),右侧窗口最小化/关闭。
 *  拖动窗口:Chromium 缺陷使 app-region 在内容区滚动后失效(electron#40610),
 *  故页头为 no-drag + pointer 事件走主进程 IPC 拖动,滚动后依然可靠。 */
export const PageHeader: React.FC<PageHeaderProps> = ({ coreState, outlet }) => {
  const drag = usePointerDrag();

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    // 窗口控制按钮不触发拖动
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    if (drag.begin(e, () => window.electronAPI?.window.endDrag())) {
      window.electronAPI?.window.beginDrag();
    }
  };

  return (
    <header
      onPointerDown={handlePointerDown}
      onPointerUp={drag.release}
      className="bw-window no-drag w-full flex items-center justify-between pr-1.5 select-none z-50 flex-shrink-0"
    >
      <div className="flex items-center gap-2 text-xs min-w-0">
        <svg data-core-status={coreState} aria-hidden="true" width="18" height="18"
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <g transform="rotate(-40 12 12)">
            <path className="bw-coupler-left" d="M10 7H8a5 5 0 0 0 0 10h2"/>
            <path className="bw-coupler-right" d="M14 7h2a5 5 0 0 1 0 10h-2"/>
            <path className="bw-coupler-pin" d="M8 12h8"/>
            <path className="bw-coupler-gap" d="M12 4v2m0 12v2"/>
            <circle className="bw-coupler-contact" cy="12" r="1.85" opacity="0" strokeWidth="1.2" fill="var(--bw-card)"/>
          </g>
        </svg>
        <span className="font-medium text-slate-700 dark:text-slate-300 flex-shrink-0">
          {connectionLabel(coreState)}
        </span>
        {/* Keep the link and its flight target mounted during an exit change, including the undo window. */}
        {outlet}
      </div>

      {/* 窗口控制 */}
      <div className="flex items-center gap-0.5 flex-shrink-0">
        <button
          onClick={() => window.electronAPI?.window.minimize()}
          title="最小化"
          className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => window.electronAPI?.window.close()}
          title="关闭"
          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-red-500 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
