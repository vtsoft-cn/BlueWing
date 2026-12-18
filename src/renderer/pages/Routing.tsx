import React, { useEffect, useState } from 'react';
import { ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { Plus, Trash2, Pencil, RefreshCw, GitFork, Globe, Slash, ArrowUp, ArrowDown, ArrowUpToLine, GripVertical } from 'lucide-react';
import { RouteRule, RuleHealth, AppSettings, ProxyNode } from '../../types';
import { toast } from '../components/Toast';
import { useRouteHealth } from './ProtocolRouting';
import { RouteRuleEditor } from './RouteRuleEditor';
import { supportsIndependentConnection } from '../../utils/routingPools';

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
  for (let index = 0; index < rows.length; index++) {
    const { top, height } = rows[index].getBoundingClientRect();
    if (event.clientY < top + height / 2) return index;
  }
  return rows.length;
}

interface RoutingProps {
  rules: RouteRule[];
  activeNodeId: string;
  onSaveRules: (rules: RouteRule[]) => void;
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => void;
  nodes: ProxyNode[];
}

export const Routing: React.FC<RoutingProps> = ({
  rules,
  activeNodeId,
  onSaveRules,
  settings,
  onUpdateSettings,
  nodes,
}) => {
  const [isAdding, setIsAdding] = useState(false);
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

  // 内置默认规则:可勾选启停,不可删除/编辑
  const DEFAULT_RULE_IDS = ['rule-lan', 'rule-cn-domains', 'rule-cn-ips', 'rule-adblock'];
  const isDefaultRule = (ruleId: string) => DEFAULT_RULE_IDS.includes(ruleId);

  const handleToggleRule = (ruleId: string) => {
    const updated = rules.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r));
    onSaveRules(updated);
  };

  const handleDeleteRule = (ruleId: string) => {
    const updated = rules.filter((r) => r.id !== ruleId);
    onSaveRules(updated);
  };

  const handleMoveRule = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= rules.length) return;
    const updated = [...rules];
    const [rule] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, rule);
    onSaveRules(updated);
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
      if (res.failed.length === 0) {
        toast.success(`规则数据已更新(${res.updated.length} 个规则集),流量分流即刻生效`);
      } else if (res.updated.length > 0) {
        toast.warn(`部分规则更新成功(${res.updated.length} 个),失败: ${res.failed[0]}`);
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
      onSaveRules(rules.map(r => r.id === editingRule.id ? rule : r));
      return;
    }
    // Specific websites must be able to override a broad domestic default.
    // Applications honor domestic routes unless explicitly reordered.
    const next = [...rules];
    const domestic = rules.findIndex(r => r.id === 'rule-cn-domains' || r.id === 'rule-cn-ips');
    next.splice(rule.processName?.length || domestic < 0 ? next.length : domestic, 0, rule);
    onSaveRules(next);
  };

  return (
    <div className="space-y-4">
      {/* 1. Routing Mode Header */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-sm space-y-3">
        <div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
            路由模式 (Routing Mode)
          </h3>
          <p className="text-xs text-slate-400">
            控制网络请求如何根据目标地址、域名或进程进行智能分流
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-1">
          <button
            onClick={() => onUpdateSettings({ routingMode: 'rule' })}
            className={`p-3.5 rounded-xl border text-left flex items-start space-x-3 transition-all ${
              settings.routingMode === 'rule'
                ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-400'
            }`}
          >
            <GitFork className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <div className="font-bold text-xs">规则分流 (推荐)</div>
              <div className="text-[11px] opacity-80 mt-0.5">按规则分流，默认国内直连、国外走代理</div>
            </div>
          </button>

          <button
            onClick={() => onUpdateSettings({ routingMode: 'global' })}
            className={`p-3.5 rounded-xl border text-left flex items-start space-x-3 transition-all ${
              settings.routingMode === 'global'
                ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-400'
            }`}
          >
            <Globe className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <div className="font-bold text-xs">全局代理 (Global)</div>
              <div className="text-[11px] opacity-80 mt-0.5">除系统直连规则外全量通过代理</div>
            </div>
          </button>

          <button
            onClick={() => onUpdateSettings({ routingMode: 'direct' })}
            className={`p-3.5 rounded-xl border text-left flex items-start space-x-3 transition-all ${
              settings.routingMode === 'direct'
                ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-400'
            }`}
          >
            <Slash className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <div className="font-bold text-xs">全局直连 (Direct)</div>
              <div className="text-[11px] opacity-80 mt-0.5">普通公网直连，VPN 资源仍按接入配置分流</div>
            </div>
          </button>
        </div>
        {settings.routingMode === 'rule' && !settings.tunEnabled && nodes.length > 0 && (
          <label className="flex cursor-pointer items-start gap-2.5 pt-1">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 rounded accent-blue-600"
              checked={settings.adaptivePublicRouting === true}
              onChange={event => onUpdateSettings({ adaptivePublicRouting: event.target.checked })}
            />
            <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
              允许自动尝试直连
              <span className="mt-1 block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                关闭时，未匹配规则的公网请求直接走代理。开启后会对部分 HTTPS 网站测试直连和代理，首次访问可能变慢，也可能改走直连。
              </span>
            </span>
          </label>
        )}
      </div>

      {/* 2. Custom Routing Rules List */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">
              分流规则列表
            </h4>
            <p className="text-xs text-slate-400">
              按网站或 Windows 程序分流。可拖动排序，企业 VPN 资源仍按接入策略处理。
            </p>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={handleUpdateRuleSets}
              disabled={isUpdatingRuleSets}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center space-x-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap"
              title="从镜像下载最新的国内外分流规则数据(geosite/geoip)"
            >
              <RefreshCw className={`w-4 h-4 ${isUpdatingRuleSets ? 'animate-spin' : ''}`} />
              <span>{isUpdatingRuleSets ? '更新中...' : '更新规则数据'}</span>
            </button>
            <button
              onClick={() => openEditor(null)}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white text-xs font-medium flex items-center space-x-1.5 shadow-sm shadow-blue-500/25 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>添加规则</span>
            </button>
          </div>
        </div>

        <div
          className="space-y-2"
          onDragOver={handleRuleDragOver}
          onDragLeave={(event) => {
            const next = event.relatedTarget;
            if (!(next instanceof Node) || !event.currentTarget.contains(next)) setDropSlot(null);
          }}
          onDrop={handleRuleDrop}
        >
          {rules.map((rule, index) => {
            const isProxy = rule.outbound === 'proxy';
            const isDirect = rule.outbound === 'direct';
            const isBlock = rule.outbound === 'block';
            const isDefault = isDefaultRule(rule.id);
            const target = nodes.find(node => node.id === rule.outbound);
            const isolated = rule.independentConnection && supportsIndependentConnection(target);
            const status = rule.enabled && isolated ? health.find(h => h.ruleId === rule.id) : undefined;
            const current = status ? nodes.find(n => n.id === status.nodeId) : target;

            return (
              <div
                key={rule.id}
                className={`relative p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/40 dark:bg-slate-800/30 flex items-center justify-between gap-3 ${draggedRuleId === rule.id ? 'opacity-50' : ''}`}
              >
                {dropSlot === index && (
                  <span aria-hidden="true" className="pointer-events-none absolute -top-[5px] inset-x-0 h-0.5 rounded-full bg-blue-500" />
                )}
                {index === rules.length - 1 && dropSlot === rules.length && (
                  <span aria-hidden="true" className="pointer-events-none absolute -bottom-[5px] inset-x-0 h-0.5 rounded-full bg-blue-500" />
                )}
                <div className="flex items-center space-x-3 min-w-0 flex-1">
                  <span
                    draggable={rules.length > 1}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData(ruleDragType, rule.id);
                      setDraggedRuleId(rule.id);
                    }}
                    onDragEnd={clearRuleDrag}
                    title="拖动调整规则顺序"
                    aria-hidden="true"
                    className="flex-shrink-0 cursor-grab rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-600 active:cursor-grabbing dark:hover:bg-slate-800"
                  >
                    <GripVertical className="pointer-events-none w-4 h-4" />
                  </span>
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    aria-label={`启用规则：${rule.name}`}
                    onChange={() => handleToggleRule(rule.id)}
                    className="w-4 h-4 rounded text-blue-600 focus:ring-0 flex-shrink-0"
                  />
                  <div className="min-w-0">
                    <h5 className="font-medium text-xs text-slate-800 dark:text-slate-200 flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{rule.name}</span>
                      {isDefault && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 flex-shrink-0">
                          内置
                        </span>
                      )}
                    </h5>
                    <div className="flex items-center space-x-2 text-[11px] text-slate-400 mt-0.5">
                      {rule.domains && <span>{rule.domains.length} 域名规则</span>}
                      {rule.ip && <span>{rule.ip.length} IP 规则</span>}
                      {!!rule.processName?.length && <span className="truncate">{rule.processName.join('、')}</span>}
                      {!!rule.processPath?.length && <span>{rule.processPath.length} 个程序路径</span>}
                      {rule.port && <span>端口: {rule.port}</span>}
                    </div>
                    {status && <div role="status" className="mt-1 text-[11px] leading-4 text-amber-700 dark:text-amber-400">
                      {healthText[status.reason]}
                    </div>}
                  </div>
                </div>

                <div className="flex items-center space-x-3 flex-shrink-0">
                  <div className="flex items-center gap-0.5" role="group" aria-label={`调整规则顺序：${rule.name}`}>
                    <button
                      type="button"
                      onClick={() => handleMoveRule(index, 0)}
                      disabled={index === 0}
                      aria-label={`置顶规则：${rule.name}`}
                      title="置顶：优先于下方规则匹配"
                      className="p-1.5 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <ArrowUpToLine className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveRule(index, index - 1)}
                      disabled={index === 0}
                      aria-label={`上移规则：${rule.name}`}
                      title="上移一位"
                      className="p-1.5 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveRule(index, index + 1)}
                      disabled={index === rules.length - 1}
                      aria-label={`下移规则：${rule.name}`}
                      title="下移一位"
                      className="p-1.5 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {/* Outbound Badge */}
                  <span
                    title={current?.name}
                    className={`max-w-[170px] truncate text-[11px] font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                      isProxy
                        ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'
                        : isDirect
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                        : isBlock
                        ? 'bg-red-500/10 text-red-600 border border-red-500/20'
                        : 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/20'
                    }`}
                  >
                    {isProxy ? '跟随当前代理' : isDirect ? '直连' : isBlock ? '阻止' :
                      !current ? '节点已失效' : (status?.path === 'backup' ? '备用 · ' :
                        status?.path === 'fresh' || (isolated && rule.independentMode === 'fresh' && !current.rawOutbound) ? '新建 · ' :
                        isolated ? '独立 · ' : '指定 · ') + current.name}
                  </span>

                  {!isDefault && (
                    <>
                      <button
                        onClick={() => openEditor(rule)}
                        className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="编辑此规则"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteRule(rule.id)}
                        title="删除此规则"
                        className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Add Rule Modal */}
      {isAdding && (
        <Portal>
          <ModalShell overlayClassName="bg-black/60 z-[200]" onClose={requestClose}>
            <RouteRuleEditor rule={editingRule} nodes={nodes} activeNodeId={activeNodeId} onSave={saveRule}
              canRecover={settings.clashApiEnabled !== false} />
          </ModalShell>
        </Portal>
      )}
    </div>
  );
};

