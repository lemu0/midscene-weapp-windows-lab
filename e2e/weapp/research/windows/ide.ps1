$ErrorActionPreference = 'Stop'
$sessionId = (Get-Process -Id $PID).SessionId
Write-Host "Windows build $([System.Environment]::OSVersion.Version) / session $sessionId / UserInteractive $([Environment]::UserInteractive)"
$setup = Join-Path $env:RUNNER_TEMP 'weapp-setup.exe'
$dir = Join-Path $env:RUNNER_TEMP 'WeChatDevTools'
$url = 'https://dldir1v6.qq.com/WechatWebDev/release/be1ec64cf6184b0fa64091919793f068/wechat_devtools_2.02.2612010_win32_x64.exe'
$sha = 'F4D0957195F213B0E1C3FC39E7614FA7EDA9CAB2069B3300B69F702E88664465'
curl.exe --fail --location --silent --show-error --max-time 100 --retry 1 $url --output $setup
if ($LASTEXITCODE -or (Get-FileHash $setup -Algorithm SHA256).Hash -ne $sha) { throw 'Download or checksum failed' }
$sig = Get-AuthenticodeSignature -FilePath $setup
Write-Host "Installer hash OK / signature $($sig.Status)"
if ($sig.Status -ne 'Valid') { throw 'Invalid Authenticode signature' }
$installer = Start-Process $setup -ArgumentList "/S /D=$dir" -PassThru
if (!$installer.WaitForExit(90000)) { throw 'IDE setup timeout' }
if ($installer.ExitCode -ne 0) { throw "Setup exited $($installer.ExitCode)" }
if (!(Test-Path "$dir/cli.bat")) { throw 'cli.bat not found after setup' }
$exe = Get-Item "$dir/微信开发者工具.exe"
Write-Host "WeChat IDE installed $($exe.VersionInfo.ProductVersion)"
$env:WEAPP_BIN = $exe.FullName
$env:WEAPP_HOST_CDP_PORT = '36147'
# The installer may start the IDE without our test port. Close only that instance.
Get-Process | Where-Object { $_.Path -eq $exe.FullName } | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
try {
  Start-Process $exe.FullName -ArgumentList '--remote-debugging-address=127.0.0.1 --remote-debugging-port=36147 --disable-gpu --lang=zh-CN'
  node e2e/weapp/research/windows/ide.mjs
  $code = $LASTEXITCODE
} finally {
  Get-Process | Where-Object { $_.Path -eq $exe.FullName } | Stop-Process -Force -ErrorAction SilentlyContinue
}
exit $code
