# Controlled Restart Runbook

This runbook is for `C:\tradebot\trading-bot`. It is documentation only. Do not restart the bot, stop the process, place manual trades, or change broker settings unless the operator has explicitly approved the restart window.

## Operator Checklist

- [ ] Confirm market timing and avoid restarting during an active entry/exit decision unless the restart is urgent.
- [ ] Confirm the process on port `5000`, its PID, command line, and working directory.
- [ ] Confirm `.env` is still configured for Alpaca paper mode and the intended paper API base URL.
- [ ] Review the latest logs for active orders, reconciliation errors, circuit breaker state, and repeated failures.
- [ ] Check open broker orders and positions through read-only endpoints.
- [ ] Run the read-only pre-restart reconciliation gate and resolve any `fail` result.
- [ ] Confirm database and migration posture before restarting.
- [ ] Stop gracefully using the same production method currently running the app.
- [ ] Start using the existing production method.
- [ ] Verify `/api/health`, dashboard positions, orders, and research-only smoke endpoints.
- [ ] Do not place manual trades during the restart.
- [ ] Keep `.codex-sync-backup` available for rollback until post-restart checks are clean.

## Scheduled Engine Maintenance

The app can recycle engine workers on a fixed Toronto-time schedule without restarting the web/API process. This is intended to refresh stale market-data/signal paths while preserving the same paper-only safety posture.

Recommended live settings:

```env
OPS_ENGINE_MAINTENANCE_ENABLED=true
OPS_ENGINE_MAINTENANCE_TIMES=09:20,17:00
OPS_ENGINE_MAINTENANCE_TIMEZONE=America/Toronto
OPS_ENGINE_MAINTENANCE_POST_CHECK_DELAY_SECONDS=180
OPS_ENGINE_MAINTENANCE_HEALTH_WINDOW_MINUTES=15
OPS_ENGINE_MAINTENANCE_MIN_STOCK_SIGNALS=1
OPS_ENGINE_MAINTENANCE_MIN_CRYPTO_SIGNALS=1
OPS_ENGINE_MAINTENANCE_RETRY_ON_HEALTH_FAIL=true
```

Behavior:

- At each configured time, active engine workers are restarted through the in-app engine manager.
- The web/API process stays up.
- No manual broker orders are placed.
- After the delay, the app checks recent signal counts by asset type.
- If stock or crypto signals do not resume, the run is marked warn/fail and one retry can be attempted.

Ops endpoints:

- `GET /api/ops/engine-maintenance`
- `POST /api/ops/engine-maintenance/run`

These endpoints are for operator visibility and manual maintenance only. They do not enable live trading or bypass paper activation gates.

## 1. Preflight

Open PowerShell and work from the live runtime folder:

```powershell
Set-Location C:\tradebot\trading-bot
```

Confirm the active listener on port `5000`:

```powershell
$conn = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue
$conn | Select-Object LocalAddress, LocalPort, OwningProcess
if ($conn) {
  Get-Process -Id $conn.OwningProcess | Select-Object Id, ProcessName, StartTime
}
```

Capture the command line and working directory without modifying the process:

```powershell
$pid5000 = (Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue).OwningProcess
Get-CimInstance Win32_Process -Filter "ProcessId=$pid5000" |
  Select-Object ProcessId, CommandLine, ExecutablePath
```

If the command line does not point at `C:\tradebot\trading-bot`, stop and investigate before restarting.

## 2. Environment Verification

Do not print secrets. Use a redacted check:

```powershell
$required = @(
  "NODE_ENV",
  "PORT",
  "HOST",
  "SQLITE_PATH",
  "ALPACA_BASE_URL",
  "ALPACA_PAPER",
  "ALPACA_KEY_ID",
  "ALPACA_SECRET_KEY"
)

$envMap = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match "^\s*([^#][^=]+)=(.*)$") {
    $envMap[$matches[1].Trim()] = $matches[2].Trim()
  }
}

$required | ForEach-Object {
  $value = $envMap[$_]
  [pscustomobject]@{
    Key = $_
    Present = -not [string]::IsNullOrWhiteSpace($value)
    Value = if ($_ -match "KEY|SECRET") { "<redacted>" } else { $value }
  }
}
```

