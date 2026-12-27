#Requires -Version 7.2
# GitHub-hosted Windows runner. The JNI build and Gradle never receive signing secrets.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$env:RUNNER_TEMP -or !$env:JAVA_HOME_21_X64 -or !$env:ANDROID_HOME) {
    throw 'Expected a Windows runner with the Android SDK and JDK 21'
}
$env:JAVA_HOME = $env:JAVA_HOME_21_X64
$env:ANDROID_NDK_HOME = Join-Path $env:ANDROID_HOME 'ndk/27.2.12479018'
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
$manager = Join-Path $env:ANDROID_HOME 'cmdline-tools/latest/bin/sdkmanager.bat'
# A package file keeps each SDK path intact across PowerShell and sdkmanager.bat,
# including when the runner only needs the NDK.
[string[]]$missing = @('platforms;android-35', 'build-tools;35.0.0', 'ndk;27.2.12479018') | Where-Object {
    !(Test-Path -LiteralPath (Join-Path $env:ANDROID_HOME ($_.Replace(';','/') + '/source.properties')))
}
if ($missing) {
    $packages = Join-Path $env:RUNNER_TEMP 'bluewing-android-packages.txt'
    Set-Content -LiteralPath $packages -Encoding utf8NoBOM -Value $missing
    & $manager "--package_file=$packages"
}

$archive = Join-Path $env:RUNNER_TEMP 'gradle-8.11.1-bin.zip'
Invoke-WebRequest -Uri 'https://services.gradle.org/distributions/gradle-8.11.1-bin.zip' -OutFile $archive -MaximumRetryCount 3 -RetryIntervalSec 3
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne 'f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6') {
    throw 'Gradle 8.11.1 distribution checksum mismatch'
}
tar.exe -xf $archive -C $env:RUNNER_TEMP
$gradle = Join-Path $env:RUNNER_TEMP 'gradle-8.11.1/bin/gradle.bat'
$env:GOBIN = Join-Path $env:RUNNER_TEMP 'mobile-go-bin'
$env:PATH = "$env:GOBIN;$env:PATH"
$mobileVersion = 'v0.0.0-20261011034528-197770444867'
go install "golang.org/x/mobile/cmd/gomobile@$mobileVersion" "golang.org/x/mobile/cmd/gobind@$mobileVersion"
$env:GOBIN = $null
$env:BLUEWING_ANDROID_CHECK = '1'
$env:BLUEWING_NATIVE_ONLY = '1'
& "$PSScriptRoot/../android/build.ps1"
node "$PSScriptRoot/android-notices.cjs" --verify-sources
# Zipflinger compresses the two JNI libraries in memory. Keep the full lint
# analysis out of the packaging process and retain the cause of worker failures.
$gradleArgs = @(
    '-p', "$PSScriptRoot/../android", '--no-daemon', '--stacktrace', '--max-workers=2',
    '-Dorg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m -Dfile.encoding=UTF-8'
)
& $gradle @gradleArgs ':app:assembleRelease'
& $gradle @gradleArgs ':app:lintRelease'
