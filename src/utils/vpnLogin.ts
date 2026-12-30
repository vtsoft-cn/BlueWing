import type { VpnAuthMethod, VpnProfile } from '../types/corporateVpn';

/** Mirrors the gateway client's choice. An explicit domain is never replaced. */
export function vpnLoginEntry(methods: VpnAuthMethod[], profile: Pick<VpnProfile, 'loginDomain' | 'authMethod'>) {
  const matching = methods.filter(m => m.authType === profile.authMethod);
  const exact = matching.find(m => m.loginDomain === profile.loginDomain);
  if (exact || profile.loginDomain || matching.length !== 1) return exact;
  if (profile.authMethod === 'auth/psw' || profile.authMethod === 'auth/smsCheckCode') return matching[0];
}
