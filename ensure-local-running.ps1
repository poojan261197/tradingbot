$ErrorActionPreference = "Stop"

$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $AppDir

$listener = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  Write-Host "TradeBot already listening on port 5000 (PID $($listener.OwningProcess))."
  exit 0
}

$npmCmd = Join-Path $env:ProgramFiles "nodejs\npm.cmd"
if (-not (Test-Path -LiteralPath $npmCmd -PathType Leaf)) {
  $npmCmd = "npm.cmd"
}

New-Item -ItemType Directory -Force logs | Out-Null

Write-Host "TradeBot is down; starting it now..."
$proc = Start-Process powershell -ArgumentList @(
  "-NoProfile",
  "-ExecutionPolicy", "Bypass",
  "-Command",
  "cd '$AppDir'; & '$npmCmd' start *> logs\app-local.log"
) -PassThru -WindowStyle Minimized

Start-Sleep -Seconds 8

$listener = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  Write-Host "TradeBot is listening on port 5000."
} else {
  Write-Host "Warning: TradeBot did not appear to start listening on port 5000 yet."
}

Write-Host "Started process PID: $($proc.Id)"
