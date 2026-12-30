import type { ApplicationTraffic, OutletTraffic } from '../../types';
import { processFile } from '../../utils/appNames';
import { processKey } from '../platform';

type Owner = { applicationId?: string; label: string };
const fileKey = (name: string) => processKey(processFile(name));

// Merge display counters only. Diagnostics, routing and history retain the
// original executable names. Never mutate a sample while the user replays it.
function combine(members: ApplicationTraffic[]): ApplicationTraffic {
  if (members.length === 1) return members[0];
  const combined: ApplicationTraffic = { name:members[0].name, recentDownload:0, recentUpload:0,
    downloadSpeed:0, uploadSpeed:0, totalDownload:0, totalUpload:0 };
  const outlets = new Map<string, OutletTraffic>();
  for (const app of members) {
    combined.downloadSpeed += app.downloadSpeed;
    combined.uploadSpeed += app.uploadSpeed;
    combined.totalDownload += app.totalDownload;
    combined.totalUpload += app.totalUpload;
    combined.recentDownload += app.recentDownload;
    combined.recentUpload += app.recentUpload;
    for (const path of app.paths ?? []) {
      const current = outlets.get(path.tag);
      if (!current) { outlets.set(path.tag, {...path}); continue; }
      current.downloadSpeed += path.downloadSpeed;
      current.uploadSpeed += path.uploadSpeed;
      current.totalDownload += path.totalDownload;
      current.totalUpload += path.totalUpload;
      current.active += path.active;
      current.matched ||= path.matched;
      current.final ||= path.final;
    }
  }
  if (outlets.size) combined.paths = [...outlets.values()];
  return combined;
}

export function applicationLabel(info: Owner) {
  switch (info.applicationId) {
    case 'openai.codex': return 'Codex';
    case 'sangfor.easyconnect': return 'EasyConnect';
    case 'sangfor.atrust': return 'aTrust';
    default: return info.label;
  }
}

export function groupApplicationTraffic(source: ApplicationTraffic[], lookup: (name:string) => Owner) {
  const buckets = new Map<string, ApplicationTraffic[]>();
  const groupKey = (name:string) => {
    const info = lookup(name);
    // Shared suite directories can contain several independent products.
    return !info.applicationId ? 'file:' + fileKey(name)
      : JSON.stringify([info.applicationId, applicationLabel(info).trim().toLowerCase()]);
  };
  for (const app of source) {
    const key = groupKey(app.name);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(app);
    else buckets.set(key, [app]);
  }
  const aliases = new Map<string,string>();
  const members = new Map<string,ApplicationTraffic[]>();
  const applications = Array.from(buckets.values(), group => {
    // Stable primary process independent of update order and current speed.
    if (group.length > 1) {
      const label = applicationLabel(lookup(group[0].name)).toLowerCase();
      const rank = (name:string) => Number(fileKey(name).replace(/\.exe$/i,'').toLowerCase() !== label);
      group.sort((a,b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    }
    const app = combine(group);
    members.set(app.name, group);
    for (const member of group) aliases.set(fileKey(member.name), app.name);
    return app;
  });
  // The previously selected process may have exited or no longer have
  // company traffic while a sibling still does. Keep that application open.
  const resolve = (name:string) => aliases.get(fileKey(name)) ?? buckets.get(groupKey(name))?.[0].name ?? name;
  return {applications, members, resolve};
}
