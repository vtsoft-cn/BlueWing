import type { Snapshot, Command, TrafficBatch } from '../contract';
import type { VpnResources } from '../../types/corporateVpn';

const key = 'bluewing.session';
export function signedIn() { return !!sessionStorage.getItem(key); }
export function forget() { sessionStorage.removeItem(key); }

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

// Keep authentication scoped to this tab and exact origin, including its port.
// No password, session ID or imported credential ever goes in a URL.
async function request<T>(resource: string, data?: unknown): Promise<T> {
  const token = sessionStorage.getItem(key);
  let response: Response;
  try {
    response = await fetch('/api/' + resource, {
      method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined,
      headers: {
        ...(!!data && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      redirect: 'error', cache: 'no-store', mode: 'same-origin', signal: AbortSignal.timeout(45000),
    });
  } catch { throw new ApiError('无法连接到管理端，请检查服务器和网络。', 0); }
  const result = await response.json();
  if (!response.ok) throw new ApiError(result.error || '请求失败。', response.status);
  return result;
}

export async function login(password: string) {
  const result = await request<{token: string}>('login', { password });
  sessionStorage.setItem(key, result.token);
}
export const logout = () => request('logout', {});
export const refresh = (logs: boolean) => request<Snapshot>(logs ? 'logs' : 'state');
export const readTraffic = (since: number) => request<TrafficBatch>('traffic?since=' + since);
export const readResources = (id:string, generation:number) => request<VpnResources>('vpn/resources/' + id + '/' + generation);
export const execute = (command: Command, revision: string) => request<Snapshot>('command', {command, revision});
