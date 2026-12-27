$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

function Assert-BlueWingBuildStep([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed with exit code $LASTEXITCODE" }
}

$root = Split-Path -Parent $PSScriptRoot
$routing = Join-Path $root 'native/routing'
$vpn = Join-Path $root 'native/vpn'
$libraries = Join-Path $PSScriptRoot 'app/libs'
$buildRoot = Join-Path $PSScriptRoot '.gradle/bluewing-native'
New-Item -ItemType Directory -Force $libraries, $buildRoot | Out-Null
$buildRoot = (Resolve-Path -LiteralPath $buildRoot).Path
$staging = Join-Path $buildRoot ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null

try {
    # Bind in a separate module checkout so Go Mobile tooling stays out of the
    # desktop core's module graph and corresponding-source manifests.
    Get-ChildItem -LiteralPath $routing -Force |
        Where-Object { $_.Name -ne '.cache' -and $_.Extension -ne '.exe' } |
        ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $staging -Recurse }
    $stagedVpn = Join-Path $staging 'bluewing-vpn'
    New-Item -ItemType Directory -Path $stagedVpn | Out-Null
    Get-ChildItem -LiteralPath $vpn -Force |
        Where-Object { $_.Name -ne '.cache' -and $_.Extension -ne '.exe' } |
        ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $stagedVpn -Recurse }
    # Both engines share one Go module on mobile. Use the routing engine's
    # interface monitor: the desktop fork expects incompatible gVisor types.
    $dialer = Join-Path $stagedVpn 'underlay/dialer.go'
    $source = [IO.File]::ReadAllText($dialer).Replace('"github.com/mythologyli/sing-tun"', '"github.com/sagernet/sing-tun"')
    $source = $source.Replace('"net/netip"', '').Replace(
        'return interfaceMonitor.DefaultInterfaceName(netip.IPv4Unspecified())',
        'if iface := interfaceMonitor.DefaultInterface(); iface != nil { return iface.Name }; return ""')
    [IO.File]::WriteAllText($dialer, $source, [Text.UTF8Encoding]::new($false))
    $mobileSources = Join-Path $PSScriptRoot 'native'
    Copy-Item -LiteralPath (Join-Path $mobileSources 'mobile') -Destination $stagedVpn -Recurse
    Copy-Item -LiteralPath (Join-Path $mobileSources 'androidbridge') -Destination $staging -Recurse
    Get-ChildItem -LiteralPath (Join-Path $mobileSources 'libbox') -File |
        ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $staging 'experimental/libbox') }
    # Embed the two reviewed desktop rule snapshots in the mobile core. No
    # downloading lists on the phone or watching writable external files.
    foreach ($name in 'geosite-cn.srs','geoip-cn.srs') {
        Copy-Item -LiteralPath (Join-Path $root "bin/rules/$name") -Destination (Join-Path $staging 'experimental/libbox')
    }
    Push-Location $staging
    $savedGoFlags = $env:GOFLAGS
    try {
        # gomobile compiles a generated module outside the checkout. Go's
        # automatic VCS stamp can target the wrong working tree on Windows.
        $env:GOFLAGS = "$savedGoFlags -buildvcs=false".Trim()
        go mod edit '-replace=github.com/mythologyli/zju-connect=./bluewing-vpn' `
            '-replace=inet.af/netaddr=github.com/inetaf/netaddr@v0.0.0-20230525184311-b8eac61e914a' `
            '-replace=golang.zx2c4.com/wireguard=./bluewing-vpn/third_party/wireguard'
        Assert-BlueWingBuildStep 'go mod edit'
        go get 'golang.org/x/mobile/bind@v0.0.0-20261011034528-197770444867' 'github.com/mythologyli/zju-connect@v0.0.0'
        Assert-BlueWingBuildStep 'go get'
        if ($env:BLUEWING_ANDROID_CHECK -eq '1') {
            go test -mod=mod '-tags=with_gvisor,with_utls,badlinkname,tfogo_checklinkname0' '-ldflags=-checklinkname=0' -run '^TestBlueWing' ./experimental/libbox
            Assert-BlueWingBuildStep 'Android proxy tests'
            go test -mod=mod 'github.com/mythologyli/zju-connect/mobile/...'
            Assert-BlueWingBuildStep 'Android mobile tests'
        }
        gomobile bind -trimpath '-target=android/arm64,android/amd64' -androidapi 26 `
            '-tags=with_gvisor,with_utls,badlinkname,tfogo_checklinkname0' `
            '-ldflags=-s -w -checklinkname=0 -extldflags=-Wl,-z,max-page-size=16384' `
            -o (Join-Path $libraries 'bluewing-mobile.aar') ./androidbridge github.com/mythologyli/zju-connect/mobile
        Assert-BlueWingBuildStep 'gomobile bind'
    } finally {
        $env:GOFLAGS = $savedGoFlags
        Pop-Location
    }
    if ($env:BLUEWING_NATIVE_ONLY -ne '1') {
        gradle -p $PSScriptRoot --max-workers=3 :app:assembleDebug
        Assert-BlueWingBuildStep 'assembleDebug'
    }
} finally {
    $resolved = (Resolve-Path -LiteralPath $staging).Path
    if ((Split-Path -Parent $resolved) -eq $buildRoot) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
