<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/images/png/app-dark.png">
    <img src="src/images/png/app-light.png" width="84" height="84" alt="">
  </picture>
</p>

<h1 align="center">BlueWing Connect · 青翼连接</h1>

<p align="center">在 Windows 上统一管理企业 VPN、代理节点和应用流量。</p>

<p align="center">
  <a href="https://github.com/vtsoft-cn/BlueWing/releases/latest"><b>下载 Windows 版（x64）</b></a>
  · <a href="docs/README.md">使用文档</a>
  · <a href="CHANGELOG.md">更新日志</a>
</p>

## 主要功能

- **多 VPN 并行**　同时访问公司和客户的内网，可分别登录和断开。
- **智能分流**　自动识别网关下发的资源，内网走对应的 VPN，其他流量可直连或使用代理。
- **应用流量排行**　按上传、下载或合计排序，找出占用带宽的程序。

## 更多功能

| 功能 | 支持内容 |
| --- | --- |
| **VPN 接入** | EasyConnect、aTrust、原生 SoftEther、WireGuard（实验性） |
| **代理模式** | Windows 系统代理、TUN 虚拟网卡 |
| **路由规则** | 按域名、IP 或程序指定出口，拖拽调整优先级 |
| **节点管理** | 批量导入、订阅自动更新、延迟和带宽测试 |
| **线路切换** | 主线路异常时，新连接可自动使用备用线路 |
| **DNS 解析** | 自定义 DNS 服务器与 Hosts 映射 |
| **配置迁移** | 本地加密备份、WebDAV 存储与恢复 |

## 本地开发

桌面端使用 Electron、React 和 TypeScript。Electron 主进程管理连接和系统代理，两个 Go 内核分别负责路由分流和企业 VPN 隧道。

### 启动桌面端

推荐使用 Windows x64、Git、Node.js 24 和 npm 10 或更高版本。在 PowerShell 中运行以下命令。

```powershell
git clone https://github.com/vtsoft-cn/BlueWing.git
Set-Location BlueWing
npm ci
npm run build
npx electron dist/main/index.js
```

仓库的 `bin/` 已包含预编译内核、运行库和路由规则，开发桌面端可以直接使用。Release 附件中的桌面源码快照不含这些运行文件。

### 调试界面

首次构建完成后，关闭刚才启动的客户端。在仓库根目录打开两个 PowerShell 终端。

1. **终端一**　运行 `npm run dev`，保持 Vite 服务运行。
2. **终端二**　运行以下命令，让 Electron 加载开发页面。

```powershell
$env:VITE_DEV_SERVER_URL = 'http://localhost:5173'
npx electron dist/main/index.js
```

修改 React 页面后，界面会自动更新。修改主进程或预加载脚本后，需要重新执行 `npm run build` 并重启 Electron。调试结束后关闭第二个终端即可清除临时环境变量。

### 测试与打包

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行桌面端自动化测试 |
| `npm run test:vpn:integration` | 使用本地模拟服务和实际内核验证路由、DNS 与转发 |
| `npm run build` | 编译桌面端，输出到 `dist/` |
| `npm run dist:dir` | 生成免安装目录 `release/win-unpacked/` |
| `npm run dist` | 生成 Windows 安装包 `release/BlueWingConnect-Setup.exe` |

修改 Go 代码时，使用 Go 1.26.12，按需运行 `npm run build:routing-core` 或 `npm run build:vpn-core` 重建对应内核。更多测试命令见[开发指南](docs/development/README.md)。

本地打包不会上传文件。推送新版本标签后，GitHub Actions 会自动构建、验证并上传发行附件，详见[发版指南](docs/publishing/README.md)。

## 项目结构

```text
src/
  main/            Electron 主进程、VPN 会话和系统网络设置
  preload/         主进程与界面之间的通信接口
  renderer/        React 页面和组件
  __tests__/       桌面端测试
native/
  routing/         基于 sing-box 的路由内核
  vpn/             企业 VPN 协议和隧道
bin/               预编译内核、运行库和路由规则
build/             Windows 安装与维护资源
scripts/           测试、构建与发版脚本
android/           独立的 Android 客户端
docs/              使用指南、架构设计和发版说明
```

[架构导览](docs/development/architecture.md)按功能列出了主要源码入口。[Android 客户端](https://github.com/vtsoft-cn/BlueWing/tree/main/android)单独构建，支持 VLESS 公网代理和 SoftEther 企业接入两种模式。

## 反馈与许可

反馈问题时请附上版本号、复现步骤和脱敏后的错误信息。涉及安全漏洞时，请按[安全报告说明](SECURITY.md)私下反馈。

项目默认采用 [AGPL-3.0-only](LICENSE)。`src/` 下独立原创的桌面端代码也可选用 [MIT](src/README.md)。图标、内核、第三方组件和完整安装包不在这项 MIT 授权内。
