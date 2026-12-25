# BlueWing 许可范围与来源

BlueWing 的默认许可为 [GNU Affero General Public License v3.0](LICENSE)（`AGPL-3.0-only`）。维护者于 2026-11-03 确认了该许可选择，并确认有权公开和授权原创代码、历史贡献及图标。

维护者另行确认有权代表相关权利人，为 [`src/` 下独立原创的桌面端代码](src/README.md)增加 [MIT](src/LICENSE-MIT) 许可选项。原有 AGPL 授权继续有效。第三方代码、依赖和运行文件保留各自的版权与许可。

## 按组件查找许可

下表路径以对应版本的源码仓库为准。Windows 发行目录中的两个内核源码归档分别位于 `resources/bin/vpn-core-sources.zip` 和 `resources/bin/routing-core-sources.zip`。

| 范围 | 适用许可与来源 |
| --- | --- |
| `src/` 下 `.ts`、`.tsx`、`.css`、`.html` 中独立原创的桌面端代码 | [MIT](src/LICENSE-MIT) 或 [AGPL-3.0-only](LICENSE)，任选其一。排除 `src/images/`、图标、其他素材和第三方内容。 |
| BlueWing 自有图标、`scripts/`、`build/` 等其他原创部分 | [AGPL-3.0-only](LICENSE)。引用的第三方素材和工具按各自许可处理。 |
| `native/vpn/` | 基于 zju-connect，见[上游 AGPL v3 许可](native/vpn/LICENSE)和[维护说明](native/vpn/BLUEWING-FORK.md)。其中的 [SoftEther 实现](native/vpn/client/softether/UPSTREAM.md)保留 [MIT 许可](native/vpn/client/softether/LICENSE-MIT)。 |
| `native/routing/` | 基于 sing-box，见[上游 GPL-3.0-or-later 及名称使用条款](native/routing/LICENSE)和[维护说明](native/routing/BLUEWING-FORK.md)。其中的 [gVisor](native/routing/third_party/gvisor/LICENSE) 保留 Apache-2.0 许可。 |
| `android/` | BlueWing 原创部分采用根目录许可。`android/build.ps1` 合并核心源码生成移动库，发布时从两种架构的移动库核对依赖。许可见 APK 的 `assets/THIRD_PARTY_NOTICES.txt`，源码索引见合并包内 `android-go-sources.zip` 的 `android-go.json`。 |
| `bin/`、桌面依赖和其他第三方文件 | 见[第三方声明](THIRD_PARTY_NOTICES.md)、[许可原文](LICENSES/)和[版本清单](LICENSES/inventory.json)。部分预编译文件有单独的分发条件。 |

同一目录中可能包含多种许可。复用某个文件时，请核对文件头、所在组件的许可和来源说明。某个依赖采用 MIT 或 Apache-2.0，并不表示整套 BlueWing 都按该许可提供。

## 使用、修改与分发

- 个人和企业可以**运行客户端**。通过客户端访问公司系统本身不会改变业务代码的许可。
- **按 MIT 复用桌面端原创代码**时，请在代码副本或实质性部分中保留 [MIT 许可全文和版权声明](src/LICENSE-MIT)。
- **分发软件**时请保留适用的版权和许可声明。分发受 GPL 或 AGPL 约束的可执行文件时，请按相应许可第 6 条提供该版本的对应源码，包括适用的修改和构建脚本。
- 如果修改了受 AGPL 约束的程序，并让用户**通过网络与修改版远程交互**，请按 [AGPL 第 13 条](LICENSE)向这些用户显著提供免费获取该版本对应源码的途径。
- 使用**项目名和图标**时不得虚假宣称获得维护者或上游项目的官方背书。

## 贡献与另行授权

贡献时请标明引入的第三方代码、素材及其来源，并保留已有版权和许可声明。提交者账号用于追溯贡献记录，实际权利人还可能包括作者所在的组织。

向上述双许可范围贡献原创代码时，请确认你有权按 `MIT OR AGPL-3.0-only` 提供该贡献。如有不同的授权条件，请在提交前说明。
