# TradeBot AI - Claude Development Notes

## Overview
TradeBot AI is an authenticated paper-trading workspace built with React, Express, SQLite, and TypeScript. It supports stocks, crypto, and options-aware workflows on Alpaca, with per-user sessions, per-user broker credentials, per-user tuning, risk controls, analytics, and a multi-user live runtime designed for a small controlled deployment.

Primary product direction:
- keep the trading workspace fast and operator-friendly
- improve signal quality through sentiment, regime, and ML overlays
- protect the account with circuit breakers, reconciliation, and safer runtime behavior

## Current Architecture

### Backend
- Express 5 + TypeScript  
- Drizzle ORM + better-sqlite3
- SQLite persistence
- Alpaca REST + WebSocket integration
- Trading engine in `server/trading-engine.ts`
- Engine bootstrap/orchestration in `server/engine-manager.ts`
- One engine worker process per active user via `server/engine-worker.ts`

### Frontend
- React 18
- TanStack Query
- Wouter
- Tailwind + shadcn/ui
- Recharts for analytics

### Auth and User Model
- Login is username/password only
- Sessions are server-side and stored in SQLite
- Cookie name: `tradebot_session`
- Core auth routes:
  - `POST /api/auth/login`
  - `POST /api/auth/logout`
  - `GET /api/auth/me`
- Most `/api/*` routes are now protected by `requireAuth`
- User management is CLI-driven only; there is no public signup flow
- User Alpaca credentials are stored on the user row and resolved server-side
- Active users auto-start their own engine workers on boot

Important runtime note:
- user data, broker/admin routes, and most trading state are user-scoped
- live trading now runs concurrently through one worker process per active user
- major trading/runtime tuning is loaded per user before that worker boots the engine
- this is meant for a small controlled deployment, not a large horizontally scaled SaaS architecture

## Key Files

```text
server/
  index.ts                 Express boot + startup sequencing
  routes.ts                API routes, auth, admin actions
  trading-engine.ts        Signal generation, execution, reconciliation
  engine-manager.ts        User engine process manager
  engine-worker.ts         Per-user live trading worker bootstrap
  alpaca-client.ts         Alpaca REST helpers and credential resolution
  alpaca-market-stream.ts  Market data streaming
  storage.ts               Storage init + memory implementation
  db-storage.ts            SQLite implementation
  auth/auth.ts             Password hashing, session cookie, requireAuth
  tuning-config.ts         Per-user tuning schema/defaults/validation
  default-watchlists.ts    Shared default stock/crypto universes
  ml/model-training.ts     ML training and feature backfill
client/src/
  App.tsx                  Auth gate + route shell
  pages/login.tsx          Login screen
  pages/dashboard.tsx      Main operator dashboard + Admin tuning UI
  pages/analytics.tsx      Performance analytics workspace
  lib/auth.tsx             Frontend auth bootstrap/context
shared/
  schema.ts                Drizzle schema and shared types
  indicators/tradingview-hybrid.ts
                           Native QQE MOD + SSL Hybrid calculations shared by server/UI
```

## Development Patterns

### Schema Changes
1. Update `shared/schema.ts`
2. Run `npm run db:push`
3. Update `server/storage-types.ts`
4. Implement changes in both `server/db-storage.ts` and `server/storage.ts`

### Auth-Aware Route Changes
1. Assume protected API routes need `req.userId`
2. Never return secrets to the frontend
3. Keep `/api/auth/*` responses minimal and safe
4. If a route touches user data, storage calls should be scoped by user

### Per-User Tuning Changes
1. Add new tuning fields in `server/tuning-config.ts`
2. Persist them through `shared/schema.ts` and storage interfaces
3. Expose them through `/api/admin/tuning-config`
4. Remember that tuning is applied inside `server/engine-worker.ts` before importing `trading-engine.ts`
5. If a tuning change affects runtime behavior, restart only that user's worker
6. Daily trade floor tuning is also per-user; it can temporarily loosen entry/exploration gates until the Toronto-day target count is reached

