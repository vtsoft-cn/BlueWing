import type { VpnDisconnectCheck, VpnProfile, VpnState } from '../../types/corporateVpn';
import { confirmDialog } from '../components/ConfirmDialog';
import { toast } from '../components/Toast';

export function disconnectCheck(profileId: string, { state, generation }: VpnState): VpnDisconnectCheck {
  return { profileId, state, generation };
}

export const confirmVpnDisconnect = (name: string) => confirmDialog({
  title: '断开「' + name + '」？',
  message: '断开后将无法通过此 VPN 访问内网，正在传输的文件可能中断。',
  cancelText: '保持连接',
  confirmText: '确认断开',
  danger: true,
});

/** A user may leave the prompt open while the tunnel reconnects. Only
 * disconnect the session they saw. Cancelling a pending login stays instant. */
export async function disconnectProfile(profile: Pick<VpnProfile, 'id' | 'name'>, state: VpnState | undefined, onConfirmed: () => void) {
  const api = window.electronAPI.corporateVpn;
  if (state?.state !== 'connected') {
    if (state?.state !== 'stopping') {
      onConfirmed();
      await api.disconnect(profile.id);
    }
    return;
  }
  if (!await confirmVpnDisconnect(profile.name)) return;
  onConfirmed();
  const latest = await api.snapshot();
  const current = latest.states[profile.id];
  if (current?.state !== 'connected' || current.generation !== state.generation) {
    toast.info('连接状态已变化，未执行断开');
    return;
  }
  await api.disconnect(profile.id, [disconnectCheck(profile.id, state)]);
  return '已断开「' + profile.name + '」';
}
