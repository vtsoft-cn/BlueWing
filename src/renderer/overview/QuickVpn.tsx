import React, { useEffect, useRef, useState } from 'react';
import { Building2, ChevronRight, Eye, EyeOff, LoaderCircle, Network } from 'lucide-react';
import type { VpnProfile, VpnState } from '../../types/corporateVpn';
import { useATrustClock } from '../vpn/ATrustStatus';
import { aTrustWarning, errorLabels, labels, needsPassword, quickAction } from '../vpn/connection';
import { disconnectProfile } from '../vpn/disconnect';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { toast } from '../components/Toast';

function PasswordPrompt({ profile, onClose, onStart }: {
  profile: VpnProfile; onClose: () => void; onStart: (secret: string) => void;
}) {
  const [show, setShow] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  return <Portal>
    <ModalShell onClose={onClose}>
      {close => <form role="dialog" aria-modal="true" aria-label="连接企业 VPN" className="bw-card bw-quick-password"
        onSubmit={e => {
          e.preventDefault();
          const password = field.current;
          if (!password?.value) return;
          const secret = password.value;
          password.value = '';
          onStart(secret);
        }}>
        <div className="bw-line">
          <h3>{profile.name}</h3>
          <ModalCloseX label="关闭密码输入"/>
        </div>
        <p>{profile.username} · {profile.gateway.host}</p>
        <label htmlFor="bw-quick-secret">登录密码</label>
        <div className="bw-password-field">
          <input id="bw-quick-secret" ref={field} autoFocus autoComplete="current-password"
            type={show ? 'text' : 'password'} maxLength={4096} required/>
          <button type="button" aria-label={show ? '隐藏密码' : '显示密码'}
            onClick={() => setShow(!show)}>{show ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
        </div>
        <footer>
          <button type="button" className="bw-button" onClick={close}>取消</button>
          <button type="submit" className="bw-primary">连接</button>
        </footer>
      </form>}
    </ModalShell>
  </Portal>;
}

type Operation = 'connect' | 'disconnect';

export function QuickVpn({profile, state, detail, saved, available, first, onOpen, refresh}: {
  profile: VpnProfile; state?: VpnState; detail: string; saved: boolean; available: boolean;
  first: boolean; onOpen: (id: string) => void; refresh: () => Promise<unknown>;
}) {
  const [asking, ask] = useState(false);
  const [pending, setPending] = useState<Operation>();
  const operation = useRef<Operation | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const phase = state?.state ?? 'idle';
  const active = phase !== 'idle' && phase !== 'failed';
  const operationName = active ? 'disconnect' : 'connect';
  const status = pending === 'disconnect' && phase !== 'connected' ? 'stopping' : pending === 'connect' && !active ? 'starting' : phase;
  const needsInput = !active && needsPassword(profile, saved, state);
  const disabled = status === 'stopping' || pending === operationName || (!active && !available);
  const action = quickAction(status);
  const healthClock = useATrustClock([state]);
  const warning = profile.protocol === 'atrust' && status === 'connected' ? aTrustWarning(state?.atrustHealth, healthClock) : undefined;
  const caption = !available && !active ? 'VPN 组件不可用' :
    status === 'failed' && state?.error ? errorLabels[state.error] || state.error :
    warning ? warning + ' · 查看线路详情' :
    status === 'connected' || status === 'idle' ? detail : labels[status];

  useEffect(() => { if (active || !available) ask(false); }, [active, available]);

  // Never use the aggregate disconnect action here. Cancellation can run
  // while the same profile is still preparing, but repeated starts cannot.
  async function run(job: Operation, secret = '') {
    if (operation.current === job || operation.current === 'disconnect') return;
    operation.current = job;
    setPending(job);
    try {
      if (job === 'connect') await window.electronAPI.corporateVpn.connect(profile.id, secret);
      else await disconnectProfile(profile, state);
    } catch (error) {
      if (operation.current !== job) return;
      const message = (error instanceof Error ? error.message : String(error))
        .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
      if (job === 'connect' && !secret && message === '请输入密码') {
        ask(true);
      } else {
        toast.error(profile.name + ' · ' + (errorLabels[message] || message));
      }
    } finally {
      if (operation.current === job) {
        await refresh().catch(() => toast.error('无法刷新 VPN 状态，请查看接入详情'));
        if (operation.current === job) {
          operation.current = undefined;
          setPending(undefined);
        }
      }
    }
  }

  return <div className="bw-access-row" data-status={status} data-warning={!!warning}>
    <span className="bw-tool-tile">{first ? <Building2 size={19}/> : <Network size={19}/>}</span>
    <div>
      <div className="bw-access-name"><strong title={profile.name}>{profile.name}</strong>
        <span role="status" className="bw-access-dot" title={warning || labels[status]}>
          <span className="sr-only">{warning || labels[status]}</span>
        </span>
      </div>
      <small title={caption}>{caption}</small>
    </div>
    <button type="button" ref={trigger} className="bw-access-action" disabled={disabled}
      aria-label={action + ' ' + profile.name} aria-haspopup={needsInput || status === 'connected' ? 'dialog' : undefined}
      onClick={() => needsInput ? ask(true) : void run(operationName)}>
      {pending === 'connect' && !active ? <LoaderCircle size={14} className="animate-spin"/> : action}
    </button>
    <button type="button" className="bw-access-detail" aria-label={'查看' + profile.name + '详情'} title="查看详情"
      onClick={() => onOpen(profile.id)}><ChevronRight size={16}/></button>
    {asking && needsInput && available && <PasswordPrompt profile={profile}
      onClose={() => { ask(false); trigger.current?.focus({preventScroll:true}); }}
      onStart={secret => { ask(false); void run('connect', secret); }}/>}
  </div>;
}