Expected posture:

- `NODE_ENV` should be production-like for the runtime.
- `PORT` should be `5000` unless intentionally changed.
- `SQLITE_PATH` should point at the intended live paper database, usually `data/trading-agent.db`.
- Alpaca must be paper-only. The base URL should be Alpaca paper trading, not live brokerage.
- Do not add or rotate broker credentials during restart.

## 3. Log Tail Review

Review logs before touching the process:

```powershell
Get-ChildItem logs -File | Sort-Object LastWriteTime -Descending | Select-Object -First 10 Name, LastWriteTime, Length
Get-Content logs\app-$(Get-Date -Format yyyy-MM-dd).log -Tail 120 -ErrorAction SilentlyContinue
Get-Content logs\pm2-error.log -Tail 120 -ErrorAction SilentlyContinue
Get-Content logs\pm2-out.log -Tail 120 -ErrorAction SilentlyContinue
```

Look for:

- open order creation or close order activity
- broker authentication errors
- reconciliation divergence
- circuit breaker trips
- repeated `Previous trading tick still running`
- repeated migration or database errors
- any unexpected live-money wording or non-paper broker URL

If there is an active order or uncertain close operation, delay the restart unless there is an urgent operational reason.

## 4. Database And Migration Posture

Confirm the database file exists and was not replaced during code sync:

```powershell
Get-Item data\trading-agent.db | Select-Object FullName, Length, LastWriteTime
```

Verify code and tests before restart:

```powershell
npm.cmd run check
npm.cmd test
```

If a schema update is required, prefer the app's existing migration path or an explicit, reviewed migration step. Do not run schema changes during an active trading moment unless the restart owner accepts the risk.

Optional schema posture command:

```powershell
npm.cmd run db:push
```

Only run `db:push` after reviewing the generated changes and confirming they are expected. Stop if it proposes destructive changes.

## 5. Read-Only App And Broker Checks

These calls are read-only. They should not place orders:

```powershell
$base = "http://127.0.0.1:5000"
Invoke-RestMethod "$base/api/health"
Invoke-RestMethod "$base/api/dashboard/positions"
Invoke-RestMethod "$base/api/orders"
Invoke-RestMethod "$base/api/signals/health"
```

Check:

- health responds successfully
- positions match the Alpaca account expectation
- no unexpected open orders are pending
- circuit breaker and signal health are understandable
- BTC dust or tiny crypto residuals are not blocking normal trading

If these endpoints fail before restart, capture the errors and decide whether the restart is meant to fix that failure.

## 6. Pre-Restart Reconciliation Gate

Run the dedicated read-only gate before any controlled restart:

```powershell
npm.cmd run ops:pre-restart-check
```

For automation or a full evidence blob:

```powershell
npm.cmd run ops:pre-restart-check -- --json
```

Authenticated API form:

```powershell
Invoke-RestMethod "http://127.0.0.1:5000/api/ops/pre-restart-check"
```

The check compares:

- Alpaca paper broker positions
- DB open trades
- same-day closed trades
- `RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL`
- circuit breaker state
- latest reconciliation row
- recent overlapping tick warnings in the app log

Status meaning:

- `pass`: no broker/DB split-brain detected. Continue only inside an approved restart window.
- `warn`: no material position mismatch, but operator acknowledgement is required.
- `fail`: do not perform an ordinary restart until the mismatch is resolved or explicitly accepted.

Hard fail examples:

- Broker has a material position that DB does not know about.
- DB has an open trade that broker does not hold.

Dust-sized crypto residuals are reported separately as ignored dust so BTC dust does not create a false hard fail. A material equity mismatch such as broker-only `SMH` should block a clean restart.

## 7. Graceful Stop Procedure

Use the same production method currently running the process.

If PM2 is managing the app:

```powershell
pm2 list
pm2 describe trading-bot
pm2 stop trading-bot
pm2 status
```

If the app was started directly from PowerShell or a scheduled task, stop it gracefully from that supervisor when possible. As a last resort, after confirming the PID and there are no active order operations:

