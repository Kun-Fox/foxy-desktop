param(
  [string]$DataDir = (Join-Path $PSScriptRoot 'data'),
  [string]$OfflineDir = ''
)
$ErrorActionPreference = 'Stop'
$target = Join-Path $DataDir 'home\speech-to-text\sensevoice\models\sensevoice-onnx'
$asr = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main'
$release = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'
$files = [ordered]@{
 'tokens.txt' = @("$asr/tokens.txt",'F449EB28DC567533D7FA59BE34E2ABCA8784F771850C78A47FB731A31429A1DC')
 'silero_vad.onnx' = @("$release/asr-models/silero_vad.onnx",'9E2449E1087496D8D4CABA907F23E0BD3F78D91FA552479BB9C23AC09CBB1FD6')
 'campplus.onnx' = @("$release/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",'53CAB20BA8F2EB2F6E2D89ECC18E88EF3222169B61B4419CBC13666744A4574B')
 'model.int8.onnx' = @("$asr/model.int8.onnx",'C71F0CE00BEC95B07744E116345E33D8CBBE08CEF896382CF907BF4B51A2CD51')
}
New-Item -ItemType Directory -Path $target -Force | Out-Null
foreach ($name in $files.Keys) {
  $dest = Join-Path $target $name
  $url,$sha = $files[$name]
  if (Test-Path -LiteralPath $dest) {
    if ((Get-FileHash -LiteralPath $dest).Hash -ne $sha) { throw "Existing model differs, refusing to overwrite $dest" }
    continue
  }
  $temp = "$dest.$([guid]::NewGuid()).tmp"
  try {
    if ($OfflineDir) { Copy-Item -LiteralPath (Join-Path $OfflineDir $name) -Destination $temp }
    else {
      curl.exe --fail --location --retry 2 --output $temp $url
      if ($LASTEXITCODE -ne 0) { throw "Download failed for $name" }
    }
    if ((Get-FileHash -LiteralPath $temp).Hash -ne $sha) { throw "SHA256 mismatch for $name" }
    Move-Item -LiteralPath $temp -Destination $dest
    Write-Output "Verified $name"
  } finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
  }
}
Write-Output "Models ready: $target"
