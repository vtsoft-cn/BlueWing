import { useEffect, useLayoutEffect, useRef, useState, type MouseEventHandler } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AppSettings, ProxyNode, SubscriptionView } from '../../types';
import { canPairUdp, supportsTcpPrimary } from '../../utils/routingPools';
import { TransportOverview, useRouteHealth } from '../pages/ProtocolRouting';
import { OutletPicker } from './OutletPicker';
import { hasVisibleDialog } from '../hooks/visibleDialog';

// The title bar, home card and picker refer to the same logical selection,
// even while its UDP backup is carrying new connections.
export function useOutletStatus(nodes: ProxyNode[], current: ProxyNode | undefined, settings: AppSettings, running: boolean) {
  const selected = settings.routingMode === 'direct' ? undefined : current;
  const backup = selected?.protocolFallbackId && settings.clashApiEnabled !== false
    ? nodes.find(n => n.id === selected.protocolFallbackId && canPairUdp(selected, n)) : undefined;
  const health = useRouteHealth(!!backup && running);
  const udp = !!backup && running && health.some(h => h.ruleId === '@node-' + selected?.id && h.path === 'backup');
  return { selected, backup, udp, displayed: udp ? backup : selected, probe: current };
}

export function useOutletShortcut(blocked: boolean) {
  const [source, setSource] = useState<'title' | 'home' | 'shortcut'>();
  const trigger = useRef<HTMLElement | null>(null);
  const launch: MouseEventHandler<HTMLButtonElement> = e => {
    if (blocked || source) return;
    trigger.current = e.currentTarget;
    setSource(e.currentTarget.closest('header') ? 'title' : 'home');
  };
  useEffect(() => {
    if (source || blocked) return;
    const shortcut = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.key.toLowerCase() !== 'k' || e.altKey || e.metaKey || e.shiftKey ||
          e.defaultPrevented || e.isComposing || e.repeat) return;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && (focused.isContentEditable ||
          focused.closest('input, textarea, select, [role="textbox"]'))) return;
      if (hasVisibleDialog(true)) return;
      e.preventDefault();
      trigger.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
      setSource('shortcut');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [source, blocked]);
  useLayoutEffect(() => {
    if (source || !trigger.current) return;
    const opener = trigger.current;
    trigger.current = null;
    // A protected download can open a confirmation before the picker exits.
    if (!hasVisibleDialog() && opener.isConnected) opener.focus({preventScroll: true});
  }, [source]);
  return { source, launch, close: () => setSource(undefined) };
}

export function OutletSwitcher({ nodes, groups, outlet, recent, busy, running, control, picker, select, visit }: {
  nodes: ProxyNode[]; groups: SubscriptionView[]; outlet: ReturnType<typeof useOutletStatus>;
  recent: string[]; busy: boolean; running: boolean; control: boolean;
  picker: ReturnType<typeof useOutletShortcut>; select: (id?: string) => void; visit: (page: 'nodes' | 'backup') => void;
}) {
  const { selected, backup, udp } = outlet;
  const primary = selected?.type === 'hysteria2'
    ? nodes.find(n => n.protocolFallbackId === selected.id && canPairUdp(n, selected)) : undefined;
  const go = (page: 'nodes' | 'backup') => { picker.close(); visit(page); };
  return <OutletPicker nodes={nodes} groups={groups} current={selected?.id} busy={busy}
    recent={recent} source={picker.source} choose={node => select(node?.id)} close={picker.close}
    footer={dismiss => selected && supportsTcpPrimary(selected) ? (
      <TransportOverview running={running} udp={udp}
        state={backup ? 'paired' : !control ? 'disabled' : nodes.some(n => canPairUdp(selected, n)) ? 'available'
          : selected.protocolFallbackId ? 'missing' : 'empty'}
        manage={() => go('nodes')} restore={() => go('backup')} />
    ) : <div className="bw-line">
      <button type="button" className="bw-link" onClick={() => go('nodes')}>{nodes.length ? '管理节点' : '添加节点'}</button>
      {primary
        ? <button type="button" disabled={busy} className="bw-button"
            onClick={() => { select(primary.id); dismiss(); }}>选择 TCP 主节点</button>
        : <button type="button" className="bw-link" onClick={() => go('backup')}>导入节点备份 <ChevronRight size={14}/></button>}
    </div>}/>;
}
