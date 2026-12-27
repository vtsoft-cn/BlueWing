# 第三方组件、来源与分发状态

项目默认采用 [AGPL-3.0-only](LICENSE)，[桌面端独立原创代码](src/README.md)另可选择 MIT。第三方组件保留原有许可与版权，列出名称不表示获得官方背书。各组件的授权范围见[版权与来源说明](COPYRIGHT.md)。

`LICENSES/inventory.json` 由 `npm run licenses:inventory` 生成，列出生产 npm 依赖、两个 Go 模块的完整构建依赖图、收集到的许可文件，以及随包 EXE/DLL/规则的 SHA-256。构建图含测试和构建依赖；清单和哈希本身不能代替对应源码、完整版权或二进制分发授权。

## 维护源码与核心

| 组件 | 固定来源 | 许可与材料 |
| --- | --- | --- |
| sing-box 维护核心 | [SagerNet/sing-box v1.14.3](https://github.com/SagerNet/sing-box/tree/v1.14.3)，本地修订见[路由核心清单](bin/routing-core-manifest.json) | [GPL-3.0-or-later](native/routing/LICENSE)，保留上游名称约束与版权。修改见[维护说明](native/routing/BLUEWING-FORK.md)。构建生成 `bin/routing-core-sources.zip`。 |
| zju-connect 维护核心 | [Mythologyli/zju-connect v1.3.1](https://github.com/Mythologyli/zju-connect/tree/v1.3.1)，本地修订见[VPN 核心清单](bin/vpn-core-manifest.json) | [AGPL v3](native/vpn/LICENSE)，修改见[维护说明](native/vpn/BLUEWING-FORK.md)。构建生成 `bin/vpn-core-sources.zip`。不包含 EZ4Connect 界面代码。 |
| gVisor 维护副本 | [本地源码](native/routing/third_party/gvisor/) | [Apache-2.0](native/routing/third_party/gvisor/LICENSE)。IPv4 分片相关修改见[路由核心维护说明](native/routing/BLUEWING-FORK.md)。 |
| govpn SoftEther 报文实现 | [govpn v0.2.4](https://github.com/bclswl0827/govpn/tree/v0.2.4)，提交 `78c78a37330f361c8f4922b0e7e126a3fc495742` | MIT，Copyright (c) 2026 ttyAMA0。来源、修改和许可在 `native/vpn/client/softether/`。 |
| wireguard-go 维护副本 | [上游仓库](https://git.zx2c4.com/wireguard-go/)，固定提交 `ecfc5a8d5446` | MIT，原许可及修改说明保留在 `native/vpn/third_party/wireguard/` 和 `native/routing/third_party/wireguard-go/`，随源码归档提供。 |
| Go 运行库和其他 Go 模块 | `go.mod`、`go.sum`、`replace` 和构建 manifest | Go 工具链固定 1.26.12；许可采集见 `LICENSES/go/`、`LICENSES/runtime/`。清单未找到许可或缺少对应源码的模块须继续核对，不能推定同意重新许可。 |

## 随包第三方二进制：公开发行仍需补齐材料

当前 Git 仓库跟踪了 `bin/` 中的运行文件。直接克隆或下载 GitHub 自动生成的源码归档时，请一并核对这些文件的分发条件。单独执行 `npm run public:source` 导出的桌面源码快照排除了整个 `bin/` 目录，包括上述清单和核心源码 ZIP。

源码输入及 SHA-256 见 [release-inputs.json](scripts/release-inputs.json)，对应的构建配方、版本、复核及替换说明见[第三方材料记录](docs/publishing/component-sources.md)。解压发版附件 `*-Sources.zip` 后，可用包内的 `SHA256SUMS.txt` 和来源证明核对各项源码与 `component-evidence.json`。

- **Wintun 0.14.1**  的 amd64 DLL 匹配[官方压缩包](https://www.wintun.net/builds/wintun-0.14.1.zip)，签名为 WireGuard LLC。Go 封装通过随包头文件中定义的接口调用，详见[预编译许可](LICENSES/upstream/Wintun-prebuilt.txt)。
- **libcronet.dll** 来自 cronet-go/lib/windows_amd64 的 c10c03c318db，Chromium 150.0.7871.63。已定位对应构建脚本和 NaiveProxy 源码。Windows 工具版本见来源记录，自动收集的许可及声明见发行安装包 LICENSES/COMPONENT-NOTICES.txt。
- **规则快照** 的处理方式和版本见[规则来源记录](docs/publishing/component-sources.md)。国内域名和广告规则来自 [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community/tree/dd4e3c080cee602512768e8109f89fafaa94b8ca)，按 MIT 分发，许可在 `LICENSES/upstream/v2fly-domain-list-community.txt`。国内 IP 数据由 [china-operator-ip](https://github.com/gaoyifan/china-operator-ip) 聚合，MIT 许可在 `LICENSES/upstream/china-operator-ip.txt`。私有 IP 集合从 [Loyalsoldier/geoip](https://github.com/Loyalsoldier/geoip/blob/dcfc269a27da86bb335031e68e2cff63cd1b6057/plugin/special/private.go) 提取、合并并转换为 SRS，该集合按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 共享，全文在 `LICENSES/upstream/Loyalsoldier-geoip.txt`。

## 桌面与界面

星际轨道主题使用 [Natural Earth 1:110m 陆地轮廓](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/)生成离线点阵。数据来源、输入摘要和转换方法见 [scene-land.cjs](scripts/scene-land.cjs)。

| 组件 | 许可 | 提供方式 |
| --- | --- | --- |
| Electron | MIT；Chromium、Node.js 等另有许可 | 发行目录须保留 Electron 的 `LICENSE.electron.txt`、`LICENSES.chromium.html` 等原文件。 |
| React、React DOM、scheduler | MIT | 生产依赖许可原文见 `LICENSES/npm/`。 |
| [jsQR](https://github.com/cozmo/jsQR) 和 [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) | [Apache-2.0](LICENSES/npm/jsqr_1.4.0/LICENSE) 和 [MIT](LICENSES/npm/qrcode-generator_2.0.4/LICENSE) | 桌面与网页端本地识别、生成二维码。 |
| [ZXing Core 3.5.3](https://github.com/zxing/zxing/tree/zxing-3.5.3) | [Apache-2.0](LICENSES/upstream/zxing-core.txt) | Android 本地识别、生成二维码。 |
| Lucide React 图标 | ISC，含源自 Feather 的 MIT 许可部分 | 见[原始声明](LICENSES/npm/lucide-react_0.475.0/LICENSE)。BlueWing 自有图标单独核对。 |
| Vite、Tailwind CSS、PostCSS 等构建工具 | 各自包声明的许可 | 锁定在 `package-lock.json`，通常不作为应用运行依赖；不得删除源码中各自版权声明。 |

`npm run release:check` 校验可自动核验的文件和哈希；`npm run release:check -- --public` 还要求所有公开二进制发行材料与人工核对记录齐全。该工具不会自行授予第三方权利或生成法律结论。
