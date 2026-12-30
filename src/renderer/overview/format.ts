export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024))));
  return `${(bytes / 1024 ** index).toFixed(1)} ${units[index]}`;
}

export const formatSpeed = (value: number) => formatBytes(value) + '/s';

// The title bar and the gateway card are two views of the same connection.
export function connectionLabel(state: string) {
  switch (state) {
    case 'starting': return '正在连接';
    case 'running': return '已连接';
    case 'stopping': return '正在断开';
    case 'stopped': return '已断开';
    case 'error': return '连接失败';
    case 'crashed': return '连接中断';
    default: return '未连接';
  }
}
