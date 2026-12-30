# 标签发版与审核清单

## 同时发布 Windows、Android 和 Linux

从已审核的提交推送一个未使用过的标签。以下版本号仅作示例。标签本身会公开，GitHub 对该提交生成的默认源码压缩包也会包含已跟踪的 `bin/` 文件。

发布标题直接使用标签名，如 `v1.1.0`。大版本可参照 [v1.1.0](../versions/v1.1.0.json)，用 **🌟 版本亮点** 概括两三项最值得关注的变化。日常更新沿用 **✨ 新增**、**🚀 优化**、**🔧 修复**、**🗑️ 移除**，只显示有内容的分组。下载文件放在 Assets 中。

默认从上一正式版到当前标签间的提交提取短标题，识别 `feat`、`perf`、`refactor`、`fix` 和 `remove`，每组最多四条。打标签前也可以参照 [v1.0.1](../versions/v1.0.1.json) 编写 `docs/versions/v1.2.3.json`，文件名与标签一致。该文件优先于自动提取，每项写一条简短的用户可见变化，省略空分组和链接。

```powershell
git tag v1.2.3
git push origin refs/tags/v1.2.3
```

- 正式版使用 `v主.次.补丁`，测试版支持 `-alpha.1`、`-beta.1`、`-rc.1` 等后缀。版本来自标签，流水线只在构建目录中更新包版本。无需手改仓库版本或上传本机安装包。
- [发版工作流](https://github.com/vtsoft-cn/BlueWing/actions/workflows/release.yml)在 Linux x64 和 ARM64 上分别构建和测试桌面版及网页管理端，校验文件名和摘要后再构建 Windows x64 安装包与签名的 Android APK。技术检查失败会停止发版。普通分支推送和 PR 不触发正式发布。
- [Releases](https://github.com/vtsoft-cn/BlueWing/releases) 中的草稿仅对有写权限的人员可见。工作流上传十个附件，包括 Windows 安装包、Android APK、两种架构各三个 Linux 包（桌面版 `.deb` 和 `.tar.gz`、网页管理端 `.tar.gz`）、`BlueWing-版本-Sources.zip` 和 `SHA256SUMS.txt`。Linux 包通过 Actions 构建产物在任务间传递，标签构建保留一天。Windows 和 Android 安装包只上传至发行草稿。来源证明会公开文件名和摘要。
- 有缺项时，工作流在摘要和草稿中列出缺项并停在草稿。材料通过且来源证明生成成功时，自动公开正式版或标为 Pre-release 的测试版。绿色检查本身不代表已公开。
- 上传中断可在 Actions 对同一次运行点 **Re-run failed jobs**。只允许续传同一提交生成的草稿。已发布版本和手工草稿不会被覆盖。修改代码或补齐材料后请提交并使用新标签，旧标签不会自动读取新提交。
- 如需重建已发布的同一版本，先备份线上附件和哈希。重新创建标签指向新提交时，若原正式版仍在、允许修改且记录了不同的提交 SHA，工作流会把新附件存入 `staging-版本标签-提交短哈希` 草稿，保留原发布。核对提交、全部检查、附件、签名和校验清单后，再将草稿切换到原标签并发布。请勿直接发布临时标签。已安装同版本的设备需手动覆盖安装。

## Windows 本机打包与自动发版

本机先运行 `npm ci`，再运行 `npm run dist`，安装包生成在 `release/BlueWingConnect-Setup.exe`。标签构建和手动发版演练使用同一个 [Windows 打包脚本](../../scripts/windows-installer.cjs)，输出到 `release-ci/`，并额外核验第三方组件声明。演练可在 [Verify Windows build](https://github.com/vtsoft-cn/BlueWing/actions/workflows/verify.yml) 手动勾选材料检查，不会上传附件。

两个 Windows 内核均使用 `CGO_ENABLED=0`。打包脚本使用锁文件中的 Electron 和 electron-builder，生成 x64 NSIS 安装包。客户端通过自己的更新模块读取 GitHub Releases，打包时关闭 electron-builder 自动推断的更新地址。构建结束后解出安装包内的应用文件，与 `win-unpacked` 逐个比对 SHA-256。

如果某一版要用本机生成的 Windows 包，在对应的 `docs/versions/v版本号.json` 顶层加上 `"windowsInstaller": "local"`。流水线仍会检查所有平台并生成来源证明，上传完会停在草稿。其他版本默认自动发布。

发布前确认材料检查通过、标签和本机构建提交一致。对照草稿中 Windows 包的文件清单，逐个核对本机安装包内文件的 SHA-256。用核对过的本机安装包替换草稿中的同名附件，更新外层 `SHA256SUMS.txt` 并复核全部下载项。保留源码包内原始清单和构建证明，在发布说明中注明它们对应自动构建。清除草稿提示后再公开。

**v1.1.0 的 Windows 包** 由维护者从原标签在本机打包。[GitHub 独立核验](https://github.com/vtsoft-cn/BlueWing/actions/runs/51783742945) 检查了其中的 370 个文件。该版本请按源码包内的 `VERIFY.md` 核对，Windows 使用 `windows-verification.jsonl`，Android 保留原始构建证明。后续标签仍由 GitHub Actions 构建并生成来源证明。

Windows 版尚未使用 Authenticode 发行者签名。通过浏览器下载后仍可能出现 [SmartScreen 提示](https://learn.microsoft.com/zh-cn/windows/apps/package-and-deploy/smartscreen-reputation)。

## Android 签名

Android 包含 ARM64 和 x86_64 两种架构。构建从根目录 `package.json` 读取版本，标签任务会先写入对应版本号。版本代码按主版本、次版本、补丁和预发布顺序生成，同一标签重跑不变。

正式签名使用仓库的两项 Actions Secrets。

| 名称 | 内容 |
| --- | --- |
| `BLUEWING_ANDROID_KEYSTORE_BASE64` | 专用 PKCS#12 密钥库的 Base64，签名别名为 `bluewing` |
| `BLUEWING_ANDROID_STORE_PASSWORD` | 密钥库和私钥使用的密码 |

只有标签任务的签名步骤接收密钥。请在仓库外备份密钥库和密码。换签会影响覆盖升级，请保留[证书 SHA-256 指纹](../../android/signing-certificate.sha256)以便核验。不要把密钥内容写进代码或日志。

Windows 本机可将原始签名材料保存在 `%LOCALAPPDATA%\BlueWing-Signing\android`，限制为当前用户和系统可访问。这个目录独立于项目、应用数据和安装包，构建脚本不会自动读取它。用 `Get-FileHash -Algorithm SHA256` 核对 `bluewing-release.der` 与仓库指纹，再用签名工具核对最终 APK。证书一致只能确认公开证书的身份。

如果用 Windows [DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) 保存了 `password.dpapi`，通常只能在原电脑的原用户环境下读取。换机前请另存一份受保护且可恢复的密码备份，并验证能打开原密钥库。不要将密钥库、密码或密封的 Secrets 文件提交到仓库。

手动运行 **Verify Windows build** 并勾选材料检查，会构建两个平台的安装包。Android 使用一次性测试签名，验证应用包名、版本、架构、对齐和许可证后丢弃测试包。正式发版时，缺少密钥、证书不匹配或构建失败都会中止发布。

## 生成第三方材料

标签任务在构建后自动运行 `npm run release:materials`。该步骤核验上游原件、重编规则，使用归档内的依赖离线重建两个内核。工作流先为安装包和各项材料生成来源证明，再将源码、第三方声明、清单与证明合并到 `Sources.zip`。可在 [Verify Windows build](https://github.com/vtsoft-cn/BlueWing/actions/workflows/verify.yml) 手动勾选材料检查，验证时不上传也不发布。详见[来源与复核方法](component-sources.md)。

## 公开发行材料（7 项适用，保留原编号）

静态记录见 [materials.json](materials.json)。运行 `npm run release:status` 还会自动核对第 8 项，操作方法见[验收指南](release-operations.md)。自动核验通过的项目无需手工改值。手工审核完成后，将对应布尔值设为 `true`，在 `evidence` 里以相同键名填写相对仓库根目录的文件路径或 HTTPS 证据链接。审核记录应写明版本、实际文件摘要和复核依据。更换组件时重新核对相关记录。不要提交账号、工单原文或真实网关信息。

| 项目 | 需要核对并留存的证据 |
| --- | --- |
| 1 · Wintun · `wintun` | 已复核官方原件、签名、调用接口和许可原文。变更 DLL 或调用方时重新核对。 |
| 2 · OpenVPN 桌面程序 | 已从发行范围移除，不计入待审项。构建时检查旧目录、可执行文件和随附运行库均未混入。 |
| 3 · OpenConnect 桌面程序 | 已从发行范围移除，同时去掉对应的 DLL、安装脚本及专用源码材料。 |
| 4 · Cronet · `cronetAndChromium` | 已核对 Windows 构建链、Chromium、NaiveProxy 和工具版本。源树许可与补充声明合并到 COMPONENT-NOTICES.txt。 |
| 5 · 规则快照 · `ruleSnapshots` | 四个规则集均从固定原始数据重建并匹配。国内域名已切换到 v2fly 的 cn 分类，三份数据来源许可均随包提供。 |
| 6 · 内核依赖 · `coreDependencyCorrespondingSource` | 已归档实际依赖和许可，两份内核均从归档离线重建并比对哈希。每个标签重新核验。 |
| 7 · 传统 VPN 网关验收 | 已移除 RAS、OpenVPN 和 OpenConnect 桌面接入，本项不再适用。保留企业 VPN 回归、分流和打包检查。 |
| 8 · 私密报告 · `privateSecurityContactConfigured` | 由管理员启用 [私密报告](../../SECURITY.md)，流水线自动查询公开接口。另有已验收私密渠道时可留存独立证据。 |
| 9 · 干净 Windows CI · `cleanWindowsValidation` | [托管 Windows 检查记录](https://github.com/vtsoft-cn/BlueWing/actions/runs/51316147805)覆盖内核、集成、安装维护、界面和打包检查，每个标签重新跑。 |
| 10 · 签名或来源证明 · `artifactSigningOrProvenance` | 已验证 [v1.0.1-rc.1 的六份文件及构建来源](provenance-v1.0.1-rc.1.md)。每次发版均重新生成证明。下载后可执行 `gh attestation verify 安装包路径 --repo vtsoft-cn/BlueWing`。Windows Authenticode 代码签名需要另配证书。 |

## 其他发布检查

本清单区分代码中已修复的事项与维护者必须提供的外部事实。未完成项目不能被声明为已经合规或经过认证。

- [x] 项目默认采用 AGPL-3.0-only，[桌面端独立原创代码](../../src/README.md)另可选择 MIT。第三方组件保留各自许可。
- [x] 维护者于 2026-11-03 确认有权公开并授权项目原创代码、历史贡献和图标；第三方组件仍按各自许可核对。
- [x] 关闭凭据明文降级；加密完整备份，分享默认移除凭据；WebDAV 要求 HTTPS。
- [x] 诊断脱敏、核心控制 API 随机认证、Electron 沙箱/CSP 与全局 IPC 来源检查。
- [x] 升级 npm/Go 安全依赖，增加真实核心、生产渲染器与凭据加密回归，以及 Windows CI。
- [x] 替换当前源码中的内部现场名称和地址；提供排除私有历史、运行数据和第三方二进制的源码导出命令。
- [ ] 决定采用脱敏后的新公开快照还是协调清理历史；不要将私有开发历史或内部现场材料直接镜像公开。
- [ ] 若发现真实凭据曾泄露，先撤销/轮换，再处理历史和已有公开副本。
- [ ] 确认维护版本说明。

运行 `npm run release:check` 检查许可文件、构建清单和哈希。运行 `npm run release:check -- --public` 检查公开二进制发行材料。发布前还需核对实际交付的文件和对应源码。