### Trading Runtime Changes
1. Be careful with broker/DB reconciliation
2. Do not mark trades closed on order acceptance alone
3. Re-check broker state before sync-closing positions
4. Avoid duplicate close submissions and repeated broker-error spam
5. If you change engine boot behavior, think in terms of per-user workers rather than a single global loop

### Environment Variables
- Add new vars to `.env.example`
- Use safe defaults for dev/paper trading
- Do not commit `.env`
- Prefer documenting whether a variable affects:
  - execution
  - reconciliation
  - market data
  - ML/runtime tuning

## User Management

CLI scripts:
- `npx tsx server/scripts/create-user.ts`
- `npx tsx server/scripts/list-users.ts`
- `npx tsx server/scripts/deactivate-user.ts <username>`

Notes:
- `create-user.ts` supports interactive prompts or positional args
- first user creation is required before anyone can log in
- user rows store Alpaca key/secret
- active users currently auto-start their live engine workers on server boot
- there is still some legacy Alpaca credential compatibility code in runtime paths, so keep that in mind before removing old credential storage behavior

## Current Trading/Runtime Notes

### Reconciliation and Recovery
- startup sync now detects untracked broker positions
- recovered broker positions can be reattached to bot tracking instead of always showing as external
- stale dashboard positions should be cleaned when broker state confirms the position is gone
- after-hours option flattening is still sensitive to Alpaca market-hours rules

### Runtime Safety Additions
- startup warm-up before new entries
- restart entry block window
- circuit breaker persistence
- per-user tuning bootstrap before engine startup
- per-user daily trade floor with temporary entry/exploration relaxation until the user reaches the day's target count
- duplicate-close suppression
- options close-intent handling
- fill-confirmed pending-close lifecycle for bot exits
- minimum hold guard before normal auto-close
- same-contract daily cap and underlying cooldown after close
- recovery-close grace window before reconciliation can re-import a just-closed symbol
- options strategy cutoff hour
- 0DTE option-entry guard
- stock stream symbol cap to avoid Alpaca websocket limit errors

### Current Runtime Characteristics
- concurrent live trading now runs through one worker process per active user
- major trading knobs are per-user and saved through the Admin tuning UI
- the Admin tuning surface includes a daily trade floor so a user can target a minimum daily trade count without permanently loosening the whole engine
- tuning is still env-backed at the worker-process boundary, so some infra-style settings remain process/global rather than user-specific
- engine worker startup now seeds any missing tuning keys into the saved user row so
  newer controls are auditable instead of silently falling back to hardcoded defaults
- primary regime state is now persisted to SQLite so a worker restart can recover the
  last valid non-insufficient regime instead of immediately falling back to blind
  heuristic behavior
- this runtime is appropriate for a small controlled deployment on a single host, not for large-scale or HA multi-tenant operations

## Analytics Page
- Route: `/analytics`
- Uses:
  - `/api/analytics/performance/summary`
  - `/api/analytics/performance/daily`
  - `/api/analytics/performance/winrate`
  - `/api/analytics/performance/strategies`
  - `/api/analytics/performance/trades`
- Current direction:
  - denser terminal-style layout
  - compact summary strip
  - more inspection-oriented trade log
  - recovered/external/bot-tracked source labeling on positions
  - daily-report style review tooling layered on top of per-user analytics data

## Observability Pass (April 9, 2026)

### ML Readiness Fix
- dashboard ML readiness now uses direct DB aggregate counts via `getMLReadinessStats()`
  instead of the recent-500 trade slice
- true count: 939 feature-rich trades as of April 9, 2026

### Signal Health Widget
- `GET /api/signals/health` returns aggregate counts for last 5 min / 60 min / today
- no row fetching; this is built from aggregate count queries for performance
- Dashboard Signals tab now shows a live Signal Health widget polling every 15 seconds
- widget shows signals/min, filter rate, top blockers, last signal timestamp, and flow state

