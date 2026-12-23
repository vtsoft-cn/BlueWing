# Read-only. No destinations, interface identifiers, DNS servers or proxy values leave this process.
param([Parameter(Mandatory)][ValidateSet('ras','openvpn','openconnect')][string]$Protocol)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
if ($Protocol -eq 'ras') {
    $entries = @(Get-VpnConnection | Where-Object { $_.Name -like 'BlueWing VPN *' })
    $present = $entries.Count -gt 0
    $active = @($entries | Where-Object { $_.ConnectionStatus -eq 'Connected' }).Count -gt 0
} else {
    $processes = @(Get-Process -Name $Protocol -ErrorAction SilentlyContinue)
    $present = $processes.Count -gt 0
    $active = $false
    $expected = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $PSScriptRoot "../bin/vpn/$Protocol/$Protocol.exe")).Hash
    foreach ($proc in $processes) {
        if ($proc.Path -and (Get-FileHash -Algorithm SHA256 -LiteralPath $proc.Path).Hash -eq $expected) {
            $active = $true
        }
    }
}
$settings = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$state = [ordered]@{
    routes = @(Get-NetRoute -PolicyStore ActiveStore |
        Select-Object InterfaceIndex,DestinationPrefix,NextHop,RouteMetric |
        Sort-Object InterfaceIndex,DestinationPrefix,NextHop,RouteMetric)
    dns = @(Get-DnsClientServerAddress | Select-Object InterfaceIndex,AddressFamily,ServerAddresses |
        Sort-Object InterfaceIndex,AddressFamily)
    proxy = @($settings.ProxyEnable,$settings.ProxyServer,$settings.ProxyOverride,$settings.AutoConfigURL)
}
$network = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData(
    [Text.Encoding]::UTF8.GetBytes(($state | ConvertTo-Json -Depth 6 -Compress))))
@{active=$active;present=$present;network=$network} | ConvertTo-Json -Compress
