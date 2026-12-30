<p align="center">
  <img src="src/images/png/bluewing.png" width="76" height="76" alt="BlueWing">
</p>

<h1 align="center">BlueWing Connect · 青翼连接</h1>

<p align="center">
  <b>一个客户端，统一管理深信服 EasyConnect、aTrust、SoftEther 和代理订阅。</b><br>
  Windows 上可以同时连接公司和客户的 VPN，访问公网时照常直连或走代理。<br>
  <sub>Open-source VPN client for Windows, Android and Linux. Manage corporate VPNs and proxy subscriptions in one app.</sub>
</p>

<p align="center">
  <a href="https://github.com/vtsoft-cn/BlueWing/releases/latest"><b>下载 Windows、Android 和 Linux 安装包</b></a>
  · <a href="docs/linux.md">Linux 桌面版与网页管理端</a>
  · <a href="#开始使用">快速开始</a>
  · <a href="docs/README.md">使用文档</a>
  · <a href="CHANGELOG.md">更新日志</a>
  · <a href="docs/guide/english.md">English</a>
</p>

<p align="center">
  <a href="docs/media/windows.mp4?raw=true"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/windows-dark.png"><img src="docs/media/windows.webp" width="75%" alt="Windows 实录，调整企业 VPN 顺序、核对公司网址、从订阅切换节点和查看应用流量"></picture></a>
  <a href="docs/media/android.mp4?raw=true"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/android-dark.png"><img src="docs/media/android.webp" width="22%" alt="Android 实录，切换节点、拖动流量曲线、滑选底栏和预览主题"></picture></a>
</p>

<p align="center">
  <a href="docs/media/windows.mp4?raw=true"><b>Windows 实录 · 1 分 01 秒</b></a>
  &nbsp; · &nbsp;
  <a href="docs/media/android.mp4?raw=true"><b>Android 实录 · 1 分 04 秒</b></a>
  <br><sub>点击预览图下载带中文字幕和章节的 MP4。录自 <a href="https://github.com/vtsoft-cn/BlueWing/releases/tag/v1.2.1">v1.2.1</a> 客户端，账号、线路和流量均为离线演示数据。</sub>
</p>

## 企业 VPN 和代理订阅，一起管理

公司用 EasyConnect，研发环境用 aTrust，客户提供了 SoftEther 账号。把它们分别存进 **VPN 接入**，再把平时用的代理链接加到 **订阅**。在 Windows 上，连接客户网络时可以保持公司 VPN 在线，切换公网节点也不用重新登录内网。

| 企业 VPN 接入 | 代理订阅 |
| --- | --- |
| ![Windows 企业 VPN 列表，EasyConnect 和 SoftEther 同时在线，检查公司网址匹配的接入](docs/media/windows-vpn.png) | ![Windows 订阅列表，展示节点数量、剩余有效期、流量用量和导入入口](docs/media/windows-subscriptions.png) |
| 在「查公司网址或 IP」输入 `work.example.org:443`，就能看到哪条接入规则生效。查询只在本机进行。 | 点订阅卡片上的节点数量，直接查看该订阅的线路。服务商提供用量和到期时间时，卡片会一并显示。 |

**以 Windows 上的一次远程办公为例**

