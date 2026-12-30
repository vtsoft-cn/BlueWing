import type { ReactNode } from 'react';
import { ChevronDown, Clock3, ShieldCheck } from 'lucide-react';
import type { Appearance } from '../../types/appearance';
import { getScene } from '../../utils/appearance';
import { ConnectEmblem } from '../appearance/ConnectEmblem';
import { ControlMount } from '../appearance/ControlMount';
import { Scene } from '../appearance/Scene';
import { CompactExitTrack } from './ExitTrack';

type Props = {
  appearance: Appearance;
  dark: boolean;
  running: boolean;
  busy: boolean;
  powerPending: boolean;
  switching?: boolean;
  stopping?: boolean;
  direct: boolean;
  status: string;
  action: string;
  name: string;
  protocol: string;
  elapsed: ReactNode;
  latency?: ReactNode;
  probe?: ReactNode;
  hint?: ReactNode;
  down?: number;
  up?: number;
  toggle: () => void;
  choose: React.MouseEventHandler<HTMLButtonElement>;
  children: ReactNode;
};

export function formatUptime(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)]
    .map(value => String(value).padStart(2, '0')).join(':');
}

// Both front ends render the same connection controls. Each host supplies
// its own commands, data and footer without importing the other's runtime.
export function Gateway({appearance, dark, running, busy, powerPending, switching, stopping, direct, status, action,
  name, protocol, elapsed, latency, probe, hint, down, up, toggle, choose, children}: Props) {
  const scene = getScene(appearance.scene, dark);
  const animate = appearance.ambient && !appearance.reducedMotion && appearance.intensity > 0;
  // An outlet change can lock the controls without interrupting the live tunnel.
  const phase = powerPending ? 'pending' : running ? 'online' : 'offline';
  const directOnline = direct && running && !powerPending && !switching;
  return <section className="bw-card bw-gateway" aria-label="公网出口" data-mode={direct ? 'direct' : 'proxy'}>
    <div className="bw-gateway-main">
      {appearance.intensity > 0 && <Scene key={scene.id} id={scene.id} active={animate}
        speed={appearance.details?.speed} signal={{ state: stopping ? 'disconnecting' : powerPending ? 'connecting' : running ? 'online' : 'offline',
          daylight: !dark, down, up }} />}
      <div className="bw-outlet-details">
        <div className="bw-kind" data-link={phase}><ShieldCheck size={17} aria-hidden="true"/>{direct ? '直连分流' + (directOnline ? '已启动' : '') : '公网代理'}
          {!directOnline && <span data-online={phase === 'online'} role="status">{status}</span>}
        </div>
        <button type="button" className="bw-select-outlet" aria-label="选择网络出口" aria-haspopup="dialog" aria-busy={!!switching} disabled={busy}
          title={direct ? '本机直连，无需代理节点' : name} onClick={choose}>
          <span key={name}>{name}</span>{switching ? <CompactExitTrack/> : <ChevronDown size={17}/>}
        </button>
        <div className="bw-connection-details">
          <span>{protocol}</span>
          {latency}
          <span><Clock3 size={14}/>{running ? elapsed : '00:00:00'}{probe}</span>
        </div>
        {hint && <small>{hint}</small>}
      </div>
      <ControlMount value={appearance} active={animate}>
        <button type="button" className="bw-power" data-online={phase === 'online'} data-state={phase}
          aria-busy={powerPending} disabled={busy} onClick={toggle} title={action} aria-label={action}>
          <ConnectEmblem value={appearance} dark={dark} phase={phase}/>
        </button>
      </ControlMount>
    </div>
    <div className="bw-gateway-tools">{children}</div>
  </section>;
}
