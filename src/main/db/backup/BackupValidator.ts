import { PROFILE_TRANSFER_FORMAT, WINDOWS_BACKUP_VERSION } from '../../../utils/backupFormat';

export type BackupFormatType = 'bluewing_windows' | 'bluewing_profiles' | 'singbox_config' | 'unknown';

export interface FormatDetectionResult {
  format: BackupFormatType;
  rawJson?: any;
}

export class BackupValidator {
  public static detectFormat(content: string | Buffer): FormatDetectionResult {
    const text = (typeof content === 'string' ? content : content.toString('utf8')).trim();
    if (!text.startsWith('{')) return { format: 'unknown' };
    let data;
    try { data = JSON.parse(text); } catch { return { format: 'unknown' }; }
    if (data.format === PROFILE_TRANSFER_FORMAT)
      return { format: 'bluewing_profiles', rawJson: data };
    if (data.schema_version === WINDOWS_BACKUP_VERSION)
      return { format: 'bluewing_windows', rawJson: data };
    if (Array.isArray(data.outbounds) && !('schema_version' in data))
      return { format: 'singbox_config', rawJson: data };
    return { format: 'unknown', rawJson: data };
  }
}
