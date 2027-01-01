param(
  [string]$OutDir = (Join-Path $PSScriptRoot 'out\Foxy'),
  [string]$ZipPath = '',
  [string]$Template = (Join-Path $PSScriptRoot 'node_modules\electron\dist'),
  [string]$IconDir = (Join-Path $PSScriptRoot 'assets')
)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$OutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
if (Test-Path -LiteralPath $OutDir) { throw "为保护已有程序和数据，请指定新的输出目录：$OutDir" }
if (!(Test-Path -LiteralPath (Join-Path $Template 'electron.exe'))) { throw "缺少 Electron 模板：$Template" }
foreach ($item in 'data','resources\app','resources\app.asar') {
  if (Test-Path -LiteralPath (Join-Path $Template $item)) { throw "请使用干净的 Electron 模板，发现 $item" }
}
if ($ZipPath) {
  $ZipPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ZipPath)
  if ((Test-Path -LiteralPath $ZipPath) -or $ZipPath.StartsWith($OutDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw '压缩包必须使用输出目录外的新文件名'
  }
}
foreach ($name in 'foxy','foxy-memory','foxy-bili','foxy-weibo','foxy-game','foxy-oopz') {
  $dir = Join-Path $src "modules\$name"
  foreach ($file in 'lib\index.js','lib\client.js','package.json') {
    if (!(Test-Path -LiteralPath (Join-Path $dir $file))) { throw "缺少模块文件 $name/$file" }
  }
  $deps = (Get-Content -LiteralPath (Join-Path $dir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).dependencies
  foreach ($dep in $deps.PSObject.Properties.Name) {
    if ($dep -and !(Test-Path -LiteralPath (Join-Path $dir "node_modules\$dep\package.json"))) {
      throw "缺少 $dep，请运行 npm ci --prefix modules/$name"
    }
  }
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
robocopy $template $OutDir /E /XD .git /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "复制 Electron 模板失败 (robocopy exit $LASTEXITCODE)" }
$exe = Join-Path $OutDir 'electron.exe'
if (Test-Path $exe) { Move-Item $exe (Join-Path $OutDir 'Foxy.exe') -Force }
Remove-Item (Join-Path $OutDir 'resources\default_app.asar') -ErrorAction SilentlyContinue

$appRes = Join-Path $OutDir 'resources\app'
New-Item -ItemType Directory -Force -Path $appRes | Out-Null
foreach ($item in @('package.json', 'main.js', 'host', 'web', 'modules')) {
  Copy-Item (Join-Path $src $item) (Join-Path $appRes $item) -Recurse -Force
}

# 图标
$oldIcon = Join-Path $IconDir 'icon.png'
if (Test-Path $oldIcon) {
  Copy-Item $oldIcon (Join-Path $appRes 'web\favicon.png') -Force
  Copy-Item $oldIcon (Join-Path $OutDir 'icon.png') -Force
}
$oldIco = Join-Path $IconDir 'icon.ico'
if (Test-Path $oldIco) { Copy-Item $oldIco (Join-Path $OutDir 'icon.ico') -Force }

Copy-Item -LiteralPath (Join-Path $src 'install-speech.ps1') -Destination $OutDir
# 启动脚本与说明
$bat = @'
@echo off
setlocal
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
start "" "%~dp0Foxy.exe" --disable-gpu %*
'@
Set-Content -Path (Join-Path $OutDir '启动 Foxy.bat') -Value $bat -Encoding ASCII

$readme = @'
Foxy 桌面版 1.6.1

双击 Foxy.exe，在侧栏「对话模型」填写 OpenAI 兼容接口、模型和 API Key。
左侧导航可切换角色、记忆、B 站、微博、OOPZ 和游戏。各平台单独配置接口和登录信息。
B 站和微博在启动时检查登录状态。游戏默认只观察，F12 停止循环。
首次使用本地语音模型需安装 Python、numpy 和 sherpa-onnx，再用 PowerShell 运行 install-speech.ps1 下载模型。
本地数据保存在程序目录 data 下。默认使用本地记忆，切换记忆服务后请重启。
请勿分享含有 data 的目录，其中可能包含密钥、账号信息和聊天记录。
'@
Set-Content -Path (Join-Path $OutDir '使用说明.txt') -Value $readme -Encoding UTF8

if ($ZipPath) {
  New-Item -ItemType Directory -Force -Path (Split-Path $ZipPath -Parent) | Out-Null
  # 用 .NET 压缩，速度快且不依赖额外工具
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory($OutDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
}
Write-Host "构建完成：$OutDir"
