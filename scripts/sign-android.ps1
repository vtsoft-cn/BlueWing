#Requires -Version 7.2
# Sign only the release variant. No Gradle task or project dependency receives the signing key.
[CmdletBinding()]
param(
    [switch] $SmokeTest,
    [string] $UnsignedApk,
    [string] $OutputDirectory
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
if (!$UnsignedApk) { $UnsignedApk = Join-Path $root 'android/app/build/outputs/apk/release/app-release-unsigned.apk' }
if (!$OutputDirectory) { $OutputDirectory = Join-Path $root 'release-ci' }
$version = (Get-Content -Raw -LiteralPath "$root/package.json" | ConvertFrom-Json).version
$expected = (Get-Content -Raw -LiteralPath "$root/android/signing-certificate.sha256").Trim()
if ($expected -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid pinned public certificate digest' }
$java = Join-Path $env:JAVA_HOME 'bin/java.exe'
$keytool = Join-Path $env:JAVA_HOME 'bin/keytool.exe'
$tools = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
$signer = Join-Path $tools 'lib/apksigner.jar'
$temp = Join-Path ([IO.Path]::GetTempPath()) ('bluewing-sign-' + [guid]::NewGuid().ToString('N'))
$store = Join-Path $temp 'signing.p12'
$signed = Join-Path $temp 'signed.apk'
$null = New-Item -ItemType Directory -Path $temp
try {
    if ($SmokeTest) {
        if ($env:BLUEWING_ANDROID_KEYSTORE_BASE64 -or $env:BLUEWING_ANDROID_STORE_PASSWORD) {
            throw 'A signing rehearsal must not have access to release secrets'
        }
        $env:BLUEWING_ANDROID_STORE_PASSWORD = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        & $keytool -genkeypair -noprompt -keystore $store -alias bluewing -keyalg RSA -keysize 2048 -validity 2 -storetype PKCS12 -storepass:env BLUEWING_ANDROID_STORE_PASSWORD -dname 'CN=BlueWing disposable test'
        & $keytool -exportcert -keystore $store -alias bluewing -storepass:env BLUEWING_ANDROID_STORE_PASSWORD -file "$temp/test.der"
        $expected = (Get-FileHash -Algorithm SHA256 -LiteralPath "$temp/test.der").Hash
    } else {
        if (!$env:BLUEWING_ANDROID_KEYSTORE_BASE64 -or !$env:BLUEWING_ANDROID_STORE_PASSWORD) {
            throw 'Missing Android release signing secrets'
        }
        [IO.File]::WriteAllBytes($store, [Convert]::FromBase64String($env:BLUEWING_ANDROID_KEYSTORE_BASE64))
        $env:BLUEWING_ANDROID_KEYSTORE_BASE64 = $null
    }
    & $java -jar $signer sign --ks $store --ks-type PKCS12 --ks-key-alias bluewing --ks-pass env:BLUEWING_ANDROID_STORE_PASSWORD --out $signed $UnsignedApk
    $env:BLUEWING_ANDROID_STORE_PASSWORD = $null
    Remove-Item -LiteralPath $store -Force
    $proof = & $java -jar $signer verify --verbose --print-certs $signed
    $signers = @($proof | Select-String '^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]{64})$')
    if ($signers.Count -ne 1 -or $signers[0].Matches[0].Groups[1].Value -ne $expected) {
        throw 'APK signer differs from the pinned Android release certificate'
    }
    & "$tools/zipalign.exe" -c -P 16 4 $signed
    $manifest = & "$tools/aapt2.exe" dump badging $signed
    $package = $manifest | Where-Object { $_ -like 'package:*' }
    if (@($package).Count -ne 1 -or $package -notmatch "^package: name='cn\.vtsoft\.bluewing' versionCode='[1-9]\d*' versionName='$([regex]::Escape($version))'" -or
        $manifest -match '^application-debuggable' -or !($manifest -match "^(?:minSdkVersion|sdkVersion):'26'$")) {
        throw 'Unexpected package, version, debug flag or minimum SDK'
    }
    $apk = [IO.Compression.ZipFile]::OpenRead($signed)
    try {
        $abis = @($apk.Entries.FullName | Where-Object { $_ -like 'lib/*/libgojni.so' } | Sort-Object)
        if (($abis -join ',') -cne 'lib/arm64-v8a/libgojni.so,lib/x86_64/libgojni.so') { throw 'Unexpected Android native libraries' }
        if ($apk.GetEntry('assets/THIRD_PARTY_NOTICES.txt').Length -lt 1000) { throw 'Missing Android notices' }
        if ($apk.Entries.FullName -match '\.(jks|p12|keystore|dpapi|pfx)$') { throw 'Private material in APK' }
    } finally { $apk.Dispose() }
    Write-Output "Verified Android $version (arm64-v8a and x86_64), SHA-256 signer $expected"
    if (!$SmokeTest) {
        $null = New-Item -ItemType Directory -Path $OutputDirectory -Force
        $target = Join-Path $OutputDirectory 'BlueWing-Android.apk'
        [IO.File]::Copy($signed, $target, $false)
        Get-FileHash -LiteralPath $target -Algorithm SHA256
    }
} finally {
    $env:BLUEWING_ANDROID_KEYSTORE_BASE64 = $null
    $env:BLUEWING_ANDROID_STORE_PASSWORD = $null
    foreach ($name in 'signing.p12', 'test.der', 'signed.apk', 'signed.apk.idsig') {
        $file = Join-Path $temp $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
    }
    [IO.Directory]::Delete($temp)
}