### Signal Label Quality
- `GET /api/ml/signal-label-stats` surfaces clear vs neutral label distribution
- neutral band and label horizon are now per-user tunables in `server/tuning-config.ts`
- label quality is surfaced in the ML Readiness section of the dashboard
- added a 5-minute fallback horizon: if the 15-minute outcome is neutral, check 5-minute
- current live user tuning after this pass is `signalNeutralBand=0.001` and `signalLabelHorizonMinutes=15`
- current clear-label rate is still low, so signal labeling remains a live improvement area

### Finnhub 429 Reduction
- sentiment TTL increased to 20 minutes
- refresh now batches 5 symbols with 2s delay between batches
- sentiment refresh prioritizes symbols with recent candidate signals plus stale entries
- new env knobs:
  - `SENTIMENT_TTL_MINUTES`
  - `SENTIMENT_BATCH_SIZE`
  - `SENTIMENT_BATCH_DELAY_MS`

### New .env.example Keys
- `SIGNAL_NEUTRAL_BAND`
- `SIGNAL_LABEL_HORIZON_MINUTES`
- `SENTIMENT_TTL_MINUTES`
- `SENTIMENT_BATCH_SIZE`
- `SENTIMENT_BATCH_DELAY_MS`

## Dashboard Performance + Market Status Fixes (April 10, 2026)

### Market Status Source of Truth
- the dashboard top-bar market badge now reads from `GET /api/health`, not the heavier
  `/api/dashboard` payload
- `/api/health` now returns `marketStatus`, `isMarketOpen`, `nextOpen`, and `nextClose`
- if the market-clock lookup is missing or stale, the UI now shows `unknown` instead of
  falsely showing `closed`

### Dashboard Performance Hardening
- SQLite performance indexes are now created automatically at startup for:
  - trades
  - signals
  - shadow evaluations
  - equity curve
  - reconciliation log
  - news sentiment
- dashboard cache TTL increased to 60 seconds
- dashboard payload trimmed to lighter recent slices:
  - 500 recent signals
  - 250 recent shadow evaluations
  - 150 resolved shadow evaluations
- frontend polling eased:
  - `/api/dashboard` every 30 seconds
  - `/api/trades` every 30 seconds
  - `/api/health` every 15 seconds
- post-restart live verification showed dashboard latency improving from the old
  9-12 second range to about 2.6 seconds on a warm authenticated fetch

## Runtime Quality + Observability Follow-Up (April 15-16, 2026)

### Dashboard Decomposition
- the old monolithic dashboard path was split into smaller slices:
  - `GET /api/dashboard/core`
  - `GET /api/dashboard/positions`
  - `GET /api/dashboard/signals`
  - `GET /api/dashboard/ml`
  - `GET /api/dashboard/analytics`
- the frontend now polls these independently so the operator UI no longer blocks on
  one giant dashboard payload
- `/api/dashboard/ml` now has a dedicated 60-second per-user cache and returns a
  `cached` flag in the response payload
- ML-route cache is explicitly busted after ML training / signal-outcome backfill actions

### QQE / SSL Shadow Fix
- native QQE MOD + SSL Hybrid shadow calculations are still shadow-only, but the
  starvation bug is fixed
- the indicator refresh now uses range-based Alpaca history per timeframe instead of
  the older multi-symbol limit fetch that starved many symbols
- fresh signal and trade snapshots should now carry non-zero `qqe*`, `ssl*`, and `tv*`
  fields after restart

### Signal Labeling Update
- signal labeling is now strategy-aware instead of forcing one primary horizon for all setups
- current per-strategy defaults:
  - momentum: `5m`
  - mean reversion: `30m`
  - sentiment: `60m`
  - options: `15m`
- the generic `SIGNAL_LABEL_HORIZON_MINUTES` setting still exists as the shared fallback,
  but newer tuning now stores the strategy-specific overrides too

