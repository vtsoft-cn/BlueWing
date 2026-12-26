import type { VpnProfile, VpnState } from '../../types/corporateVpn';

export const labels: Record<VpnState['state'], string> = {
  idle: '未连接',
  starting: '正在准备',
  authenticating: '正在认证',
  waiting_user: '等待验证',
  applying_policy: '正在应用分流',
  connected: '已连接',
  failed: '连接失败',
  stopping: '正在断开',
  reconnect_wait: '等待重试',
};
export const errorLabels: Record<string, string> = {
  TLS_CERT_CHANGED:
    '网关证书与之前记录的不一致，已停止发送登录信息。请检查网关地址，并确认是否更换过证书。',
  TLS_CERT_EXPIRED: '网关证书已过期，请检查系统时间或联系网关管理员更新证书。',
  TLS_CERT_NOT_YET_VALID: '网关证书尚未生效，请检查电脑的日期和时间。',
  TLS_UNTRUSTED:
    '网关证书不受信任或名称不匹配。请在高级选项中配置 CA，或核对服务器证书。',
  AUTH_OR_TUNNEL_FAILED: '认证或隧道建立失败，请核对账号、认证方式和网关要求。',
  RESOURCE_FETCH_FAILED: '获取企业资源清单失败。请在错误详情中查看请求或读取失败的原因。',
  RESOURCE_HTTP_ERROR: '网关未正常返回企业资源清单。请查看错误详情中的 HTTP 状态码。',
  RESOURCE_RESPONSE_INVALID: '网关返回的内容不是完整的企业资源清单。请查看错误详情和资源日志。',
  RESOURCE_SCHEMA_UNSUPPORTED: '暂时无法识别网关下发的资源格式。请查看错误详情中的字段说明。',
  RESOURCE_RULE_INVALID: '网关下发的分流规则有误，已停止应用。请查看错误详情中的规则位置。',
  RESOURCE_LIMIT_EXCEEDED: '网关下发的资源超出处理上限。请查看错误详情中的具体限制。',
  RESOURCE_EMPTY: '网关没有下发可用的分流规则或静态域名映射，请确认账号的资源授权。',
  ATRUST_SESSION_EXPIRED: 'aTrust 登录已过期，请重新连接并完成身份验证。',
  ATRUST_NO_REACHABLE_NODE: 'aTrust 网关已认证，但没有可用的接入线路。请检查网络后重新连接。',
  ATRUST_TRUSTED_ENDPOINT_REQUIRED: '网关要求可信终端，当前接入未通过终端识别（75500503）。这一步发生在密码认证之后；请使用官方 aTrust 客户端完成接入，当前协议暂不兼容此网关要求。',
  GATEWAY_UNREACHABLE: '无法连接网关，请检查服务器地址、端口和物理网络。',
  AUTH_TIMEOUT: '认证等待超时，请重新连接。',
  ROUTING_PREPARE_FAILED: '分流准备未完成，VPN 尚未登录。请检查代理核心日志后重试；原有节点和接入配置已保留。',
  AUTH_CHALLENGE_EXPIRED: '验证码已过期，请重新连接。',
  AUTH_METHOD_UNSUPPORTED:
    '当前认证方式尚不支持，请编辑配置并选择已支持的方式。',
  CORE_EXITED: 'VPN 组件已退出，已知接入资源保持保护，请重新连接。',
  PUBLIC_CORE_CHANGED: '本地分流服务已中断，已知公司资源仍保持保护。服务恢复后请重新连接 VPN。',
  POLICY_APPLY_FAILED: '隧道已就绪，但尚未确认分流生效，请检查日志后重新连接。',
  VPN_TRANSPORT_DOWN: 'VPN 隧道已断开，请重新连接。',
  AUTH_FAILED: '账号或密码验证失败，请核对密码与认证方式。',
  SOFTETHER_HUB_NOT_FOUND: '未找到 Virtual HUB，请核对名称及大小写。',
  SOFTETHER_DHCP_FAILED: 'SoftEther 已认证，但未能获取虚拟地址，请检查网关 DHCP 配置。',
  SOFTETHER_TRANSPORT_UNSUPPORTED: '网关要求的传输方式暂不支持，需要启用单连接加密 TCP 模式。',
  SOFTETHER_CLIENT_VERSION_UNSUPPORTED: '网关要求的客户端协议版本高于当前兼容范围，请更新 BlueWing 或使用受支持的客户端。',
};

export function quickAction(state: VpnState['state']) {
  switch (state) {
    case 'idle': return '连接';
    case 'failed': return '重试';
    case 'connected': return '断开';
    case 'stopping': return '断开中';
    default: return '取消';
  }
}

export function needsPassword(profile: VpnProfile, saved: boolean, state?: VpnState) {
  if (profile.authMethod === 'auth/smsCheckCode') return false;
  if (!saved) return true;
  return state?.state === 'failed' && [
    'AUTH_FAILED', '请输入密码', 'AUTH_OR_TUNNEL_FAILED',
  ].includes(state.error || '');
}

export function aTrustExpiresAt(health: VpnState['atrustHealth']): number {
  return health ? (health.nextProbeAt || health.lastCheckedAt + 60_000) + 30_000 : 0;
}

/** Keep connection lifecycle and endpoint reachability separate. */
export function aTrustWarning(health: VpnState['atrustHealth'], now = Date.now()): string | undefined {
  if (!health || now >= aTrustExpiresAt(health)) return '线路待验证';
  if (health.failedGroups === health.groups) return '线路暂不可达';
  if (health.failedGroups > 0) return '部分线路异常';
  if (health.sessionRetrying) return '会话待确认';
}
