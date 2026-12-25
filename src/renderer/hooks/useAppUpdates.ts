import { useSyncExternalStore } from 'react';
import type { AppUpdateState } from '../../types/updates';

let state: AppUpdateState = { phase: 'idle' };
let stop: (() => void) | undefined;
const listeners = new Set<() => void>();

function publish(value: AppUpdateState) {
  state = value;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const api = window.electronAPI?.updates;
  if (listeners.size === 1 && api) {
    let stale = false;
    const unsubscribe = api.onChange(value => { stale = true; publish(value); });
    stop = () => { stale = true; unsubscribe(); };
    api.get().then(value => { if (!stale && value) publish(value); }).catch(() => {});
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { stop?.(); stop = undefined; }
  };
}

// Progress only repaints the About view. Other pages subscribe to a short,
// stable label and do not re-render for every network chunk.
function badge() {
  if (!state.version) return '';
  if (state.phase === 'downloading') return '下载中';
  if (['ready', 'installing', 'opened'].includes(state.phase)) return '待安装';
  return '新版本';
}

export const useUpdateBadge = () => useSyncExternalStore(subscribe, badge);
export const useAppUpdates = () => useSyncExternalStore(subscribe, () => state);
