import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Undo2 } from 'lucide-react';
import { ExitTrack } from './ExitTrack';
import type { AppSettings, ProxyNode } from '../../types';

type Exit = { id?: string; name: string };
type Change = { from: Exit; to: Exit; state: 'switching' | 'applied' | 'failed'; stale?:boolean };

export function useExitChange({ nodes, activeNodeId, settings, setActiveNodeId, setSettings, confirmReload }: {
  confirmReload: (kind: 'exit') => Promise<boolean>;
  nodes: ProxyNode[]; activeNodeId: string; settings: AppSettings;
  setActiveNodeId: (id: string) => void; setSettings: (settings: AppSettings) => void;
}) {
  const [change, update] = useState<Change>();
  // Retain only IDs in this window. Resolve against the live subscription
  // when the picker opens so removed nodes cannot be used again.
  const [recent, setRecent] = useState<string[]>([]);
  const busy = useRef(false);
  const current = nodes.find(n => n.id === activeNodeId) || nodes[0];
  const exit = (node?: ProxyNode): Exit => node ? { id: node.id, name: node.name } : { name: '本机直连' };
  const from = exit(settings.routingMode === 'direct' ? undefined : current);

  useEffect(() => {
    if (!change || change.state === 'switching') return;
    const timer = window.setTimeout(() => update(undefined), 9000);
    return () => clearTimeout(timer);
  }, [change]);

  const select = async (id?: string, comparison?:string) => {
    const api = window.electronAPI;
    if (!api || busy.current) return;
    const node = nodes.find(n => n.id === id);
    if (id !== undefined && !node) return;
    const to = exit(node);
    busy.current = true;
    update({ from, to, state: 'switching' });
    try {
      const request = (confirmed = false) => id === undefined ? api.nodes.selectDirect(confirmed) : api.nodes.setActiveId(id, confirmed, comparison);
      let ok = await request();
      if (ok === 'confirm') {
        if (!await confirmReload('exit')) { update(undefined); return; }
        ok = await request(true);
      }
      const [selected, saved] = await Promise.all([api.nodes.getActiveId(), api.settings.get()]);
      setActiveNodeId(selected);
      setSettings(saved);
      const applied = id === undefined ? saved.routingMode === 'direct'
        : saved.routingMode !== 'direct' && selected === id;
      if (ok === true && applied && from.id !== to.id) {
        setRecent(previous => [...new Set([to.id, from.id, ...previous].filter((value): value is string => !!value))].slice(0, 5));
      }
      update({ from, to, state: ok === true && applied ? 'applied' : 'failed', stale:ok==='stale' });
    } catch {
      update({ from, to, state: 'failed' });
    } finally {
      busy.current = false;
    }
  };
  const canUndo = change?.state === 'applied' && change.from.id !== change.to.id && change.to.id === from.id &&
    (change.from.id === undefined || nodes.some(n => n.id === change.from.id));
  return {
    recent,
    change: change?.state === 'applied' && change.to.id !== from.id ? undefined : change,
    selectNode: (id: string) => select(id),
    selectRecommendation: (id: string, comparison:string) => select(id,comparison),
    selectDirect: () => select(),
    undo: canUndo ? () => select(change.from.id) : undefined,
  };
}

export function ExitNotice({ change, undo, name, latency, choose, busy, expanded }: {
  change?: Change; undo?: () => void; name: string; latency?: number;
  choose: React.MouseEventHandler<HTMLButtonElement>; busy: boolean; expanded: boolean;
}) {
  const label = change?.state === 'switching' ? '正在切换' : change?.stale ? '实测已过期，请重新对比'
    : change?.state === 'failed' ? '切换失败，请查看日志' : '已切换';
  // The entire route remains the picker trigger during feedback. Undo is a
  // separate sibling, so it can neither start a drag nor reopen the picker.
  return <>
    <span className="sr-only" role="status" aria-atomic="true">
      {change && label + '，' + change.from.name + ' → ' + change.to.name}
    </span>
    <button type="button" className="bw-quick-outlet" onClick={choose} disabled={busy}
      aria-haspopup="dialog" aria-expanded={expanded} aria-keyshortcuts="Control+K"
      aria-label={'切换网络出口，当前为' + name}
      title={name + ' · 切换网络出口 (Ctrl+K)'}>
      {change ? <span className="bw-switch-line" data-state={change.state}>
        <strong>{label}</strong>
        <span title={change.from.name}>{change.from.name}</span>
        <ExitTrack state={change.state}/>
        <span title={change.to.name}>{change.to.name}</span>
      </span> : <>
        <span className="truncate">{name}</span>
        {latency !== undefined && latency > 0 &&
          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold px-1.5 py-0.5 rounded bg-emerald-500/10 flex-shrink-0 font-mono">
            {latency} ms
          </span>}
      </>}
      <ChevronDown size={13} aria-hidden="true"/>
    </button>
    {change && undo && <button type="button" disabled={busy} className="bw-link bw-outlet-undo"
      title={'切回' + change.from.name} onClick={undo}><Undo2 size={14}/>切回</button>}
  </>;
}
