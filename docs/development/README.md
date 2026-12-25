# Windows 本地开发

在 Windows x64 的 PowerShell 中运行以下命令。推荐 Node.js 24 和 npm 10 或更高版本。重建两个内核还需要 Go 1.26.12。

## 从仓库启动

```powershell
git clone https://github.com/vtsoft-cn/BlueWing.git
Set-Location BlueWing
npm ci
npm run build
npx electron dist/main/index.js
```

桌面端从 `bin/` 读取内核、运行库和路由规则。发布附件里的桌面源码快照不带这些运行文件。需要从源代码重建时，请先阅读[源码与依赖说明](../publishing/component-sources.md)。

## 调试界面

先执行一次 `npm run build`。在第一个终端运行 `npm run dev` 启动 Vite。在第二个终端从仓库根目录启动 Electron。

```powershell
$env:VITE_DEV_SERVER_URL = 'http://localhost:5173'
npx electron dist/main/index.js
```

结束后关闭调试终端，或运行 `Remove-Item Env:VITE_DEV_SERVER_URL`。修改主进程或预加载脚本后，需要重新编译并重启 Electron。

## 按改动选择验证

| 改动 | 推荐命令 |
| --- | --- |
| 桌面端逻辑 | `npm test`、`npm run build` |
| 首页、主题与交互 | `npm run build` 后运行 `npm run test:desktop:ui` |
| VPN 路由和 DNS | `npm run test:vpn:integration` |
| VPN 页面 | `npm run test:vpn:state-ui`、`npm run test:vpn:ui` |
| 启动和凭据 | `npm run test:startup`、`npm run test:security-ui` |
| Windows 安装与维护 | `npm run test:installer` |
| 自动发布 | `node --test scripts/github-release.test.cjs`、`npm run release:status` |

集成测试使用本地模拟服务和实际内核。它们验证资源匹配、DNS 和转发行为，企业网关的兼容性仍取决于网关版本和认证策略。

### GitHub 自动检查

分支推送和拉取请求只改首页 README、更新日志或[工作流](../../.github/workflows/verify.yml)列出的普通文档或演示图片、视频时，会跳过 Windows 构建。只要同时改了代码、配置或发布材料，就会照常检查。`src/README.md` 随安装包分发，单独修改也会触发构建。

需要补跑时，在 **Actions → Verify Windows build → Run workflow** 选择分支手动运行。标签发版仍执行完整检查。

## 构建内核和安装包

修改 Go 代码后，只重建对应的内核。提交前一并核对二进制、源码归档及清单。

```powershell
npm run build:vpn-core
npm run build:routing-core
npm run licenses:inventory
```

`npm run dist` 生成本地安装包 `release/BlueWingConnect-Setup.exe` 和免安装目录 `release/win-unpacked/`。该命令不会发布到 GitHub。公开版本使用[标签发版流程](../publishing/README.md)。

## 提交前

- 不要提交企业网关、凭据、订阅、原始日志和私人配置。将本地验证输出放在 `temp/` 或 `work/`。
- 修改目录结构后检查相对链接和脚本路径。运行 `npm run public:source` 验证源码快照，确认包含对应的文档与发版材料。
- 提交问题时提供版本号、操作步骤、预期结果与脱敏错误。安全问题请按[安全报告说明](../../SECURITY.md)反馈。

[架构导览](architecture.md) · [脚本索引](../../scripts/README.md) · [返回文档](../README.md)
