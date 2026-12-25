# Windows x64 发行材料

## 生成和复核

**核对 v1.1.0 时**，请先阅读该版 [Sources.zip](https://github.com/vtsoft-cn/BlueWing/releases/download/v1.1.0/BlueWing-1.1.0-Sources.zip) 中的 `VERIFY.md`。Windows 安装包在本机生成，使用 `windows-verification.jsonl` 核验应用文件。原始 `provenance.jsonl` 仍可用于 Android APK。

从发版页下载以 `-Sources.zip` 结尾的合并包。外部 `SHA256SUMS.txt` 列出 Windows 安装包、Android APK 和合并包的摘要。将合并包解压到单独的目录，其中的同名清单记录原始安装包和各项材料的摘要，`provenance.jsonl` 保存这些原始文件的构建来源证明。可在解压目录执行 `gh attestation verify 安装包路径 --bundle provenance.jsonl --repo vtsoft-cn/BlueWing`。下文提到的各个源码包都在该目录内。

在 Windows x64 上安装 Node 24、Go 1.26.12、PowerShell 7、Python 3、Git，使用系统的 tar.exe 和 curl.exe。先按项目脚本构建两个内核并运行 `npm run licenses:inventory`，再运行 `npm run release:materials`。上游输入默认缓存在 `temp/oss-sources/`。使用 `npm run release:materials -- --offline` 需要所有依赖、工具链、固定输入和规则数据已在本机就绪。

标签构建会自动执行相同校验。仅验证不发版时，在 Actions → Verify Windows build → Run workflow 勾选来源检查。修改第三方文件后，先核对上游原件与版本，再更新 `scripts/release-inputs.json` 中的 URL 和摘要。遇到上游变更时不要直接接受新摘要。

- `component-evidence.json` 记录两个源码包的 SHA-256、DLL 对应关系、Wintun API、模块数量和重建结果。
- `android-go-sources.zip` 中的 `android-go.json` 列出 APK 两种架构的内核、对应依赖和来源。公共依赖复用 `go-dependency-sources.zip`，Android 独有的版本保存在补充包的 `proxy/` 下。内核改动、Android 源码和构建脚本随主源码快照提供。APK 和补充包均包含 `THIRD_PARTY_NOTICES.txt`。
- 使用 Android SDK 的 `apksigner verify --verbose --print-certs 安装包路径`，可与[公开证书摘要](../../android/signing-certificate.sha256)核对。
- `third-party-sources.zip` 中的 `release-inputs.json` 记录锁定的下载地址和 SHA-256。按组件收录源码、构建配方和规则输入。文件名相同但版本不同的依赖必须各自保留。
- 将 `go-dependency-sources.zip` 解压到空目录，把 `vpn-core-sources.zip` 和 `routing-core-sources.zip` 放在该目录内，运行 `node rebuild-offline.cjs`。脚本只从本地 Go 模块代理加载，使用归档里的 go.sum，在空缓存中重建并核对两个 EXE 的 SHA-256。Go 工具链由使用者提供。

## 1. Wintun 0.14.1

安装包包含一份 `bin/wintun.dll`。已与 [WireGuard 官方压缩包](https://www.wintun.net/builds/wintun-0.14.1.zip) 的 amd64 文件比对，签名有效，保留预编译许可原文。核验脚本检查 Go 封装调用的 14 个接口均在官方头文件中声明。未修改 DLL，项目不单独发布 DLL 或宣称官方背书。

## 2–3. 已移除的桌面程序

不再分发独立 OpenVPN、OpenConnect 程序及其专用 DLL 和脚本。无需再下载原始安装器、Fedora 源 RPM 和 GCC 源码。历史版本不受此变更影响。sing-box 自带的 Go 协议实现独立于这些桌面程序，仍按内核依赖提供源码和许可。

## 4. Cronet

已核对 DLL 与 Go 模块 windows_amd64@v0.0.0-20260912104006-c10c03c318db 的内容。沿[产物提交](https://github.com/SagerNet/cronet-go/commit/c10c03c318db6d47bec8705c8290bad34bc32b64)追溯至[构建配方 049f290](https://github.com/SagerNet/cronet-go/tree/049f2909701ca088c9569f6b303bba5376a2b2ff)和 [NaiveProxy 72a06c9](https://github.com/SagerNet/naiveproxy/tree/72a06c9fca0e2d228588c7f3074bf7efff3ff686)。模块、CHROMIUM_VERSION、src/chrome/VERSION 均为 150.0.7871.63。已收录以上配方和裁剪源码。

Windows 构建使用 cronet-patch.zip 中的 cmd/build-naive 和 .github/workflows/naive-build.yml。按 .gitmodules 将 naive.zip 解压为 naiveproxy，在 Windows x64 构建环境运行 `go run ./cmd/build-naive --target=windows/amd64 build` 和同目标的 `package`。GN、Clang 和 PGO 配置由 src/DEPS、src/tools/clang/scripts/update.py、src/chrome/build/win64.pgo.txt 固定，下载位置见 src/get-clang.sh。它们用于构建，不作为客户端运行程序交付。

vendor.chromiumBuild 列出这些版本和第三方声明数量。收录了源码树中的 37 份许可及声明、Perfetto 对应修订的许可和 Chromium 150.0.7871.63 的 Protobuf 许可。已比对其 arena.cc 与当前源码内容。所有核验过的组件声明按文本内容合并并保留原路径。此项核对来源和声明，未重新编译整个 Chromium。

## 5. 规则来源

三份原有 .srs（两个 IP 集合与广告规则）均与 MetaCubeX/meta-rules-dat 的 Git 对象逐字节匹配。可通过 release-inputs.json 中的 matchingUpstreamBlob 复核。国内域名规则由 BlueWing 从 v2fly 源数据生成。

四份规则都从固定原始数据重建，核对 JSON 摘要并编译，要求结果与随包 .srs 逐字节匹配。

| 规则 | 输入与转换 |
| --- | --- |
| geoip-cn | [china-operator-ip 2026-10-15](https://github.com/gaoyifan/china-operator-ip/tree/d1c8af69aeb45fb8a073c99bc80111bf17de5de2) 的 china.txt 和 china6.txt，合并相邻网段得到 10,009 条。归档保留 MIT 原文。 |
| geoip-private | [Loyalsoldier/geoip 的 private.go](https://github.com/Loyalsoldier/geoip/blob/dcfc269a27da86bb335031e68e2cff63cd1b6057/plugin/special/private.go) 中的地址按 IP 版本合并得到 18 条，保留 CC BY-SA 4.0 声明。 |
| geosite-category-ads-all | [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community/tree/dd4e3c080cee602512768e8109f89fafaa94b8ca) 的 102 份文件，按固定行号取出 158 个完整域名、744 个后缀和一条正则，保留 MIT 声明。 |
| geosite-cn | 从 [v2fly 的 data/cn](https://github.com/v2fly/domain-list-community/blob/dd4e3c080cee602512768e8109f89fafaa94b8ca/data/cn) 递归处理 include、属性筛选和归属标记，保留 6,143 个后缀、12 个完整域名和 3 条正则，保留 MIT 声明。 |

在解开的源码包中运行 `python rebuild-rules.py`，即可离线重新生成全部规则。使用配套 sing-box.exe 执行 `rule-set compile -o 输出.srs 输入.json`。

本次另用上游 Go 生成器的 `-exportlists=cn` 导出列表。忽略不参与匹配的属性，移除父级后缀已覆盖的子项后，三类集合与本地脚本完全相同。名单更新时按同样方法复核。来源声明见发行文件 LICENSES/upstream。

## 6. Go 内核

按每个 EXE 的 go version -m -json 收集依赖，解析 replace 后按实际模块路径和版本去重。三个本地替换目录跟随各自内核源码。外部模块 ZIP、go.mod 与精简元数据保留在 proxy 中，许可文件按内容去重。go-sources.json 记录原名称、实际来源、许可文件路径和 SHA-256。两份内核均需从交付的源码重新构建并与本次目标一致。检查范围是当前 Windows x64 构建，单列的预编译库仍按各自条目审核。
