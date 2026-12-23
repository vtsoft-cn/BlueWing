# Windows x64 发行材料

## 生成和复核

在 Windows x64 上安装 Node 24、Go 1.26.12、PowerShell 7、Python 3、Git 与 7-Zip，使用系统的 tar.exe 和 curl.exe。先按项目脚本构建两个内核并运行 `npm run licenses:inventory`，再运行 `npm run release:materials`。上游输入默认缓存在 `temp/oss-sources/`。使用 `npm run release:materials -- --offline` 需要所有依赖、工具链、固定输入和对照用域名文件已在本机就绪。

标签构建会自动执行相同校验。仅验证不发版时，在 Actions → Verify Windows build → Run workflow 勾选来源检查。修改第三方文件后，先核对上游原件与版本，再更新 `scripts/release-inputs.json` 中的 URL 和摘要。遇到上游变更时不要直接接受新摘要。原始 MSI、安装器 RPM 和构建日志只用于核验，不重复分发。

- `component-evidence.json` 记录两个源码包的 SHA-256、DLL 对应关系、Wintun API、模块数量和重建结果。
- `third-party-sources.zip` 中的 `release-inputs.json` 记录锁定的下载地址和 SHA-256。按组件收录源码、构建配方和规则输入。文件名相同但版本不同的依赖必须各自保留。
- 将 `go-dependency-sources.zip` 解压到空目录，把 `vpn-core-sources.zip` 和 `routing-core-sources.zip` 放在该目录内，运行 `node rebuild-offline.cjs`。脚本只从本地 Go 模块代理加载，使用归档里的 go.sum，在空缓存中重建并核对两个 EXE 的 SHA-256。Go 工具链由使用者提供。

## 1. Wintun 0.14.1

