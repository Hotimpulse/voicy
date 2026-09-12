param(
  [Parameter(Mandatory = $true)][string]$RepoUrl,
  [Parameter(Mandatory = $true)][string]$Branch,
  [Parameter(Mandatory = $true)][string]$RepoPath,
  [Parameter(Mandatory = $true)][int]$ParentPid,
  [Parameter(Mandatory = $true)][string]$ExpectedCommit,
  [Parameter(Mandatory = $false)][string]$AppExePath = ""
)

$ErrorActionPreference = "Stop"
$logPath = Join-Path $env:TEMP "voicy-update.log"

function Write-UpdateLog {
  param([string]$Message)
  Add-Content -LiteralPath $logPath -Value "$(Get-Date -Format o) $Message"
}

function Invoke-Checked {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )

  Write-UpdateLog ("Running: " + $FilePath + " " + ($Arguments -join " "))
  $output = & $FilePath @Arguments 2>&1
  $exitCode = $LASTEXITCODE
  $output | ForEach-Object { Write-UpdateLog ([string]$_) }
  if ($exitCode -ne 0) {
    throw ("Command failed with exit code {0}: {1}" -f $exitCode, $FilePath)
  }
}

function Show-UpdateError {
  param([string]$Message)
  try {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show($Message, "Voicy update failed", "OK", "Error") | Out-Null
  } catch {
    Write-UpdateLog "Could not show the update error dialog: $($_.Exception.Message)"
  }
}

try {
  Set-Content -LiteralPath $logPath -Value "$(Get-Date -Format o) Voicy update started"
  $git = (Get-Command git.exe -ErrorAction Stop).Source
  $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
  if ($ExpectedCommit -notmatch '^[0-9a-fA-F]{40}$') {
    throw "The updater received an invalid expected commit SHA."
  }

  if (Test-Path -LiteralPath (Join-Path $RepoPath ".git")) {
    Push-Location -LiteralPath $RepoPath
    try {
      $remoteUrl = (& $git remote get-url origin 2>$null).Trim()
      if (-not $remoteUrl) {
        Invoke-Checked $git @("remote", "add", "origin", $RepoUrl)
      } elseif ($remoteUrl -ne $RepoUrl) {
        Invoke-Checked $git @("remote", "set-url", "origin", $RepoUrl)
      }
      Invoke-Checked $git @("fetch", "--no-tags", "origin", $ExpectedCommit)
    } finally {
      Pop-Location
    }
  } elseif (Test-Path -LiteralPath $RepoPath) {
    throw "The updater folder exists but is not a Git checkout: $RepoPath"
  } else {
    $parentDirectory = Split-Path -Parent $RepoPath
    New-Item -ItemType Directory -Force -Path $parentDirectory | Out-Null
    Invoke-Checked $git @("clone", "--no-checkout", "--no-tags", $RepoUrl, $RepoPath)
    Push-Location -LiteralPath $RepoPath
    try {
      Invoke-Checked $git @("fetch", "--no-tags", "origin", $ExpectedCommit)
    } finally {
      Pop-Location
    }
  }

  Push-Location -LiteralPath $RepoPath
  try {
    Invoke-Checked $git @("checkout", "--detach", "--force", $ExpectedCommit)
    $actualCommit = (& $git rev-parse HEAD).Trim()
    if ($actualCommit -cne $ExpectedCommit) {
      throw "The checked out commit $actualCommit does not match the requested commit $ExpectedCommit."
    }
    Write-UpdateLog "Checked out immutable source commit $actualCommit"
    Invoke-Checked $npm @("ci", "--no-audit", "--no-fund")
    Invoke-Checked $npm @("run", "dist:win")
    $installer = Get-ChildItem -LiteralPath (Join-Path $RepoPath "release-local") -Filter "Voicy-*-Setup.exe" -File |
      Sort-Object LastWriteTime -Descending |
      Select-Object -First 1
    if (-not $installer) {
      throw "The Voicy installer was not created in release-local."
    }
  } finally {
    Pop-Location
  }

  Write-UpdateLog "Waiting for Voicy process $ParentPid to exit"
  while (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue) {
    Start-Sleep -Milliseconds 250
  }

  Write-UpdateLog "Installing $($installer.FullName)"
  Start-Process -FilePath $installer.FullName -ArgumentList "/S" -Wait
  if ($AppExePath -and (Test-Path -LiteralPath $AppExePath)) {
    Start-Process -FilePath $AppExePath
  }
  Write-UpdateLog "Voicy update completed"
} catch {
  $message = "Voicy could not update itself.`n`n$($_.Exception.Message)`n`nDetails: $logPath"
  Write-UpdateLog $message
  Show-UpdateError $message
  if ($AppExePath -and (Test-Path -LiteralPath $AppExePath)) {
    Start-Process -FilePath $AppExePath
  }
  exit 1
}