### Reconciliation Recovery Dedup
- reconciliation recovery no longer blindly imports any untracked broker position
- before importing a recovered position, the engine now checks:
  - whether the same symbol was closed locally in the last `RECOVERY_CLOSE_GRACE_SECONDS`
  - whether a pending close order already exists for that symbol
- this is meant to stop the duplicate “Recovered broker position from reconciliation...”
  trade rows that previously appeared seconds after a legitimate local close

### Regime Persistence + Re-Fix
- regime state is now persisted in the new `regime_state` table
- after each successful seed / intraday refresh, the worker saves the current primary regime
- if startup seeding still yields insufficient data, the worker now loads the last
  persisted regime as a fallback
- intraday regime refresh now merges range-fetched daily bars into the existing
  seeded history instead of depending only on snapshot-style daily bars
- temporary rate-limited regime debug logs were added so we can spot future regressions

### Frontend / Runtime Note
- when the dev server or worker restarts mid-session, the frontend can briefly look like
  signal flow dropped to zero until the worker reconnects and the next polling cycle lands
- if that happens, check:
  - latest `/api/signals/health`
  - latest signal timestamp
  - engine-manager logs for worker restarts

## Regime Initialization + Option Safety Guards (April 10, 2026)

### Regime Seed Root Cause
- the all-day `Regime: Insufficient data` pattern was caused by startup seeding in
  `server/trading-engine.ts` using the plain `getStockBars(..., "1Day", 50)` /
  `getCryptoBars(..., "1Day", 50)` path
- in live runtime this returned only 1 daily bar per symbol, while
  `classifyMarketRegime()` in `server/regime/market-regime.ts` needs at least
  `REGIME_LOOKBACK_DAYS + 5` bars to initialize a valid regime
- startup seeding now uses explicit range-based daily bars instead:
  - `alpaca.getStockBarsRange(...)`
  - `alpaca.getCryptoBarsRange(...)`
- the seed window is now widened enough to satisfy the current regime lookback and
  startup logs now print seeded stock/crypto bar counts plus the primary SPY regime

### New Live Guards
- same-contract daily cap:
  - `CONTRACT_DAILY_MAX` added to per-user tuning and `.env.example`
  - enforced in `executeTrade()` after the exact order symbol / OCC contract is known
  - blocks repeated trades on the same contract or symbol within one Toronto day
- mean-reversion options uncertainty block:
  - `BLOCK_MEAN_REVERSION_OPTIONS_UNCERTAIN` added to per-user tuning and `.env.example`
  - blocks mean-reversion signals that would route into listed options when regime is
    `uncertain` or `Insufficient data`
  - implemented before ML scoring so the risky path is removed early

## Options Anti-Churn Patch (April 14, 2026)

### Close Lifecycle Hardening
- trades are no longer marked closed just because a close order was submitted
- `trades` now stores:
  - `pendingCloseOrderId`
  - `pendingCloseSince`
- close flow now:
  - submit close order
  - store pending-close metadata
  - wait for Alpaca fill confirmation
  - only then finalize exit price / P&L
- pending close orders are polled during runtime so canceled/expired closes can be cleared

### New Anti-Loop Guards
- `MIN_HOLD_BEFORE_CLOSE_SECONDS`
  - prevents sub-minute normal auto-closes
- `UNDERLYING_COOLDOWN_MINUTES`
  - blocks re-entry on the same underlying after a close
- `CONTRACT_DAILY_MAX`
  - exact symbol / OCC contract daily cap enforced through storage-backed checks
- `OPTIONS_CUTOFF_HOUR`
  - dedicated `options` strategy is blocked after the configured Toronto / ET hour

### Tuning Bootstrap
- `server/engine-worker.ts` now calls `ensureTuningKeysExist(...)` before applying env
  overrides and booting the engine
- this seeds missing saved tuning keys so the DB row matches the runtime feature set
- options should stay disabled until the anti-churn safeguards have been observed in a
  live session without flat-close churn

## TradingView Indicator Shadowing (April 15, 2026)

### Native QQE + SSL Port
- `shared/indicators/tradingview-hybrid.ts` now contains a native TypeScript port of:
  - QQE MOD
  - SSL Hybrid
