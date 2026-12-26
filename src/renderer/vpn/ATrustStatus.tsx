import React, { useEffect, useState } from 'react';
import { Activity, RefreshCw, ShieldAlert } from 'lucide-react';
import type { VpnState } from '../../types/corporateVpn';
import { toast } from '../components/Toast';
import { aTrustExpiresAt, aTrustWarning } from './connection';

const clock = (value: number) => new Date(value).toLocaleTimeString('zh-CN', { hour12: false });

// Re-render once when the earliest sample expires, even if the core stops
// sending events. Profiles without a sample require no timer.
export function useATrustClock(states: (VpnState | undefined)[]): number {
  const [, redraw] = React.useReducer(n => n + 1, 0);
  const now = Date.now();
  let next = Infinity;
  for (const state of states) {
    const expires = aTrustExpiresAt(state?.atrustHealth);
    if (expires > now) next = Math.min(next, expires);
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(redraw, Math.max(0, Math.min(2_147_483_647, next - Date.now())));
    return () => window.clearTimeout(timer);
  }, [next]);
  return now;
}

export function ATrustStatus({ state, now }: { state: VpnState; now: number }) {
  const health = state.atrustHealth;
  const [pending, setPending] = useState(false);
  const warning = aTrustWarning(health, now);
  const waiting = now >= aTrustExpiresAt(health);
  const checking = pending || (!!health?.checking && !waiting);
  const reachable = health && health.groups - health.failedGroups;
  async function reprobe() {
    if (!state.profileId || checking) return;
    setPending(true);
    try {
      if (!await window.electronAPI.corporateVpn.reprobe(state.profileId, state.generation)) {
        toast.info('暂时无法复测，请稍后再试');
      }
    } catch {
      toast.error('未能启动线路复测，请稍后再试');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="vpn-line-status" data-warning={!!warning}>
      <div className="vpn-line-copy" role="status" aria-live="polite">
        <div className="vpn-line-title">
          {warning ? <ShieldAlert size={17} /> : <Activity size={17} />}
          <strong>{warning || '线路正常'}</strong>
          {health && !waiting && <span>{reachable} / {health.groups} 组可达</span>}
        </div>
        {health && !waiting ? (
          <p>{health.lastSuccessAt ? '最近成功 ' + clock(health.lastSuccessAt) : '尚未探测成功'}
            {checking ? ' · 正在复测' : health.nextProbeAt > 0 && ' · 下次复测 ' + clock(health.nextProbeAt)}</p>
        ) : <p>{health ? '探测结果已过期，可以手动复测。' : '暂未收到线路探测结果。'}</p>}
        {health?.sessionRetrying && <p className="vpn-warning-text">会话检查暂未成功，将自动重试。</p>}
      </div>
      {health && <button type="button" className="vpn-button compact" onClick={reprobe} disabled={checking}>
        <RefreshCw size={14} className={checking ? 'animate-spin motion-reduce:animate-none' : undefined} />
        {checking ? '复测中' : '立即复测'}
      </button>}
    </div>
  );
}
