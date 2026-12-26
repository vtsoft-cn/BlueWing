# BlueWing Android

在手机上统一管理 EasyConnect、aTrust、SoftEther 和代理订阅。支持 Android 8.0 及以上的 ARM64 手机和 x86_64 设备。

[下载 Android APK](https://github.com/vtsoft-cn/BlueWing/releases/latest) · 在 Assets 里选择以 `-Android.apk` 结尾的文件。

**首次安装**　打开下载的 APK，按系统提示完成安装。在「企业」添加公司网关，或在「节点 → 订阅管理」添加 HTTPS 订阅。

**更新应用**　底栏「设置」出现提示点时，点设置页顶部的「发现新版本」即可阅读更新说明。点「下载 APK」后才会用浏览器下载。「关于 BlueWing」旁也会显示「有更新」，在这里可手动检查或关闭自动检查。

**横屏与分屏**　手机和平板都保留底栏。竖屏采用单列。手机横屏把连接和流量并排放在首页。平板横屏空间充足时，节点、订阅、企业 VPN 和设置共用左右两栏。点左侧条目可以查看右侧详情，需要切换连接时再点「连接」或「设为当前」。缩窄系统分屏窗口时自动改回单列。

**从调试版迁移**　旧调试包与发布包签名不同。如果系统提示签名冲突，请先导出可跨设备导入的节点和订阅，并确认可以重新配置企业 VPN。卸载会删除原安装的密钥，本机加密备份将无法恢复。正式签名版以后可以直接安装同签名的新版本。

[观看 Android 操作录屏（MP4，32 秒）](../docs/media/android.mp4?raw=true) · [返回项目首页](../README.md)

![Android 主题库、明暗模式和首页](../docs/media/android-themes.png)

## 常用操作

| 页面 | 可以做什么 |
| --- | --- |
| 首页 | 点插画中的按钮连接或断开，点节点名切换线路。拖动流量曲线回看最近一分钟，点下载、上传或累计值打开应用排行 |
| 节点 | 粘贴 VLESS 链接、批量导入、收藏、搜索、按来源筛选和测试 TCP 延迟 |
| 节点 → 订阅管理 | 添加 HTTPS 订阅，手动更新或启用约每 12 小时更新。服务商提供用量和到期时间时会显示在订阅卡片上 |
| 企业 VPN | 添加 EasyConnect、aTrust 或 SoftEther，连接后查看生效网段和域名 |
| 设置 → 应用分流 | 选择不经公网代理的应用，下次连接时生效 |
| 设置 → 连接日志 | 查看原始错误、时间、阶段和网关 HTTP 请求与响应，支持清空 |

轻点底栏可切页。按住左右滑动时，高亮跟随手指，松开后才进入对应页面。手指上移到页面后，高亮仍沿底栏跟随手指的横向位置，松手即确认。拖回原位再松手会保留当前页的位置。节点与订阅、主题、明暗选项和流量排行等分段按钮也可以按住滑选。开关可左右拖动，松手后生效。

使用 aTrust 时，接入卡片会显示当前可达的线路组数，点击「立即复测」可刷新。短时网络波动会自动复测。网关确认会话已过期时，需要重新登录。

在任何主页面点底栏「设置」都能进入「主题与动效」。首次启动使用「夏日来信」，深浅色跟随系统。安卓和 Windows 共用 12 套主题的配色、插画、地球轮廓和按钮图形，「素简」在最后。

- **主题库**会实时显示当前搭配。点预览图中的按钮，可以单独看连接和断开动画，不会启动 VPN。点「查看首页」回到实际连接区。
- **连接按钮**可以更换图形、动效和三种状态的颜色。插画里的操作位置固定，画面会随连接状态变化。
- **自定义**可以调节图标风格、配色、圆角、边框、阴影与动效速度。窗口背景可使用本机图片，默认保留主题插画。打开「用图片覆盖连接区」后，连接按钮保留，插画让位给底图。导航玻璃支持跟随主题、自选颜色和无色模式，选图后还可调整卡片透明度、底栏透明度与雾化。
- 修改即时生效，滑杆松手后保存。「存为主题」保留当前样式参数。背景图片在本机单独保存一份，切换主题时沿用，不写入节点或订阅备份。

## 连接与分流

首页企业卡片的「连接」和「断开」直接操作该接入，右侧箭头打开资源详情。断开企业 VPN 前需要确认接入名称。

Android 同一时间只允许一条系统 VPN 隧道。切换公网代理和企业 VPN 时，应用会提示断开当前连接。首次连接需同意 Android 的 VPN 授权。

- **公网代理**支持 VLESS TCP、TLS WebSocket 和 TCP Reality。IPv4、IPv6 通过 sing-box 转发。应用的常规 DNS 查询通过节点访问 DoH，节点地址使用底层网络解析。
- **企业网络**可粘贴 HTTPS 地址或填写 `主机:端口`。aTrust 可填登录域，SoftEther 需填虚拟 HUB。根据网关提供的方式进行验证，只有提供短信选项时才可切换。企业私有 CA 可在接入编辑页填入 PEM。
- **公司资源**默认接收网关提供的私网 IPv4 网段和域名。可补充 `192.168.*`、`10.8.0.0/16`、`*.example.com` 等，换行或逗号分隔。网关没有下发网段时请补充实际网段。
- **DNS**命中公司域名后缀时使用企业 DNS，其他域名使用连接时取得的底层网络 DNS。公司查询失败时不向公网回退。公司地址需要落在已配置的网段内。Android 私人 DNS、应用内置的 DoH 和网络切换需在实际环境中单独确认。

## 导入与备份

「设置 → 导入与备份」可直接读取链接、普通配置或同一安装导出的加密文件。导入会跳过重复项。订阅支持每行一个 VLESS 链接的文本和 Base64 编码列表，更新失败会保留原节点。

跨设备文件可与 Windows 交换兼容的节点与订阅，包含明文节点凭据和订阅地址。本机备份还包含企业接入和已保存的密码，恢复时自动解密。卸载、清除应用数据或换手机后无法用原密钥打开。详见[本机数据与隐私](../PRIVACY.md)。

## 本地构建

用于并排测试的预览版使用独立包名 `cn.vtsoft.bluewing.preview` 和本机调试签名，配置、凭据和自动更新与正式版隔离。用下方构建步骤准备好 AAR 和发行声明后，运行 `gradle -p android :app:assembleRelease '-PbluewingPreviewVersion=1.2.0-alpha.1'`。该参数仅供本机测试。

准备 PowerShell 7、JDK 21、Gradle 8.11.1、Android SDK Platform 35、NDK 27.2.12479018 和 Go 1.26.12。配置 `JAVA_HOME`、`ANDROID_HOME`、`ANDROID_NDK_HOME`，并将 Gradle、Go、gomobile 和 gobind 加入 PATH。

在仓库根目录运行以下命令。

```powershell
$mobileVersion = 'v0.0.0-20261011034528-197770444867'
go install "golang.org/x/mobile/cmd/gomobile@$mobileVersion" "golang.org/x/mobile/cmd/gobind@$mobileVersion"
$env:BLUEWING_ANDROID_CHECK = '1'
./android/build.ps1
gradle -p android :app:assembleDebugAndroidTest :app:lintDebug
```

调试安装包位于 `android/app/build/outputs/apk/debug/app-debug.apk`。构建时会将 `android/native/` 和两个桌面内核复制到临时目录编译。只改安卓界面时，可保留生成的 AAR，运行 `gradle -p android :app:assembleDebug`。

默认安装包兼容 ARM64 手机和 x86_64 模拟器。用 `gradle -p android :app:assembleDebug -PbluewingSplitApks=true` 可一次生成 `app-arm64-v8a-debug.apk`（手机）、`app-x86_64-debug.apk`（模拟器）和 `app-universal-debug.apk`（通用）。三个包使用相同的源码、资源和 AAR，只保留各自需要的内核。

界面资源随源码提供。日常编译安卓应用无需额外运行 Node.js。修改桌面主题后，在仓库根目录执行 `node scripts/render-android.cjs` 更新画面图层、缩略图和主题表。Gradle 自动同步地球轮廓和人物插画。修改品牌图形后执行 `node scripts/render-brand.cjs`，更新 Windows 图标和安卓启动图形。两个脚本使用本地 Electron，首次运行前请执行 `npm ci`。更新 Lucide 版本时可执行 `node scripts/android-icons.cjs`。

## 离线验收

使用专门的空白 Android 模拟器并关闭网络。测试仅在调试包和模拟器上运行，会写入演示数据，使用不存在的示例域名，不请求 VPN 授权。以下命令中的序列号请换为该模拟器的实际序列号。

```powershell
$serial = 'emulator-5554'
adb -s $serial install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s $serial install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
foreach ($mode in 'full','restore','interactions','updates') {
    adb -s $serial shell am instrument -w -e isolated yes -e mode $mode cn.vtsoft.bluewing.test/cn.vtsoft.bluewing.OfflineChecks
}
```

| 验收模式 | 检查内容 |
| --- | --- |
| `full` | 订阅刷新、备份、流量排行、日志、主题和文字对比度 |
| `restore` | 在 `full` 之后重新启动进程，核对主题和配置 |
| `updates` | 用本地数据验证版本比较、底栏提示点、更新入口、关于页标记和偏好保存，不访问 GitHub |
| `adaptive` | 验证标题栏、底部导航、选择与布局。在手机和平板上分别横竖屏执行，使用 `-e rotate yes` 可验证表单旋转 |
| `panes` | 横屏平板，验证分栏边界、选中动效、快速折返、长名称、筛选、空列表及模拟会话保持 |
| `interactions` | 导航、开关、接入编辑、aTrust 线路状态与复测按钮、模拟验证码和自定义主题 |
| `preview` | 拖动外观滑杆，检查顶部预览、保存和返回首页后的效果 |
| `experience` | 在 `full` 后验证首页操作、企业详情、拖动图表、预览按钮与自定义玻璃 |
| `wallpaper` | 在 `full` 后用内置图测试背景替换、错误恢复、分区透明度和移除 |
| `navigation` | 连续切页、反向切换、进入设置及返回原标签 |
| `drag` | 底栏跨项跟手、上移后继续滑动、反向拖动、松手切换、系统取消、动画中重新按下和减少动效 |
| `slides` | 分段按钮和开关的滑动预览、折返、松手生效、取消与减少动效 |
| `compact` | 检查小屏布局 |
| `header` | 检查首页和设置页是否只留一份系统安全区域，验证标题和按钮没有压住状态栏。常规字号下各页面标题栏统一为 48 dp |
| `mixed` | 按深色和浅色逐一渲染 12 套主题，检查按钮位置和触摸区域 |
| `systemNight`、`systemDay` | 分别在系统深色或浅色下检查默认外观和手选模式 |
| `frames` | 在 `full` 之后对比各主题的绘制耗时，检查素简和减少动效模式下的空闲重绘 |

命令中增加 `-e capture yes` 后，调试应用会在缓存中保存专用模拟器的全屏截图，包括时间、电量和系统导航栏。查看帧耗时时请关闭录屏。

核对顶部留白时，用 `header` 分别在普通屏、挖孔屏和刘海屏上运行。输出中的 `safe` 是系统预留的高度，`title gap` 是预留区域下方到标题的距离，两者单位都是像素。录屏时保持模拟器的屏幕分辨率、密度和挖孔尺寸相互匹配。只降低分辨率，可能让原尺寸的挖孔占据过高的状态栏。

在 Android 11 及以上的全屏模拟器上加 `-e capture yes -e checkBars yes`，还会检查系统导航键或手势条与背景的对比度。可用 `-e layout plain` 给这一组截图命名。分别切换系统深浅色、三键与手势导航，确保应用选用另一种配色时仍看得清系统按键。

横屏验收先运行 `full` 生成示例数据，再把模拟器转为横屏，以 `-e mode header -e layout landscape` 检查连接区和流量图的位置。测试用的横屏可用宽度为 843 dp、高度为 317 dp。小窗口或大字号下，仍可滚动查看其余内容。

以上是本地离线验收范围。企业网关的认证、证书、DNS 分流、网络切换与异常恢复需要在获授权的环境中另行验证。安装包签名和来源校验见[发版指南](../docs/publishing/README.md)。
