# 标签发版与审核清单

## 发一个 Windows 版本

从已审核的提交推送一个未使用过的标签。以下版本号仅作示例。标签本身会公开，GitHub 对该提交生成的默认源码压缩包也会包含已跟踪的 `bin/` 文件。

```powershell
git tag v1.2.3
git push origin refs/tags/v1.2.3
```

- 正式版使用 `v主.次.补丁`，测试版支持 `-alpha.1`、`-beta.1`、`-rc.1` 等后缀。版本来自标签，流水线只在构建目录中更新包版本。无需手改仓库版本或上传本机安装包。
- [发版工作流](https://github.com/vtsoft-cn/BlueWing/actions/workflows/release.yml)重新编译两个内核，执行与分支相同的安全检查和回归，构建并验证 Windows x64 安装包。技术检查失败会停止发版。分支推送和 PR 不上传发行文件。
- [Releases](https://github.com/vtsoft-cn/BlueWing/releases) 中的草稿仅对有写权限的人员可见。草稿包含安装包、桌面源码、两份内核源码、依赖清单、第三方声明、SHA-256 校验值及 GitHub 来源证明。工作流不将安装包上传到公共 Actions 构建产物。来源证明会公开文件名和摘要。
- 有缺项时，工作流在摘要和草稿中列出缺项并停在草稿。材料通过且来源证明生成成功时，自动公开正式版或标为 Pre-release 的测试版。绿色检查本身不代表已公开。
- 上传中断可在 Actions 对同一次运行点 **Re-run failed jobs**。只允许续传同一提交生成的草稿。已发布版本和手工草稿不会被覆盖。修改代码或补齐材料后请提交并使用新标签，旧标签不会自动读取新提交。

## 十项公开发行材料

进度以 [PUBLIC_RELEASE_MATERIALS.json](PUBLIC_RELEASE_MATERIALS.json) 为准。每项审核完成后，将对应布尔值设为 `true`，在 `evidence` 里以相同键名填写仓库文件路径或 HTTPS 证据链接。审核记录应写明版本、实际文件摘要和复核依据。更换组件时重新核对相关记录。不要提交账号、工单原文或真实网关信息。

| 项目 | 需要核对并留存的证据 |
| --- | --- |
| 1 · Wintun · `wintun` | 两份 DLL、官方哈希和签名已核对，见[第三方声明](THIRD_PARTY_NOTICES.md)。确认各使用方只通过允许的 API 调用、原文随包，记录分发条件审核结论。 |
| 2 · OpenVPN · `openvpnAndLibraries` | 根据已记录的 2.7.8 MSI 与摘要复现提取，逐个匹配 EXE 和 DLL。归档对应版本源码、补丁、构建脚本、OpenSSL 等依赖声明和可用的源码获取方式。 |
| 3 · OpenConnect · `openconnectAndLibraries` | 定位原始 COPR mingw64 构建和源 RPM，匹配安装包与各 DLL，补齐 LGPL 组件的对应源码、修改、许可及适用的替换或重新链接说明。 |
| 4 · Cronet · `cronetAndChromium` | 按已匹配的 cronet-go 模块追溯 Chromium、NaiveProxy 修订及构建参数，归档对应源码与第三方声明。 |
| 5 · 规则快照 · `ruleSnapshots` | 为四个 `.srs` 文件逐个记录数据源、固定提交、许可、转换命令和输出摘要。来源无法确认时，从可核验的数据重新生成并回归。 |
| 6 · 内核依赖 · `coreDependencyCorrespondingSource` | 两份内核 ZIP 已包含修改和构建脚本。用构建标签与模块锁定文件核对实际编入的 Go 依赖，补齐必要源码、许可和下载方式。在独立目录复核可重建性。依赖图还含测试工具，不能用缺失记录数代替实际核对。 |
| 7 · 传统 VPN · `traditionalVpnGatewayValidation` | 经授权在隔离 Windows 环境验收真实网关的连接、凭据保存、断开、异常恢复，含 RAS。仅归档脱敏版本、测试结论和复核记录。 |
| 8 · 私密报告 · `privateSecurityContactConfigured` | 管理员按 [SECURITY.md](SECURITY.md) 启用并验证报告入口，或配置已验收的私密联系渠道。 |
| 9 · 干净 Windows CI · `cleanWindowsValidation` | [托管 Windows 检查记录](https://github.com/vtsoft-cn/BlueWing/actions/runs/51316147805)覆盖内核、集成、安装维护、界面和打包检查，每个标签重新跑。真实网关单列为第 7 项。 |
| 10 · 签名或来源证明 · `artifactSigningOrProvenance` | 已验证 [v1.0.1-rc.1 的六份文件及构建来源](docs/review/provenance-v1.0.1-rc.1.md)。每次发版均重新生成证明。下载后可执行 `gh attestation verify 安装包路径 --repo vtsoft-cn/BlueWing`。Windows Authenticode 代码签名需要另配证书。 |

## 其他发布检查

本清单区分代码中已修复的事项与维护者必须提供的外部事实。未完成项目不能被声明为已经合规或经过认证。

- [x] 项目默认采用 AGPL-3.0-only，[桌面端独立原创代码](src/README.md)另可选择 MIT。第三方组件保留各自许可。
- [x] 维护者于 2026-11-03 确认有权公开并授权项目原创代码、历史贡献和图标；第三方组件仍按各自许可核对。
- [x] 关闭凭据明文降级；加密完整备份，分享默认移除凭据；WebDAV 要求 HTTPS。
- [x] 诊断脱敏、核心控制 API 随机认证、Electron 沙箱/CSP 与全局 IPC 来源检查。
- [x] 升级 npm/Go 安全依赖，增加真实核心、生产渲染器与凭据加密回归，以及 Windows CI。
- [x] 替换当前源码中的内部现场名称和地址；提供排除私有历史、运行数据和第三方二进制的源码导出命令。
- [ ] 核对并补齐 libcronet 和传统 VPN 运行库的精确来源、对应源码和许可。不要把仓库首页/master 链接当成完成对应源码分发。
- [ ] 为固定规则快照提供源数据、上游许可和转换来源。
- [ ] 决定采用脱敏后的新公开快照还是协调清理历史；不要将私有开发历史或内部现场材料直接镜像公开。
- [ ] 若发现真实凭据曾泄露，先撤销/轮换，再处理历史和已有公开副本。
- [x] 为发行文件生成 GitHub 构建来源证明，并对下载的文件核验来源。
- [ ] 配置可用的私密安全报告渠道及维护版本说明。
- [x] RAS 凭据改走私有管道与 Windows RasSetCredentialsW；取消密码 argv 和 PSK 明文电话簿写入，覆盖结构编译、管道和失败清理回归。
- [ ] 在授权真实网关上验收 RAS 系统凭据写入、拨号、断开及异常恢复；实验功能不因单测通过而自动转为已认证支持。
- [x] 在干净 Windows 运行器执行 CI 和核心回归。授权网关验收另列。

运行 `npm run release:check` 检查许可文件、构建清单和哈希。运行 `npm run release:check -- --public` 检查公开二进制发行材料。发布前还需核对实际交付的文件和对应源码。
