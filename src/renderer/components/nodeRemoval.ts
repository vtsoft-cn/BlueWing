import type { NodeBinding, RemovalTarget } from '../../types';
import { confirmDialog } from './ConfirmDialog';
import { toast } from './Toast';

export type RemovalPage = 'nodes' | 'routing' | 'dashboard';

export function removalAdvice(binding?: NodeBinding, node?: string, active?: string) {
  if (binding?.origin === 'rule') return {
    text: '网站规则「' + binding.owner + '」还在用「' + node + '」，请先更换出口。',
    page: 'routing', action: '去网站分流',
  } as const;
  if (binding?.origin === 'held') return {
    text: '当前线路仍在使用「' + node + '」。请先应用暂存的网站规则。',
    page: 'routing', action: '查看待应用规则',
  } as const;
  if (binding) return {
    text: '「' + binding.owner + '」的备用线路是「' + node + '」，请先更换或取消备用线路。',
    page: 'nodes', action: '去节点管理',
  } as const;
  if (active) return {
    text: active + '正在使用，请先切换到其他节点或本机直连。',
    page: 'dashboard', action: '去切换出口',
  } as const;
}

export async function requestRemoval(target: RemovalTarget, navigate: (page: RemovalPage) => void) {
  try {
    const api = window.electronAPI.nodes;
    const plan = await api.inspectRemoval(target);
    if (!plan) { toast.info('项目已移除，请查看最新列表。'); return; }
    const next = removalAdvice(plan.binding, plan.blockedName, plan.active && '「' + plan.active + '」');
    if (next) {
      if (await confirmDialog({ title: '暂时无法删除「' + plan.label + '」', message: next.text,
        confirmText: next.action })) navigate(next.page);
      return;
    }
    const subscription = plan.kind === 'subscription';
    if (!await confirmDialog({
      title: subscription ? '删除订阅' : '删除节点',
      message: subscription ? '删除「' + plan.label + '」及其 ' + plan.nodeIds.length + ' 个节点？'
        : '删除节点「' + plan.label + '」？' + (plan.source ? '下次更新订阅时，服务商仍提供的节点会重新出现。' : ''),
      danger: true, confirmText: '删除',
    })) return;
    const result = await api.remove(plan);
    if (result !== 'removed') toast.warn('节点或绑定已变化，本次未删除。请重新核对。');
    else toast.success('已删除「' + plan.label + '」');
  } catch { toast.error('删除失败，原有配置已保留，请查看运行日志。'); }
}
