import type { VpnProfile } from '../types';

/** Historical entries remain readable for backup and removal, even after the engine is retired. */
export function isRetiredVpnProfile(profile: Pick<VpnProfile, 'type'>): boolean {
  return profile.type !== 'wireguard';
}
