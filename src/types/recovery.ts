export type RecoveryReason = 'change'|'resume'|'manual';
export type RecoveryStage = 'checking'|'offline'|'dns'|'node'|'listener'|'ready'|'partial'|'protected'|'restored'|'failed';
export interface RecoveryStatus {
  reason: RecoveryReason;
  stage: RecoveryStage;
  at: number;
  attempt: number;
  retry?: boolean;
  literal?: boolean;
}
const stages:Record<RecoveryStage,string>={
  checking:'正在检查网络、DNS 和公网节点',
  offline:'底层网络暂不可用，联网后自动检查',
  dns:'公网节点域名解析失败',
  node:'公网节点 TCP 连接失败',
  listener:'本地代理端口暂不可用',
  ready:'网络正常，节点 TCP 可达',
  partial:'网络可用，UDP 线路需单独实测',
  protected:'企业接入使用中，已暂停公网自检',
  restored:'网络已恢复，公网代理已重新启动',
  failed:'公网代理尚未恢复，请手动连接',
};
export function describeRecovery(s: RecoveryStatus){
  return stages[s.stage]+(s.retry?'，稍后重试':'');
}
