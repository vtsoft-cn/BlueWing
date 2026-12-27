#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
export CGO_ENABLED=0 GOOS=linux GOWORK=off
out="$PWD/work/linux-cores"
mkdir -p "$out"
# Match the desktop release's transport features, without the Windows NaiveProxy DLL.
tags='with_gvisor,with_quic,with_dhcp,with_wireguard,with_utls,with_acme,with_clash_api,with_tailscale,with_ccm,with_ocm,with_cloudflared,with_purego,with_usbip,with_openvpn,with_openconnect,badlinkname,tfogo_checklinkname0'
go -C native/routing test -mod=readonly -buildvcs=false ./experimental/bluewingquality
go -C native/routing test -mod=readonly -buildvcs=false ./cmd/sing-box -run TestWebsite
go -C native/routing build -mod=readonly -trimpath -buildvcs=false -tags="$tags" \
  -ldflags='-s -w -checklinkname=0 -X github.com/sagernet/sing-box/constant.Version=1.14.3-bluewing.9' \
  -o "$out/sing-box" ./cmd/sing-box
go -C native/vpn build -mod=readonly -trimpath -buildvcs=false -ldflags='-s -w' \
  -o "$out/bluewing-vpn-core" ./cmd/bluewing-vpn-core
"$out/sing-box" version
