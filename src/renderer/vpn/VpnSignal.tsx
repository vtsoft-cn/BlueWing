import { Clock3, KeyRound } from 'lucide-react';
import type { VpnState } from '../../types/corporateVpn';
import './signal.css';

/** Keep the building and branches anchored. Light runs in the direction
 * of the operation, then rests while we need input or a retry timer. */
export function VpnSignal({ state, office, size = 20 }: { state: VpnState['state']; office?: boolean; size?: number }) {
  if (state === 'waiting_user') return <KeyRound size={size} aria-hidden="true"/>;
  if (state === 'reconnect_wait') return <Clock3 size={size} aria-hidden="true"/>;
  const moving = ['starting', 'authenticating', 'applying_policy', 'stopping'].includes(state);
  return <svg className="bw-vpn-signal" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"
    data-state={state} data-moving={moving} fill="none" stroke="currentColor" strokeWidth="1.85"
    strokeLinecap="round" strokeLinejoin="round">
    {office ? <>
      <path d="M4 21h16a1 1 0 0 0 1-1v-9a2 2 0 0 0-2-2h-3m0 12V4a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v17m4 0v-4h3v4"/>
      <g strokeWidth="2.3">
        <path className="signal-step" d="M8.5 6h.5m3 0h.5"/>
        <path className="signal-step" d="M8.5 9.6h.5m3 0h.5"/>
        <path className="signal-step" d="M8.5 13.2h.5m3 0h.5"/>
      </g>
    </> : <g>
      <rect className="signal-step" x="8.5" y="2" width="7" height="6" rx="1.5"/>
      <path className="signal-step" d="M12 8v4m-7 4v-2.5A1.5 1.5 0 0 1 6.5 12h11a1.5 1.5 0 0 1 1.5 1.5V16"/>
      <path className="signal-step" d="M3 16h4q1 0 1 1v4q0 1-1 1H3q-1 0-1-1v-4q0-1 1-1Zm14 0h4q1 0 1 1v4q0 1-1 1h-4q-1 0-1-1v-4q0-1 1-1Z"/>
    </g>}
  </svg>;
}
