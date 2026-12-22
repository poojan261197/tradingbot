$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $appDir

$mutex = [Threading.Mutex]::new($false, 'Global\TradeBotDesktopPaperMonitorStart')
if (-not $mutex.WaitOne(0)) {
  $mutex.Dispose()
  Write-Output 'A dashboard launch is already in progress.'
  exit 0
}
try {
  # A running local dashboard already owns the monitor. Never terminate a listener.
  $listener = Get-NetTCPConnection -LocalPort 5001 -State Listen -ErrorAction SilentlyContinue
  if ($listener) {
    Write-Output 'Port 5001 already has a listener; no duplicate dashboard started.'
    exit 0
  }

$env:NODE_ENV = 'development'
$env:PORT = '5001'
$env:HOST = '127.0.0.1'
$env:TRADEBOT_SKIP_ENGINE_BOOT = '1'
$env:VITE_DEFAULT_ROUTE = '/backtest'
$env:RESEARCH_ALPACA_PAPER_BENCHMARK_ENABLED = '1'
$npmPath = (Get-Command npm.cmd -ErrorAction Stop).Source
New-Item -ItemType Directory -Path (Join-Path $appDir 'logs') -Force | Out-Null
$launch = @{
  FilePath = $npmPath
  ArgumentList = @('run','dev')
  WorkingDirectory = $appDir
  WindowStyle = 'Hidden'
  RedirectStandardOutput = (Join-Path $appDir 'logs\paper-keepalive.out.log')
  RedirectStandardError = (Join-Path $appDir 'logs\paper-keepalive.err.log')
  PassThru = $true
}
  $process = Start-Process @launch
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    if (Get-NetTCPConnection -LocalPort 5001 -State Listen -ErrorAction SilentlyContinue) {
      Write-Output "Started local paper dashboard launcher PID $($process.Id)."
      exit 0
    }
    Start-Sleep -Seconds 1
  }
  throw 'Paper dashboard did not listen on port 5001 within 40 seconds; check the keepalive logs.'
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
