import React, { type ComponentProps } from 'react';
import { Dashboard } from '../../src/renderer/pages/Dashboard';
import { OutletSwitcher, useOutletShortcut, useOutletStatus } from '../../src/renderer/overview/OutletSwitcher';

// The routing and enterprise fixtures mount a single page without App.
// Exercise the same status hook, trigger and picker as the full desktop shell.
type Props = Omit<ComponentProps<typeof Dashboard>, 'outlet' | 'onChoose'> & {
  activeNodeId?: string;
  onSelectNode: (id: string) => void;
  onSelectDirect?: () => void;
};

export function StandaloneDashboard({ activeNodeId, onSelectNode, onSelectDirect, ...props }: Props) {
  const { nodes, settings, subscriptions = [], coreState, powerState, switching, onNavigate } = props;
  const current = nodes.find(n => n.id === activeNodeId) ?? nodes[0];
  const running = coreState === 'running';
  const busy = !!switching || powerState === 'starting' || powerState === 'stopping';
  const outlet = useOutletStatus(nodes, current, settings, running);
  const picker = useOutletShortcut(busy);
  return <>
    <Dashboard {...props} outlet={outlet} onChoose={picker.launch}/>
    {picker.source && <OutletSwitcher nodes={nodes} groups={subscriptions} outlet={outlet} recent={[]}
      busy={busy} running={running} control={settings.clashApiEnabled !== false} picker={picker}
      select={id => id === undefined ? onSelectDirect?.() : onSelectNode(id)} visit={onNavigate}/>}
  </>;
}
