import { finished, websiteModes } from '../../types/website';
import { nextWebsiteRetry, stages } from '../../utils/websiteResult';
import { useVisibleActivity, type ActivityItem } from '../components/ActivityCapsule';
import type { useWebsiteTest } from './useWebsiteTest';

// Share only the stage and clock in the title bar. URLs and raw errors stay on
// the test page. Each sample has its own clock; never simulate a percentage.
export function useWebsiteActivity(test: ReturnType<typeof useWebsiteTest>, visible: boolean, open: () => void) {
  const { busy, pending, run, error, stop } = test;
  const samples = run && websiteModes.map(mode => run[mode]);
  const remaining = run && nextWebsiteRetry(run);
  const checking = samples?.find(s => !finished(s) && s.stage !== 'idle');
  const result: ActivityItem['result'] = busy || pending ? undefined
    : samples?.some(s => s.failure === 'cancelled') ? 'stopped'
    : error || samples?.some(s => s.failure) ? 'error' : 'finished';
  const status = pending ? (busy ? '正在停止' : '正在准备')
    : result === 'error' ? '有异常' : result === 'stopped' ? '已停止' : result ? '已结束'
    : error ? '正在重试'
    : remaining !== undefined ? Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0')
    : checking ? stages[checking.stage] : '正在读取';
  return useVisibleActivity(visible && test.available ? {
    id: 'website', label: remaining !== undefined && !pending ? '复测' : '网站实测', status, result,
    action: '查看实测', open, stop: busy && !pending ? stop : undefined,
  } : undefined);
}
