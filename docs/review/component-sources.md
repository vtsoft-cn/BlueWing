# Windows x64 发行材料

## 生成和复核

在 Windows x64 上安装 Node 24、Go 1.26.12、PowerShell 7、7-Zip，使用系统的 tar.exe 和 curl.exe。先按项目脚本构建两个内核并运行 `npm run licenses:inventory`，再运行 `npm run release:materials`。已下载的上游输入缓存在 `temp/oss-sources/`。使用 `npm run release:materials -- --offline` 可禁止重新下载。依赖版本和工具链也需已在本机就绪。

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
| vcruntime140.dll | MSI 中的 14.29.30037.0。公开前复核微软运行库分发条件并确认原工具链、补丁和声明覆盖实际构建。 |

## 3. OpenConnect 9.21.git.25.70d1e79

[构建 10748288 的 Fedora 44 x86_64 目录](https://download.copr.fedorainfracloud.org/results/dwmw2/openconnect/fedora-44-x86_64/10748288-mingw-openconnect/)提供安装器 RPM、源 RPM 和 builder-live.log.gz。按源 RPM 的规范文件定位 70d1e79d1e55849dfc71dcc199b1edb535b547e4。只提取安装器内容，逐项匹配 17 个二进制和 vpnc-script-win.js。文本允许 Git 换行差异。COPYING.LGPL 在安装目录 LICENSES/upstream/OpenConnect-LGPL-2.1.txt 中保留一份。

| DLL | 对应源码 |
| --- | --- |
| libopenconnect、openconnect.exe、list-system-keys.exe | oc-44-src.rpm |
| iconv、libgmp、libintl、libnettle 与 libhogweed | mingw-win-iconv、mingw-gmp、mingw-gettext、mingw-nettle |
| libtasn1、libwinpthread、libxml2、zlib1 | mingw-libtasn1、mingw-winpthreads、mingw-libxml2、mingw-zlib |
| liblz4、libstoken | COPR 的 mingw-lz4、mingw-stoken |
| libgnutls、libgcc_s_seh | 见下方待补项 |
| wintun | 同第 1 项 |

版本以构建日志为准。待补 `gnutls-3.8.13-1.fc44.src.rpm` 和 `mingw-gcc-16.1.1-1.fc44.src.rpm`。当前归档中的 GnuTLS 3.8.13 上游源码不含 Fedora 构建补丁。取得原件后按相同格式加入输入清单，复核各运行库许可、构建和替换说明。

## 4. Cronet

已核对 DLL 与 Go 模块 windows_amd64@v0.0.0-20260912104006-c10c03c318db 的内容。沿[产物提交](https://github.com/SagerNet/cronet-go/commit/c10c03c318db6d47bec8705c8290bad34bc32b64)追溯至[构建配方 049f290](https://github.com/SagerNet/cronet-go/tree/049f2909701ca088c9569f6b303bba5376a2b2ff)和 [NaiveProxy 72a06c9](https://github.com/SagerNet/naiveproxy/tree/72a06c9fca0e2d228588c7f3074bf7efff3ff686)。模块、CHROMIUM_VERSION、src/chrome/VERSION 均为 150.0.7871.63。已收录以上配方和裁剪源码，仍需复核构建时额外下载的依赖、版权声明与完整构建参数。

## 5. 规则来源

四个 .srs 文件都已在 MetaCubeX/meta-rules-dat 仓库通过 Git 对象逐字节核对。用 release-inputs.json 的 matchingUpstreamBlob 可访问 `https://api.github.com/repos/MetaCubeX/meta-rules-dat/git/blobs/<对象ID>`。归档中的 metaHistorical.yml 和 metaLICENSE 来自[同一时期的上游提交](https://github.com/MetaCubeX/meta-rules-dat/tree/4178770badecb1b349fbcd62c737e0d7a2079729)，仅供追溯构建流程，无法据此确定原始数据批次。

rules 目录的 JSON 是从当前快照导出的可编辑输入。使用配套 sing-box.exe 执行 `rule-set compile -o 输出.srs 输入.json` 可逐字节恢复快照。公开前仍需确认各上游数据的许可与原始版本，或使用已核准的数据重新生成。

## 6. Go 内核

按每个 EXE 的 go version -m -json 收集依赖，解析 replace 后按实际模块路径和版本去重。三个本地替换目录跟随各自内核源码。外部模块 ZIP、go.mod 与精简元数据保留在 proxy 中，许可文件按内容去重。go-sources.json 记录原名称、实际来源、许可文件路径和 SHA-256。两份内核均需从交付的源码重新构建并与本次目标一致。检查范围是当前 Windows x64 构建，单列的预编译库仍按各自条目审核。
