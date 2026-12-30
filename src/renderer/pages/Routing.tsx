import { Segment } from '../components/Segment';
import React, { useLayoutEffect, useState } from 'react';
import type { DiagnosticMatch } from '../overview/DiagnosticMatch';
import { useListMotion } from '../hooks/motion';
import { ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { Search, SlidersHorizontal, Trash2, Pencil, RefreshCw, Globe, Slash, ArrowUp, ArrowDown, ArrowUpToLine, GripVertical } from 'lucide-react';
import { SplitRoute } from '../components/NetworkGlyphs';
import { RouteRule, RuleHealth, AppSettings, ProxyNode } from '../../types';
import { toast } from '../components/Toast';
import { useRouteHealth } from './ProtocolRouting';
import { RouteRuleEditor } from './RouteRuleEditor';
import { supportsIndependentConnection } from '../../utils/routingPools';

import { SiteComposer } from './SiteComposer';
import { isSiteOnly, validSiteRule } from '../../utils/sitePatterns';
import './sites.css';

const defaultNames: Record<string, string> = {
  'rule-lan': '局域网直连', 'rule-cn-domains': '国内域名直连', 'rule-cn-ips': '国内 IP 直连', 'rule-adblock': '拦截广告与恶意域名',
};
const ruleDragType = 'application/x-bluewing-route-rule';
const healthText: Record<RuleHealth['reason'], string> = {
  'udp-active': 'TCP 连续异常，新连接已切换至 UDP',
  'tcp-restored': 'TCP 已恢复，新连接已切回主线路',
  fresh: '握手无响应，已改为单独建连',
  slow: '检测到慢上传，可在编辑中设置备用节点',
  checking: '检测到慢上传，正在验证备用节点',
  backup: '原节点上传慢，新连接已切至备用节点',
  'no-improvement': '备用测速未达标，保留当前线路',
  rollback: '备用节点无响应，已回到原节点',
};

function getDropSlot(event: React.DragEvent<HTMLDivElement>): number {
  const rows = event.currentTarget.children;
  const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
  let low = 0, high = rows.length;
  while (low < high) {
    const index = Math.floor((low + high) / 2);
    const row = rows[index] as HTMLElement;
    if (y < row.offsetTop + row.offsetHeight / 2) high = index;
    else low = index + 1;
  }
  return low;
}

interface RoutingProps {
  initialHost?: string;
  match?: DiagnosticMatch;
  rules: RouteRule[];
  activeNodeId: string;
  onSaveRules: (rules: RouteRule[]) => void | Promise<boolean>;
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => void;
  nodes: ProxyNode[];
}

export const Routing: React.FC<RoutingProps> = ({
  rules,
  initialHost,
  match,
  activeNodeId,
  onSaveRules,
  settings,
  onUpdateSettings,
  nodes,
}) => {
  const [query, setQuery] = useState('');
  const [excludedOnly, setExcludedOnly] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const health = useRouteHealth();
  // 关闭动画经 ModalShell(useModalExit)后执行真实关闭
  const requestClose = () => {
    setIsAdding(false);
    setEditingRule(null);
  };
  const [editingRule, setEditingRule] = useState<RouteRule | null>(null);
  const [isUpdatingRuleSets, setIsUpdatingRuleSets] = useState(false);
  const [draggedRuleId, setDraggedRuleId] = useState<string | null>(null);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  // Retain the drop position through the impact check and confirmation.
  // Only the list uses this preview. New data always supersedes it.
  const [placement, setPlacement] = useState<{before: RouteRule[]; after: RouteRule[]; id: string}>();
  const pendingOrder = placement?.before === rules ? placement : undefined;

  // 内置默认规则:可勾选启停,不可删除/编辑
  const isDefaultRule = (ruleId: string) => Object.hasOwn(defaultNames, ruleId);

  const applyRules = async (updated: RouteRule[]) => {
    if (saving) return false;
    setSaving(true);
    try { return await onSaveRules(updated) !== false; }
    finally { setSaving(false); }
  };

  const handleToggleRule = (ruleId: string) => {
    const updated = rules.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r));
    void applyRules(updated);
  };

  const handleDeleteRule = (ruleId: string) => {
    const updated = rules.filter((r) => r.id !== ruleId);
    void applyRules(updated);
  };

  const handleMoveRule = (fromIndex: number, toIndex: number) => {
    if (saving || fromIndex === toIndex || toIndex < 0 || toIndex >= rules.length) return;
    const updated = [...rules];
    const [rule] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, rule);
    setPlacement({before: rules, after: updated, id: rule.id});
    void applyRules(updated).finally(() => setPlacement(undefined));
  };

  const clearRuleDrag = () => {
    setDraggedRuleId(null);
    setDropSlot(null);
  };

  const handleRuleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (draggedRuleId === null || !event.dataTransfer.types.includes(ruleDragType)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const slot = getDropSlot(event);
    const samePosition = rules[slot]?.id === draggedRuleId || rules[slot - 1]?.id === draggedRuleId;
    setDropSlot(samePosition ? null : slot);
  };

  const handleRuleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (draggedRuleId === null || !event.dataTransfer.types.includes(ruleDragType)) return;
    event.preventDefault();
    const ruleId = event.dataTransfer.getData(ruleDragType);
    const slot = getDropSlot(event);
    clearRuleDrag();
    if (ruleId !== draggedRuleId) return;
    const fromIndex = rules.findIndex(rule => rule.id === ruleId);
    if (fromIndex >= 0) handleMoveRule(fromIndex, slot > fromIndex ? slot - 1 : slot);
  };

  const handleUpdateRuleSets = async () => {
    if (isUpdatingRuleSets || !window.electronAPI?.routing?.updateRuleSets) return;
    setIsUpdatingRuleSets(true);
    try {
      const res = await window.electronAPI.routing.updateRuleSets();
      const status = res.load === 'next' ? '下次加载路由时生效' : '已生效';
      if (res.load === 'failed') {
        toast.error('规则数据已下载，重载失败，请查看运行日志。');
      } else if (res.failed.length === 0) {
        toast.success(`已更新 ${res.updated.length} 个规则集，${status}`);
      } else if (res.updated.length > 0) {
        toast.warn(`已更新 ${res.updated.length} 个规则集，${status}。更新失败 · ${res.failed[0]}`);
      } else {
        toast.error(`规则更新失败(${res.failed.length} 个): ${res.failed[0] || '未知原因'}`);
        if (!res.coreRunning) {
          toast.info('提示: 先连接节点再更新,下载会自动走代理,成功率更高');
        }
      }
    } catch (e: any) {
      toast.error(`规则更新失败: ${e.message}`);
    } finally {
      setIsUpdatingRuleSets(false);
    }
  };

  const openEditor = (rule: RouteRule | null) => {
    setEditingRule(rule);
    setIsAdding(true);
  };

  const saveRule = (rule: RouteRule) => {
    if (editingRule) {
      void applyRules(rules.map(r => r.id === editingRule.id ? rule : r));
      return;
    }
    // Specific websites must be able to override a broad domestic default.
    // Applications honor domestic routes unless explicitly reordered.
    const next = [...rules];
    const domestic = rules.findIndex(r => isDefaultRule(r.id));
    next.splice(rule.processName?.length || domestic < 0 ? next.length : domestic, 0, rule);
    void applyRules(next);
  };

  const visible = (pendingOrder?.after ?? rules).map((rule, index) => ({rule, index})).filter(({rule}) => {
    if (excludedOnly && !(rule.outbound === 'direct' && isSiteOnly(rule))) return false;
    return !query || [rule.name, ...rule.domains || [], ...rule.ip || [], ...rule.processName || [],
      nodes.find(n => n.id === rule.outbound)?.name || ''].join('\n').toLowerCase().includes(query.trim().toLowerCase());
  });
  const filtered = !!query.trim() || excludedOnly;
  const drag = rules.length > 1 && !filtered && !saving;
  const list = useListMotion<HTMLDivElement>(JSON.stringify(visible.map(item => item.rule.id)));
  // Keep the drag source in place until drop. Offsets are measured in the
  // original list, so an animating row can't move its own hit-test boundary.
  useLayoutEffect(() => {
    if (!list.current) return;
    const rows = Array.from(list.current.children) as HTMLElement[];
    const from = drag ? rules.findIndex(r => r.id === draggedRuleId) : -1;
    const slot = dropSlot ?? from;
    const source = rows[from];
    const edge = rows[slot]?.offsetTop ?? list.current.offsetHeight;
    const height = source?.offsetHeight ?? 0;
    rows.forEach((row,i) => {
      if (!source) {
        row.removeAttribute('data-preview');
        row.style.removeProperty('--preview-y');
        return;
      }
      const delta = i === from ? edge - source.offsetTop - (slot > from ? height : 0)
        : i >= slot && i < from ? height : i > from && i < slot ? -height : 0;
      row.setAttribute('data-preview','');
      row.style.setProperty('--preview-y', delta + 'px');
    });
  }, [list, drag, draggedRuleId, dropSlot, rules]);
  const mode = settings.routingMode;
  const exclusions = rules.filter(r => r.outbound === 'direct' && isSiteOnly(r) && r.enabled).length;
  const resetFilter = () => { setExcludedOnly(false); setQuery(''); };
  const matchId = match?.id;
  useLayoutEffect(() => { if (match) resetFilter(); }, [match]);
  const options = [
    ['rule', '规则分流', SplitRoute], ['global', '全局代理', Globe], ['direct', '全局直连', Slash],
  ] as const;
  return (
    <div className="bw-sites">
      <div className="bw-titlebar">
        <div>
          <h2>网站分流</h2>
          <p>{mode === 'rule' ? '按顺序匹配，企业 VPN 资源优先使用企业通道。' :
            mode === 'global' ? '未匹配规则的公网请求走代理，排除项仍然直连。' :
              '公网流量直连，代理节点规则将在切回代理后生效。'}</p>
        </div>
        <Segment value={mode} className="bw-site-modes"  aria-label="分流模式">
          {options.map(([value,label,Icon]) =>
            <button key={value} aria-pressed={mode === value} disabled={saving}
              onClick={() => mode !== value && onUpdateSettings({routingMode:value})}>
              <Icon size={15}/>{label}
            </button>)}
        </Segment>
      </div>
      <SiteComposer initialHost={initialHost} nodes={nodes} rules={rules} disabled={saving} onEdit={openEditor}
        onAdd={async entries => {
          if (!(await applyRules([...entries, ...rules]))) return false;
          resetFilter();
          return true;
        }}/>
      <section className="bw-card bw-sites-policy" aria-label="分流规则列表">
        <div className="bw-sites-bar bw-rule-head">
          <h3>分流规则 <small>{visible.length}</small></h3>
          <button type="button" className="bw-sites-only" aria-pressed={excludedOnly}
            onClick={() => setExcludedOnly(!excludedOnly)}>只看排除 · {exclusions}</button>
          <div className="bw-rule-tools">
            <label><Search size={15}/><input type="search" placeholder="搜索规则" aria-label="搜索规则"
              value={query} onChange={e => setQuery(e.target.value)}/></label>
            <button className="bw-rule-button" title="更新内置分流数据" aria-label="更新规则数据"
              onClick={handleUpdateRuleSets} disabled={saving || isUpdatingRuleSets}>
              <RefreshCw size={15} className={isUpdatingRuleSets ? 'animate-spin' : ''}/>
            </button>
            <button className="bw-button" onClick={() => openEditor(null)} disabled={saving} title="设置多条件规则、端口或独立连接">
              <SlidersHorizontal size={14}/>高级规则
            </button>
          </div>
        </div>
        {(!visible.length) && <div className="bw-quiet">{filtered ? '没有符合条件的规则' : '从上方添加第一条分流规则'}
          {filtered && <button className="bw-link" onClick={resetFilter}>显示全部规则</button>}</div>}
        <div
          ref={list} className="bw-sites-list" data-placing={!!placement || undefined} aria-busy={saving}
          onDragOver={handleRuleDragOver}
          onDragLeave={event => {
            const to = event.relatedTarget;
            if (!(to instanceof Node) || !event.currentTarget.contains(to)) setDropSlot(null);
          }}
          onDrop={handleRuleDrop}>
          {visible.map(({rule, index}) => {
            const builtin = isDefaultRule(rule.id);
            const target = nodes.find(n => n.id === rule.outbound);
            const isolated = rule.independentConnection && supportsIndependentConnection(target);
            const status = rule.enabled && isolated ? health.find(h => h.ruleId === rule.id) : undefined;
            const current = status ? nodes.find(n => n.id === status.nodeId) : target;
            const website = isSiteOnly(rule);
            const kind = ['proxy','direct','block'].includes(rule.outbound) ? rule.outbound : 'node';
            const destination = kind === 'proxy' ? '走代理' : kind === 'direct' ? (website ? '排除代理' : '直连') :
              kind === 'block' ? '阻止' : !current ? '节点已失效' : (status?.path === 'backup' ? '备用 · ' :
                status?.path === 'fresh' || (isolated && rule.independentMode === 'fresh' && !current.rawOutbound) ? '新建 · ' :
                isolated ? '独立 · ' : '指定 · ') + current.name;
            const valid = validSiteRule(rule);
            const patterns = [...rule.domains || [], ...rule.ip || [], ...rule.processName || [], ...rule.processPath || []];
            const name = builtin ? defaultNames[rule.id] : rule.name;
            const summary = builtin ? '' : [...patterns.filter(p => p !== name), rule.port && '端口 ' + rule.port,
              rule.network?.toUpperCase()].filter(Boolean).join(' · ');
            return <div key={rule.id} className="bw-rule" data-enabled={rule.enabled} data-dragging={draggedRuleId === rule.id}
              data-placed-rule={pendingOrder?.id === rule.id || undefined}
              data-diagnostic-match={rule.id === matchId || undefined} tabIndex={rule.id === matchId ? -1 : undefined}>
              <span draggable={drag}
                onDragStart={event => {
                  const row = event.currentTarget.parentElement!;
                  const box = row.getBoundingClientRect();
                  event.dataTransfer.setDragImage(row,event.clientX - box.left,event.clientY - box.top);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData(ruleDragType, rule.id);
                  setDraggedRuleId(rule.id);
                }} onDragEnd={clearRuleDrag} title={drag ? '拖动调整规则顺序' : '显示全部规则后可拖动排序'}
                aria-hidden="true" className="bw-rule-drag"><GripVertical size={16}/></span>
              <button type="button" role="switch" aria-checked={rule.enabled}
                aria-label={`启用规则：${name}`} disabled={saving || !valid && !rule.enabled}
                onClick={() => handleToggleRule(rule.id)}><i className="bw-switch"/></button>
              <div className="bw-rule-name">
                <div><strong title={name}>{name}</strong>{builtin && <small>内置</small>}{!rule.enabled && <small>停用</small>}</div>
                {!valid ? <span className="bw-caution">格式无效，编辑后重新保存</span>
                  : summary && <span title={summary}>{summary}</span>}
                {status && <div role="status" className="bw-caution">{healthText[status.reason]}</div>}
              </div>
              <span className="bw-rule-outlet" data-kind={kind} title={destination}>{destination}</span>
              <div className="bw-rule-sort" role="group" aria-label={`调整规则顺序：${name}`}>
                <button type="button" className="bw-rule-button" aria-label={`置顶规则：${name}`}
                  disabled={saving || index === 0} title="置顶" onClick={() => handleMoveRule(index, 0)}><ArrowUpToLine size={15}/></button>
                <button type="button" className="bw-rule-button" aria-label={`上移规则：${name}`}
                  disabled={saving || filtered || index === 0} title="上移一位" onClick={() => handleMoveRule(index, index - 1)}><ArrowUp size={15}/></button>
                <button type="button" className="bw-rule-button" aria-label={`下移规则：${name}`}
                  disabled={saving || filtered || index === rules.length-1} title="下移一位" onClick={() => handleMoveRule(index, index + 1)}><ArrowDown size={15}/></button>
              </div>
              <div className="bw-rule-actions">
                {!builtin && <>
                  <button className="bw-rule-button" onClick={() => openEditor(rule)} disabled={saving} title="编辑此规则" aria-label={'编辑规则：' + name}><Pencil size={15}/></button>
                  <button className="bw-rule-button" onClick={() => handleDeleteRule(rule.id)} disabled={saving} title="删除此规则" aria-label={'删除规则：' + name}><Trash2 size={15}/></button>
                </>}
              </div>
            </div>;
          })}
        </div>
        <div className="bw-sites-foot">
          <span role="status">{pendingOrder ? '正在确认规则顺序…' : saving ? '正在应用规则…' : filtered ? '显示全部规则后可拖动排序' : '拖动左侧手柄可调整优先级，越靠上越优先'}</span>
          {mode === 'rule' && !settings.tunEnabled && nodes.length > 0 &&
            <label title="对部分未匹配的 HTTPS 请求测试直连和代理，首次访问可能变慢">
              <input type="checkbox" checked={settings.adaptivePublicRouting === true}
                onChange={event => onUpdateSettings({adaptivePublicRouting: event.target.checked})}/>允许自动尝试直连
            </label>}
        </div>
      </section>
      {isAdding && <Portal>
        <ModalShell overlayClassName="bg-black/60 z-[200]" onClose={requestClose}>
          <RouteRuleEditor rule={editingRule} nodes={nodes} activeNodeId={activeNodeId} onSave={saveRule}
            canRecover={settings.clashApiEnabled !== false}/>
        </ModalShell>
      </Portal>}
    </div>
  );
};
