import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, Eye, EyeOff } from 'lucide-react';
import type { VpnProfile, VpnState } from '../../types/corporateVpn';
import { vpnLoginEntry } from '../../utils/vpnLogin';
import { vpnGatewayAddress } from '../../utils/vpnGateway';
import { useATrustClock } from '../vpn/ATrustStatus';
import { aTrustWarning, failureText, labels, needsPassword, quickAction, vpnErrorText } from '../vpn/connection';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import { VpnSignal } from '../vpn/VpnSignal';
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
        <p>{profile.username} · {vpnGatewayAddress(profile.gateway)}</p>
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

export function QuickVpn({profile, state, detail, saved, available, first, onOpen}: {
  profile: VpnProfile; state?: VpnState; detail: string; saved: boolean; available: boolean;
  first: boolean; onOpen: (id: string) => void;
}) {
  const [asking, ask] = useState(false);
  const { transition, connect, disconnect } = useVpnSnapshot();
  const trigger = useRef<HTMLButtonElement>(null);
  const phase = state?.state ?? 'idle';
  const active = phase !== 'idle' && phase !== 'failed';
  const operationName = active ? 'disconnect' : 'connect';
  const pending = transition(profile.id);
  const status = pending ?? phase;
  const methods = profile.authChoices || [];
  const chooseLogin = !active && !pending && profile.protocol === 'atrust' && methods.length > 0 &&
    !vpnLoginEntry(methods,profile)?.supported;
  const needsInput = !chooseLogin && !active && needsPassword(profile, saved, state);
  const disabled = status === 'stopping' || !!pending || (!active && !available);
  const action = chooseLogin ? '选入口' : pending === 'starting' ? '连接中' : quickAction(status);
  const healthClock = useATrustClock([state]);
  const warning = profile.protocol === 'atrust' && status === 'connected' ? aTrustWarning(state?.atrustHealth, healthClock) : undefined;
  const caption = !available && !active ? 'VPN 组件不可用' :
    (status === 'failed' || status === 'reconnect_wait') && failureText(state) ? failureText(state) :
    warning ? warning + ' · 查看线路详情' :
    status === 'connected' || status === 'idle' ? detail : labels[status];

  useEffect(() => { if (active || !available || chooseLogin) ask(false); }, [active, available, chooseLogin]);

  // Never use the aggregate disconnect action here. Cancellation can run
  // while the same profile is still preparing, but repeated starts cannot.
  async function run(job: Operation, secret = '') {
    try {
      if (job === 'connect') await connect(profile.id, secret);
      else await disconnect(profile);
    } catch (error) {
      const message = vpnErrorText(error);
      if (job === 'connect' && !secret && message === '请输入密码') {
        ask(true);
      } else {
        toast.error(message);
      }
    }
  }

  return <div className="bw-access-row" data-status={status} data-warning={!!warning}>
    <span className="bw-tool-tile"><VpnSignal state={status} office={first}/></span>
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
      title={chooseLogin ? '选择登录方式' : undefined}
      onClick={() => chooseLogin ? onOpen(profile.id) : needsInput ? ask(true) : void run(operationName)}>
      {action}
    </button>
    <button type="button" className="bw-access-detail" aria-label={'查看' + profile.name + '详情'} title="查看详情"
      onClick={() => onOpen(profile.id)}><ChevronRight size={16}/></button>
    {asking && needsInput && available && <PasswordPrompt profile={profile}
      onClose={() => { ask(false); trigger.current?.focus({preventScroll:true}); }}
      onStart={secret => { ask(false); void run('connect', secret); }}/>}
  </div>;
}
