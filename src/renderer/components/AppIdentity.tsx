import { linux, processKey } from '../platform';
import { nativeProcessName } from '../../utils/appNames';
import React, { useEffect, useState } from 'react';
import { AppWindow, CircleHelp } from 'lucide-react';
import type { ApplicationIdentity } from '../../types';
import { appName, processFile } from '../../utils/appNames';

// Session-only. Keep paths, icons and titles out of traffic history and backups.
const cache = new Map<string, ApplicationIdentity>();
export function useAppDirectory(names: string[]) {
  const [, refresh] = useState(0);
  const key = JSON.stringify([...new Set(names.map(name => processKey(processFile(name)))
    .filter(name => linux ? nativeProcessName(name) : name.endsWith('.exe')))].slice(0,256).sort());
  useEffect(() => {
    const identify = window.electronAPI?.routing?.identifyApps;
    if (!identify || key === '[]') return;
    const files: string[] = JSON.parse(key);
    let cancelled = false;
    let retry: number | undefined;
    const read = async (all: boolean) => {
      const wanted = all ? files : files.filter(name => !cache.has(name));
      if (!wanted.length || document.hidden) return;
      const results = await identify(wanted).catch(() => []);
      for (const item of results) {
        // Closed processes can disappear between the sample and the lookup.
        // Retain their most recent details for the history view.
        if (item.paths.length || item.icon || !cache.has(item.process)) cache.set(item.process, item);
        if (cache.size > 512) cache.delete(cache.keys().next().value!);
      }
      if (!cancelled && results.length) refresh(v => v+1);
      if (!cancelled && !all && !results.some(item => item.paths.length || item.icon)) {
        retry = window.setTimeout(() => void read(true), 4500);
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
  return (name: string) => {
    const process = processFile(name);
    const item = cache.get(processKey(process));
    const paths = item?.paths ?? [];
    const label = item?.label || appName(name);
    const detail = !process ? '内核未能确认来源进程' : [process,
      paths.length > 1 && '同名进程已合并', ...paths].filter(Boolean).join('\n');
    return { process, label, detail, paths, icon: item?.icon };
  };
}

export function AppMark({ identity }: { identity: ReturnType<ReturnType<typeof useAppDirectory>> }) {
  const { process, icon, label } = identity;
  let hash = 0;
  for (const c of process) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return <span className="bw-appmark" data-icon={!!icon}
    style={{'--hue': Math.abs(hash) % 360} as React.CSSProperties} aria-hidden="true">
    {icon ? <img draggable={false} alt="" src={icon}/> : !process ? <CircleHelp size={16}/>
      : Array.from(label)[0]?.toUpperCase() || <AppWindow size={16}/>}
  </span>;
}
