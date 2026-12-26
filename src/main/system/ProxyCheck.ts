import type { ProxyCheck } from '../../types/networkCare';
import type { WinInetConnection } from './WinInetProxy';

// Only the port of another plain loopback proxy may reach the UI. PAC
// addresses, credentials, intranet servers and dial-up names stay private.
export function checkWinInet(connections: WinInetConnection[], expectedPort: number): ProxyCheck {
  const lan = connections.find(c => c.name === '');
  const expected = '127.0.0.1:' + expectedPort;
  if (!lan || !Number.isInteger(lan.flags)) return { condition: 'unknown', expectedPort };
  if (lan.flags & 12) return { condition: 'automatic', expectedPort };
  if (!(lan.flags & 2)) return { condition: 'disabled', expectedPort };
  if (lan.server !== expected) {
    const port = Number(/^(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/i.exec(lan.server)?.[1]);
    return { condition: 'other', expectedPort, ...(port > 0 && port <= 65535 ? { localPort: port } : {}) };
  }
  const partial = connections.some(c => !(c.flags & 2) || (c.flags & 12) || c.server !== expected);
  return { condition: partial ? 'partial' : 'ok', expectedPort };
}
