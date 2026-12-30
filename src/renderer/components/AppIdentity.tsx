import { linux, processKey } from '../platform';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppWindow, CircleHelp, ServerCog, ShieldCheck, Terminal } from 'lucide-react';
import type { ApplicationIdentity, ApplicationTraffic } from '../../types';
import { appName, nativeProcessName, processFile } from '../../utils/appNames';
import { applicationLabel, groupApplicationTraffic } from '../overview/applicationTraffic';

// Session-only. Keep paths, icons and titles out of traffic history and backups.
const cache = new Map<string, ApplicationIdentity>();
const pending = new Map<string, Promise<void>>();
export function knownApplication(name:string) {
  return cache.get(processKey(processFile(name))) ?? {label:name};
}

// The ranking dialog, dashboard and process picker can request the same
// icon while the first lookup is still running. Share that work even if
// the component which started it has already unmounted.
async function lookupApps(names:string[], identify:(names:string[]) => Promise<ApplicationIdentity[]>) {
  const missing = names.filter(name => !pending.has(name));
  if (missing.length) {
    const batch = identify(missing).then(results => {
      for (const item of results) {
        // A process may have exited since its last sample.
        const before = cache.get(item.process);
        if (item.iconPending && before?.icon && item.paths.join('\n') === before.paths.join('\n')) {
          // An interrupted refresh should never blank a previously loaded logo.
          cache.set(item.process, {...item, icon:before.icon, lightIcon:before.lightIcon});
        } else if (item.paths.length || item.icon || !before) cache.set(item.process, item);
        if (cache.size > 512) cache.delete(cache.keys().next().value!);
      }
    }).catch(() => {}).finally(() => { for (const name of missing) pending.delete(name); });
    for (const name of missing) pending.set(name, batch);
  }
  await Promise.all(new Set(names.map(name => pending.get(name))));
}

export function useAppDirectory(names: string[]) {
  const [revision, refresh] = useState(0);
  const key = JSON.stringify([...new Set(names.map(name => processKey(processFile(name)))
    .filter(name => linux ? nativeProcessName(name) : name.endsWith('.exe')))].slice(0,256).sort());
  useEffect(() => {
    const identify = window.electronAPI?.routing?.identifyApps;
    if (!identify || key === '[]') return;
    const files: string[] = JSON.parse(key);
    let cancelled = false;
    let retry: number | undefined;
    let attempts = 0;
    const read = async (all: boolean) => {
      const unresolved = (name:string) => {
        const row = cache.get(name);
        return !row || !!row.iconPending || (!row.paths.length && !row.icon);
      };
      const wanted = all ? files : files.filter(unresolved);
      if (!wanted.length || document.hidden) return;
      await lookupApps(wanted, identify);
      if (cancelled) return;
      refresh(v => v+1);
      if (all) attempts = 0;
      // An iconless service is resolved. Missing paths get one second
      // look, interrupted batches get a second retry with backoff.
      const limit = wanted.some(name => cache.get(name)?.iconPending) ? 2 : 1;
      if (retry === undefined && attempts < limit && wanted.some(unresolved)) {
        retry = window.setTimeout(() => {
          retry = undefined;
          void read(false);
        }, 4500 * ++attempts);
      }
    };
    const onResume = () => { if (!document.hidden) void read(false); };
    void read(false);
    const timer = window.setInterval(() => { void read(true); }, 60_000);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      cancelled = true; window.clearInterval(timer); window.clearTimeout(retry);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [key]);
  return useCallback((name: string) => {
    const process = processFile(name);
    const item = cache.get(processKey(process));
    const paths = item?.paths ?? [];
    const label = item?.label || appName(name);
    const detail = !process ? '内核未能确认来源进程' : [process,
      paths.length > 1 && '同名进程已合并', ...paths].filter(Boolean).join('\n');
    return { process, label, detail, paths, icon: item?.icon, lightIcon:item?.lightIcon, applicationId:item?.applicationId };
  }, [revision, key]);
}

const empty: ApplicationTraffic[] = [];

/** Shared presentation for live, historical and company-only traffic.
 * Keep the individual process identities for search and per-process checks. */
export function useTrafficApps(source: ApplicationTraffic[] = empty) {
  const lookup = useAppDirectory(source.map(app => app.name));
  return useMemo(() => {
    const { applications, members, resolve } = groupApplicationTraffic(source, lookup);
    const counts = new Map<string,number>();
    for (const app of applications) {
      const label = applicationLabel(lookup(app.name));
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const appInfo = (name:string) => {
      const key = resolve(name);
      const main = lookup(key);
      const entries = (members.get(key) || []).map(app => ({app, ...lookup(app.name)}));
      const label = applicationLabel(main);
      const short = main.process.replace(/\.exe$/i,'');
      const distinguish = (counts.get(label) || 0) > 1 && short.toLowerCase() !== label.toLowerCase();
      const source = main.icon ? main : entries.find(row => row.icon);
      return {
        ...main, entries, label: distinguish ? label + ' · ' + short : label,
        icon:source?.icon, lightIcon:source?.lightIcon,
        detail: entries.length > 1 ? entries.map(row=>row.detail).join('\n\n') : main.detail,
      };
    };
    return { applications, appInfo, resolve };
  }, [source, lookup]);
}

export function AppMark({ identity }: { identity: ReturnType<ReturnType<typeof useAppDirectory>> }) {
  const { process, icon, lightIcon, label } = identity;
  const [failed, setFailed] = useState<string>();
  const image = icon && icon !== failed ? icon : undefined;
  const light = lightIcon && lightIcon !== failed ? lightIcon : undefined;
  let hash = 0;
  for (const c of process) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return <span className="bw-appmark" data-icon={!!image}
    style={{'--hue': Math.abs(hash) % 360} as React.CSSProperties} aria-hidden="true">
    {image ? <>
      <img draggable={false} alt="" src={image} onError={()=>setFailed(image)}/>
      {light && <img draggable={false} alt="" src={light} onError={()=>setFailed(light)} className="bw-light-logo"/>}
    </> : !process ? <CircleHelp size={16}/>
      : /^(svchost|services|system)(\.exe)?$/i.test(process) ? <ServerCog size={17}/>
      : /^(bluewing-vpn-core|easyconnect|easyconnectagent|ecagent|atrustagent|atrustxtunnel)(\.exe)?$/i.test(process) ? <ShieldCheck size={17}/>
      : /^(conhost|cmd|powershell|pwsh|bash)(\.exe)?$/i.test(process) ? <Terminal size={17}/>
      : Array.from(label)[0]?.toUpperCase() || <AppWindow size={16}/>}
  </span>;
}