- calculations are shared between server runtime and frontend chart verification so
  TradingView comparisons use one code path

### Runtime Integration
- engine now refreshes per-symbol TradingView-style indicator snapshots from Alpaca bars:
  - `TV_QQE_TIMEFRAME` default `15Min`
  - `TV_SSL_TIMEFRAME` default `1Hour`
- snapshots are cached and attached to live signal reasons / ML feature snapshots
- current behavior is intentionally shadow-only:
  - indicator context is visible
  - indicator features are persisted
  - indicator values are available for ML training
  - they do not gate execution yet

### UI / Replay Visibility
- Charts page now overlays SSL-style lines and shows QQE/SSL badges + summary text
- Analytics feature snapshots prioritize the TradingView-derived fields so replay review
  can inspect QQE/SSL context without digging through generic JSON

### New .env.example Keys
- `TV_INDICATORS_ENABLED`
- `TV_QQE_TIMEFRAME`
- `TV_SSL_TIMEFRAME`
- `TV_INDICATOR_BAR_LIMIT`
- `TV_INDICATOR_REFRESH_MS`

### Restart Verification
- clean restart showed:
  - `[REGIME] Seeded daily bars for 61 stocks and 7 crypto symbols (stocks min/max=56/56, crypto min/max=80/80).`
  - `[REGIME] Primary regime after seed: SPY -> Sideways Trend | Normal vol (ADX 34.9, ATR% 1.50%, confidence 100%)`
- this confirms the prior all-day uncertain pattern was a seed-history failure, not a
  regime-threshold calibration issue
- intraday regime refresh is now also scheduled every 15 minutes via
  `REGIME_REFRESH_MINUTES`, so the engine does not stay pinned to the opening seed for
  the whole session

## Restart / Dashboard Cache / Breaker Floor Updates (April 20, 2026)

### Repo Folder Caveat
- two sibling repos currently exist on the desktop:
  - `C:\Users\pooja\OneDrive\Desktop\trading-bot`
  - `C:\Users\pooja\OneDrive\Desktop\tradebot-india`
- `npm run db:push` uses the current working directory and that repo's relative
  `data/trading-agent.db`
- if Drizzle says `No changes detected`, confirm the terminal is in the repo that
  actually received the schema/code changes

### Restart / Crash Observability
- `server/index.ts` now logs main-process lifecycle events:
  - uncaught exception
  - unhandled rejection
  - SIGTERM
  - SIGINT
  - process exit code
- `server/engine-worker.ts` imports `file-logger` and logs worker fatal errors,
  shutdown signals, and exit code
- `/api/health` now exposes process uptime, restart metadata, and memory usage
  (`heapUsed`, `heapTotal`, `rss`)
- dashboard reconciliation/health popover shows process uptime and memory, so OOM
  risk is visible before a mystery restart

### Dashboard ML / Signal Health Cache
- ML dashboard summary was moved into `server/dashboard-ml-summary.ts`
- new SQLite cache tables:
  - `ml_summary_cache`
  - `signal_health_cache`
- engine workers refresh:
  - signal health every 15 seconds
  - ML dashboard summary every 60 seconds
- `/api/dashboard/ml` and `/api/signals/health` now read from DB cache first
  instead of recomputing heavy aggregate queries on every frontend poll
- `npx drizzle-kit push --verbose` applied the schema; storage init recreates
  runtime performance indexes that Drizzle may drop during push

### Signal Retention Wiring
- signal pruning is wired but disabled by default:
  - `SIGNAL_RETENTION_DAYS=30`
  - `SIGNAL_RETENTION_ENABLED=false`
- do not enable pruning casually during debugging; first verify historical signal
  needs and backups

### Reconciliation Recovery Leak Follow-Up
- recovery-close grace default increased to `RECOVERY_CLOSE_GRACE_SECONDS=600`
- recovery import now checks:
  - exact-symbol recent close
  - underlying recent close
  - exact-symbol pending close
  - underlying pending close
