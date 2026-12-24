# Windows 架构导览

桌面端使用 React 和 Electron。主进程根据用户配置生成路由规则，并分别管理公网分流和企业隧道。Android 项目有独立的构建入口。

```mermaid
flowchart TD
    UI[React 界面] -->|预加载接口与 IPC| Main[Electron 主进程]
    Main --> State[配置、凭据与备份]
    Main --> Windows[系统代理和 TUN]
    Main -->|分流配置| Routing[sing-box 路由核心]
    Main -->|认证和会话| VPN[企业 VPN 核心]
    Routing --> Local[本机直连]
    Routing --> Proxy[公网代理]
    Routing -->|匹配公司资源| VPN
```

## 从问题找到代码

| 问题 | 主要入口 |
| --- | --- |
| 页面渲染与交互 | [页面](../../src/renderer/pages/)和[组件](../../src/renderer/components/) |
| IPC 权限和进程通信 | [预加载接口](../../src/preload/index.ts)、[主进程入口](../../src/main/index.ts)、[安全模块](../../src/main/security/) |
| 路由规则与节点切换 | [配置生成](../../src/main/core/ConfigGenerator.ts)、[选择节点](../../src/main/core/ProxySelectionService.ts)、[核心生命周期](../../src/main/core/SingBoxManager.ts) |
| 企业 VPN 登录与资源 | [多接入管理](../../src/main/vpn/CorporateVpnManager.ts)、[单条会话](../../src/main/vpn/CorporateVpnSession.ts)、[分流策略](../../src/main/vpn/CorporatePolicy.ts) |
| Windows 网络接管与退出恢复 | [系统模块](../../src/main/system/)、[代理生命周期](../../src/main/system/ProxyLifecycle.ts) |
| 数据存储、导入与迁移 | [数据库](../../src/main/db/Database.ts)、[备份服务](../../src/main/db/backup/)、[数据目录](../../src/main/system/DataDirResolver.ts) |
| 日志、测速、订阅与同步 | [日志管理](../../src/main/log/LogManager.ts)、[网络服务](../../src/main/net/) |

## 两个内核

- [路由核心](../../native/routing/)负责转发和规则匹配。可以通过选择器完成的节点切换不必重启核心。改动监听端口或其他运行配置时，已有连接可能中断。
- [企业 VPN 核心](../../native/vpn/)负责企业协议和隧道。桌面端通过 [VpnCoreProcess](../../src/main/vpn/VpnCoreProcess.ts) 调用它，并将企业资源交给[分流配置模块](../../src/main/vpn/CorporateConfig.ts)处理。
- 实验性 WireGuard 走路由核心，入口在 [VpnEngineManager](../../src/main/system/vpn/VpnEngineManager.ts)。

## 目录约定

`src/` 放桌面源码和自动化测试，`native/` 放两个 Go 工程，`bin/` 放随包运行文件，`build/` 放安装和维护资源。脚本集中在 `scripts/`，GitHub 工作流在 `.github/`。历史手动测试在 `tests/manual/`。生成的工作副本和诊断输出留在本地。

[本地开发](README.md) · [多 VPN 接入设计](../design/multi-vpn-access.md)
