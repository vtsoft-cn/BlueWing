// Shared with the renderer for prompting only. The main process authenticates the file.
export const PROFILE_TRANSFER_FORMAT = 'bluewing-profiles-v1';
export const WINDOWS_BACKUP_VERSION = 3;
export const PORTABLE_BACKUP_FORMAT = 'bluewing-encrypted-v1';
export const LOCAL_BACKUP_FORMAT = 'bluewing-local-v1';
export const MAX_BACKUP_FILE_BYTES = 46 * 1024 * 1024;

export function backupProtection(content: string): 'portable' | 'local' | 'other' {
  try {
    const format = JSON.parse(content)?.format;
    if (format === PORTABLE_BACKUP_FORMAT) return 'portable';
    if (format === LOCAL_BACKUP_FORMAT) return 'local';
  } catch {
    // Plain subscription links and mobile backups also use the import flow.
  }
  return 'other';
}

export function validBackupPassphrase(value: string): boolean {
  return value.length >= 12 && value.length <= 1024;
}
