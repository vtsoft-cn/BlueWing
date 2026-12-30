# BlueWing for Linux

| 使用场景 | 选择文件 |
| --- | --- |
| 只有命令行的 Linux 服务器，通过浏览器管理 | `Linux-Web-*.tar.gz` |
| Ubuntu 或 Debian 桌面，从应用菜单启动 | `Linux-Desktop-*.deb` |
| 其他支持 Electron 的 Linux 桌面 | `Linux-Desktop-*.tar.gz` |

运行 `uname -m`，`x86_64` 选 x64，`aarch64` 选 arm64。从[最新版本](https://github.com/vtsoft-cn/BlueWing/releases/latest)下载对应文件和 `SHA256SUMS.txt`。在下载目录运行 `sha256sum --ignore-missing -c SHA256SUMS.txt`，确认所选文件显示 `OK`。以下命令以 v1.2.1 的 x64 包为例。

## 没有桌面的服务器

使用普通 Linux 用户。包内有 Node.js 运行时、网页、路由核心、企业 VPN 核心和规则，不需要图形环境、Electron 或 npm。需要 glibc、libstdc++、util-linux 提供的 `flock` 和 `setpriv`。自动创建 HTTPS 证书需要 OpenSSL。建议先用 Ubuntu 24.04。

```sh
tar -xzf BlueWing-1.2.1-Linux-Web-x64.tar.gz
cd bluewing-web
./bluewing-web init
```

`init` 在本机生成随机管理密码，只在这次终端中显示。请先保存到密码管理器。没有默认账号或通用密码。交互终端首次直接启动也会生成密码，后台启动前应先运行 `init`。

### 用 IP 或域名直接打开

把示例地址换成浏览器实际访问的服务器 IPv4 或域名。此选项让管理服务监听全部 IPv4 接口。建议在防火墙和云安全组中仅允许自己的来源 IP 访问管理端口。无需开放代理端口。

```sh
./bluewing-web --public 192.168.1.20
```

浏览器打开 `https://192.168.1.20:8787/`，输入刚才的管理密码。自动生成的自签证书不会自动受到浏览器信任。请先对照 Linux 终端打印的 SHA-256 指纹核验浏览器证书，无法核对时使用下面的 SSH 方式。已有可信证书时可使用绝对路径，续签后重启管理进程。

```sh
./bluewing-web --public panel.example.org --port 8787 --cert /path/to/fullchain.pem --key /path/to/privkey.pem
```

### 只允许本机访问，也可以经 SSH 转发

```sh
./bluewing-web
```

默认管理地址为 `http://127.0.0.1:8787/`。在另一台电脑执行以下命令，保持 SSH 窗口打开，然后在该电脑浏览器打开同一地址。

```sh
ssh -N -L 127.0.0.1:8787:127.0.0.1:8787 user@linux-host
```

### 从网页连接企业 VPN

在首页点「添加 VPN 接入」，也可以从侧栏「VPN 接入」或手机底部的「企业」进入。只访问公司资源时，可以跳过公网节点配置。

1. 选择公司使用的客户端，填写服务器地址和登录账号，保存接入。只填域名或 IP 时默认使用 443。公司另给了端口时可写成 `vpn.example.com:10443`，也可以直接粘贴 HTTPS 登录链接。接入名称留空时使用服务器地址。
2. EasyConnect 支持账号密码及后续验证。aTrust 可点「获取认证入口」选择登录域和认证方式。SoftEther 需要填写 Virtual HUB 名称，支持账号密码或 RADIUS。网关要求的终端检查、专有认证和授权策略会影响实际兼容性。
3. 网关默认使用系统证书验证。公司使用私有证书时，向管理员核对后在「网关证书与高级设置」填写公司 CA 证书或 SHA-256 指纹。不要上传私钥。
4. 点「连接」，按提示填写企业密码或完成验证。有多个网页管理会话时，请在发起连接的页面完成验证。连接建立在 Linux 主机上，退出网页不会断开已经建立的企业隧道。
5. 在 Linux 主机上将应用的 HTTP 或 SOCKS5 代理设为 `127.0.0.1:2080`。如修改过端口，请使用页面显示的值。访问公司域名时可用 `socks5h` 让代理处理域名。下面的示例需要换成真实的公司网站。

```sh
curl --proxy socks5h://127.0.0.1:2080 https://office.example.com/
```

在「企业资源」中点「查看清单」，可以搜索网关下发的域名、IP、网段、端口和 DNS。缺少的域名、IP 或网段可以在断开后编辑接入并补充。多条接入覆盖同一目标时，优先使用优先级数字较小的接入。点击「断开」只关闭选中的一条。

公司资源优先走对应企业隧道。其他流量在公网代理开启时沿用原有分流模式，关闭时直连。关闭公网代理会保留企业接入。添加新线路、改变路由配置或重启公网代理可能会短暂中断已有应用连接。只有企业接入时，断开最后一条会关闭临时代理端口。

企业隧道异常中断时，已知公司资源会暂时受保护，避免请求转到公网。重连失败后可以在「VPN 接入」中重新连接。确定不再需要保护时，点「恢复普通分流」并确认。此后请求会按其他企业接入和公网规则处理。

**请在公司允许、仅受信任用户可使用的主机上连接。** 网页管理密码只保护管理操作。本机代理端口没有独立登录验证，同一主机的其他用户也能用它访问已授权的公司资源。不要将这个端口开放到公网。

### 从网页配置公网代理

1. 在「节点」中导入节点分享链接，每行一个。支持 VLESS、VMess、Trojan、Shadowsocks、Hysteria 2、SOCKS5 等。此版网页不自动拉取订阅网址。
2. 在「首页」点击节点名称选择出口，再点连接卡片右侧的电源按钮启动或停止代理。默认主题的开关位于耳机上。「管理端在线」表示可以操作网页，「已连接」表示 Linux 本机的代理端口已就绪。目标网站是否可达还取决于所选节点和网络。
3. 「分流」可切换规则分流、全局代理或直连。企业资源优先匹配。其他流量在规则分流下，局域网优先直连，自定义规则从上到下生效，再匹配内置规则。可为域名、IP 或网段指定代理、直连或拦截。
4. 「设置」可修改 HTTP / SOCKS5 共用端口、DNS 和广告拦截。勾选自动启动代理后，下次启动管理程序时会一并启动代理。更换正在使用的线路或端口会短暂重启代理。
5. 「日志」显示内存中最近的 250 条事件，可能包含访问目标与 IP。退出登录不会停止代理。结束管理进程会同时停止代理。

首页的「实时流量」只统计经过这台 Linux 代理的上下行数据。可以在 1 分钟和 5 分钟间切换，拖动曲线或点「回看峰值」查看当时的速率。最近 5 分钟的采样保留在管理进程内存中，代理重启后重新计数。

**分流、选线与换机检查**

- 选择「节点 → 扫码同步」。生成同步码时需再次输入管理密码。接收时在浏览器中打开相机，或从图片识别，可先核对再合并或覆盖。保留当前分流、DNS 和企业接入。浏览器需要允许本机地址或受信任 HTTPS 页使用相机。
- 网页端只运行独立节点，扫码收到的订阅和主备关系保存在 Linux 私有配置目录，供再次同步。不会拉取订阅或自动切换协议。可在「节点 → 清除保留信息」移除这些地址和关系。Linux 桌面版可从「设置 → 备份」扫码。[操作与范围](guide/backup.md#扫码同步)

- 全局代理跳过内置国内直连规则，仍执行自定义直连、拦截和局域网规则。修改分流前可检查预计出口，确认后可以撤销上一次公网分流修改。手动选择直连时，拦截规则依然有效。
- 在「节点 → 导入节点」中选择 BlueWing 换机文件。网页端只导入独立节点，最多 200 个、128 KiB。核对新增、重复、跳过的数量后再确认。网页端不导入企业密码和会话。
- 在「节点 → 按用途选线」比较长任务、视频下载、文件上传。服务器只通过候选节点发起测试，确认后才切换。服务器切换网络时会检查节点和本地代理端口。手动停止后不会再次自动启动。
- 在「网站分流 → 连接排查」查看本机规则和近期网络事件。管理端无法识别远端设备上的应用。详见[公网分流和选线](guide/connections.md#公网分流和选线)。

**网站访问实测**

在「网站分流 → 网站实测」输入网址，点「开始实测」。手机浏览器先点底部的「分流」。两条请求从 Linux 服务器发出，分别显示规则分流和全局代理的实际出口、域名解析、建连、TLS 握手、等待响应耗时和 HTTP 状态。空闲 1 或 5 分钟后可以检查原连接能否复用。实测不会切换正在使用的线路。一次只运行一组对比，只有发起实测的登录会话能查看或停止它。Linux 桌面版的入口在「网络工具 → 网站实测」。

在右上角点调色板，或打开「设置 → 主题与动效」，即可切换主题、图标、深浅色和动效。偏好只保存在当前浏览器，切换外观不会重启代理。

升级旧版时先停止管理进程，将新包解压到新目录。用原来的 Linux 用户、数据目录和启动参数运行新版 `./bluewing-web`，刷新网页即可。已经设置过管理密码的机器请跳过 `init`。

网页控制的是运行在这台 Linux 机器上的 BlueWing 客户端。浏览器登录后不会自动改变访问者的网络。代理只监听服务器本机的 `127.0.0.1:2080`，使用本机地址的其他用户也可以访问这个端口。在服务器终端中使用代理可执行以下命令。

```sh
export https_proxy=http://127.0.0.1:2080 http_proxy=http://127.0.0.1:2080
```

需要让自己电脑上的程序也使用该代理时，可另开 SSH 转发，再将相应程序的 HTTP 或 SOCKS5 代理设置为 `127.0.0.1:12080`。

```sh
ssh -N -L 127.0.0.1:12080:127.0.0.1:2080 user@linux-host
```

### 密码与数据

遗失密码时以启动服务的同一用户在安装目录执行以下命令，无需停止正在运行的代理。重置后所有旧会话在下次请求时失效。

```sh
./bluewing-web reset-password
```

管理端只存储密码的加盐 scrypt 校验值。浏览器会话只在当前标签页使用，30 分钟没有管理操作或累计 8 小时后需要重新登录。保护设计参考 [OWASP 密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)和[会话管理指南](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。

数据默认位于 `~/.local/state/bluewing-web`，也遵循 `XDG_STATE_HOME`。可用 `BLUEWING_WEB_HOME` 指定独立的绝对目录，初始化、运行、重置时应保持一致。目录权限为 700，配置文件权限为 600。`profile.json` 中的节点凭据和本机生成的证书私钥均为敏感明文，请勿上传或分享。管理密码不会加密这些文件。

企业接入的名称、账号、网关、证书和资源规则等数据位于同一数据目录的 `enterprise/` 中。企业密码和验证码仅用于当前连接，管理密码不能代替企业账号登录。「自动启动代理」只控制公网代理，重新启动管理进程后请手动连接企业 VPN。

### 后台运行（可选）

若已将程序解压到 `~/bluewing-web` 且已完成 `init`，可创建 `~/.config/systemd/user/bluewing-web.service`。以下示例默认只允许本机访问。需要直接用 IP 登录时，给 `ExecStart` 加上前面说明的 `--public` 参数。

```ini
[Unit]
Description=BlueWing Web
After=network.target

[Service]
ExecStart=%h/bluewing-web/bluewing-web
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now bluewing-web
systemctl --user status bluewing-web
```

用户服务是否在注销后保持运行取决于本机用户服务策略。

## Linux 桌面

```sh
sudo apt install ./BlueWing-1.2.1-Linux-Desktop-x64.deb
bluewing-connect
```

其他桌面可解压便携包，进入 `bluewing-connect` 目录运行 `./bluewing-connect`。以普通用户启动。若系统限制非特权用户命名空间，优先使用 deb 安装版。请保留 Chromium 沙箱。

桌面版沿用原有窗口、主题、节点、订阅、网站和应用分流、企业 VPN 接入、诊断与日志。使用 GNOME 时可接管系统代理并在退出后还原，其他桌面可在应用中手动填写本机 HTTP 或 SOCKS5 地址。存储凭据需要 Secret Service，例如已解锁的 GNOME 密钥环。Linux 版暂不提供 TUN，请从发布页下载更新。网页端只管理 Linux 本机的代理和企业接入，不会接管桌面系统代理。

两种版本的配置彼此独立。如果同时运行，请为两者分配不同的代理端口，并避开桌面端用于测速的相邻端口。

## 从源码构建

使用 Linux 原生 x64 或 arm64 环境，安装 Node.js 24 官方发行版、Go 1.26、Python 3、dpkg 和常用构建工具。从仓库根目录执行以下命令。

```sh
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run build
npm run build:web
sh scripts/linux/build-cores.sh
node scripts/linux/package.cjs
GOWORK=off CGO_ENABLED=0 go -C native/vpn test -mod=readonly -c -o "$PWD/work/softether-test" ./client/softether
BLUEWING_WEB_GATEWAY="$PWD/work/softether-test" BLUEWING_WEB_ROOT=work/linux-package/web/bluewing-web npm run test:web
```

产物位于 `release/linux/`。原生桌面、GNOME 代理和无桌面测试依赖见 [Linux 构建工作流](../.github/workflows/linux-preview.yml)。
