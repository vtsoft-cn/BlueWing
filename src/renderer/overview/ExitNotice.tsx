import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, CircleAlert, LoaderCircle, Undo2 } from 'lucide-react';
import type { AppSettings, ProxyNode } from '../../types';

type Exit = { id?: string; name: string };
type Change = { from: Exit; to: Exit; state: 'switching' | 'applied' | 'failed'; stale?:boolean };

export function useExitChange({ nodes, activeNodeId, settings, setActiveNodeId, setSettings, confirmReload }: {
  confirmReload: (kind: 'exit') => Promise<boolean>;
  nodes: ProxyNode[]; activeNodeId: string; settings: AppSettings;
  setActiveNodeId: (id: string) => void; setSettings: (settings: AppSettings) => void;
}) {
  const [change, update] = useState<Change>();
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
      update({ from, to, state: ok === true && applied ? 'applied' : 'failed', stale:ok==='stale' });
    } catch {
      update({ from, to, state: 'failed' });
    } finally {
      busy.current = false;
    }
  };
  const canUndo = change && change.from.id !== change.to.id && change.to.id === from.id &&
    (change.from.id === undefined || nodes.some(n => n.id === change.from.id));
  return {
    change: change?.state === 'applied' && change.to.id !== from.id ? undefined : change,
    selectNode: (id: string) => select(id),
    selectRecommendation: (id: string, comparison:string) => select(id,comparison),
    selectDirect: () => select(),
    undo: canUndo ? () => select(change.from.id) : undefined,
  };
}

export function ExitNotice({ change, undo }: {change: Change; undo?: () => void}) {
  const busy = change.state === 'switching';
  const failed = change.state === 'failed';
  return <div className="bw-switch-line" role="status" data-state={change.state}>
    {busy ? <LoaderCircle className="animate-spin" size={17}/> : failed ? <CircleAlert size={17}/> : <CheckCircle2 size={17}/>}
    <strong>{busy ? '正在应用出口' : change.stale ? '实测已过期，请重新对比' : failed ? '应用失败，请查看日志' : '已选择出口'}</strong>
    <span title={change.from.name}>{change.from.name}</span>
    <i><ArrowRight size={16}/></i>
    <span title={change.to.name}>{change.to.name}</span>
    {!busy && undo && <button type="button" className="bw-link" onClick={undo}><Undo2 size={15}/>切回</button>}
  </div>;
}
