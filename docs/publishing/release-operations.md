# 如何完成公开发行验收

运行 `npm run release:status` 查看当前缺项。它只访问 GitHub 的公开设置接口，既不登录企业账号，也不拨号。普通 `npm run release:check` 是本地检查，不查询报告入口。JSON 清单记录静态确认，私密报告入口以在线检查结果为准。发版时只要还有一项待处理，就只保存草稿。

## 私密报告

仓库管理员在 [Advanced Security](https://github.com/vtsoft-cn/BlueWing/settings/security_analysis) 开启 Private vulnerability reporting。工作流会请求[匿名只读接口](https://api.github.com/repos/vtsoft-cn/BlueWing/private-vulnerability-reporting)，仅当 enabled 为布尔值 true 时认可。入口关闭、接口限流或超时均不会自动通过。若组织另有经核实的私密渠道，可按原方式填写静态证据。无需在 GitHub Secrets 中添加管理令牌。维护者还可从 [Security Advisories](https://github.com/vtsoft-cn/BlueWing/security/advisories) 复核表单。

## 接入范围

当前桌面端提供 EasyConnect、aTrust、原生 SoftEther 和实验性 WireGuard。Windows RAS 与 OpenConnect 不再随桌面端提供，发版无需连接真实网关。旧配置仍可备份和删除，不会自动发起连接。曾通过 L2TP、SSTP 或 OpenVPN 兼容端点配置的 SoftEther 可以通过“新增接入”另建原生 SoftEther 配置，需服务器支持原生协议。

本地运行 `npm test` 和 `node --test scripts/github-release.test.cjs`。推送版本标签后，Windows 流水线自动运行回归、重建、打包和发行条件检查。测试通过不代表所有企业网关均已实测。

## 国内域名规则切换

当前版本使用 v2fly 的 `cn` 分类，来源见[规则记录](component-sources.md)。对比上一版按相同或父级后缀判断，旧版 110,534 个后缀中有 104,740 个未被新名单的后缀直接覆盖。此比较不包括完整域名、正则、IP 分流和其他规则，不能直接换算成访问失败率。

更新规则时，客户端从 BlueWing 仓库获取这份编译结果，单独缓存在 `rules/v2fly/`。旧版缓存保留但不再用于国内域名匹配，用户自定义路由和其他三份规则的更新来源保持不变。
