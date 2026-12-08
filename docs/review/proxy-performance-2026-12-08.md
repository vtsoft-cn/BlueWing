# 公网代理性能排查与连接复用

日期：2026-12-08。此记录说明个人服务器上的实测结果及维护方法，不包含服务器凭据或可直接使用的节点。

## 结论与已应用的配置

服务器资源空闲不代表客户端访问一定快。本次客户端至服务器的 TCP 建连约 250–340 ms；普通 VLESS 连接反复建连，页面和短下载的开销明显。将 Xray 单独换成 sing-box、将客户端单独换成 Xray、试用 BBR/FQ 均未得到稳定收益，不能据此宣称软件或线路完全正常。

有效组合为服务器 sing-box 1.14.3 的 VLESS REALITY Vision 入站启用 multiplex，客户端使用 SMUX。保留原服务器地址、TCP 443、UUID、REALITY 密钥、服务名、short ID 与 Vision flow。服务端接受未启用复用的原节点，便于兼容和回退。复用字段的含义与两端要求见 [sing-box 官方文档](https://sing-box.sagernet.org/configuration/shared/multiplex/)。

桌面端已通过现有的“节点 → 导入链接”入口导入一个单独的 sing-box JSON 节点并选用，原节点保留。现有安装的 `1.14.3-bluewing.2` 核心即可运行；本次性能优化没有要求重装桌面端。节点导入支持 `outbounds` JSON 并保留 `rawOutbound`，复制该节点时也应保留 JSON 中的高级字段。

客户端出站增加以下字段，不能直接加到不支持 sing-box SMUX 的服务端节点上：

```json
{
  "multiplex": {
    "enabled": true,
    "protocol": "smux",
    "max_connections": 4,
    "min_streams": 4
  }
}
```

服务端对应 VLESS 入站增加 `"multiplex": { "enabled": true }`。没有启用 Brutal，也没有虚报上、下行带宽。

## 同服务器、同目标的对照

两种客户端配置均只有被测代理出站，先核对外网看到的出口 IP 等于被测服务器，再交替测试。以下为三轮中位数，Mbps 为十进制兆比特每秒。

| 测试 | 普通 VLESS | VLESS + SMUX |
| --- | ---: | ---: |
| Cloudflare 10 MB 下载 | 21.98 Mbps | 44.40 Mbps |
| 同一轮 Figma 首页 HTML | 3.09 s | 0.62 s |
| 自有服务器 20 MB 临时文件 | 26.92 Mbps | 70.89 Mbps |
| 同一轮 Figma 首页 HTML | 3.28 s | 0.83 s |

自有文件测试衡量客户端至该服务器的传输能力；外部目标测试才包含服务器至目标站点的路径，两者不能混为同一种带宽。测速站后续返回的 HTTP 429 样本已剔除，没有计为代理连接失败或下载提速。

另做五轮测试，轮间空闲 30 秒，及六个并发页面/204 请求；页面与 204 请求均成功，并发请求无失败。服务端服务重启后，正在运行的 BlueWing 自动建立新连接；实际软件中三次 Figma 首页 HTML 请求全部通过被选中的 VLESS multiplex 出站，耗时 2.19 / 0.75 / 0.60 秒。出口 IP 匹配服务器，并逐请求核对核心日志，未用本机直连充当提速结果。

本机 Edge 中另打开之前无法加载的 Figma 文件，已看到文件图层和画布内容。浏览器的完整页面加载与首页 HTML 下载不是同一个计时指标，不把二者等同。

## 客户端核对与源码修复

排查时 Windows 系统代理实际指向另一个客户端的 7890，而 BlueWing 的设置仍显示已启用。切换 BlueWing 优化节点后，已核对系统代理实际为其监听的 2080；多个客户端同时运行时应检查真实代理所有者，不能只看开关。

发现导入的原始出站可能引用 `domain_resolver: "local"`，但生成配置没有该 DNS tag，导致整个核心启动失败。`ConfigGenerator` 现在仅在出站需要且没有用户自定义同名解析器时补充系统解析器别名，同时支持对象形式的引用；回归测试会用随包真实核心校验配置。此修复针对启动可靠性，不能算作本次传输提速的原因。

保持现有浏览器强制代理、企业 VPN 路由和会话配置。切换公网节点前后的两个企业核心 PID 相同，界面仍显示一个企业 VPN 已连接；没有重新登录或中断企业隧道。没有为获得快的数值修改业务直连策略。自适应直连等待时间的实验未纳入交付。

最终验证：`npm test` 232 项通过；`npm run build` 通过。源码修复尚未安装到当前桌面应用，当前运行的提速来自已应用的服务端和节点配置。

## 服务端维护与回退

当前服务是 `bluewing-proxy.service`，已启用开机启动和失败重启，以专用的 `bluewing-proxy` 系统用户运行。二进制位于 `/opt/bluewing-proxy/sing-box`，配置位于 `/etc/bluewing-proxy/config.json`，权限为 root 所有、专用组可读。官方二进制在执行前已核对发布资产 SHA-256。

常用检查：

```sh
systemctl status bluewing-proxy.service
journalctl -u bluewing-proxy.service --since '-10 min'
/opt/bluewing-proxy/sing-box check -c /etc/bluewing-proxy/config.json
```

修改配置前先备份；检查通过再重启服务，随后核对客户端出口与实际目标请求。更新二进制时保留旧版本并重新测试同一目标，不能仅凭版本新就认定更快。

原 `xray.service` 及其配置保留，原配置哈希与备份一致，当前仅停用开机启动。服务器 root 专用备份目录内保存原配置、各轮试验和 `restore-original-proxy.sh`。需要回退时，先在客户端选择原来未启用复用的节点，再以管理员身份停止并禁用新服务、恢复原服务：

```sh
systemctl disable --now bluewing-proxy.service
systemctl enable --now xray.service
```

随后核对出口和请求成功。客户端含 SMUX 的节点不应继续用于不支持它的原 Xray 服务。Nginx、网站、IPTV、SSH 配置未改动。临时测速文件、UDP 测试服务、SSH SOCKS 测试隧道及自动回退定时器均已停止或清理；备份保留。

## 尚存在的限制

连接复用减少重复建连并有助于复用已有 TCP 连接的传输状态，不能消除跨境 RTT、丢包和晚高峰拥塞；单次短请求仍可能抖动。上述是本次测试样本，不保证长期或所有站点都达到同样倍数。

另试了 Hysteria 2，但外部 UDP 443 探测和真实客户端连接均超时，无法验证收益，故没有作为生产入口。若后续启用，应先核对云安全组、主机防火墙与本地网络的 UDP 可达性，再做同目标对照；QUIC 的 CPU、窗口和缓冲要求参见 [Hysteria 官方性能文档](https://v2.hysteria.network/docs/advanced/Performance/)。

需要进一步降低首包延迟时，应比较实际运营商路径更好的服务器线路或地域，并重复出口与目标验证。CPU 空闲、设备数量少、ICMP 不回包都不足以单独判断跨境链路质量。
