# BlueWing Connect

[简体中文](../../README.md) · [Windows, Android and Linux downloads](https://github.com/vtsoft-cn/BlueWing/releases/latest) · [Android guide](../../android/README.md) · [Linux guide](../linux.md)

**Manage Sangfor EasyConnect, aTrust, SoftEther and proxy subscriptions in one open-source client for Windows, Android and Linux.**

On Windows you can keep your company VPN and a customer's VPN connected at the same time. Internal requests use the matching corporate tunnel. Public websites can use your regular connection or a proxy node from a subscription.

## One-minute walkthroughs

**Windows · 1 min 1 sec** — Check which VPN handles a company URL, switch nodes and review traffic by app.

https://github.com/user-attachments/assets/fa883d1c-3608-4670-8754-e00b4deae528

<details>
<summary><b>Watch the Android walkthrough · 1 min 4 sec</b></summary>

<div align="center">

Switch nodes, slide between tabs and preview themes.

https://github.com/user-attachments/assets/cfd8f37f-8c18-4168-9fd1-450f931e09f6

</div>
</details>

Recorded in v1.2.1 with sample data and Chinese captions. Download the MP4 files for [Windows](../media/windows.mp4?raw=true) or [Android](../media/android.mp4?raw=true) to watch offline.

## Connect to a company network

1. On Windows, open the latest release and download the file ending in `-Setup.exe`. For Android 8.0 or later, choose the signed `-Android.apk` file for ARM64 or x86_64.
2. Open **VPN 接入** on Windows or **企业** on Android. Choose your organization's VPN client. Paste the HTTPS sign-in link, enter a hostname to use port 443, or specify a port as in `vpn.example.org:10443`. Follow the sign-in prompts.
3. Check the domains and IP ranges supplied by the gateway. Corporate domains use the corresponding VPN's DNS settings. You can add missing domains or networks to the company profile.

For Linux, run `uname -m` to pick x64 (`x86_64`) or arm64 (`aarch64`). Choose **Desktop** for a graphical session or **Web** to manage a headless server from a browser. See the [Linux installation guide](../linux.md) for package names and setup.

Windows can keep multiple corporate VPNs active at the same time. Android uses one VPN tunnel at a time. Gateway policies, including trusted-device requirements, may require the official client. BlueWing does not provide accounts, proxy servers or subscription services.

To update the app, select the download icon beside **设置** on Windows or follow the notification dot on Android to **设置 → 关于 BlueWing**. You can turn off automatic version checks there. Downloads and installation require your confirmation.

## Route and inspect traffic

- **Switch nodes** — Press `Ctrl+K` on the desktop, search by name or region, and press Enter to switch. On Android, tap **切换节点** on the home screen.
- **Check a company address** — In **VPN 接入**, enter the host and port under **查公司网址或 IP** to see which rule applies locally. If a previously working connection fails, choose **连接日志 → 对比上次成功** to compare the two attempts.
- **Split tunneling on Windows** — Use the system proxy or TUN mode. Under **网站分流**, select **排除代理** to bypass the public proxy for a site or network. `example.com` matches one host, `*.example.com` includes the root domain and all subdomains, and `192.168.*` covers `192.168.0.0/16`.
- **Proxy subscriptions** — Import VLESS nodes or an HTTPS subscription. Windows also supports Hysteria 2 and backup routes. Android lets you exclude selected apps from the public proxy.
- **Traffic monitor** — Drag across the dashboard chart to find which apps were active at a peak. On Windows, **网络工具 → 流量路径** shows each app's outbound routes and byte counts. Only traffic handled by BlueWing appears here.

## Build the desktop app

On Windows x64 with Git, Node.js 24 and npm 10 or later, run these commands in PowerShell.

```powershell
git clone https://github.com/vtsoft-cn/BlueWing.git
Set-Location BlueWing
npm ci
npm run build
npx electron dist/main/index.js
```

The Git checkout contains the Windows runtimes and rules. Run `npm test` for the application tests and `npm run test:vpn:integration` for the local integration suite.

## Privacy and licensing

Transfer files include node credentials and subscription URLs. Keep them private and review diagnostic logs before sharing. See the [privacy notes](../../PRIVACY.md) and [security reporting instructions](../../SECURITY.md).

The project uses [AGPL-3.0-only](../../LICENSE). An [MIT option](../../src/README.md) covers eligible original desktop source code under `src/`. Artwork, the native cores, third-party components and the complete installer are outside that option.