已将两份 amd64 DLL 与 [WireGuard 官方压缩包](https://www.wintun.net/builds/wintun-0.14.1.zip) 比对，确认字节一致、签名有效、许可原文随包。核对[预编译许可第 3 条](https://git.zx2c4.com/wintun/tree/prebuilt-binaries-license.txt)涉及的调用范围时，检查了 Go 的 golang.zx2c4.com/wintun 封装及 OpenConnect 的 wintun.c。两处各使用 14 个接口，均在随包 wintun.h 中定义。核验脚本对照头文件检查实际调用名称。未修改 DLL，项目不单独发布 DLL 或宣称官方背书。

两个内核从 bin 加载运行库。OpenConnect 的 wintun.c 显式使用 LOAD_LIBRARY_SEARCH_APPLICATION_DIR，因此安装目录中须在 openconnect.exe 旁再放一份。两处共享同一来源、同一摘要。更换使用者或封装时需复核。

## 2. OpenVPN 2.7.8-I002

使用 7-Zip 读取 [OpenVPN 官方 MSI](https://swupdate.openvpn.org/community/releases/OpenVPN-2.7.8-I002-amd64.msi)，检查签名、6 个运行文件和许可。固定 [openvpn-build](https://github.com/OpenVPN/openvpn-build/tree/420fa8333400114efa2bb272cc81c4c5b09c156f) 的 Windows 构建脚本、OpenVPN 子模块 dc1f569 和 vcpkg 子模块 4b308f5。归档包含各自补丁，依赖源码按配方内的 SHA-512 二次比对。

| 文件或依赖 | 源码或复核依据 |
| --- | --- |
| openvpn.exe | ov-source.zip、ov-build.zip |
| libcrypto、libssl、openssl.exe | OpenSSL 3.6.5，ov-vcpkg.zip 的 ports/openssl |
| libpkcs11-helper | 1.31.0，ov-source.zip 的 contrib/vcpkg-ports/pkcs11-helper |
| LZO、LZ4 | 2.10、1.10.0，ov-vcpkg.zip 的 ports/lzo 和 ports/lz4 |
| vcruntime140.dll | 已核验原始 MSI 中的 14.29.30037.0 和微软签名。公开前需发行主体确认分发权。 |

## 3. OpenConnect 9.21.git.25.70d1e79

[构建 10748288 的 Fedora 44 x86_64 目录](https://download.copr.fedorainfracloud.org/results/dwmw2/openconnect/fedora-44-x86_64/10748288-mingw-openconnect/)提供安装器 RPM、源 RPM 和 builder-live.log.gz。按源 RPM 的规范文件定位 70d1e79d1e55849dfc71dcc199b1edb535b547e4。只提取安装器内容，逐项匹配 17 个二进制和 vpnc-script-win.js。文本允许 Git 换行差异。COPYING.LGPL 在安装目录 LICENSES/upstream/OpenConnect-LGPL-2.1.txt 中保留一份。

| DLL | 对应源码 |
| --- | --- |
| libopenconnect、openconnect.exe、list-system-keys.exe | oc-44-src.rpm |
| iconv、libgmp、libintl、libnettle 与 libhogweed | mingw-win-iconv、mingw-gmp、mingw-gettext、mingw-nettle |
| libtasn1、libwinpthread、libxml2、zlib1 | mingw-libtasn1、mingw-winpthreads、mingw-libxml2、mingw-zlib |
| liblz4、libstoken | COPR 的 mingw-lz4、mingw-stoken |
| libgnutls、libgcc_s_seh | 下方的 Fedora 打包配方、补丁和对应上游源码 |
| wintun | 同第 1 项 |

版本以构建日志为准。两个历史源 RPM 使用以下等价构建材料，未声称取得原始 RPM 文件。

- GnuTLS 3.8.13-1.fc44 使用 Fedora 的 [272f7a3](https://src.fedoraproject.org/rpms/gnutls/c/272f7a38412003bb14257e7270e195527a0f585c)。解开 gnutls-fedora.tar，按 sources 清单恢复文件名。上游源码、签名、密钥环、GMP 及 leancrypto 均与 Fedora 的 SHA-512 匹配。spec、补丁和配置脚本一并保留。
- libgcc 使用 mingw-gcc 16.1.1-1.fc44 的 [054f7cb](https://src.fedoraproject.org/rpms/mingw-gcc/c/054f7cb0896af1b96aaee217dd59352f1546ec4e)。解开 mingw-gcc-fedora.tar，使用其中的两份补丁和 spec。gcc-16.1.1-20260501.tar 由 spec 中的[精确源码提交](https://gnu.googlesource.com/gcc/+/f4e68dc3bdc8f1c5d202db92c8c7bcd89c638688)生成，用 `xz -T1 -9e -k gcc-16.1.1-20260501.tar` 可按配方压缩。
- 本次按上述方式重新压缩的 GCC 文件与 Fedora `sources` 中的 SHA-512 不同，原因未确定。交付物固定的是 spec 指定的 Git 提交、目录树与未压缩 tar 的 SHA-256，不将重压文件标作 Fedora 原件。
- 在 Fedora 44 构建环境中，将各自的外部源文件与补丁放到 rpmbuild 的 SOURCES，使用 `rpmbuild -ba` 配合对应 spec 构建。其余依赖的源 RPM 可用 `rpmbuild --rebuild` 重建。各依赖见 release-inputs.json 的 fedora 字段和 component-evidence.json 的 vendor.packages。
- OpenConnect 以独立进程运行。对 LGPL 动态库，可在测试副本中保留原件，退出应用后用 ABI 兼容、同名的 x64 构建替换 bin/vpn/openconnect 下的 DLL，再验证启动与连接。发布的完整性检查仅在构建环节运行。版权与许可原文由 COMPONENT-NOTICES.txt 及 LICENSES/upstream 提供。具体组件仍适用其自身条款。

## 4. Cronet

已核对 DLL 与 Go 模块 windows_amd64@v0.0.0-20260912104006-c10c03c318db 的内容。沿[产物提交](https://github.com/SagerNet/cronet-go/commit/c10c03c318db6d47bec8705c8290bad34bc32b64)追溯至[构建配方 049f290](https://github.com/SagerNet/cronet-go/tree/049f2909701ca088c9569f6b303bba5376a2b2ff)和 [NaiveProxy 72a06c9](https://github.com/SagerNet/naiveproxy/tree/72a06c9fca0e2d228588c7f3074bf7efff3ff686)。模块、CHROMIUM_VERSION、src/chrome/VERSION 均为 150.0.7871.63。已收录以上配方和裁剪源码。

Windows 构建使用 cronet-patch.zip 中的 cmd/build-naive 和 .github/workflows/naive-build.yml。按 .gitmodules 将 naive.zip 解压为 naiveproxy，在 Windows x64 构建环境运行 `go run ./cmd/build-naive --target=windows/amd64 build` 和同目标的 `package`。GN、Clang 和 PGO 配置由 src/DEPS、src/tools/clang/scripts/update.py、src/chrome/build/win64.pgo.txt 固定，下载位置见 src/get-clang.sh。它们用于构建，不作为客户端运行程序交付。

vendor.chromiumBuild 列出这些版本和第三方声明数量。收录了源码树中的 37 份许可及声明、Perfetto 对应修订的许可和 Chromium 150.0.7871.63 的 Protobuf 许可。已比对其 arena.cc 与当前源码内容。所有核验过的组件声明按文本内容合并并保留原路径。此项核对来源和声明，未重新编译整个 Chromium。

## 5. 规则来源

四个 .srs 文件都已在 MetaCubeX/meta-rules-dat 仓库通过 Git 对象逐字节核对。用 release-inputs.json 的 matchingUpstreamBlob 可访问 `https://api.github.com/repos/MetaCubeX/meta-rules-dat/git/blobs/<对象ID>`。归档中的 metaHistorical.yml 和 metaLICENSE 来自[同一时期的上游提交](https://github.com/MetaCubeX/meta-rules-dat/tree/4178770badecb1b349fbcd62c737e0d7a2079729)，仅供追溯构建流程，无法据此确定原始数据批次。

本次已从固定的独立源数据重建四份 JSON，哈希与原输入一致，继续编译后与四份 .srs 字节完全匹配。以下固定版本是经验证可复现的输入，无法确定最初下载日期。

| 规则 | 输入与转换 |
| --- | --- |
| geoip-cn | [china-operator-ip 2026-10-15](https://github.com/gaoyifan/china-operator-ip/tree/d1c8af69aeb45fb8a073c99bc80111bf17de5de2) 的 china.txt 和 china6.txt，合并相邻网段得到 10,009 条。归档保留 MIT 原文。 |
| geoip-private | [Loyalsoldier/geoip 的 private.go](https://github.com/Loyalsoldier/geoip/blob/dcfc269a27da86bb335031e68e2cff63cd1b6057/plugin/special/private.go) 中的地址按 IP 版本合并得到 18 条，保留 CC BY-SA 4.0 声明。 |
| geosite-category-ads-all | [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community/tree/dd4e3c080cee602512768e8109f89fafaa94b8ca) 的 102 份文件，按固定行号取出 158 个完整域名、744 个后缀和一条正则，保留 MIT 声明。 |
| geosite-cn | 以 ChinaMax 933875d 为对照，排除 31 条，保留旧版的字面后缀 full，得到 110,534 条。暂未解决[上游使用范围](https://github.com/blackmatrix7/ios_rule_script/blob/933875d42861a7fdfd9f945cd18605d74fa7e943/README.md)问题，公开发行仍受阻。 |

在解开的源码包中运行 `python rebuild-rules.py`。对照用 ChinaMax 原始名单不重复分发，缺少它时只生成前三份。拥有适用授权时可把对应文件按清单命名放入 ruleSnapshots 再运行。使用配套 sing-box.exe 执行 `rule-set compile -o 输出.srs 输入.json`。发行任务必须全部匹配才能继续。

## 6. Go 内核

按每个 EXE 的 go version -m -json 收集依赖，解析 replace 后按实际模块路径和版本去重。三个本地替换目录跟随各自内核源码。外部模块 ZIP、go.mod 与精简元数据保留在 proxy 中，许可文件按内容去重。go-sources.json 记录原名称、实际来源、许可文件路径和 SHA-256。两份内核均需从交付的源码重新构建并与本次目标一致。检查范围是当前 Windows x64 构建，单列的预编译库仍按各自条目审核。
