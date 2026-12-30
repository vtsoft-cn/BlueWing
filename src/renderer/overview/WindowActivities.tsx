import { useNodeProbes } from '../NetworkProviders';
import { useSubscriptionUpdates } from '../hooks/SubscriptionUpdates';
import { ActivityCapsule, useVisibleActivity } from '../components/ActivityCapsule';
import type { NavTab } from '../components/Sidebar';
import type { useWebsiteTest } from './useWebsiteTest';
import { useWebsiteActivity } from './useWebsiteActivity';

export function WindowActivities({ page, website, navigate }: {
  page: NavTab; website: ReturnType<typeof useWebsiteTest>; navigate: (page: NavTab) => void;
}) {
  const { progress, outcome, stop } = useNodeProbes();
  const { progress: queue, done } = useSubscriptionUpdates();
  const probes = useVisibleActivity(page !== 'nodes' && page !== 'speedtest' && (progress || outcome) ? {
    id: 'nodes', label: '测试延迟', action: '查看节点', open: () => navigate('nodes'),
    status: progress ? progress.phase === 'saving' ? '保存中' : progress.phase === 'stopping' ? '正在停止'
      : progress.done + '/' + progress.total
      : outcome === 'error' ? '有异常' : outcome === 'stopped' ? '已停止' : '已完成',
    ratio: progress && progress.done / progress.total, result: outcome,
    stop: progress?.phase === 'testing' ? stop : undefined,
  } : undefined);
  const site = useWebsiteActivity(website, page !== 'dashboard' && page !== 'website', () => navigate('website'));
  const subscriptions = useVisibleActivity(queue && page !== 'dashboard' && page !== 'subscriptions' ? {
    id: 'subscriptions', label: queue.preview ? '预览订阅' : '更新订阅',
    action: '查看订阅', open: () => navigate('subscriptions'),
    status: queue.total > 1 ? done + '/' + queue.total : '获取中',
    ratio: queue.total > 1 ? done / queue.total : undefined,
  } : undefined);
  return <ActivityCapsule items={[probes, site, subscriptions]} page={page}/>;
}
