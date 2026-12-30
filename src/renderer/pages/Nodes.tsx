import React, { useState } from 'react';
import { Select } from '../components/Select';
import { useSubscriptionUpdates } from '../hooks/SubscriptionUpdates';
import { useNodeWindow } from './NodeWindow';
import './nodes.css';
import { MeasurementCount, MeasurementDial, measurementAction, ProbeButton } from '../components/ProbeButton';
import { reduceMotion, useListMotion, useSelectionMotion } from '../hooks/motion';
import { ImportSheet } from '../components/QuickImport';
import { toast } from '../components/Toast';
import { requestRemoval, type RemovalPage } from '../components/nodeRemoval';
import { ArrowUpDown, CheckCircle2, ChevronRight, Download, Globe2, LocateFixed, Plus, RefreshCw, RotateCcw, Server } from 'lucide-react';
import type { ProxyNode, SubscriptionView } from '../../types';
import { NodeEditorModal } from './NodeEditorModal';
import { SingleNodeSpeedModal } from './SingleNodeSpeedModal';
import { NodeCard } from './NodeCard';
import { useNodeActions } from '../hooks/useNodeActions';
import { useRouteHealth } from './ProtocolRouting';
import { useNodeProbes } from '../NetworkProviders';
import { sameNodeConfig } from '../../utils/nodeIdentity';
import type { NodeRegion } from '../../utils/nodeRegion';
import { indexNodes } from '../../utils/nodeSearch';
import { NodeSearch, EmptySearch } from '../components/NodeSearch';
import { ExitTrack } from '../overview/ExitTrack';
import { quickLatency, supportsTcpPing } from '../../utils/nodeSpeed';
import { canPairUdp } from '../../utils/routingPools';
import { nodeShareText } from '../../utils/nodeShare';

interface NodesProps {
  nodes: ProxyNode[];
  activeNodeId: string;
  onSelectNode: (id: string) => void;
  onSelectDirect: () => void;
  navigate: (page: RemovalPage) => void;
  confirmReload: (kind: 'node') => Promise<boolean>;
  directSelected: boolean;
  selectionDisabled?: boolean;
  pendingExit?: { id?: string };
  running?: boolean;
  subscriptions: SubscriptionView[];
  initialGroup?: string;
  openSource?: (id?: string, review?: boolean) => void;
}

