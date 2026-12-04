param([string]$Executable = (Join-Path $PSScriptRoot '..\release-local\win-unpacked\Voicy.exe'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$taskElectronPath = Join-Path $PSScriptRoot '..\node_modules\electron\dist\electron.exe'
$taskVoicyIcon = [System.Drawing.Icon]::ExtractAssociatedIcon([System.IO.Path]::GetFullPath($Executable)).ToBitmap()
$taskElectronIcon = [System.Drawing.Icon]::ExtractAssociatedIcon([System.IO.Path]::GetFullPath($taskElectronPath)).ToBitmap()
try {
  $taskSame = $taskVoicyIcon.Size -eq $taskElectronIcon.Size
  for ($taskY = 0; $taskSame -and $taskY -lt $taskVoicyIcon.Height; $taskY++) {
    for ($taskX = 0; $taskX -lt $taskVoicyIcon.Width; $taskX++) {
      if ($taskVoicyIcon.GetPixel($taskX, $taskY).ToArgb() -ne $taskElectronIcon.GetPixel($taskX, $taskY).ToArgb()) { $taskSame = $false; break }
    }
  }
  if ($taskSame) { throw 'FAIL: Voicy.exe still embeds the stock Electron icon.' }
  $taskMetadata = [System.Diagnostics.FileVersionInfo]::GetVersionInfo([System.IO.Path]::GetFullPath($Executable))
  if ($taskMetadata.ProductName -ne 'Voicy') { throw 'FAIL: executable branding was not applied.' }
  Write-Output 'PASS: Voicy.exe embeds a custom icon and Voicy product metadata.'
} finally { $taskVoicyIcon.Dispose(); $taskElectronIcon.Dispose() }
