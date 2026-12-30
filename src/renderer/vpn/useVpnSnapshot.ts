import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { VpnProfile, VpnSnapshot, VpnState } from '../../types/corporateVpn';
import { toast } from '../components/Toast';
import { disconnectProfile } from './disconnect';

type Request = { phase: 'starting' | 'stopping'; before: VpnState['state']; generation: number };

// A state event can arrive before the reply to connect/disconnect. Once the
// session has moved on, its real state owns both the label and the click lock.
function awaitingState(request: Request, state?: VpnState) {
  if ((state?.generation ?? 0) !== request.generation) return false;
  const phase = state?.state ?? 'idle';
  return request.phase === 'starting' ? phase === request.before : phase !== 'idle' && phase !== 'failed';
}

function useVpnController() {
  const [snapshot, setSnapshot] = useState<VpnSnapshot>({
    profiles: [],
    states: {},
    state: { state: 'idle', generation: 0 },
    encryptionAvailable: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const latest = useRef(snapshot);
  const live = useRef(true);
  const requests = useRef(new Map<string, Request>());
  const [pending, setPending] = useState(new Map<string, Request>());
  const refresh = useCallback(async (): Promise<VpnSnapshot> => {
    const version = ++sequence.current;
    const next = await window.electronAPI.corporateVpn.snapshot();
    if (live.current && version === sequence.current) {
      latest.current = next;
      setSnapshot(next);
      setLoading(false);
      setError('');
    }
    return next;
  }, []);
  useEffect(() => {
    if (!window.electronAPI?.corporateVpn) {
      setError('无法读取 VPN 接入');
      setLoading(false);
      return;
    }
    live.current = true;
    // Subscribe before reading the initial snapshot. Keep the aggregate and
    // per-profile states together so badges, counts and buttons agree.
    const off = window.electronAPI.corporateVpn.onState(() => {
      refresh().catch(() => {});
    });
    refresh().catch((e) => {
      if (live.current) {
        setLoading(false);
        setError(String(e));
      }
    });
    return () => {
      live.current = false;
      sequence.current++;
      off();
    };
  }, [refresh]);

  // Bridge the time before the first state event without changing the snapshot
  // used for routing, credentials or the disconnect generation check.
  function transition(id: string) {
    const request = pending.get(id);
    if (request && awaitingState(request, snapshot.states[id])) return request.phase;
  }

  async function act(id: string, phase: Request['phase'], run: (begin: () => void) => Promise<void | string>) {
    const previous = requests.current.get(id);
    const state = snapshot.states[id];
    if (previous && awaitingState(previous, state)) return;
    const active = state && state.state !== 'idle' && state.state !== 'failed';
    if (phase === 'starting' ? active : !active || state.state === 'stopping') return;
    const request: Request = { phase, before: state?.state ?? 'idle', generation: state?.generation ?? 0 };
    let started = false;
    requests.current.set(id, request);
    try {
      const notice = await run(() => {
        started = true;
        setPending(current => new Map(current).set(id, request));
      });
      if (notice && requests.current.get(id) === request) toast.success(notice);
    } catch (error) {
      // A cancelled login may reject after a new request has taken its place.
      if (requests.current.get(id) === request) throw error;
    } finally {
      if (requests.current.get(id) === request) {
        if (started && awaitingState(request, latest.current.states[id])) {
          await refresh().catch(() => toast.error('无法刷新 VPN 状态，请查看接入详情'));
        }
        if (requests.current.get(id) === request) {
          requests.current.delete(id);
          setPending(current => {
            if (!current.has(id)) return current;
            const next = new Map(current);
            next.delete(id);
            return next;
          });
        }
      }
    }
  }
  const connect = (id: string, password: string) => act(id, 'starting', begin => {
    begin();
    return window.electronAPI.corporateVpn.connect(id, password);
  });
  const disconnect = (profile: VpnProfile) => act(profile.id, 'stopping',
    begin => disconnectProfile(profile, snapshot.states[profile.id], begin));

  return { snapshot, loading, error, refresh, transition, connect, disconnect };
}

const VpnContext = createContext<ReturnType<typeof useVpnController> | null>(null);

/** One event subscription and one versioned snapshot for the header and every page. */
export function VpnSnapshotProvider({ children }: { children: ReactNode }) {
  return createElement(VpnContext.Provider, { value: useVpnController() }, children);
}

export function useVpnSnapshot() {
  const value = useContext(VpnContext);
  if (!value) throw new Error('Missing VPN snapshot provider');
  return value;
}
