# 更新日志

[所有发行版本](https://github.com/vtsoft-cn/BlueWing/releases)

## [v1.1.0](https://github.com/vtsoft-cn/BlueWing/releases/tag/v1.1.0)

**🌟 版本亮点**

- Windows 和 Android 界面全面重构，统一了导航、图标和动效。在首页就能管理连接、切换节点、查看实时流量。
- 一个客户端管理 EasyConnect、aTrust、SoftEther 和代理订阅。Windows 支持多个企业 VPN 同时在线，公网节点可独立切换。
- 首次提供正式签名的 Android APK。底栏支持按住滑选、松手切页，随时可以进入设置。

**✨ 新增**

- 12 套主题，连接状态融入场景。「琥珀唱片」连接时落针旋转，断开时抬针归位。
- Windows 支持流量峰值回看，拖动曲线即可查看当时哪些应用占用了带宽。
- Windows 网站分流和 DNS 映射支持通配符，一条 *.example.com 规则就能覆盖主域名和所有子域名。
- 两端新增版本提醒和更新详情。Windows 可在应用内查看下载进度，Android 通过浏览器下载 APK。

**🚀 优化**

- 节点和订阅可直接粘贴或从文件导入，订阅卡片显示服务商提供的用量和到期时间。
- 支持自定义背景和玻璃效果，Windows 可分区调节透明度。
- 运行日志按操作展示各阶段耗时、原始报错和网关请求与响应。

**🔧 修复**

- 修复大量日志导致的卡顿，以及切换应用时流量详情闪烁的问题。

## [v1.0.1](https://github.com/vtsoft-cn/BlueWing/releases/tag/v1.0.1)

**✨ 新增**

- 应用流量排行
- 路由规则拖拽排序

**🚀 优化**

- aTrust 登录验证流程
- 网络故障自动切换

**🔧 修复**

- 退出后系统代理未恢复
- 部分 EasyConnect 资源无法识别

**🗑️ 移除**

- Windows RAS、OpenVPN 和 OpenConnect 接入（保留旧配置）

## [v1.0.0](https://github.com/vtsoft-cn/BlueWing/releases/tag/v1.0.0) · 预览版

**✨ 新增**

- 多 VPN 连接管理
- 企业内网与公网智能分流
- EasyConnect、aTrust 和 SoftEther 接入

[早期开发记录](docs/review/development-log.md)
