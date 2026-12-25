# BlueWing Connect

[简体中文](../../README.md) · [Windows installer and Android APK](https://github.com/vtsoft-cn/BlueWing/releases/latest) · [Android guide](../../android/README.md)

**Manage Sangfor EasyConnect, aTrust, SoftEther and proxy subscriptions in one open-source client for Windows and Android.**

On Windows you can keep your company VPN and a customer's VPN connected at the same time. Internal requests use the matching corporate tunnel. Public websites can use your regular connection or a proxy node from a subscription.

[![Windows dashboard with active VPNs, live bandwidth and an application traffic ranking](../media/windows-dark.png)](../media/windows.mp4?raw=true)

[Windows walkthrough (MP4)](../media/windows.mp4?raw=true) · [Android walkthrough (MP4)](../media/android.mp4?raw=true)

## Connect to a company network

1. On Windows, open the latest release and download the file ending in `-Setup.exe`. For Android 8.0 or later, choose the signed `-Android.apk` file for ARM64 or x86_64.
2. Open **VPN 接入 → 新增接入** on Windows or **企业** on Android. Choose the protocol used by your organization, enter the gateway and sign in.
3. Check the domains and IP ranges supplied by the gateway. Corporate domains use the corresponding VPN's DNS settings. You can add missing domains or networks to the company profile.

Windows can keep multiple corporate VPNs active at the same time. Android uses one VPN tunnel at a time. Gateway policies, including trusted-device requirements, may require the official client. BlueWing does not provide accounts, proxy servers or subscription services.

To update the app, select the download icon beside **设置** on Windows or follow the notification dot on Android to **设置 → 关于 BlueWing**. You can turn off automatic version checks there. Downloads and installation require your confirmation.

## Route and inspect traffic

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