- 从公司 Git 拉代码、登录客户系统时，BlueWing 按域名和网段把请求送进对应的 VPN。企业域名优先使用对应的企业 DNS。
- 同时开视频会议、查外部文档，可以让会议软件直连、文档网站走代理。网站分流支持 `*.example.com` 和 `192.168.*`。
- 网络突然变慢时，拖动首页流量曲线，查看高峰时哪些应用在下载。打开「网络工具 → 流量路径」还能看到每个应用的实际线路和用量。
- 同一个网站在两种模式下速度差很多时，打开[网站实测](docs/guide/connections.md#网站访问实测)，看时间主要花在解析、建连、加密握手还是等待响应。实测期间可以继续使用当前连接。

## 平台与功能

可在设备间[扫码同步节点、订阅和主备配对](docs/guide/backup.md#扫码同步)，也可[预览与撤销分流改动、按应用排查、按用途选线和检查换网恢复](docs/guide/connections.md#公网分流和选线)。下表对比 Windows 与 Android，Linux 桌面和无桌面服务器的功能见 [Linux 使用指南](docs/linux.md)。

| 功能 | Windows x64 | Android 8.0+ |
| --- | --- | --- |
| 企业 VPN | 深信服 EasyConnect、aTrust、原生 SoftEther，支持多接入并行。WireGuard 为实验功能 | EasyConnect、aTrust、SoftEther，公网代理和企业 VPN 可切换使用 |
| 节点与订阅 | 基于 sing-box，支持 VLESS、Hysteria 2 等协议、订阅变更预览、延迟和带宽测试、备用线路 | VLESS 链接、HTTPS 订阅、收藏、延迟测试 |
| 智能分流 | 系统代理、TUN、网站和应用规则、通配符 DNS 映射、长任务保护 | [国内网站直连、指定应用直连](android/README.md#国内网站和应用直连)，企业域名和网段单独分流 |
| 流量与诊断 | 实时曲线、应用排行、线路明细、网站访问实测、系统代理冲突检查、故障回看、原始日志录制 | 流量曲线、应用排行、连接日志和网关请求详情 |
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

![Android 首页、企业接入列表、主题设置与雪山晴空](docs/media/android-themes.png)

</details>

## 开始使用

在 [GitHub Releases](https://github.com/vtsoft-cn/BlueWing/releases/latest) 的 **Assets** 中按设备选一个安装包。账号、网关和代理订阅需自行提供。

| 设备 | 下载文件 | 安装后 |
| --- | --- | --- |
| Windows x64 | `BlueWing-版本-Setup.exe` | 从「VPN 接入」添加公司网络，或从「订阅」导入代理节点 |
| Android 8.0 及以上 | `BlueWing-版本-Android.apk` | 手机和平板共用，支持 ARM64 和 x86_64。在「企业」添加公司 VPN，在「节点 → 订阅管理」添加订阅 |
| Linux 桌面 | `BlueWing-版本-Linux-Desktop-架构.deb` 或 `.tar.gz` | Ubuntu 和 Debian 优先选 `.deb`，按处理器选择 x64 或 arm64 |
| Linux 无桌面服务器 | `BlueWing-版本-Linux-Web-架构.tar.gz` | [在本机生成管理密码](docs/linux.md)，通过浏览器管理服务器上的代理和企业接入 |

**更新应用**　发现新版本时，Windows 左下角会出现下载图标，Android 的「设置」会亮起提示点。在「设置 → 关于」查看更新内容，选择下载和安装时间。

**Windows 常用操作**

| 你想做什么 | 从这里开始 |
| --- | --- |
| 第一次连接公司网络 | 打开「VPN 接入」，选公司使用的客户端。服务器地址可以粘贴 HTTPS 登录链接，只填域名或 IP 默认用 `443`。已有配置时先点「新增接入」。[接入步骤](docs/guide/connections.md#连接公司网络) |
| 导入订阅、切换线路 | 打开「节点 → 导入节点或订阅」，粘贴链接。以后按 `Ctrl+K` 搜索名称或地区，用方向键选择，回车确认 |
| 昨天能连，今天报错 | 在该接入的「连接日志」里点「对比上次成功」，查看两次连接从哪一步开始不同，核对网关返回的错误原文。[排查步骤](docs/guide/connections.md#连接失败时怎么查) |
| 设置网站或应用的出口 | 进入「网站分流」或「应用分流」。[通配符与优先级](docs/guide/routing.md) |
| 排查应用反复重连 | Windows 打开「网络工具 → 故障回看」，选择应用，点击事件查看前后 30 秒的[原始日志](docs/guide/connections.md#应用反复重连) |
| 换电脑或手机 | 在「设置 → 备份 → 扫码同步」生成同步码，目标设备核对后选择合并或覆盖。配置较多也可用文件。[备份与恢复](docs/guide/backup.md) |

**Android**　同一时间使用一条系统 VPN 隧道。切换公网代理和企业 VPN 时，按提示断开当前连接。首次安装或从调试版迁移前，请看 [Android 安装说明](android/README.md)。

请仅使用获授权的配置。部分网关要求特定客户端或可信终端，接入前请确认公司策略。详见[连接与排查](docs/guide/connections.md)和[本机数据与隐私](PRIVACY.md)。

**扫码同步**　两台设备都需要支持此功能的版本。打开「扫码同步」，一台点「发送 → 生成同步码」，另一台点「接收 → 打开摄像头」。可传公网节点、订阅和主备配对，保留接收端的网站分流、应用分流、DNS 和企业 VPN。同步码含明文凭据，请勿分享。[各端入口与支持范围](docs/guide/backup.md#扫码同步)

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

仓库的 `bin/` 已包含预编译内核、运行库和路由规则，开发桌面端可以直接使用。Release 附件中的源码快照不含这些运行文件。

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
| `npm run build` 后运行 `npm run test:network:ui` | 检查订阅预览、长任务保护、系统代理冲突和故障回看 |
| `npm run test:vpn:integration` | 使用本地模拟服务和实际内核验证路由、DNS 与转发 |
| `npm run build` | 编译桌面端，输出到 `dist/` |
| `npm run dist:dir` | 生成免安装目录 `release/win-unpacked/` |
| `npm run dist` | 生成 Windows 安装包 `release/BlueWingConnect-Setup.exe` |

修改 Go 代码时，使用 Go 1.26.12，按需运行 `npm run build:routing-core` 或 `npm run build:vpn-core` 重建对应内核。更多测试命令见[开发指南](docs/development/README.md)。

本地打包不会上传文件。推送新版本标签后，GitHub Actions 会构建 Windows 安装包、签署 Android APK 并打包两种架构的 Linux 桌面版与网页管理端，完成校验后统一发布。详见[发版指南](docs/publishing/README.md)。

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
