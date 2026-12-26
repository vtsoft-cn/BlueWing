import { spawn } from 'child_process';
import { isIP } from 'net';
import { LogManager } from '../../log/LogManager';

/** PS 单引号字符串转义:单引号翻倍 */
export function psEscape(s: string): string {
  return String(s ?? '').replace(/'/g, "''");
}

/** PS JSON 输出归一化:空输出/单对象/数组 → 统一为数组 */
export function parseJsonList(out: string): any[] {
  const trimmed = (out || '').trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed;
    return [parsed];
  } catch {
    return [];
  }
}

export class WindowsNetQuery {
  /** 执行 PS 脚本并收集原始输出;异常/超时以空串结算 */
  private static runPowerShell(script: string, timeoutMs: number): Promise<string> {
    return new Promise((resolve) => {
      try {
        const proc = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { windowsHide: true }
        );
        let out = '';
        const timer = setTimeout(() => {
          try {
            proc.kill();
          } catch {}
          resolve('');
        }, timeoutMs);
        proc.stdout?.setEncoding('utf8').on('data', (d) => (out += d));
        // PS 版本告警等可能走 stderr,不视为失败
        proc.on('close', () => {
          clearTimeout(timer);
          resolve(out);
        });
        proc.on('error', () => {
          clearTimeout(timer);
          resolve('');
        });
      } catch (e: any) {
        LogManager.getInstance().addLog('warn', `网络状态查询异常: ${e?.message || e}`, 'system');
        resolve('');
      }
    });
  }

  private static async runPowerShellJson(script: string, timeoutMs: number): Promise<any[]> {
    const out = await WindowsNetQuery.runPowerShell(script, timeoutMs);
    return parseJsonList(out);
  }

  /** Read the route Windows would use right now for a destination address. */
  public static async bestRoute(address: string): Promise<{ adapter: string; prefix: string } | undefined> {
    if (process.platform !== 'win32' || !isIP(address) || !/^[\da-f:.]+$/i.test(address)) return;
    const script =
      `[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); ` +
      `$r=Find-NetRoute -RemoteIPAddress '${psEscape(address)}' -ErrorAction SilentlyContinue | ` +
      `Where-Object DestinationPrefix | Select-Object -First 1; ` +
      `if ($r) { $a=Get-NetAdapter -IncludeHidden | Where-Object ifIndex -eq $r.InterfaceIndex | Select-Object -First 1; ` +
      `@{alias=$r.InterfaceAlias;description=$a.InterfaceDescription;prefix=$r.DestinationPrefix} | ConvertTo-Json -Compress }`;
    const [route] = await WindowsNetQuery.runPowerShellJson(script, 20_000);
    if (typeof route?.prefix !== 'string' || typeof route?.alias !== 'string') return;
    const adapter = typeof route.description === 'string' && route.description
      ? `${route.alias}（${route.description}）`
      : route.alias;
    return { adapter, prefix: route.prefix };
  }
}
