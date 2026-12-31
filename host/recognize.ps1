param(
  [string]$File,
  [switch]$Check
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$info = $installed | Where-Object { $_.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
if (-not $info) { throw 'Windows zh-CN speech recognizer is not installed' }
if ($Check) { Write-Output 'ready'; exit 0 }
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($info)
try {
  $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $engine.SetInputToWaveFile($File)
  $words = [System.Collections.Generic.List[string]]::new()
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $result = $engine.Recognize([TimeSpan]::FromSeconds(4))
    } catch [System.InvalidOperationException] {
      # SAPI detaches the WAV input when the last phrase reaches EOF.
      if ($i -gt 0 -and $engine.AudioState -eq 'Stopped') { break }
      throw
    }
    if (-not $result) { break }
    if ($result.Text) { $words.Add($result.Text) }
  }
  @{ text = ($words -join ' '); provider = 'windows' } | ConvertTo-Json -Compress
} finally {
  $engine.Dispose()
}
