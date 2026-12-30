import type { VpnProfile, VpnState } from '../../types/corporateVpn';

export const labels: Record<VpnState['state'], string> = {
  idle: '未连接',
  starting: '正在准备',
  authenticating: '正在认证',
  waiting_user: '等待验证',
  applying_policy: '正在应用分流',
  connected: '已连接',
  failed: '连接失败',
  stopping: '正在断开',
  reconnect_wait: '等待重试',
};
// Electron supplies the IPC envelope. The rest, including whitespace,
// belongs to the provider and must not be rephrased or translated here.
export function vpnErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method 'vpn:[^']+': (?:Error: )?/, '');
}

export function failureText(state?: Pick<VpnState, 'error' | 'errorDetail'>): string {
  return state?.errorDetail?.message || state?.errorDetail?.serverCode || state?.error || '';
}

export function quickAction(state: VpnState['state']) {
  switch (state) {
    case 'idle': return '连接';
    case 'failed': return '重试';
    case 'connected': return '断开';
    case 'stopping': return '断开中';
    default: return '取消';
  }
}

export function needsPassword(profile: VpnProfile, saved: boolean, state?: VpnState) {
  if (profile.authMethod === 'auth/smsCheckCode') return false;
  if (!saved) return true;
  return state?.state === 'failed' && [
    'AUTH_FAILED', '请输入密码', 'AUTH_OR_TUNNEL_FAILED',
  ].includes(state.error || '');
}

export function aTrustExpiresAt(health: VpnState['atrustHealth']): number {
  return health ? (health.nextProbeAt || health.lastCheckedAt + 60_000) + 30_000 : 0;
}

/** Keep connection lifecycle and endpoint reachability separate. */
export function aTrustWarning(health: VpnState['atrustHealth'], now = Date.now()): string | undefined {
  if (!health || now >= aTrustExpiresAt(health)) return '线路待验证';
  if (health.failedGroups === health.groups) return '线路暂不可达';
  if (health.failedGroups > 0) return '部分线路异常';
  if (health.sessionRetrying) return '会话待确认';
}
