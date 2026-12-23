import type { VpnProfile } from '../types';

/** Historical entries remain readable for backup and removal, even after the engine is retired. */
export function isRetiredVpnProfile(profile: Pick<VpnProfile, 'type' | 'softetherMode'>): boolean {
  return profile.type === 'openvpn' || (profile.type === 'softether' && profile.softetherMode === 'openvpn');
}
