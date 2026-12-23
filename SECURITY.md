# 安全维护与报告

请先到 [Security Advisories](https://github.com/vtsoft-cn/BlueWing/security/advisories) 查找 **Report a vulnerability**。显示该按钮时，可用[私密报告表单](https://github.com/vtsoft-cn/BlueWing/security/advisories/new)提交给维护者。若按钮尚未启用，请仅在 Issue 中询问私密联系方式，不要公开漏洞细节。

仓库管理员可在 [Settings → Advanced Security](https://github.com/vtsoft-cn/BlueWing/settings/security_analysis) 启用 **Private vulnerability reporting**。开启后运行 `npm run release:status` 自动验证匿名 API，并从 [Security Advisories](https://github.com/vtsoft-cn/BlueWing/security/advisories) 复核表单。

不要把真实账号、密码、验证码、Cookie、订阅链接、私钥、原始备份或完整旧版抓包提交到公开 issue。最小复现应使用虚构网关、文档地址和测试凭据。

维护版本以 GitHub Release 的维护说明为准。公开发行前必须完成应用回归、真实核心转发测试、依赖漏洞核查和第三方材料检查。功能测试成功不代表所有网关、协议和网络切换均已验收。未验收的传统 VPN 接入保留为实验功能。

维护者收到有效报告后应确认影响、提供修复或临时缓解，并在发布记录中说明受影响版本。不得把“免费”或免责声明当作忽略已知安全缺陷的理由。
