import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { win32 } from 'node:path';

const powershell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Store applications may embed an old, low-contrast image in the EXE.
// Prefer the pair Windows supplies for dark and light taskbar backgrounds.
// Only check the package's standard logo directory, never an arbitrary path
// from a manifest or renderer.
export async function packageLogos(file: string) {
  const match = /^([a-z]:\\Program Files\\WindowsApps\\[^\\]+)\\/i.exec(file);
  if (!match) return;
  const dir = win32.join(match[1], 'Assets');
  try {
    const files = await fs.readdir(dir);
    const get = async (light:boolean) => {
      const file = [64,48,44,40,36,32].map(size => 'square44x44logo.targetsize-' + size +
        '_altform-' + (light ? 'light' : '') + 'unplated.png').find(name => files.some(f => f.toLowerCase() === name));
      if (!file) return;
      const path = win32.join(dir, file);
      const stat = await fs.lstat(path);
      if (!stat.isFile() || stat.size > 32768) return;
      const data = await fs.readFile(path);
      if (data.length < 24 || !data.toString('base64',0,8).startsWith('iVBORw0KGgo') ||
          data.readUInt32BE(16) > 128 || data.readUInt32BE(20) > 128) return;
      return 'data:image/png;base64,' + data.toString('base64');
    };
    const [icon,lightIcon] = await Promise.all([get(false),get(true)]);
    if (icon && lightIcon) return {icon, lightIcon:icon === lightIcon ? undefined : lightIcon};
  } catch { /* Package update or non-standard layout. Use executable resources. */ }
}

// The Shell can return its generic executable icon for fully readable EXEs.
// Read the actual file resources in a single background process. Compare
// against the system's own iconless executable at the current DPI.
const query = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing
function Read-ProgramIcon([string]$file) {
  $icon = $bitmap = $stream = $null
  try {
    $icon = [Drawing.Icon]::ExtractAssociatedIcon($file)
    if (!$icon) { return }
    $bitmap = $icon.ToBitmap()
    $stream = [IO.MemoryStream]::new()
    $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
    if ($stream.Length -le 16384) { [Convert]::ToBase64String($stream.ToArray()) }
  } catch {} finally {
    if ($stream) { $stream.Dispose() }
    if ($bitmap) { $bitmap.Dispose() }
    if ($icon) { $icon.Dispose() }
  }
}
$fixed = @([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' } | ForEach-Object { $_.Name })
$blank = Read-ProgramIcon ([IO.Path]::Combine([Environment]::SystemDirectory, 'where.exe'))
# Windows PowerShell 5.1 returns the JSON array as a single pipeline item.
$files = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
$files = @($files)
for ($i = 0; $i -lt $files.Count; $i++) {
  $file = $files[$i]
  if ($fixed -notcontains [IO.Path]::GetPathRoot($file)) { continue }
  $data = Read-ProgramIcon $file
  if ($data -and $data -cne $blank) { [Console]::WriteLine(('{0}:{1}' -f $i,$data)) }
}
`;

/** Only called for local executable paths observed by ProcessScanner. No
 * renderer paths, command interpolation or process per row. Partial replies
 * remain usable when a process exits or another file is inaccessible. */
export function extractWindowsIcons(files: string[]) {
  const icons = new Map<string, string>();
  if (process.platform !== 'win32' || !files.length) return Promise.resolve({icons, interrupted:false});
  return new Promise<{icons:Map<string,string>; interrupted:boolean}>(resolve => {
    const child = execFile(powershell, ['-NoProfile','-NonInteractive','-Command',query],
      {encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 6 * 1024 * 1024},
      (error, output) => {
        for (const line of output.split(/\r?\n/)) {
          const match = /^(\d+):(iVBORw0KGgo[A-Za-z0-9+/=]+)$/.exec(line);
          if (match && files[+match[1]]) icons.set(files[+match[1]], 'data:image/png;base64,' + match[2]);
        }
        // Keep every completed row, even if the helper timed out halfway.
        resolve({icons, interrupted:!!error});
      });
    child.stdin?.on('error', () => {});
    child.stdin?.end(JSON.stringify(files));
  });
}
