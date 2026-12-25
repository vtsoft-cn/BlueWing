<p align="center">
  <img src="src/images/png/bluewing.png" width="76" height="76" alt="BlueWing">
</p>

<h1 align="center">BlueWing Connect · 青翼连接</h1>

<p align="center">
  <b>开源企业 VPN 客户端，在 Windows 和 Android 上管理内网接入、代理订阅与应用分流。</b><br>
  An open-source VPN client for EasyConnect, aTrust and SoftEther with split tunneling and per-app traffic monitoring.
</p>

<p align="center">
  <a href="https://github.com/vtsoft-cn/BlueWing/releases/latest"><b>下载 Windows 版（x64）</b></a>
  · <a href="android/README.md">Android 预览版</a>
  · <a href="docs/README.md">使用文档</a>
  · <a href="CHANGELOG.md">更新日志</a>
  · <a href="docs/guide/english.md">English</a>
</p>

<p align="center">
  <a href="docs/media/windows.mp4?raw=true"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/windows-dark.png"><img src="docs/media/windows.webp" width="75%" alt="Windows 演示，回看带宽峰值、查看应用线路、添加网站分流规则并切换主题"></picture></a>
  <a href="docs/media/android.mp4?raw=true"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/android-dark.png"><img src="docs/media/android.webp" width="22%" alt="Android 演示，浏览节点、订阅和企业 VPN，切换主题并查看连接动效"></picture></a>
</p>

<p align="center">
  <a href="docs/media/windows.mp4?raw=true">Windows 录屏 · 24 秒</a>
  &nbsp; · &nbsp;
  <a href="docs/media/android.mp4?raw=true">Android 录屏 · 32 秒</a>
  <br><sub>录屏使用本地演示数据。点击预览图可下载高清 MP4。</sub>
</p>

## 能做什么

- **同时访问多个内网**　在 Windows 上分别连接公司和客户的 VPN，按网关下发的域名和网段选择隧道。企业域名优先交给对应的企业 DNS 解析。
- **让指定网站或应用直连**　在「网站分流」输入 `*.example.com` 或 `192.168.*`，选择「排除代理」。也可以按应用指定直连、代理或阻止。
- **找出谁在占用带宽**　拖动首页曲线回看峰值时的应用排行。在「网络工具 → 流量路径」选中应用，查看它走了哪条线路、用了多少流量。

## 平台与功能

| 功能 | Windows x64 | Android 8.0+ 预览版 |
| --- | --- | --- |
| 企业 VPN | 深信服 EasyConnect、aTrust、原生 SoftEther，支持多接入并行。WireGuard 为实验功能 | EasyConnect、aTrust、SoftEther，公网代理与企业 VPN 共用一条系统隧道 |
| 节点与订阅 | 基于 sing-box，支持 VLESS、Hysteria 2 等协议、订阅更新、延迟和带宽测试、备用线路 | VLESS 链接、HTTPS 订阅、收藏、延迟测试 |
| 智能分流 | 系统代理、TUN、网站和应用规则、通配符 DNS 映射 | 企业域名和网段分流，可排除不走公网代理的应用 |
| 流量与诊断 | 实时曲线、应用排行、线路明细、连接诊断、运行日志 | 流量曲线、应用排行、连接日志和网关请求详情 |
| 主题与动效 | 12 套主题、动态插画、自定义背景、分区透明度 | 共用 12 套主题、底栏滑选、自定义连接按钮与玻璃效果 |
| 配置迁移 | 节点与订阅导入导出、本机加密备份、WebDAV | 导入兼容的节点与订阅、同一安装内加密恢复 |

<details>
<summary><b>查看 Windows 深浅色首页和主题设置</b></summary>

![Windows 深色首页，显示代理、企业 VPN、实时流量和应用排行](docs/media/windows-dark.png)

![Windows 浅色首页](docs/media/windows-light.png)

![Windows 主题库与外观设置](docs/media/windows-themes.png)

</details>

<details>
<summary><b>查看 Android 主题与首页截图</b></summary>

![Android 主题预览、雪山晴空的明暗外观与深海鲸影](docs/media/android-themes.png)

</details>

## 开始使用

**Windows**　在[最新正式版](https://github.com/vtsoft-cn/BlueWing/releases/latest)的 Assets 中下载以 `-Setup.exe` 结尾的安装包。安装后按需要选择入口。

| 你想做什么 | 从这里开始 |
| --- | --- |
| 连接公司网络 | 打开「VPN 接入 → 新增接入」，填写公司提供的网关和账号，按提示认证。[连接与排查](docs/guide/connections.md) |
| 使用已有节点 | 从「节点」导入链接或在「订阅」添加订阅地址，回到首页选择出口 |
| 设置网站或应用的出口 | 进入「网站分流」或「应用分流」。[通配符与优先级](docs/guide/routing.md) |
| 换电脑或手机 | 在「设置 → 备份」导出配置。文件含节点凭据和订阅地址，请仅在自己的设备间传递。[备份与恢复](docs/guide/backup.md) |

**Android**　目前提供[源码与构建指南](android/README.md)，支持 ARM64 手机和 x86_64 模拟器。手机端切换公网代理与企业 VPN 时，需要先断开当前隧道。

BlueWing 不提供账号、代理节点或订阅服务。请使用获授权的网关和配置。网关的认证策略可能影响兼容性，详见[本机数据与隐私](PRIVACY.md)。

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
| `npm run build` 后运行 `npm run test:desktop:ui` | 使用模拟数据检查桌面交互、主题、动效和窗口布局 |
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

[架构导览](docs/development/architecture.md)按功能列出了主要源码入口。[Android 开发指南](android/README.md)介绍了原生内核构建、APK 打包和离线验收。

## 反馈与许可

反馈问题时请附上版本号、复现步骤和脱敏后的错误信息。涉及安全漏洞时，请按[安全报告说明](SECURITY.md)私下反馈。

项目默认采用 [AGPL-3.0-only](LICENSE)。`src/` 下独立原创的桌面端代码也可选用 [MIT](src/README.md)。图标、内核、第三方组件和完整安装包不在这项 MIT 授权内。
