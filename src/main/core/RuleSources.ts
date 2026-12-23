import fs from 'fs';
import path from 'path';

// Keep existing tag names in user profiles. Only the v2fly CN list changes origin and cache.
export const STATIC_RULES = ['geosite-cn', 'geoip-cn', 'geosite-category-ads-all', 'geoip-private'];
const mirrors = ['fastly.jsdelivr.net', 'gcore.jsdelivr.net', 'testingcf.jsdelivr.net'];

export function ruleUrls(tag: string): string[] {
  if (tag === 'geosite-cn') {
    const file = 'bin/rules/geosite-cn.srs';
    return [
      'https://raw.githubusercontent.com/vtsoft-cn/BlueWing/main/' + file,
      ...mirrors.map(host => 'https://' + host + '/gh/vtsoft-cn/BlueWing@main/' + file),
    ];
  }
  const file = tag.replace(/^(geosite|geoip)-/, '$1/') + '.srs';
  return mirrors.map(host => 'https://' + host + '/gh/MetaCubeX/meta-rules-dat@sing/geo/' + file);
}

export function cachedRuleFile(dataDir: string, tag: string): string {
  return path.join(dataDir, 'rules', tag === 'geosite-cn' ? 'v2fly' : '', tag + '.srs');
}

export function localRuleFile(tag: string, dataDir = process.env.BLUEWING_DATA_DIR): string | undefined {
  const file = tag + '.srs';
  const candidates = [
    dataDir && cachedRuleFile(dataDir, tag),
    process.resourcesPath && path.join(process.resourcesPath, 'bin', 'rules', file),
    path.join(path.dirname(process.execPath), 'resources', 'bin', 'rules', file),
    path.join(process.cwd(), 'bin', 'rules', file),
    path.join(__dirname, '../../bin/rules', file),
  ];
  return candidates.find(p => p && fs.existsSync(p));
}