export const Nodes: React.FC<NodesProps> = ({
  nodes,
  activeNodeId,
  onSelectNode,
  onSelectDirect,
  navigate,
  confirmReload,
  directSelected,
  selectionDisabled,
  pendingExit,
  running = false,
  subscriptions, initialGroup, openSource,
}) => {
  const updates = useSubscriptionUpdates();
  const health = useRouteHealth();
  const applyingDirect = !!pendingExit && pendingExit.id === undefined;
  const [searchQuery, setSearchQuery] = useState('');
  const [favorites, setFavorites] = useState(false);
  const [group, setSelectedGroup] = useState(initialGroup || 'all');
  const [region, setSelectedRegion] = useState('all');
  const [sortBy, setSortByState] = useState<'default' | 'ping-asc' | 'ping-desc' | 'name-asc' | 'type' | 'starred' | 'speed-desc'>(() => {
    const saved = localStorage.getItem('bluewing_node_sort_by');
    if (saved && ['default', 'ping-asc', 'ping-desc', 'name-asc', 'type', 'starred', 'speed-desc'].includes(saved)) {
      return saved as any;
    }
    return 'default';
  });

  const setSortBy = (val: 'default' | 'ping-asc' | 'ping-desc' | 'name-asc' | 'type' | 'starred' | 'speed-desc') => {
    setSortByState(val);
    try {
      localStorage.setItem('bluewing_node_sort_by', val);
    } catch {
      // ignore
    }
  };

  const [editingNode, setEditingNode] = useState<ProxyNode | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [createdId, setCreatedId] = useState('');
  const [showImportModal, setShowImportModal] = useState(false);
  const requestClose = () => setShowImportModal(false);
  // Display each answer as it arrives. Only the saved batch changes the
  // sort order, so the remaining targets stay under the user's pointer.
  const { progress, testing, start, stop, sampleFor } = useNodeProbes();
  const [copiedNodeId, setCopiedNodeId] = useState<string>();
  const copySequence = React.useRef(0);
  const copyTimer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => {
    copySequence.current++;
    window.clearTimeout(copyTimer.current);
  }, []);
  const [speedTestingNode, setSpeedTestingNode] = useState<ProxyNode | null>(null);
  // Streaming measurements change the numbers, not the node index, filters or
  // order. Rebuild those only when their inputs actually change.
  const index = React.useMemo(() => indexNodes(nodes, subscriptions), [nodes, subscriptions]);
  const selectedGroup = group;
  const active = index.byId.get(activeNodeId);
  const currentSource = subscriptions.find(sub=>sub.id === selectedGroup);
  const updatingSource = currentSource?.status === 'updating' || !!updates.progress?.pending.has(selectedGroup);
  async function refreshSource(source: SubscriptionView) {
    if (source.review) return openSource?.(source.id, true);
    const result = await updates.update([source.id]);
    if (result.reviews.length) toast.info('订阅有待确认的变更，请点击「查看变更」。');
    else if (result.updated) toast.success('订阅已更新');
    else toast.error('更新未完成，可在订阅页查看原因。');
  }
  const currentTarget = speedTestingNode && index.byId.get(speedTestingNode.id);
  const subGroups = React.useMemo(() => {
    const { names } = index;
    const sources = new Map(index.groups);
    for (const id of names.keys()) if (!sources.has(id)) sources.set(id,0);
    return [
      { id: 'all', name: '全部节点', count: index.byId.size },
      ...Array.from(sources, ([id, count]) => ({
        id, name: names.get(id) || (id === 'default' ? '手动导入' : '其他来源'), count,
      })),
    ];
  }, [index]);
  const { groupNodes, regionTabs } = React.useMemo(() => {
    const groupNodes = selectedGroup === 'all' ? nodes : nodes.filter(n => (n.groupId || 'default') === selectedGroup);
    const counts = new Map<string, NodeRegion & { count: number }>();
    for (const node of groupNodes) {
      const region = index.regions.get(node.id)!;
      const existing = counts.get(region.id);
      if (existing) existing.count++;
      else counts.set(region.id, { ...region, count: 1 });
    }
    const regionTabs = [{ id: 'all', name: '全部', flag: '🌐', count: groupNodes.length }, ...counts.values()];
    return { groupNodes, regionTabs };
  }, [nodes, selectedGroup, index]);

  const selectedRegion = regionTabs.some(r => r.id === region) ? region : 'all';
  // An empty or removed source must never silently expand to all nodes
  // (in particular, not just before a batch speed test).
  React.useEffect(() => {
    if (region !== selectedRegion) setSelectedRegion('all');
  }, [region, selectedRegion]);

  function resetFilters() {
    setSearchQuery('');
    setFavorites(false);
    setSelectedGroup('all');
    setSelectedRegion('all');
  }

  const filteredNodes = React.useMemo(() => {
    const matches = index.match(searchQuery, favorites);
    const filtered = groupNodes.filter(node =>
      (selectedRegion === 'all' || index.regions.get(node.id)?.id === selectedRegion) && matches(node));
    if (sortBy === 'default') return filtered;
    return filtered.sort((a, b) => {
      if (sortBy === 'ping-asc' || sortBy === 'ping-desc') {
        const pingA = quickLatency(a, running) ?? -1, pingB = quickLatency(b, running) ?? -1;
        if (pingA <= 0 || pingB <= 0) return Number(pingA <= 0) - Number(pingB <= 0);
        return sortBy === 'ping-asc' ? pingA - pingB : pingB - pingA;
      }
      if (sortBy === 'name-asc') {
        return a.name.localeCompare(b.name, 'zh-Hans-CN');
      }
      if (sortBy === 'type') {
        return a.type.localeCompare(b.type);
      }
      if (sortBy === 'starred') {
        const starA = a.starred ? 1 : 0;
        const starB = b.starred ? 1 : 0;
        return starB - starA;
      }
      if (sortBy === 'speed-desc') {
        const speedA = a.downloadSpeed && a.downloadSpeed > 0 ? a.downloadSpeed : -1;
        const speedB = b.downloadSpeed && b.downloadSpeed > 0 ? b.downloadSpeed : -1;
        return speedB - speedA;
      }
      return 0;
    });
  }, [groupNodes, index, running, searchQuery, selectedRegion, sortBy, favorites]);

  const measure = (list: ProxyNode[]) => {
    if (!running && !list.some(supportsTcpPing)) {
      toast.info('这些节点使用 UDP，请连接代理后测 HTTP 延迟');
      return;
    }
    return start(list, running ? 'latency' : 'ping');
  };

  const handleClearPings = async () => {
    try {
      await window.electronAPI?.nodes.bulkUpdate(filteredNodes.map(n => ({
        id: n.id, expected: n, patch: { ping: undefined, httpLatency: undefined },
      })));
    } catch {
      toast.error('未能清空延迟记录');
    }
  };

  async function handleCopyLink(node: ProxyNode) {
    const sequence = ++copySequence.current;
    window.clearTimeout(copyTimer.current);
    setCopiedNodeId(undefined);
    try {
      const text = nodeShareText(node);
      if (!text) {
        toast.warn(node.credentialsUnavailable ? '节点凭据暂时不可用，请先解锁。'
          : node.tlsCertificate ? '节点绑定了服务器证书，请通过配置备份传输。'
          : '节点参数不完整或不支持分享链接，请检查配置或使用备份。');
        return;
      }
      await navigator.clipboard.writeText(text);
      if (copySequence.current !== sequence) return;
      setCopiedNodeId(node.id);
      copyTimer.current = window.setTimeout(() => setCopiedNodeId(undefined), 1500);
    } catch {
      if (copySequence.current === sequence) toast.error('复制失败，请检查剪贴板是否可用后重试。');
    }
  }

  const onAction = useNodeActions({
    select: node => onSelectNode(node.id),
    measure: node => { void measure([node]); },
    inspect: setSpeedTestingNode,
    copy: handleCopyLink,
    edit: setEditingNode,
    remove: node => { void requestRemoval({kind: 'node', id: node.id}, navigate); },
  });
  const healthByRule = React.useMemo(() => new Map(health.map(h => [h.ruleId, h])), [health]);
  const {anchor, locate, start: from, end, controls} = useNodeWindow(filteredNodes,
    JSON.stringify([selectedGroup, selectedRegion, favorites, searchQuery, sortBy]));
  // Wait for both the IPC list and the modal exit. The new node may be
  // hidden by a source filter or live on a different page. Reveal it
  // without requesting an exit change.
  React.useLayoutEffect(() => {
    if (!createdId || isAdding || !index.byId.has(createdId)) return;
    if (!filteredNodes.some(node => node.id === createdId)) resetFilters();
    locate(createdId);
    setCreatedId('');
  }, [createdId, isAdding, index, filteredNodes, locate]);
  const visibleNodes = React.useMemo(() => filteredNodes.slice(from, end), [filteredNodes, from, end]);
  const order = React.useMemo(() => JSON.stringify(visibleNodes.map(n => n.id)), [visibleNodes]);
  const cards = useListMotion<HTMLDivElement>(order, 'grid');
  const groups = useSelectionMotion(JSON.stringify([selectedGroup,subGroups,nodes.length]));
  const regions = useSelectionMotion(JSON.stringify([selectedGroup,selectedRegion,regionTabs]));
  const filterReady = React.useRef(false);
  React.useLayoutEffect(() => {
    const behavior = filterReady.current && !reduceMotion() ? 'smooth' : 'instant';
    filterReady.current = true;
    for (const el of [groups.current, regions.current]) {
      const selected = el?.querySelector<HTMLElement>('[aria-pressed=true]');
      if (el && selected && el.scrollWidth > el.clientWidth) {
        if (selected.offsetLeft < el.scrollLeft) el.scrollTo({left:selected.offsetLeft,behavior});
        else if (selected.offsetLeft + selected.offsetWidth > el.scrollLeft + el.clientWidth)
          el.scrollTo({left:selected.offsetLeft + selected.offsetWidth - el.clientWidth,behavior});
      }
    }
    // Refreshing a latency or usage value must not yank the rail back.
  }, [groups, regions, selectedGroup, selectedRegion, subGroups.length, regionTabs.length]);
  const sortLabels = {
    'default': '默认顺序',
    'ping-asc': '延迟从低到高',
    'ping-desc': '延迟从高到低',
    'name-asc': '名称 A – Z',
    'type': '按协议排序',
    'starred': '收藏优先',
    'speed-desc': '下载速度优先',
  };

  const addActions = <>
    <button className="bw-button" onClick={() => {setEditingNode(null); setIsAdding(true);}}>
      <Plus size={15}/>手动添加
    </button>
    <button className="bw-primary" onClick={() => setShowImportModal(true)}>
      <Download size={15}/>导入节点或订阅
    </button>
  </>;

  return (
    <div className="bw-nodes">
      <div className="bw-titlebar">
        <div className="bw-node-title"><h2>节点</h2>
          {!!nodes.length && <span className="bw-node-count">
            {progress && <><MeasurementDial progress={progress}/><MeasurementCount progress={progress}/></>}
            {filteredNodes.length !== nodes.length ? filteredNodes.length + ' / ' : ''}{nodes.length} 个节点
          </span>}
        </div>
        {!!nodes.length && <div className="bw-node-add">{addActions}</div>}
      </div>

      {!!nodes.length && <section className="bw-card bw-node-controls" aria-label="选择节点">
        <div className="bw-node-toolbar">
          <NodeSearch query={searchQuery} onQuery={setSearchQuery} favorites={index.favorites}
            onlyFavorites={favorites} onFavorites={setFavorites} placeholder="搜索名称、地区、地址或订阅"/>
          <div className="bw-node-tools">
            <Select ariaLabel="选择排序方式" prefix={<ArrowUpDown size={15}/>} value={sortBy}
              options={Object.entries(sortLabels).map(([value,label])=>({value,label}))}
              onChange={v=>setSortBy(v as typeof sortBy)}/>
            <ProbeButton active={!!progress} className="bw-node-measure"
              onClick={() => progress ? stop() : measure(filteredNodes)}
              disabled={progress ? progress.phase !== 'testing' : !filteredNodes.length}
              title={progress ? '保留已完成的结果' : '测试筛选出的全部 ' + filteredNodes.length + ' 个节点' +
                (running ? '的 HTTP 延迟' : '的 TCP 端口，连接代理后可测 HTTP')}
            >
              {progress ? measurementAction(progress) : '测试延迟'}
            </ProbeButton>
            <button onClick={handleClearPings} disabled={!!progress || !filteredNodes.length}
              className="bw-button bw-node-clear" aria-label="清空当前列表的延迟记录" title="清空当前列表的延迟记录">
              <RotateCcw size={14}/>
            </button>
          </div>
        </div>
        {(subGroups.length > 2 || !!subscriptions.length) && <div className="bw-node-origins">
          <div className="bw-filter-row">
            <span><Server size={13}/>来源</span>
            <div ref={groups} className="bw-sliding bw-filter-strip" role="group" aria-label="订阅分组">
              {subGroups.map(g =>
                <button key={g.id} aria-pressed={selectedGroup===g.id} title={g.name} onClick={() => {
                  setSelectedGroup(g.id);
                  setSelectedRegion('all');
                }}><span>{g.name}</span><small>{g.count}</small></button>)}
            </div>
          </div>
          {openSource && <div className="bw-source-actions">
            {currentSource && !currentSource.credentialsUnavailable && <button className="bw-link"
              disabled={updatingSource} onClick={() => refreshSource(currentSource)}>
              <RefreshCw size={13}/>{updatingSource ? '更新中' : currentSource.review ? '查看变更'
                : currentSource.status === 'error' ? '重试' : '更新订阅'}
            </button>}
            <button className="bw-link" data-handoff={currentSource ? 'subscriptions' : undefined} onClick={()=>openSource(currentSource?.id)}>
              管理订阅<ChevronRight size={14}/>
            </button>
          </div>}
        </div>}
        {currentSource && (currentSource.status === 'error' || currentSource.credentialsUnavailable) &&
          <p className="bw-node-warning" role="status">{currentSource.errorMessage || '请在「管理订阅」中补全订阅地址。'}
            {groupNodes.length ? ' 已保留上次的节点。' : ''}</p>}
        {regionTabs.length > 2 && <div className="bw-filter-row">
          <span><Globe2 size={13}/>地区</span>
          <div ref={regions} className="bw-sliding bw-filter-strip" role="group" aria-label="按地区筛选">
            {regionTabs.map(r => <button key={r.id} aria-pressed={selectedRegion === r.id}
              onClick={() => setSelectedRegion(r.id)}><span>{r.name}</span><small>{r.count}</small></button>)}
          </div>
        </div>}
      </section>}

      <div className="bw-node-exit">
        {active && !directSelected && <button type="button" className="bw-link bw-locate-node"
          disabled={selectionDisabled} onClick={() => {
            if (!filteredNodes.some(node => node.id === active.id)) resetFilters();
            locate(active.id);
          }} title={'定位当前节点 · ' + active.name}>
          <CheckCircle2 size={15}/><span>{running ? '使用中' : '已选择'}</span>
          <strong>{active.name}</strong><LocateFixed size={14}/>定位
        </button>}
        <button type="button" aria-pressed={directSelected} aria-busy={applyingDirect} disabled={selectionDisabled}
          onClick={() => { if (!directSelected) onSelectDirect(); }} className="bw-node-direct"
          title="普通公网使用本机网络，公司资源按 VPN 接入配置分流">
          {applyingDirect ? <span className="bw-node-change"><ExitTrack state="switching"/>正在切换</span>
            : directSelected ? <><CheckCircle2 size={15}/><strong>本机直连</strong><span>公司资源仍按企业 VPN 规则访问</span></>
              : <><Globe2 size={14}/>切换到本机直连</>}
        </button>
      </div>
      <div className="bw-node-results" ref={anchor}>
      {controls}
      {filteredNodes.length > 0 ? (
        <div ref={cards} data-long-list={visibleNodes.length > 60 || undefined}
          className="relative grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {visibleNodes.map(node => {
            const fallback = node.protocolFallbackId && index.byId.get(node.protocolFallbackId);
            return <NodeCard key={node.id} node={node} address={index.address(node)} region={index.regions.get(node.id)!}
              paired={!!fallback && canPairUdp(node, fallback)}
              health={fallback ? healthByRule.get('@node-' + node.id) : undefined}
              isSelected={!directSelected && node.id === activeNodeId} applying={pendingExit?.id === node.id}
              selectionDisabled={selectionDisabled} running={running} busy={!!progress}
              measuring={testing.includes(node.id)} current={sampleFor(node)} copied={copiedNodeId === node.id}
              onAction={onAction}/>;
          })}
        </div>
      ) : !nodes.length ? (
        <div className="bw-card bw-nodes-first">
          <span className="bw-import-glyph"><Server size={23}/></span>
          <h3>还没有代理节点</h3>
          <p>{subscriptions.length ? '已有订阅，可以先更新获取节点。' : '有订阅链接、节点链接或配置文件时，直接导入即可。'}</p>
          <div className="bw-node-add">
            {addActions}
            {openSource && !!subscriptions.length && <button className="bw-link"
              onClick={()=>openSource(currentSource?.id)}>管理订阅<ChevronRight size={15}/></button>}
          </div>
        </div>
      ) : selectedGroup !== 'all' && !groupNodes.length ? (
        <div className="bw-node-empty">
          <Server size={21}/>
          <div role="status"><strong>{currentSource ? '这个订阅还没有节点' : '此分组已移除'}</strong>
            <small>{currentSource ? '更新订阅后，节点会显示在这里。' : '可以查看其他来源的节点。'}</small>
          </div>
          <button className="bw-button" onClick={resetFilters}>查看全部</button>
        </div>
      ) : <EmptySearch reset={resetFilters} noFavorites={favorites && !index.favorites}/>}
      {controls}
      </div>

      {/* Node Editor Modal */}
      {(isAdding || editingNode) && (
        <NodeEditorModal
          node={editingNode}
          nodes={nodes}
          onClose={() => {
            setIsAdding(false);
            setEditingNode(null);
          }}
          onSave={async (saved) => {
            try {
              const api = window.electronAPI.nodes;
              const apply = (confirmed = false) => editingNode
                ? api.replace(saved, editingNode, confirmed) : api.add(saved);
              let result = await apply();
              if (result === 'confirm') {
                if (!await confirmReload('node')) return false;
                result = await apply(true);
              }
              if (result === true) {
                if (!editingNode) setCreatedId(saved.id);
                toast.success('节点「' + saved.name + '」' + (editingNode ? '已更新' : '添加成功'));
                return true;
              }
              if (result === 'changed') return '配置已在其他地方更改，请重新打开节点再编辑。';
              if (result === 'invalidConfig') return '节点配置未通过检查，已保留原线路。请核对连接参数，具体错误见原始日志。';
              if (result === 'inUse') return '这个节点仍是备用线路，请先在主节点里解除绑定。';
              if (result === 'invalidPair') return '备用线路已不可用，请重新选择。';
              return '节点未能应用，请检查配置和日志。';
            } catch {
              return '保存节点失败，请检查配置和日志。';
            }
          }}
        />
      )}

      {showImportModal && <ImportSheet close={requestClose} destinations={openSource && {
        sources:subscriptions,
        nodes:id => { resetFilters(); setSelectedGroup(id); },
        subscription:openSource,
      }}/>}

      {/* Single Node Speed Modal */}
      {speedTestingNode && (
        <SingleNodeSpeedModal
          coreRunning={running}
          node={speedTestingNode}
          stale={!currentTarget || (currentTarget !== speedTestingNode && !sameNodeConfig(speedTestingNode, currentTarget))}
          isActive={!directSelected && speedTestingNode.id === activeNodeId}
          onSelectNode={selectionDisabled ? undefined : onSelectNode}
          onSaveNodePing={(nodeId, patch) => window.electronAPI.nodes.update(nodeId, patch, speedTestingNode)}
          onClose={() => setSpeedTestingNode(null)}
        />
      )}
    </div>
  );
};
