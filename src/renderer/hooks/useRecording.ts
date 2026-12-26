import { useEffect, useState } from 'react';
import type { RecordingState } from '../../types';
import { toast } from '../components/Toast';

export function useRecording() {
  const [state, set] = useState<RecordingState>({status:'idle'});
  useEffect(() => {
    const api = window.electronAPI?.logs;
    if (!api?.onRecording) return;
    let changed = false;
    const off = api.onRecording(next => {
      changed = true;
      set(next);
      if (next.status === 'failed') toast.error('原始日志写入失败，请检查目录和磁盘空间。');
      if (next.status === 'limit') toast.info('原始日志达到 64 MiB，已停止录制。');
      if (next.status === 'slow') toast.warn('磁盘写入过慢，已停止录制以保持连接响应。');
    });
    void api.record('get').then(next => { if (!changed) set(next); }).catch(() => {});
    return () => { changed = true; off(); };
  }, []);
  return state;
}
