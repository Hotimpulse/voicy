[CmdletBinding()]
param(
  [switch]$Release
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$packageJsonPath = Join-Path $projectRoot "package.json"
$nodeModulesPath = Join-Path $projectRoot "node_modules"
$outputDirectoryName = if ($Release) { "release" } else { "release-local" }
$outputDirectory = Join-Path $projectRoot $outputDirectoryName
$buildScript = if ($Release) { "dist:win:release" } else { "dist:win" }

if (-not (Test-Path -LiteralPath $packageJsonPath -PathType Leaf)) {
  throw "Could not find package.json next to this script: $projectRoot"
}

$npm = (Get-Command npm.cmd -ErrorAction Stop).Source

Push-Location -LiteralPath $projectRoot
try {
  if (-not (Test-Path -LiteralPath $nodeModulesPath -PathType Container)) {
    Write-Host "node_modules is missing. Installing dependencies..." -ForegroundColor Yellow
    & $npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
      throw "Dependency installation failed with exit code $LASTEXITCODE."
    }
  }

  Write-Host "Building Voicy installer..." -ForegroundColor Cyan
  & $npm run $buildScript
  if ($LASTEXITCODE -ne 0) {
    throw "Installer build failed with exit code $LASTEXITCODE."
  }

  $installer = Get-ChildItem -LiteralPath $outputDirectory -Filter "Voicy-*-Setup.exe" -File |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

  if (-not $installer) {
    throw "The build completed, but no installer was found in $outputDirectory."
  }

  Write-Host "Installer ready:" -ForegroundColor Green
  Write-Host $installer.FullName
} finally {
  Pop-Location
}
