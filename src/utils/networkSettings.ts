import type { AppSettings } from '../types';

export type ReloadKind = 'mode' | 'network' | 'logLevel';

// The confirmation in the window and the main process must agree on which
// edits replace a running core. Editing an inactive TUN profile is harmless.
export function settingsReload(current: AppSettings, patch: Partial<AppSettings>): ReloadKind | undefined {
  const changed = (...keys: (keyof AppSettings)[]) =>
    keys.some(key => patch[key] !== undefined && patch[key] !== current[key]);
  const tun = patch.tunEnabled ?? current.tunEnabled;
  if (changed('routingMode') || (changed('adaptivePublicRouting') && !tun && current.routingMode === 'rule')) return 'mode';
  if (changed('tunEnabled', 'mixedPort', 'allowLan', 'systemProxyBypassLan', 'inboundAuth', 'dnsCache', 'clashApiEnabled') ||
    (tun && (changed('tunMtu', 'tunStack', 'tunAutoRoute', 'tunStrictRoute', 'tunIPv6', 'tunEndpointIndependentNat') ||
      (patch.systemProxyEnabled && changed('systemProxyEnabled')))) ||
    (current.inboundAuth && changed('inboundUser', 'inboundPass')) ||
    (current.clashApiEnabled !== false && changed('clashApiPort'))) return 'network';
  if (changed('logLevel')) return 'logLevel';
}
