# 脚本索引

从仓库根目录运行下列命令。首次运行请先阅读[本地开发](../docs/development/README.md)。完整的 npm 命令以 [package.json](../package.json) 为准。

## 构建

| 命令 | 入口 |
| --- | --- |
| `npm run build:vpn-core` | [企业 VPN 内核](build-vpn-core.cjs) |
| `npm run build:routing-core` | [分流内核](build-routing-core.cjs) |
| `npm run dist` | [Windows x64 打包](windows-installer.cjs) · [安装包核验](verify-network-release.cjs) · [便携数据保护](preserve-data.js) |
| `npm run public:source` | [Windows、Android 和 Linux 源码快照](public-source.cjs) |
| Android 发版 | [构建与检查](build-android-ci.ps1) · [移动内核依赖与许可](android-notices.cjs) · [APK 签名和验证](sign-android.ps1) |

## 回归和诊断

| 范围 | 入口 |
| --- | --- |
| 应用逻辑和本地集成 | [自动化测试](../src/__tests__/) |
| 接入流程 | [VPN 页面](vpn-access-ui-smoke.cjs)、[状态切换](vpn-state-ui-smoke.cjs)、[内核测试](test-vpn-core.cjs) |
| 主题和动效 | 构建后运行 [桌面交互验收](desktop-ui-smoke.cjs)。[生成 Android 主题资源](render-android.cjs) · [生成 Linux 网页插画](render-web-art.cjs) · [生成品牌图标](render-brand.cjs) |
| 桌面行为 | [启动](startup-smoke.cjs)、[渲染安全](security-renderer-smoke.cjs)、[备份导入](backup-import-smoke.cjs) |
| 路由和流量 | [路由页面](routing-ui-smoke.cjs)、[连接恢复](pool-recovery-smoke.cjs)、[流量排行](traffic-ranking-smoke.cjs) |
| 安装维护 | [网络恢复测试](test-network-maintenance.ps1)、[安装包核验](verify-network-release.cjs) |
| 官方 EasyConnect 共存 | 先读[诊断指南](../docs/design/easyconnect-coexistence-diagnostics.md)，再按需使用 [PowerShell 工具](diagnose-easyconnect.ps1) |

## 自动发版

按[发版指南](../docs/publishing/README.md)操作。发版流程先生成[许可清单](release-inventory.cjs)，再[核验组件](release-components.cjs)、[检查发行条件](release-check.cjs)和[生成 GitHub Release](github-release.cjs)。运行 `node --test scripts/github-release.test.cjs` 可以在不发布的情况下验证模板与附件逻辑。
