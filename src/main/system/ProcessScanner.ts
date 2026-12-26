import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import type { InstalledAppInfo, ApplicationIdentity } from '../../types';
import { appName, nativeProcessName, processFile } from '../../utils/appNames';
import { promises as fs } from 'node:fs';
import { linux } from './Desktop';

const keyOf = (name: string) => linux ? name : name.toLowerCase();

type ReadIcon = (file: string) => Promise<string>;
type ProcessInfo = { path?: string; description?: string; product?: string; registered?: boolean };
type ProcessRow = InstalledAppInfo & { registered?: boolean };

const localFile = /^[a-z]:\\[^:*?"<>|\u0000-\u001F]+\.exe$/i;
const validName = (name: unknown): name is string => typeof name === 'string'
  && (linux ? nativeProcessName(name) : name.length <= 255 && /^[^\\/:*?"<>|\u0000-\u001F]+\.exe$/i.test(name));

// Never take a file path from the renderer for Shell icon extraction. Only
// inspect paths observed locally, excluding mapped drives and UNC names.
const query = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$fixed = @([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' } | ForEach-Object { $_.Name })
$wanted = @{}
foreach ($name in (ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()))) { $wanted[$name] = $true }
$seen = @{}
$found = @{}
$items = Get-CimInstance -ClassName Win32_Process -Property Name,ExecutablePath
if (!$items) {
  $items = [Diagnostics.Process]::GetProcesses() | ForEach-Object {
    try { [PSCustomObject]@{ Name = $_.ProcessName + '.exe'; ExecutablePath = $_.MainModule.FileName } }
    finally { $_.Dispose() }
  }
}
$rows = foreach ($item in $items) {
  try {
    $file = $item.ExecutablePath
    if (!$file -or $seen[$file] -or $fixed -notcontains [IO.Path]::GetPathRoot($file)) { continue }
    $seen[$file] = $true
    $info = $null
    $found[$item.Name] = $true
    if ($wanted[$item.Name]) {
      try { $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($file) } catch {}
    }
    [PSCustomObject]@{ path = $file; description = $info.FileDescription; product = $info.ProductName }
  } catch {}
}
# The app may have exited before its first traffic sample. A registered
# executable can supply an icon, but is not evidence of a running path.
$registered = foreach ($name in $wanted.Keys) {
  if ($found[$name]) { continue }
  foreach ($hive in @('HKEY_CURRENT_USER', 'HKEY_LOCAL_MACHINE')) {
    try {
      $key = $hive + '\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\' + $name
      $file = ([Microsoft.Win32.Registry]::GetValue($key, '', '')).Trim('"')
      if (!$file -or $fixed -notcontains [IO.Path]::GetPathRoot($file) -or [IO.Path]::GetFileName($file) -ine $name -or ![IO.File]::Exists($file)) { continue }
      $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($file)
      [PSCustomObject]@{ path = $file; description = $info.FileDescription; product = $info.ProductName; registered = $true }
      break
    } catch {}
  }
}
ConvertTo-Json -Compress -InputObject (@($rows) + @($registered))
`;

async function scanLinux(): Promise<ProcessRow[]> {
  const rows = new Map<string, ProcessRow>();
  const pids = (await fs.readdir('/proc')).filter(n => /^\d+$/.test(n)).slice(0, 2048);
  for (let index = 0; index < pids.length; index += 24) {
    await Promise.all(pids.slice(index, index + 24).map(async pid => {
      try {
        const proc = '/proc/' + pid + '/exe';
        if ((await fs.lstat(proc)).uid !== process.getuid?.()) return;
        const exePath = await fs.readlink(proc);
        if (exePath.startsWith('/') && !exePath.endsWith(' (deleted)') && nativeProcessName(processFile(exePath))) {
          rows.set(exePath, { exePath, name: appName(exePath) });
        }
      } catch { /* A process may have exited or restricted /proc. */ }
    }));
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function scan(names: string[]) {
  if (linux) return scanLinux().catch(() => []);
  return new Promise<ProcessRow[]>(resolve => {
    if (process.platform !== 'win32') return resolve([]);
    const ps = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32','WindowsPowerShell','v1.0','powershell.exe');
    const child = execFile(ps, ['-NoProfile','-NonInteractive','-Command',query],
      { encoding: 'utf8', windowsHide: true, timeout: 12000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return resolve([]);
        try {
          const rows: ProcessInfo[] = JSON.parse(stdout.trim());
          resolve(rows.flatMap(({ path, product, description, registered }) =>
            path && localFile.test(path) ? [{ exePath: path, registered, name: appName(path, description, product) }] : []));
        } catch { resolve([]); }
      });
    child.stdin?.on('error', () => {});
    child.stdin?.end(JSON.stringify(names));
  });
}

/** File names can have multiple installations. The core combines traffic
 * for equal basenames, so don't invent a single executable in that case. */
export function identify(name: string, running: InstalledAppInfo[]): ApplicationIdentity {
  const matches = running.filter(row => keyOf(processFile(row.exePath)) === keyOf(name));
  const paths = [...new Set(matches.map(row => row.exePath))];
  const unique = new Set(matches.map(row => row.name));
  return { process: name, label: unique.size === 1 ? matches[0].name : appName(name), paths };
}

export class ProcessScanner {
  static readonly PRESET_APPS: InstalledAppInfo[] = (linux ? [
    'chrome', 'chromium', 'firefox', 'code', 'git', 'telegram-desktop', 'curl', 'steam', 'discord',
  ] : [
    'chrome.exe','msedge.exe','firefox.exe','Telegram.exe','Discord.exe','steam.exe',
    'EpicGamesLauncher.exe','Spotify.exe','Code.exe','git.exe','GitHubDesktop.exe',
    'Obsidian.exe','Notion.exe','WeChat.exe','QQ.exe',
  ]).map(exePath => ({ exePath, name: appName(exePath) }));

  private static snapshot?: Promise<ProcessRow[]>;
  private static expires = 0;
  private static scanning = false;
  private static icons = new Map<string, Promise<string>>();
  private static running(names: string[] = [], force = false) {
    if (!this.snapshot || !this.scanning && (force || Date.now() >= this.expires)) {
      this.scanning = true;
      this.snapshot = scan(names).then(rows => {
        this.scanning = false;
        this.expires = Date.now() + (rows.length ? 30_000 : 3000);
        return rows;
      });
    }
    return this.snapshot;
  }

  static async getRunningProcesses(): Promise<InstalledAppInfo[]> {
    const active = (await this.running(this.PRESET_APPS.map(p=>p.exePath))).filter(row => !row.registered);
    const seen = new Set(active.map(item => keyOf(processFile(item.exePath))));
    return [...active, ...this.PRESET_APPS.filter(p => !seen.has(keyOf(p.exePath)))];
  }

  private static icon(path: string, load: ReadIcon) {
    if (!localFile.test(path)) return Promise.resolve('');
    const cached = this.icons.get(path);
    if (cached) return cached;
    if (this.icons.size >= 256) this.icons.delete(this.icons.keys().next().value!);
    const task = load(path).catch(() => '');
    this.icons.set(path, task);
    return task;
  }

  static async describe(input: unknown, load: ReadIcon): Promise<ApplicationIdentity[]> {
    if (!Array.isArray(input) || input.length > 256) return [];
    const names = [...new Set(input.filter(validName).map(keyOf))];
    if (!names.length) return [];
    const running = await this.running(names);
    const active = running.filter(row => !row.registered);
    const results = names.map(name => identify(name, active));
    for (let start = 0; start < results.length; start += 8) {
      await Promise.all(results.slice(start, start + 8).map(async row => {
        const registered = !row.paths.length && running.find(r => r.registered && keyOf(processFile(r.exePath)) === row.process);
        if (registered) row.label = registered.name;
        const file = registered ? registered.exePath : row.paths.length === 1 ? row.paths[0] : undefined;
        if (file) row.icon = (await this.icon(file, load)) || undefined;
      }));
    }
    return results;
  }
}