```powershell
Stop-Process -Id <PID> -Confirm
```

Do not use `Stop-Process -Force` unless the graceful stop fails and the restart owner approves escalation.

## 8. Start Procedure

Use the existing production method.

Preferred PM2 start from `C:\tradebot\trading-bot`:

```powershell
Set-Location C:\tradebot\trading-bot
pm2 start ecosystem.config.cjs --update-env
pm2 save
pm2 status
```

If the existing method is direct npm start:

```powershell
Set-Location C:\tradebot\trading-bot
npm.cmd run start
```

Do not start a second copy while the old process is still listening on port `5000`.

## 9. Post-Restart Health Checks

Confirm the process is back on port `5000`:

```powershell
$conn = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue
$conn | Select-Object LocalAddress, LocalPort, OwningProcess
if ($conn) {
  Get-Process -Id $conn.OwningProcess | Select-Object Id, ProcessName, StartTime
}
```

Then run read-only checks:

```powershell
$base = "http://127.0.0.1:5000"
Invoke-RestMethod "$base/api/health"
Invoke-RestMethod "$base/api/dashboard/positions"
Invoke-RestMethod "$base/api/orders"
Invoke-RestMethod "$base/api/signals/health"
```

Tail logs again:

```powershell
Get-Content logs\app-$(Get-Date -Format yyyy-MM-dd).log -Tail 160 -ErrorAction SilentlyContinue
Get-Content logs\pm2-error.log -Tail 120 -ErrorAction SilentlyContinue
```

Confirm:

- the app booted from `C:\tradebot\trading-bot`
- no duplicate process is running
- no live brokerage URL is active
- no unexpected manual order was placed
- reconciliation completes or reports a known, explainable divergence
- circuit breaker is not unexpectedly tripped
- paper-only gates and research-only wording are intact

## 10. Research-Only Smoke Checks

These checks inspect or refresh research evidence. They must not submit broker orders or enable live trading:

```powershell
$base = "http://127.0.0.1:5000"
Invoke-RestMethod "$base/api/research/data-quality/latest"
Invoke-RestMethod "$base/api/research/daily-report/latest"
Invoke-RestMethod "$base/api/research/live-readiness/latest"
Invoke-RestMethod "$base/api/research/evidence-diff/latest"
Invoke-RestMethod "$base/api/research/candidate-leaderboard"
```

If a refresh is explicitly desired after the restart, use research-only POST endpoints:

```powershell
Invoke-RestMethod -Method Post "$base/api/research/data-quality/run" -ContentType "application/json" -Body "{}"
Invoke-RestMethod -Method Post "$base/api/research/daily-report/run" -ContentType "application/json" -Body "{}"
```

Do not click or call any endpoint that places orders. There should be no "go live" action in the research UI.

## 11. Rollback

Rollback is file-level and should also be done as a controlled runtime change.

1. Stop the app using the same graceful stop procedure.
2. Pick the backup folder created before the sync, for example:

```powershell
Get-ChildItem .codex-sync-backup -Directory | Sort-Object LastWriteTime -Descending |
  Select-Object Name, FullName, LastWriteTime
```

3. Copy backup files back into the repo:

```powershell
$backup = "C:\tradebot\trading-bot\.codex-sync-backup\<backup-folder-name>"
Copy-Item "$backup\*" "C:\tradebot\trading-bot" -Recurse -Force
```

4. If `package.json` or `package-lock.json` was rolled back, run:

```powershell
npm.cmd install
```

5. Verify:

```powershell
npm.cmd run check
npm.cmd test
```

6. Start using the existing production method and rerun post-restart health checks.

Rollback should not copy old `.env`, `data`, or `logs` unless the operator explicitly intends to restore runtime state from a separate backup.

## Safety Rules

- Do not place manual trades during restart.
- Do not switch Alpaca paper credentials to live credentials.
- Do not start a second app instance on another port as a substitute for the production process.
- Do not delete `.codex-sync-backup` until the restarted system has passed health checks and traded/synced normally.
- Readiness reports mean ready for human review only; they do not authorize live-money trading.
