import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import type { InstalledAppInfo, ApplicationIdentity } from '../../types';
import { appName, nativeProcessName, processFile } from '../../utils/appNames';
import { promises as fs } from 'node:fs';
import { linux } from './Desktop';
import { extractWindowsIcons, packageLogos } from './WindowsAppIcons';

const keyOf = (name: string) => linux ? name : name.toLowerCase();

type ReadIcon = (file: string) => Promise<string>;
type Icon = Pick<ApplicationIdentity, 'icon' | 'lightIcon' | 'iconPending'>;
type ProcessInfo = { path?: string; description?: string; product?: string; publisher?: string; registered?: boolean };
type ProcessRow = InstalledAppInfo & { registered?: boolean; applicationId?: string };
const powershell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32','WindowsPowerShell','v1.0','powershell.exe');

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
# Limit expensive version resource reads in the large process picker. Icons
# and registered app paths remain available regardless of the number of rows.
$remaining = 64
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
    if ($wanted[$item.Name] -and $remaining -gt 0) {
      $remaining--
      try { $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($file) } catch {}
    }
    [PSCustomObject]@{ path = $file; description = $info.FileDescription; product = $info.ProductName; publisher = $info.CompanyName }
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
      $info = $null
      if ($remaining -gt 0) {
        $remaining--
        try { $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($file) } catch {}
      }
      [PSCustomObject]@{ path = $file; description = $info.FileDescription; product = $info.ProductName; publisher = $info.CompanyName; registered = $true }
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
    const child = execFile(powershell, ['-NoProfile','-NonInteractive','-Command',query],
      { encoding: 'utf8', windowsHide: true, timeout: 12000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return resolve([]);
        try {
          const rows: ProcessInfo[] = JSON.parse(stdout.trim());
          resolve(rows.flatMap(({ path, product, publisher, description, registered }) =>
            path && localFile.test(path) ? [{ exePath: path, registered, name: appName(path, description, product),
              applicationId: windowsAppId(path, product, publisher) }] : []));
        } catch { resolve([]); }
      });
    child.stdin?.on('error', () => {});
    child.stdin?.end(JSON.stringify(names));
  });
}

// The Store build of Codex uses ChatGPT.exe as its UI. Its tools run
// outside WindowsApps. The standalone ChatGPT package is a different app.
// A shared display name by itself is never evidence of common ownership.
export function windowsAppId(file: string, product?: string, publisher?: string) {
  const path = win32.normalize(file).toLowerCase();
  if (/\\windowsapps\\openai\.codex_[^\\]+\\app\\(?:resources\\)?(?:chatgpt|codex(?:-[\w-]+)?)\.exe$/.test(path) ||
      /\\openai\\codex\\bin\\(?:[^\\]+\\)?codex(?:-[\w-]+)?\.exe$/.test(path)) return 'openai.codex';
  if (/\\sangfor\\ssl\\(?:ecagent\\ecagent|easyconnect\\easyconnect)\.exe$/.test(path)) return 'sangfor.easyconnect';
  if (/\\sangfor\\atrust\\atrust(?:agent|tray|xtunnel)\\atrust(?:agent|tray|xtunnel)\.exe$/.test(path)) return 'sangfor.atrust';
  const name = product?.trim().toLowerCase();
  const company = publisher?.trim().toLowerCase();
  if (!company || !name || /^(?:microsoft(?:®)? windows|electron$|chromium$|application$|node\.js$)/.test(name)) return;
  return JSON.stringify([win32.dirname(path), company, name]);
}

// Helpers often have no icon. Resolve a known sibling in the same observed
// installation, without adding a fictitious running process to the details.
function companionFile(row: ApplicationIdentity, file:string) {
  if (row.applicationId === 'sangfor.easyconnect') return win32.resolve(file, '..', '..', 'EasyConnect', 'EasyConnect.exe');
  if (row.applicationId === 'sangfor.atrust') return win32.resolve(file, '..', '..', 'aTrustTray', 'aTrustTray.exe');
  if (/\\BlueWing Connect\\resources\\bin\\bluewing-vpn-core\.exe$/i.test(file)) {
    return win32.resolve(file, '..', '..', '..', 'BlueWing Connect.exe');
  }
  return '';
}

/** File names can have multiple installations. The core combines traffic
 * for equal basenames, so don't invent a single executable in that case. */
export function identify(name: string, running: ProcessRow[]): ApplicationIdentity {
  const matches = running.filter(row => keyOf(processFile(row.exePath)) === keyOf(name));
  const paths = [...new Set(matches.map(row => row.exePath))];
  const unique = new Set(matches.map(row => row.name));
  const result: ApplicationIdentity = { process: name, label: unique.size === 1 ? matches[0].name : appName(name), paths };
  const owner = matches[0]?.applicationId;
  if (owner && matches.every(item => item.applicationId === owner)) {
    result.applicationId = owner;
    if (owner === 'openai.codex' && keyOf(name) === 'chatgpt.exe') result.label = 'Codex';
  }
  return result;
}

export class ProcessScanner {
  static readonly PRESET_APPS: InstalledAppInfo[] = (linux ? [
    'chrome', 'chromium', 'firefox', 'code', 'git', 'telegram-desktop', 'curl', 'steam', 'discord',
  ] : [
    'chrome.exe','msedge.exe','firefox.exe','Telegram.exe','Discord.exe','steam.exe',
    'EpicGamesLauncher.exe','Spotify.exe','Code.exe','git.exe','GitHubDesktop.exe',
    'Obsidian.exe','Notion.exe','WeChat.exe','QQ.exe',
  ]).map(exePath => ({ exePath, name: appName(exePath) }));