- recovery decisions now log `[SYNC SKIP]` and `[SYNC IMPORT]` lines so remaining
  leaks are easier to trace

### Circuit Breaker Dollar Floor
- circuit breaker no longer trips on small losing streaks such as `$30-$100`
- automatic daily-loss trips now require the configured dollar floor:
  - `CIRCUIT_BREAKER_DAILY_LOSS_AMOUNT=2000`
- consecutive-loss trips also require a meaningful realized daily loss:
  - `CIRCUIT_BREAKER_CONSECUTIVE_LOSS_MIN_DAILY_LOSS=2000`
- percentage loss still displays and is tracked, but with the dollar floor enabled
  it cannot trip the breaker until the floor is reached
- manual trip remains immediate and still bypasses the dollar floor
- these fields are exposed in the Admin tuning UI and dashboard circuit breaker card
- no DB push is required for breaker-floor changes; restart the app/engine for the
  new runtime config to take effect

## Oracle Fresh Deployment Pack (April 21, 2026)

### Scope
- Oracle deployment is for the `trading-bot` repo only
- this is a fresh Oracle Cloud Free Tier setup, not a SQLite/data migration
- local `.env`, `data/`, and runtime DB files should not be copied to the VM unless explicitly requested

### Added Deployment Assets
- full runbook: `docs/oracle-free-tier-deployment.md`
- bootstrap script: `deploy/oracle/bootstrap-ubuntu.sh`
- app deploy/update script: `deploy/oracle/deploy-app.sh`
- production env starter: `deploy/oracle/app.env.example`
- nginx reverse-proxy template: `deploy/oracle/nginx-tradebot.conf.template`
- SQLite backup script: `deploy/oracle/backup-sqlite.sh`

### Runtime Defaults For Oracle
- PM2 app name is now `trading-bot`
- PM2 runs `server/index.ts` through local `tsx` in `NODE_ENV=production`
- app binds to `HOST=127.0.0.1` and `PORT=5000`; nginx is the public entry point
- PM2 restart hardening includes `max_restarts`, `min_uptime`, `restart_delay`,
  `exp_backoff_restart_delay`, merged logs, and `max_memory_restart=1200M`
- initial Oracle env template keeps `OPTIONS_TRADING=false` and leaves
  `OPTIONS_MASTER_ENABLE` empty for safer first-session validation

### Deploy Flow
- bootstrap VM as root with `sudo bash deploy/oracle/bootstrap-ubuntu.sh`
- deploy as the `tradebot` user with:
  `REPO_URL=<repo> BRANCH=main bash deploy/oracle/deploy-app.sh`
- first deploy creates `/opt/tradebot/app/.env` and exits so secrets can be filled
- rerun deploy after filling `.env`, then create the first user with
  `npx tsx server/scripts/create-user.ts`
- run `pm2 startup systemd -u tradebot --hp /home/tradebot` and copy the exact
  sudo command PM2 prints
- configure nginx from the template and use certbot for HTTPS

### Oracle Safety Notes
- do not expose port `5000` in Oracle ingress; only expose `22`, `80`, and `443`
- do not run PM2 as root
- do not use `npm ci --omit=dev`; runtime currently needs `tsx`
- `npm run db:push` showing `No changes detected` is normal when the schema and
  target SQLite file already match
- production login cookies require HTTPS because auth cookies are marked `Secure`

## Testing Commands

```bash
npm run check
npm run build
npm run db:push
npm run dev
```

There is no dedicated automated test suite yet, so `check` and `build` are the main validation commands.

## Coding Guidelines
1. Never log passwords, Alpaca secrets, or session tokens.
2. Keep route responses safe for authenticated users only.
3. Update both storage implementations when interfaces change.
4. Preserve Toronto-time semantics for day-based analytics and reporting.
5. Keep trading-engine changes cautious around broker reconciliation and close lifecycle logic.
6. Prefer additive runtime safeguards over silent behavior changes.
