# v1.0.1-rc.1 构建来源核验记录

[标签工作流](https://github.com/vtsoft-cn/BlueWing/actions/runs/51320690803)从提交 [a71999f](https://github.com/vtsoft-cn/BlueWing/commit/a71999f11f974a0a8911009bda0e0b108a6ea2c4) 在 GitHub 托管的 Windows 环境构建了 x64 安装包。该次运行停在 Release 草稿。草稿列出的缺项反映打标签时的状态，首次来源核验记录在该次运行完成后写入主分支。

## 核验结果

- 已下载全部 8 个附件，逐一核对 GitHub 返回的大小和 SHA-256。安装包 `BlueWingConnect-1.0.1-rc.1-win-x64-a71999f-Setup.exe` 共 175930162 字节，SHA-256 为 `19d43b5f572e79d35ae9f8423528e5564cf5a1d49433c81a4d16d7f1d8a6448a`。
- `SHA256SUMS.txt` 中的 6 个文件全部通过摘要与 GitHub 来源证明核验，覆盖安装包、桌面源码、两份内核源码、依赖清单和第三方声明。另两个附件为校验清单和证明文件本身。
- 离线解包后，31 个运行文件的摘要均与 `inventory.json` 相符。包内两份内核源码、依赖清单、第三方声明与同名附件逐字节一致。
- 使用 `go version -m` 检查包内二进制，VPN 内核的 26 项、路由内核的 135 项依赖均可在清单中找到对应版本的许可文件记录。对应源码与再分发条件仍需单独审核。

本次核验仅确认构建来源与文件一致性。未执行安装包或连接真实网关。Windows Authenticode 签名、再分发审核与真实网关验收各自独立。

## 复核方法

本次测试草稿及对应标签已清理，未对外发布。核验记录中的标签名指构建时的来源。维护者可在归档的 8 个原始附件所在目录中，用 GitHub CLI 和 PowerShell 复核。当前正式版的校验清单与来源证明请从[对应版本](https://github.com/vtsoft-cn/BlueWing/releases)下载。

```powershell
$repo = 'vtsoft-cn/BlueWing'
$tag = 'v1.0.1-rc.1'
$commit = 'a71999f11f974a0a8911009bda0e0b108a6ea2c4'
$rows = Get-Content -LiteralPath SHA256SUMS.txt -ErrorAction Stop
if ($rows.Count -ne 6) { throw '校验清单条目数异常' }
foreach ($row in $rows) {
    if ($row -cnotmatch '^([0-9a-f]{64})  ([A-Za-z0-9][A-Za-z0-9_.-]*)$') { throw '校验清单格式异常' }
    $expected, $file = $Matches[1], $Matches[2]
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $expected) { throw "摘要不符 $file" }
    gh attestation verify $file --bundle provenance.jsonl --repo $repo `
        --source-ref "refs/tags/$tag" --source-digest $commit `
        --signer-workflow "$repo/.github/workflows/release.yml"
    if ($LASTEXITCODE) { throw "来源证明核验失败 $file" }
}
```
