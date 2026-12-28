import type { CoreState, RuleHealth } from './index';

export const areaTitle = { sites: '网站分流', apps: '应用分流', dns: 'DNS', logLevel: '核心日志级别' };
export type RoutingArea = keyof typeof areaTitle;
export type ApplyChoice = { when: 'now' | 'next' | 'remind' | 'continue'; ticket?: string };
export type ProxyCondition = 'inactive' | 'checking' | 'ok' | 'unknown' | 'disabled' | 'other' | 'automatic' | 'partial';
export interface ProxyCheck {
  condition: ProxyCondition;
  expectedPort?: number;
  localPort?: number;
  checkedAt?: number;
}
export const proxyConflict = (state: ProxyCondition) =>
  state === 'disabled' || state === 'other' || state === 'automatic' || state === 'partial';

export interface TaskImpact {
  ticket: string;
  available: boolean;
  count: number;
  apps: { name: string; count: number; oldest: number }[];
  pending: RoutingArea[];
}
export interface DeferredStatus {
  areas: RoutingArea[];
  phase: 'next' | 'waiting' | 'ready' | 'unknown';
  remaining: number;
}
export type TimelineKind = CoreState | RuleHealth['reason'] | 'proxy-conflict' | 'proxy-restored' |
  'proxy-unknown' | 'proxy-retry' | 'deferred' | 'applied' | 'discarded' | 'ready' |
  'control-offline' | 'control-online' | 'task-seen' | 'task-ended' | 'task-at-stop' | 'sleep' | 'wake' |
  'handover' | 'link-ready' | 'link-failed' | 'hot-switch' | 'review' | 'subscription' | 'reset' | 'bookmark';
export interface NetworkEvent {
  seq: number;
  at: number;
  kind: TimelineKind;
  area?: RoutingArea;
  app?: string;
  count?: number;
  elapsed?: number;
  sampledAt?: number;
  outlet?: 'proxy' | 'direct' | 'company' | 'udp' | 'tcp' | 'other';
  proxy?: ProxyCondition;
  localPort?: number;
  logId?: string;
}
export type LogFocus = Pick<NetworkEvent, 'at' | 'logId' | 'app'>;

export const timelineLabels: Record<TimelineKind, string> = {
  starting: '路由核心正在启动', running: '路由核心已就绪', stopping: '路由核心正在停止',
  stopped: '路由核心已停止', crashed: '路由核心意外退出', error: '路由核心启动或运行失败',
  'udp-active': '新连接切至 UDP 备用线路', 'tcp-restored': '新连接恢复使用 TCP',
  fresh: '握手多次无响应，后续请求单独建连', slow: '检测到持续慢上传', checking: '正在验证上传备用线路',
  backup: '新连接改用上传备用线路', 'no-improvement': '未确认备用线路更快，保持原线路',
  rollback: '备用线路无响应，已回到原节点', 'proxy-conflict': '系统代理设置与预期不一致',
  'proxy-restored': '系统代理已恢复', 'proxy-unknown': '无法核对系统代理', 'proxy-retry': '手动重新接管系统代理',
  deferred: '已暂存更改', applied: '已应用配置', discarded: '已撤销暂存更改', ready: '受保护的连接已结束',
  'control-offline': '暂时无法读取连接列表', 'control-online': '连接采样已恢复',
  'task-seen': '进入保护范围', 'task-ended': '连接离开采样列表', 'task-at-stop': '核心停止前仍有连接',
  sleep: '系统进入休眠', wake: '系统恢复运行',
  bookmark: '手动标记卡顿',
  handover:'网络变化，开始公网自检', 'link-ready':'公网自检完成', 'link-failed':'公网自检未通过',
  'hot-switch': '已切换公网节点，核心保持运行', review: '订阅更新等待确认', subscription: '订阅更新完成', reset: '已结束暂存',
};

export interface NetworkSnapshot {
  recovery?: import('./recovery').RecoveryStatus;
  proxy: ProxyCheck;
  pending?: DeferredStatus;
  events: NetworkEvent[];
  revision: number;
}
