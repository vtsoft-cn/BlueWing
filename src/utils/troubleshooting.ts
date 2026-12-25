/** Evidence-based hints are separate from the gateway's original message. */
const suggestions: [RegExp, string][] = [
  [/\b75500503\b|ATRUST_TRUSTED_ENDPOINT_REQUIRED/i, '网关要求可信终端。请使用公司批准的 aTrust 客户端完成设备登记，并请管理员确认当前终端是否获准接入。'],
  [/\b20004\b|invalid username or password|AUTH_FAILED/i, '请核对登录域、账号和密码。连续被拒绝时先停止重试，联系管理员检查账号状态。'],
  [/AUTH_CHALLENGE_EXPIRED|AUTH_TIMEOUT/i, '本轮验证已超时。重新连接后核对验证方式和设备时间，使用新一轮验证码。'],
  [/RESOURCE_SCHEMA_UNSUPPORTED|RESOURCE_RESPONSE_INVALID/i, '失败发生在读取资源清单时。查看本次操作的 HTTP 状态、内容类型和资源格式，确认网关是否返回登录页或不支持的清单。'],
  [/RESOURCE_RULE_INVALID|RESOURCE_LIMIT_EXCEEDED/i, '按原错误中的规则序号检查地址、端口和范围，核对同次资源报告中的数量与解析结果。'],
  [/RESOURCE_EMPTY/i,'网关没有返回可用的分流规则，请管理员检查这个账号的资源授权。'],
  [/TLS_CERT_CHANGED/i,'证书和上次记录不一致，请核实网关地址及证书是否已轮换。'],
  [/TLS_CERT_EXPIRED|TLS_CERT_NOT_YET_VALID|certificate has expired/i, '请确认设备时间与时区，再核对证书有效期。'],
  [/TLS_UNTRUSTED|x509:|certificate verify failed|证书校验失败/i,'核对报错阶段对应的网关或隧道主机名、证书链与企业 CA。'],
  [/EADDRINUSE|LOCAL_PORT_IN_USE|address already in use/i,'检查报错端口是否被其他进程占用，释放端口或在设置中改用空闲端口。'],
  [/ENOTFOUND|ERR_NAME_NOT_RESOLVED|no such host|域名解析失败/i,'检查当前 DNS 与企业 VPN 状态，确认域名应由本机还是企业网络解析。'],
  [/ECONNREFUSED|connection refused|GATEWAY_UNREACHABLE/i,'核对日志中的网关与端口，确认当前网络能够到达该入口。'],
  [/VPN_TRANSPORT_DOWN|connection reset by peer|broken pipe|unexpected EOF/i,'查看断开前的出口切换和重试记录，核对网关空闲超时、底层网络变化与对端关闭时间。'],
  [/POLICY_APPLY_FAILED|ROUTING_PREPARE_FAILED/i,'查看本次分流与本地端口检查结果，确认代理核心正在运行且接入规则已应用。'],
  [/HTTP 429\b/i,'服务端限制了请求频率，请等待后再更新。'],
  [/HTTP (401|403)\b/i,'服务端拒绝了请求，请核对订阅是否到期或账号的访问权限。'],
  [/ETIMEDOUT|i\/o timeout|下载超时/i,'检查失败步骤和目标端口，比较系统网络与当前代理的请求结果。'],
];
export function troubleshooting(evidence: string) {
  return suggestions.find(([match]) => match.test(evidence))?.[1];
}
