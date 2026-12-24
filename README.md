<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/images/png/app-dark.png">
    <img src="src/images/png/app-light.png" width="94" height="94" alt="">
  </picture>
</p>

<h1 align="center">BlueWing Connect · 青翼连接</h1>

<p align="center">一个 Windows 客户端，同时管理企业 VPN 和日常上网。</p>

<p align="center">
  <a href="https://github.com/vtsoft-cn/BlueWing/releases/latest"><b>下载 Windows 版（x64）</b></a>
  · <a href="docs/README.md">使用文档</a>
  · <a href="CHANGELOG.md">更新日志</a>
</p>

## 快速开始

1. 下载以 `-Setup.exe` 结尾的安装包，安装并打开 BlueWing。
2. 在 **VPN 接入 → 新增接入** 中选择协议，填写公司提供的网关和账号，完成验证。
3. 打开公司网站或连接内网服务器。只访问公司内网时，无需添加代理节点。

如果还需要公网代理，从 **节点** 或 **订阅** 导入配置，再到首页选择节点。公司资源和普通网站可以使用不同的网络出口。

## 常用功能

| 想做什么 | 在哪里操作 |
| --- | --- |
| 同时连接多家公司 | **VPN 接入** · 分别连接、验证和断开 |
| 调整网站或应用的出口 | **路由** · 添加规则，拖动调整优先级 |
| 查看哪些应用正在占用带宽 | **首页** · 点击实时上行或下行，查看应用排行 |
| 换电脑时迁移配置 | **备份** · 导出口令加密的完整备份 |

## 支持的 VPN

支持 EasyConnect、aTrust 和原生 SoftEther。WireGuard 位于“更多接入方式”，目前为实验功能。部分企业要求使用指定客户端或可信终端，具体支持范围见[接入指南](docs/guide/connections.md)。

## 开发与许可

[本地开发](docs/development/README.md) · [Android 项目](https://github.com/vtsoft-cn/BlueWing/tree/main/android) · [安全反馈](SECURITY.md)

项目默认采用 [AGPL-3.0-only](LICENSE)。`src/` 下独立原创的桌面端代码也可选用 [MIT](src/README.md)。图标、内核、第三方组件和完整安装包不在这项 MIT 授权内。
