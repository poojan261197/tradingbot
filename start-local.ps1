$ErrorActionPreference = "Stop"

$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $AppDir

$npmCmd = Join-Path $env:ProgramFiles "nodejs\npm.cmd"
if (-not (Test-Path -LiteralPath $npmCmd -PathType Leaf)) {
  $npmCmd = "npm.cmd"
}

New-Item -ItemType Directory -Force logs | Out-Null

$existing = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($existing) {
  Write-Host "Stopping existing process on port 5000: $($existing.OwningProcess)"
  Stop-Process -Id $existing.OwningProcess -Force
  Start-Sleep -Seconds 2
}

$env:NODE_ENV = "production"
$env:SESSION_COOKIE_SECURE = "false"

Write-Host "Starting TradeBot..."
$proc = Start-Process powershell -ArgumentList @(
  "-NoProfile",
  "-ExecutionPolicy", "Bypass",
  "-Command",
  "cd '$AppDir'; `$env:SESSION_COOKIE_SECURE='false'; & '$npmCmd' start *> logs\app-local.log"
) -PassThru -WindowStyle Minimized

Start-Sleep -Seconds 6

$listener = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
$ip = (Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object {
    $_.IPAddress -notlike "127.*" -and
    $_.IPAddress -notlike "169.254.*" -and
    $_.PrefixOrigin -ne "WellKnown"
  } |
  Select-Object -First 1 -ExpandProperty IPAddress)

if ($listener) {
  Write-Host "TradeBot is listening on port 5000."
} else {
  Write-Host "Warning: TradeBot did not appear to start listening on port 5000 yet."
}

Write-Host "Started process PID: $($proc.Id)"
Write-Host "Laptop URL: http://localhost:5000"
if ($ip) {
  Write-Host "Phone URL:  http://$ip`:5000"
}
Write-Host "Logs: $AppDir\logs\app-local.log"
