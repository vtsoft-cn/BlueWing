# 如何完成公开发行验收

运行 `npm run release:status` 查看当前缺项。它只访问 GitHub 的公开设置接口，既不登录企业账号，也不拨号。普通 `npm run release:check` 是本地检查，不查询报告入口。JSON 清单记录静态确认，以下两项还会根据实时结果和验收记录自动计算。发版时只要还有一项待处理，就只保存草稿。

## 私密报告

仓库管理员在 [Advanced Security](https://github.com/vtsoft-cn/BlueWing/settings/security_analysis) 开启 Private vulnerability reporting。工作流会请求[匿名只读接口](https://api.github.com/repos/vtsoft-cn/BlueWing/private-vulnerability-reporting)，仅当 enabled 为布尔值 true 时认可。入口关闭、接口限流或超时均不会自动通过。若组织另有经核实的私密渠道，可按原方式填写静态证据。无需在 GitHub Secrets 中添加管理令牌。维护者还可从 [Security Advisories](https://github.com/vtsoft-cn/BlueWing/security/advisories) 复核表单。

## 传统 VPN

这是一套有人操作的验收流程。请在经授权的隔离 Windows x64 环境中，用当前代码生成并运行的 BlueWing、PowerShell 7 和测试账号执行。不要在 CI 或生产中的会话上操作。无参数执行 `npm run release:vpn` 只查看进度。

每次先断开被测 VPN，保持其他网络条件不变，分别完成以下两个验收流程。RAS 请选择 Windows IKEv2、L2TP/IPsec 或 SSTP，OpenConnect 请选择使用随包 openconnect.exe 的授权网关。所有密码和验证码只输入到客户端。

```powershell
npm run release:vpn -- ras
npm run release:vpn -- openconnect
```

1. 脚本记录当前网络基线。若已有同类进程或 BlueWing 电话簿条目，先换干净的测试环境。
2. 根据提示在 BlueWing 内连接，按授权保存测试凭据。确认能访问测试内网资源，核实流量确实从对应 VPN 经过。确认成功后输入 y。
3. 在客户端断开并等待恢复，重新连接，核对保存的凭据可用。根据隔离环境的测试计划验证异常恢复，最后断开。
4. 观察器只读取 RAS 条目状态或匹配随包二进制哈希的进程，以及路由、DNS 和系统代理。断开后它会对照基线。进程存在无法单独证明隧道和资源可用，凭据行为与异常场景也须由操作人核实。网络配置同时发生其他变化时请重新验收。

通过后，程序按协议增量写入 `docs/review/vpn-acceptance.json`，内容限于日期、协议、检查布尔值和代码指纹。不会写入网络基线、主机地址、用户名或凭据。单项失败或取消不会写入该次通过记录。复核后将该文件随代码提交，两类接入全部通过且指纹匹配时，下个版本自动识别。VPN 实现或验收工具变动后旧记录失效。

## 国内域名规则切换

当前版本使用 v2fly 的 `cn` 分类，来源见[规则记录](component-sources.md)。对比上一版按相同或父级后缀判断，旧版 110,534 个后缀中有 104,740 个未被新名单的后缀直接覆盖。此比较不包括完整域名、正则、IP 分流和其他规则，不能直接换算成访问失败率。

更新规则时，客户端从 BlueWing 仓库获取这份编译结果，单独缓存在 `rules/v2fly/`。旧版缓存保留但不再用于国内域名匹配，用户自定义路由和其他三份规则的更新来源保持不变。
