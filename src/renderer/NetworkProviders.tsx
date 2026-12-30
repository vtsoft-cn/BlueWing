import { createContext, useContext, type ReactNode } from 'react';
import { useNodeMeasurements } from './hooks/useNodeMeasurements';
import { SubscriptionUpdates } from './hooks/SubscriptionUpdates';
import { VpnSnapshotProvider } from './vpn/useVpnSnapshot';

// Only the node list's latency checks follow navigation. Downloads and the
// single-node dialog still stop when the user leaves their owning view.
const Probes = createContext<ReturnType<typeof useNodeMeasurements> | null>(null);
export function useNodeProbes() {
  const probes = useContext(Probes);
  if (!probes) throw new Error('Missing node probe provider');
  return probes;
}

function NodeProbes({ children }: { children: ReactNode }) {
  const probes = useNodeMeasurements();
  return <Probes.Provider value={probes}>{children}</Probes.Provider>;
}

/** Network operations live for the window's lifetime, across page switches. */
export function NetworkProviders({ children }: { children: ReactNode }) {
  return <SubscriptionUpdates><VpnSnapshotProvider><NodeProbes>{children}</NodeProbes></VpnSnapshotProvider></SubscriptionUpdates>;
}
