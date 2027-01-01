param(
  [string]$DataDir = (Join-Path $PSScriptRoot 'data'),
  [string]$OfflineDir = '',
  [switch]$Qwen3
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
if ($Qwen3) {
  $q = 'https://huggingface.co/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/resolve/main'
  $files['qwen3/conv_frontend.onnx'] = @("$q/conv_frontend.onnx",'D22DC4423E0940E49884E903D2EA2F7E5567C14FC1AED97E4E26D6B8F208EF9E')
  $files['qwen3/decoder.int8.onnx'] = @("$q/decoder.int8.onnx",'4F6885BE5959AE26AF3089D38EE7972C5FAFBEEB1CF8D5E76EAB6D8B61CA5771')
  $files['qwen3/encoder.int8.onnx'] = @("$q/encoder.int8.onnx",'60748D3E6744A57C9C91E1B17424A6C2990567E8ADCEB0783940C03ED98FA9D9')
  $files['qwen3/tokenizer/merges.txt'] = @("$q/tokenizer/merges.txt",'8831E4F1A044471340F7C0A83D7BD71306A5B867E95FD870F74D0C5308A904D5')
  $files['qwen3/tokenizer/tokenizer_config.json'] = @("$q/tokenizer/tokenizer_config.json",'4942D005604266809309CABC9F4E9CB89CE855D59B14681FDC0E1CC62EA26C4C')
  $files['qwen3/tokenizer/vocab.json'] = @("$q/tokenizer/vocab.json",'CA10D7E9FB3ED18575DD1E277A2579C16D108E32F27439684AFA0E10B1440910')
}
New-Item -ItemType Directory -Path $target -Force | Out-Null
foreach ($name in $files.Keys) {
  $dest = Join-Path $target $name
  New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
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