  private static snapshot: ProcessRow[] = [];
  private static scanning?: Promise<ProcessRow[]>;
  private static inspected = new Set<string>();
  private static refreshAfter = 0;
  private static expires = 0;
  private static icons = new Map<string, { value: Promise<Icon | undefined>; expires: number }>();

  // A program can start between two samples. Allow a short, coalesced
  // refresh for newly requested executables, without reading version resources
  // for all other processes or re-querying missing names on each sample.
  private static running(names: string[], force = false) {
    if (this.scanning) return this.scanning;
    const now = Date.now();
    const fresh = now < this.expires;
    const wanted = new Set(fresh ? names.filter(name => !this.inspected.has(name)) : names);
    if (fresh && (now < this.refreshAfter || (!force && !wanted.size))) return Promise.resolve(this.snapshot);
    this.scanning = scan([...wanted]).then(rows => {
      this.scanning = undefined;
      this.refreshAfter = Date.now() + 3_500;
      if (!rows.length) {
        this.expires = this.refreshAfter;
        if (!fresh) this.snapshot = [];
        return this.snapshot;
      }
      if (fresh) {
        const previous = new Map(this.snapshot.map(row => [row.exePath, row]));
        const seen = new Set<string>();
        rows = rows.map(row => {
          const name = keyOf(processFile(row.exePath));
          seen.add(name);
          const prior = previous.get(row.exePath);
          return prior && !prior.registered && !wanted.has(name) ? prior : row;
        });
        for (const row of this.snapshot) {
          const name = keyOf(processFile(row.exePath));
          if (row.registered && !seen.has(name) && !wanted.has(name)) rows.push(row);
        }
      } else {
        this.inspected.clear();
        this.expires = Date.now() + 30_000;
      }
      for (const name of wanted) this.inspected.add(name);
      this.snapshot = rows;
      return rows;
    });
    return this.scanning;
  }

  static async getRunningProcesses(): Promise<InstalledAppInfo[]> {
    const active = (await this.running(this.PRESET_APPS.map(p=>keyOf(p.exePath)), true)).filter(row => !row.registered);
    const seen = new Set(active.map(item => keyOf(processFile(item.exePath))));
    return [...active, ...this.PRESET_APPS.filter(p => !seen.has(keyOf(p.exePath)))];
  }

  private static async loadIcons(files: string[], load: ReadIcon) {
    const found = new Map<string,Icon>();
    const placeholder = await load(win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe')).catch(() => '');
    for (let i = 0; i < files.length; i += 8) {
      await Promise.all(files.slice(i, i + 8).map(async file => {
        const logos = await packageLogos(file);
        if (logos) { found.set(file, logos); return; }
        const icon = await load(file).catch(() => '');
        if (icon && icon !== placeholder) found.set(file, {icon});
      }));
    }
    const missing = files.filter(file => !found.has(file));
    const {icons, interrupted} = await extractWindowsIcons(missing);
    for (const [file, icon] of icons) found.set(file, {icon});
    if (interrupted) {
      for (const file of missing) if (!found.has(file)) found.set(file, {iconPending:true});
    }
    return found;
  }

  private static async appIcons(candidates: string[], load: ReadIcon) {
    const files = [...new Set(candidates.filter(file => localFile.test(file)))];
    const now = Date.now();
    const missing = files.filter(file => (this.icons.get(file)?.expires ?? 0) <= now);
    if (missing.length) {
      const batch = this.loadIcons(missing, load);
      for (const file of missing) {
        const entry = {value:batch.then(found => found.get(file)), expires:Infinity};
        this.icons.set(file, entry);
        // Don't keep a transient Shell failure for the rest of the session.
        void entry.value.then(result => {
          entry.expires = Date.now() + (result?.icon ? 900_000 : result?.iconPending ? 3_000 : 45_000);
        });
      }
    }
    const icons = new Map<string,Icon | undefined>();
    const ready = files.map(async file => icons.set(file, await this.icons.get(file)!.value));
    while (this.icons.size > 512) this.icons.delete(this.icons.keys().next().value!);
    await Promise.all(ready);
    return icons;
  }

  static async describe(input: unknown, load: ReadIcon): Promise<ApplicationIdentity[]> {
    if (!Array.isArray(input) || input.length > 256) return [];
    const names = [...new Set(input.filter(validName).map(keyOf))];
    if (!names.length) return [];
    const running = await this.running(names);
    const active = running.filter(row => !row.registered);
    const results = names.map(name => identify(name, active));
    const files = results.map(row => {
      const registered = !row.paths.length && running.find(r => r.registered && keyOf(processFile(r.exePath)) === row.process);
      if (registered) row.label = registered.name;
      return registered ? registered.exePath : row.paths.length === 1 ? row.paths[0] : '';
    });
    const owner = results.some(row => row.applicationId === 'openai.codex') &&
      active.find(row => row.applicationId === 'openai.codex' && /\\app\\(?:chatgpt|codex)\.exe$/i.test(row.exePath));
    const companion = results.map((row,i) => owner && row.applicationId === owner.applicationId ? owner.exePath :
      files[i] && companionFile(row,files[i]));
    const icons = await this.appIcons([...files, ...companion], load);
    for (const [index, row] of results.entries()) {
      const own = icons.get(files[index]), related = icons.get(companion[index]);
      if (own?.icon || related?.icon) Object.assign(row, own?.icon ? own : related);
      else if (own?.iconPending || related?.iconPending) row.iconPending = true;
    }
    return results;
  }
}
