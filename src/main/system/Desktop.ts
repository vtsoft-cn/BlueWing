import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { AppSettings } from '../../types';

export const linux = process.platform === 'linux';
export const vpnExecutable = linux ? 'bluewing-vpn-core' : 'bluewing-vpn-core.exe';

// Installed builds must never execute a binary from the launch directory.
export function linuxResource(...parts: string[]): string {
  const root = process.resourcesPath && !process.defaultApp ? process.resourcesPath : process.cwd();
  return path.join(root, ...parts);
}

export function gnomeHelper(): string {
  return process.resourcesPath && !process.defaultApp
    ? linuxResource('bin', 'gnome-proxy.py')
    : linuxResource('scripts', 'linux', 'gnome-proxy.py');
}

let detected: boolean | undefined;
export function systemProxyAvailable(): boolean {
  if (!linux) return process.platform === 'win32';
  if (detected !== undefined) return detected;
  const desktop = process.env.XDG_CURRENT_DESKTOP ?? '';
  if (!/(^|:)(GNOME|ubuntu|Unity)(:|$)/i.test(desktop) || !process.env.DBUS_SESSION_BUS_ADDRESS ||
      !fs.existsSync(gnomeHelper())) return detected = false;
  const probe = spawnSync('/usr/bin/python3', ['-I', gnomeHelper(), '--probe'], { stdio: 'ignore', timeout: 3500 });
  return detected = probe.status === 0;
}

// Apply at every persistence boundary, including settings restored from backup.
export function desktopSettings(settings: AppSettings): AppSettings {
  if (!linux) return settings;
  return {
    ...settings,
    tunEnabled: false,
    systemProxyEnabled: settings.systemProxyEnabled && systemProxyAvailable(),
    startOnBoot: false,
    startMinimized: false,
    closeToTray: false,
  };
}
