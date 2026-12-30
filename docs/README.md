# BlueWing 文档

## 使用客户端

| 需要解决的问题 | 指南 |
| --- | --- |
| 看一分钟操作演示 | [Windows 实录](media/windows.mp4?raw=true) · [Android 实录](media/android.mp4?raw=true) |
| 在手机上导入订阅、连接企业 VPN 或调整外观 | [Android 使用与构建](../android/README.md) |
| 选择 Linux 安装包，在桌面或服务器上运行 | [Linux 桌面版与网页管理端](linux.md) |
| 连接公司 VPN、选择系统代理或 TUN、检查内网访问 | [连接与排查](guide/connections.md) |
| 指定网站和程序的出口、处理地址冲突、设置备用线路 | [路由与自动切换](guide/routing.md) |
| 迁移配置、备份凭据、了解本地数据目录 | [数据与备份](guide/backup.md) |
| 了解测速、诊断和数据处理方式 | [隐私说明](../PRIVACY.md) |
| 运行官方 EasyConnect 时遇到网络问题 | [共存诊断](design/easyconnect-coexistence-diagnostics.md) |

## 开发与发版

- [本地开发](development/README.md) · 安装依赖、运行桌面端、测试和打包
- [架构导览](development/architecture.md) · 进程关系、源码入口与数据流
- [脚本索引](../scripts/README.md) · 常用命令与对应文件
- [发版指南](publishing/README.md) · 版本标签、更新说明和发布条件
- [构建与来源核验](publishing/component-sources.md) · 还原内核、规则及第三方依赖
- [许可范围](../COPYRIGHT.md) · 桌面源码、图标、内核和第三方组件

## 实现细节

[客户端体验与同类项目对照](review/client-experience-2026-12-29.md)记录了桌面端的切线、企业接入排查、订阅提示及后续建议。

企业网络的实现从[多 VPN 接入](design/multi-vpn-access.md)、[私网路径选择](design/automatic-private-routing.md)和[网络恢复与 DNS](design/network-recovery-and-dns-consistency.md)读起。单个协议可查阅 [SoftEther](design/softether-access-implementation.md) 和 [aTrust](design/atrust-diagnostics-and-upstream-review.md) 的设计记录。

[设计资料](design/)含早期方案和测试计划，[历史记录](review/)保留各阶段的排查结果。当前功能以对应版本的[更新日志](../CHANGELOG.md)和使用指南为准。
