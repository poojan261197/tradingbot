# TradeBot AI - Claude Development Notes

## Active Work Log - Research Suite, Signal Shadow Learning, and Live Runtime Notes (May 22, 2026)

### Current Runtime
- Live runtime path is `C:\tradebot\trading-bot`; do not assume the OneDrive workspace is production.
- App was restarted after the options-shadow-learning fix using the existing `npm.cmd start` production method.
- Latest confirmed listener after restart:
  - app: `http://127.0.0.1:5000`
  - main Node PID: `21356`
  - engine worker PID: `23712`
  - restart marker: `.tmp-last-restart.txt`
- Startup safe mode completed and logs reported `New entries now permitted`.
- Reconciliation completed with broker positions reconciled; BTCUSD dust residual is intentionally ignored by dust guard.
- No manual broker orders were placed during the restart.

### Research Suite Status
- The project now has a full research-to-paper evidence chain:
  - research data ingestion and quality gates
  - backtest/walk-forward to tournament conversion
  - macro/event-aware tournament slicing
  - strategy/config sweeps with async jobs, cancellation, and stale-job recovery
  - paper-only activation gates
  - paper drift validation
  - broker/order telemetry and paper-calibrated execution cost profiles
  - portfolio allocation research
  - live-readiness governance reports that say `READY FOR HUMAN REVIEW`, never live-enable automatically
  - daily research report, evidence export/diff, candidate leaderboard, cleanup/archive tooling
- The research suite is intentionally paper/research-only and must not enable real-money trading.
- The Backtest/Research UI exposes these panels through the research/backtest area; no "Go Live" action should be added.

### Signal Shadow Learning
- Blocked and filtered signals are still stored and resolved as shadow outcomes.
- The signal shadow scheduler is armed by default every 30 minutes.
- Default shadow statuses now include `execution_blocked,candidate,executed,filtered`.
- Disabled options signals remain blocked by `OPTIONS_MASTER_ENABLE`, but they now still contribute to research learning:
  - calls / sell-puts are treated as bullish underlying research labels
  - puts / sell-calls are treated as bearish underlying research labels
  - this affects shadow reports and learning only; it does not enable options execution
- One-time options shadow backfill was run after the fix and confirmed options rows are resolving with the new path.

### Verification
- Latest source verification after options-shadow fix:
  - `npm.cmd run check` passed
  - `npm.cmd test` passed: `34 files / 165 tests`

### Operational Notes
- Current strict paper activation gates may block many live signals from becoming trades; that is expected.
- Signal learning should be checked with:
  - `npm.cmd run research:signal-shadow -- --limit 5000`
  - options-only: `npm.cmd run research:signal-shadow -- --statuses filtered --strategies options --limit 50000`
- Before any future restart, prefer `npm.cmd run ops:pre-restart-check`; warnings about BTCUSD dust are expected if the residual remains below the dust threshold.
- Engine maintenance scheduler added May 26, 2026:
  - live `.env` enables `OPS_ENGINE_MAINTENANCE_ENABLED=true`
  - scheduled worker recycles are `09:20,17:00` in `America/Toronto`
  - this restarts engine workers through the app, not the whole web/API process
  - post-restart health checks require at least one stock and one crypto signal in the configured health window
  - if health fails, the scheduler can retry one engine recycle
  - source defaults remain disabled in `.env.example`; enable explicitly per runtime
- Paper execution gate mode:
  - source default is `PAPER_EXECUTION_GATE_MODE=research_strict`
  - live runtime may use `legacy_all` to let all generated strategies behave like the older bot while still requiring Alpaca paper mode
  - `legacy_all` does not enable real-money trading and does not unlock options if the options master lock is disabled

## Active Work Log - Learning, Portfolio, and Monitoring Modules (May 10, 2026)

### What Changed
- Added comprehensive learning, portfolio management, and monitoring modules:
  - `server/learning/online-learning.ts` - Incremental model updates with new trade outcomes
  - `server/learning/model-selector.ts` - Model selection based on regime/volatility/trend
  - `server/ml/stacking-learner.ts` - Meta-learning for model combination (stacking)
  - `server/ml/model-selector.ts` - Model performance tracking and selection
  - `server/portfolio/strategy-allocator.ts` - Regime-based strategy allocation
  - `server/portfolio/risk-parity.ts` - Risk parity allocation across strategies
  - `server/portfolio/kelly-sizer.ts` - Regime-adjusted position sizing
  - `server/portfolio/diversification.ts` - Sector and theme exposure management
  - `server/monitoring/strategy-health.ts` - Real-time strategy health tracking
  - `client/src/pages/explainability.tsx` - Explainability dashboard UI
- Added new SQLite tables:
  - `strategy_allocation_history` - Track strategy allocation changes
  - `ensemble_predictions` - Track ensemble model predictions
  - `strategy_health_metrics` - Track strategy health over time
  - `portfolio_optimization_history` - Track portfolio optimization decisions
  - `trade_rationale` - Track trade decision rationales
  - `regime_transition_events` - Track regime transitions
  - `model_performance_history` - Track model performance with volatility/trend fields
- Added new API routes:
  - `GET /api/explainability/dashboard` - Explainability dashboard data
  - `GET /api/portfolio/strategy-allocation` - Get strategy allocation
  - `POST /api/portfolio/strategy-allocation` - Update strategy allocation
  - `GET /api/portfolio/risk-parity` - Get risk parity allocation
  - `GET /api/portfolio/kelly-sizing` - Get Kelly sizing
  - `GET /api/portfolio/diversification` - Get diversification status
  - `GET /api/monitoring/strategy-health` - Get strategy health
  - `GET /api/monitoring/portfolio-health` - Get overall portfolio health
- Added new backtest scripts:
  - `server/scripts/backtest-dmc-levels.ts` - Backtest DMC levels
  - `server/scripts/backtest-rayner-rsi-pullback.ts` - Backtest Rayner RSI pullback
  - `server/scripts/backtest-rayner-rsi-universe.ts` - Backtest Rayner RSI universe

### Build Fixes Applied
- Fixed JSX syntax error in `explainability.tsx` (missing `</PieChart>` closing tag)
- Fixed missing closing parenthesis in `stacking-learner.ts` Sharpe ratio calculation
- Fixed import path for `model-selector` in `online-learning.ts`
- Fixed `getBaseModelPredictions` import - now exported from `stacking-learner.ts`
- Fixed `totalTrades` type mismatch in `strategy-health.ts` (was treated as both number and array)
- Fixed `determineStatus` call with wrong argument count
- Fixed `MarketRegime` type reference - changed to `MarketRegimeSnapshot`
- Added `volatility` and `trend` fields to `model_performance_history` schema
- Fixed `ExplainabilityPage` import - now uses named export `ExplainabilityDashboard`
- Added `/explainability` route in `App.tsx`
- Fixed query key in `explainability.tsx` to use proper API path
- Added `Tabs` root component with `onValueChange` for tab navigation
- Fixed `rayner_rsi_pullback` strategy inclusion in allocator, risk parity, and health monitoring
- Fixed Map iteration issues with `Array.from()` for ES5 compatibility
- Fixed `currentPrice` property access - trades don't have this field, use `entryPrice`
- Fixed `marketRegime` property access - changed to `primaryMarketRegime` in `EngineRuntimeSnapshot`
- Fixed `kellySizing` import - changed to `calculateKellySizing`
- Fixed `getStrategyPerformanceMetrics` call - method doesn't exist, use local calculation
- Fixed `saveRiskParityAllocation` to not mutate history on GET endpoint

### Runtime Fixes Applied (May 10-11, 2026)
- Fixed `DbStorage.saveModelPerformanceHistory` to persist `volatility` and `trend` fields
- Ran `npm run db:push` to add `volatility` and `trend` columns to `model_performance_history` table
- Created migration `migrations/0005_add_model_performance_regime_fields.sql` for fresh deploys
- Fixed risk parity allocation to use normalized decimal returns (0-1 range) with outlier capping
- Fixed risk parity rationale to display total risk as percentage (multiply by 100 only once)
- Fixed risk parity no-data fallback to use 0.1 volatility instead of 1.0
- Fixed risk parity to penalize strategies without data by increasing their volatility by 1.5x
- Fixed strategy health volatility to use position-value-normalized returns with outlier capping
- Fixed strategy health avgReturn to use normalized returns instead of raw dollar PnL
- Fixed strategy health scoring/status/degradation to use cappedVolatility instead of raw volatility
- Fixed profit factor calculation in `strategy-health.ts` to use separate win/loss sums
- Fixed profit factor calculation in `strategy-allocator.ts` to use separate win/loss sums
- Fixed strategy allocator to penalize strategies without data (0.5x adjustment instead of 1.0x)
- Added `rayner_rsi_pullback` to `updateStrategyHealthMetrics` strategy list
- Updated migration to be honest about non-idempotency (SQLite doesn't support `IF NOT EXISTS` for `ALTER TABLE`)

### Verification
- `npm run check` passed
- `npm run build` passed
- `model_performance_history` table now has `volatility` and `trend` columns
- Risk parity allocation now uses capped decimal returns (0-1 range) to prevent extreme volatility
- Risk parity no-data fallback now uses 0.1 volatility instead of 1.0 (preventing 100% total risk)
- Strategy health volatility now uses normalized returns with outlier capping at 1.0
- Strategy health scoring now uses cappedVolatility consistently
- Profit factor calculations now use correct win/loss averages

### Known Limitations
- The explainability/learning pipeline is still mostly not integrated - many new writers are not called by the engine
- `/api/strategy/health` returns empty array (no strategies have enough data yet)
- `/api/explainability/dashboard` is still empty (no data being written)
- Engine is stopped and reconciliation is diverged in safe local run
- Risk parity total risk is still higher than ideal (61.84% on current DB) but much better than 804%
- Volatility calculations now use decimal (0-1) units throughout for consistency

## Active Work Log - Live Signal Flow and Backtest Automation Fixes

2026-05-06:
- Important live-ops constraint: market was open and `C:\tradebot\trading-bot` was actively trading during this pass. Do not restart, deploy, or edit live runtime code during market hours unless the user explicitly asks; documentation-only updates are safe.
- Live signal-flow incident:
  - production signals had stopped advancing after the morning updates
  - the live process was running from `C:\tradebot\trading-bot`, not the OneDrive workspace copy
  - the blocker was tiny leftover crypto positions/trades stored as no-slash symbols such as `BCHUSD`, `BTCUSD`, `LTCUSD`, and `ETHUSD`
  - older cleanup logic used `symbol.includes("/")` to decide whether something was crypto, so no-slash crypto rows were treated like stock/equity rows during end-of-day and sync cleanup
  - Alpaca rejected those cleanup orders with crypto order errors, which left the engine stuck around cleanup/reconciliation instead of continuing normal signal flow
- Live repair applied in production:
  - classify crypto positions/trades by tracked trade type and broker `asset_class`, not only by slash-form symbols
  - detect dust-sized broker crypto residuals and reconcile/skip them instead of repeatedly submitting invalid close orders
  - make end-of-day flatten and stale-position sync use the crypto classification helper
  - add a trading tick non-overlap guard so a slow tick cannot stack more live ticks on top of itself
  - add `ENGINE_TICK_INTERVAL_MS` as the configurable engine interval, defaulting to `30000`
  - load the latest signal-opportunity model once per tick instead of once per symbol
- Verification after the production worker restart:
  - live worker restarted cleanly as PID `14316`
  - fresh signals resumed, advancing to `2026-05-06T13:50:36Z`
  - same-day signal count reached `2889`
  - new live stock trades were opened for `BAC`, `BMO`, and `CP`
  - `npm.cmd run check` passed in both the workspace and `C:\tradebot\trading-bot`
- Backtest and research automation updates currently in the workspace:
  - auto-pipeline can prefetch NIM features, run backtest, run walk-forward, generate training rows, retrain models, and conditionally promote/update shadow model state
  - nightly backtest scheduler is wired through `server/engine-worker.ts` and gated by `BACKTEST_NIGHTLY_HOUR`
  - backtest config supports ATR dynamic exits, data-collection mode, and optional mean-reversion-only-ranging gating
  - backtest summaries now include by-symbol, by-exit-reason, and by-entry-hour breakdowns
  - live-readiness now reports how long it has been since the last profitable walk-forward
  - Backtest UI exposes ATR/data-collection controls, richer diagnostics, LightGBM evaluation, NIM prefetch status, retrain status, and shadow-promotion status
  - NIM frozen replay now checks exact historical rows first, then pre-seeded per-symbol NIM features, then dataset means
  - model training now deduplicates training trades by strategy and entry-minute key before preparing samples
- Operational note:
  - if signals stall again, first check live DB latest signal timestamp, open trades, broker dust positions, and the current process path
  - avoid assuming the OneDrive workspace is the live runtime; verify whether production is running from `C:\tradebot\trading-bot`
  - during market hours, prefer observation and documentation unless the user explicitly approves intervention

## Active Work Log - NIM Feature Quality Pass

2026-04-29:
- NIM model IDs were corrected to working NVIDIA-hosted chat model IDs.
- Added NIM feature generation for sentiment, macro stance, and signal quality with graceful defaults.
- Added diagnostics for live `nim_signal_quality`, including raw response and invalid context warnings.
- Made macro stance time-aware by including as-of date, VIX, SPY 5d change, and Fed stance context.
- Reduced macro cache TTL to 15 minutes and added historical fallback variation for backtest generation.
- Added min-max normalization for NIM feature columns during logistic training and matching inference scaling.
- Current validation flow: run TypeScript check, restart API, smoke-test `/api/admin/nim/test`, generate run 37 walk-forward training rows, retrain logistic-v2, report AUC.
- Smoke test: `POST /api/admin/nim/test` for AAPL returned `nim_available=true` with sentiment `0.15`, macro `0.2`, and model-produced neutral signal quality `0.5`.
- Expanded run 37 training generation inserted 286/286 rows with NIM available; after percent-proxy adjustment, macro stance varied from `0.08` to `0.72` across 44 rounded values.
- Retrained `logistic-v2` on run 37 plus live examples: sample size `376`, train `300`, holdout `76`, holdout AUC `0.5574`, Brier `0.2656`, deployment-ready `true`.
- Latest model artifact persisted NIM min-max scaler metadata for `nim_sentiment_score`, `nim_macro_stance`, and `nim_signal_quality`; predictor applies the same scaler before z-score normalization.
- Runtime shadow validation configured: `live_model=heuristic-v1`, `shadow_model=logistic-v2`, shadow mode enabled, and `/api/admin/ml/runtime-config` returns the fresh AUC `0.5574` artifact.
- Added `/api/admin/ml/runtime-config` and patched walk-forward so `useLatestModel=true` tests folds with the latest persisted model instead of only fold-local models/heuristic fallback.
- Run 46 was a pre-patch baseline sanity check and matched the old heuristic profile: 37 trades, 56.76% win rate, 5/9 positive folds, profit factor 1.3163, max drawdown 0.69%.
- Run 47 was the true persisted `logistic-v2` walk-forward. It completed but took 0 test trades across 9 folds because latest-model probabilities on baseline out-of-sample trades were only `0.3769..0.4938` versus artifact threshold `0.7096`; promotion gate is not met.
- Added frozen NIM replay support: when `replayDate` is supplied, `generateNimFeatures()` reads symbol/date NIM values from `backtest_training_examples`; if no exact row exists it returns dataset means instead of calling live NIM.
- Added holdout-only Youden J threshold calibration with a `0.45` floor and `0.60` cap when raw threshold exceeds `0.65`; metadata stores raw/capped thresholds and warnings.
- Run 48 used frozen replay NIM and the mixed deployment-ready model threshold `0.60`, but still took 0 trades. Frozen NIM ranges matched stored data, so live-news mismatch is fixed.
- Run 49 used a run-37-only retrain with threshold `0.45`, but that model holdout AUC dropped to `0.5036` and still took 0 trades; baseline trade scores were only `0.3646..0.4306`.
- Diagnostic non-ready model artifacts were removed after testing; active shadow/latest `logistic-v2` is restored to the deployment-ready AUC `0.5574` artifact trained at `2026-04-30T00:42:07.863Z`.
- Added Platt scaling metadata to `logistic-v2` artifacts and predictor application before gating. Latest Platt-enabled retrain on live+run37 examples kept holdout AUC `0.5574`, improved Brier to `0.2436`, and stored scaler `{ slope: 0.234103, intercept: 0.228512 }`.
- Added `ml_runtime_config.gate_mode` with default `rank`, route visibility via `/api/admin/ml/runtime-config`, and rank-mode walk-forward evaluation using fold-local rolling 7-day score windows at the 70th percentile.
- Run 50 used the Platt-enabled latest `logistic-v2` with rank gate. It recovered 45 trades, but failed promotion metrics: win rate `48.89%`, positive folds `4/9`, profit factor `0.9204`, total PnL `-333.55`, max drawdown `1.39%`.
- Run 50 Platt-selected trade scores remained compressed (`0.5346..0.5460`), so Platt improved calibration/Brier but did not meaningfully widen the run-37 replay score distribution.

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
  canada/                  TSX/TSXV daily data, Canadian signals, CAD paper ledger
  backtest/                Historical replay, walk-forward, automation runner
  ml/model-training.ts     ML training and feature backfill
client/src/
  App.tsx                  Auth gate + route shell
  pages/login.tsx          Login screen
  pages/dashboard.tsx      Main operator dashboard + Admin tuning UI
  pages/analytics.tsx      Performance analytics workspace
  pages/backtest.tsx       Historical replay, walk-forward, live-readiness UI
  lib/auth.tsx             Frontend auth bootstrap/context
shared/
  schema.ts                Drizzle schema and shared types
  indicators/tradingview-hybrid.ts
                           Native QQE MOD + SSL Hybrid calculations shared by server/UI
```

### Default Trading Universe
- `server/default-watchlists.ts` contains the shared default symbols used when a user has no saved Admin tuning watchlist
- the stock defaults include a Canada-focused sleeve of Alpaca-supported US-listed Canadian names/ADRs/ETFs
- examples: `EWC`, `RY`, `TD`, `BNS`, `BMO`, `SHOP`, `ENB`, `TRP`, `CNQ`, `SU`, `CNI`, `CP`, `WCN`, `NTR`, `TECK`, `AEM`, `FNV`, `BCE`, `GIB`, `CLS`, `DOOO`
- native TSX symbols such as `HPS.A` are intentionally not in the executable Alpaca universe because Alpaca equity data/trading is US stocks/ETFs/ADRs
- native TSX/TSXV symbols now live in the separate Canada paper lane, not in Alpaca execution
- the Canada paper lane writes `assetType=ca_stock` signals and tracks CAD paper trades in `canada_paper_trades`

### Canada Paper Lane
- files:
  - `server/canada/canada-config.ts`
  - `server/canada/canada-market-data.ts`
  - `server/canada/canada-indicators.ts`
  - `server/canada/canada-paper-trading.ts`
- routes:
  - `GET /api/canada/summary`
  - `POST /api/canada/run`
- table:
  - `canada_paper_trades`
- this lane is intentionally paper-only and must not route through Alpaca
- it fetches daily TSX/TSXV bars from either Alpha Vantage or FMP using free API keys
- it mirrors Canada candidates into the normal `signals` table with `assetType=ca_stock`
- Canadian P&L is CAD-only and must not be mixed into Alpaca USD account/circuit-breaker math
- default provider mapping:
  - Alpha Vantage TSX: `SHOP` -> `SHOP.TRT`
  - Alpha Vantage TSXV: `TSXV:XYZ` -> `XYZ.TRV`
  - FMP TSX: `SHOP` -> `SHOP.TO`
  - class shares replace dot with dash, e.g. `HPS.A` -> `HPS-A.TRT`
- if a provider uses a different code, use `CANADA_SYMBOL_OVERRIDES`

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

### Oracle CloudShell Status - Paused Overnight
- Oracle region in use: `ca-toronto-1` / Canada Southeast (Toronto)
- root compartment / tenancy OCID discovered from Cloud Shell:
  `ocid1.tenancy.oc1..aaaaaaaa3l6bay5myltc7qmnutkvlgcobdqrbbeocgsoell7vh7v3hobxmaa`
- availability domain:
  `jMeD:CA-TORONTO-1-AD-1`
- Cloud Shell auth uses instance-principal / OBO user; `~/.oci/config` does not
  exist, so scripts should use `$OCI_TENANCY`
- VCN/network resources were successfully created from Cloud Shell:
  - VCN display name: `trading-bot-vcn`
  - VCN OCID: `ocid1.vcn.oc1.ca-toronto-1.amaaaaaacp7ujsaakpjjkdcdtqnbbulcm6ap36h5xfrwk5lmut6sggwjkl5a`
  - public subnet display name: `trading-bot-public-subnet`
  - subnet OCID: `ocid1.subnet.oc1.ca-toronto-1.aaaaaaaa7ml2ktjq24aifh6ni7m3uxdhz4nlqv7hsq5tyl5foujh5et3mewq`
  - internet gateway, route table, and security list for ports `22`, `80`, `443`
    were also created
- Cloud Shell is in FIPS mode, so Ed25519 keys fail with:
  `ED25519 keys are not allowed in FIPS mode`
- RSA key was generated successfully:
  - private key: `~/.ssh/trading-bot-oracle`
  - public key: `~/.ssh/trading-bot-oracle.pub`
- attempted A1 launches:
  - `VM.Standard.A1.Flex`, `1 OCPU`, `6 GB RAM`: failed with
    `Out of host capacity`
  - `VM.Standard.A1.Flex`, `1 OCPU`, `3 GB RAM`: failed with the same capacity
    error
- no `trading-bot` VM was successfully created as of the pause
- user plans to retry tomorrow morning; do not recreate VCN/subnet unless missing
- AMD fallback was checked:
  - `VM.Standard.E2.1.Micro`
  - `1 OCPU`, `1 GB RAM`
  - available in the shape list, but not recommended except as a temporary
    validation host because the app/build is memory heavy

### Oracle Resume Commands
- first check if an aborted attempt created an instance:

```bash
oci compute instance list \
  --compartment-id "$OCI_TENANCY" \
  --display-name "trading-bot" \
  --query 'data[*].{name:"display-name",id:id,state:"lifecycle-state",time:"time-created"}' \
  --output table
```

- if no instance exists, retry the saved Cloud Shell script:

```bash
bash retry-trading-bot-vm.sh
```

- to retry smaller A1 if desired:

```bash
cp retry-trading-bot-vm.sh retry-trading-bot-vm-small.sh
sed -i 's/MEMORY_GB="6"/MEMORY_GB="3"/' retry-trading-bot-vm-small.sh
bash retry-trading-bot-vm-small.sh
```

- if A1 capacity appears and the VM is created, continue with SSH:

```bash
ssh -i ~/.ssh/trading-bot-oracle ubuntu@<PUBLIC_IP>
```

- then bootstrap/deploy:

```bash
sudo apt-get update
sudo apt-get install -y git
git clone https://github.com/dholamanthan/trading-bot.git /tmp/trading-bot
cd /tmp/trading-bot
sudo bash deploy/oracle/bootstrap-ubuntu.sh
sudo su - tradebot
REPO_URL=https://github.com/dholamanthan/trading-bot.git BRANCH=main bash /tmp/trading-bot/deploy/oracle/deploy-app.sh
```

## AI Finance Guide Implementation Pass (April 21, 2026)

### Scope
- implemented the highest-value, low-risk ideas from `AI Finance Guide V2_1.pdf`
- did not add LLM-directed trading or change strategy decision logic
- new data is advisory/contextual and feeds observability + ML features

### External Data Cache
- added `external_data_cache` table in `shared/schema.ts`
- storage methods added in both `db-storage.ts` and `storage.ts`:
  - `getExternalDataCache`
  - `setExternalDataCache`
  - `pruneExpiredExternalDataCache`
- cache is keyed by `userId + kind + provider + subjectKey`
- expired external cache rows are pruned during the existing startup/EOD prune path
- `npm run db:push` applied the new table/indexes successfully

### Market Intelligence Sidecar
- new files under `server/data/`:
  - `external-data-cache.ts`
  - `macro-regime.ts`
  - `crypto-regime.ts`
  - `market-intelligence.ts`
  - `market-intelligence-types.ts`
- FRED macro snapshot tracks:
  - 10Y yield
  - 2Y yield
  - 10Y-2Y spread
  - Fed funds
  - CPI YoY
  - unemployment
- CoinGecko crypto snapshot tracks:
  - total crypto market cap
  - 24h market-cap change
  - BTC / ETH dominance
  - volume-to-market-cap
- new authenticated route:
  - `GET /api/market-intelligence`
- `/api/dashboard/core` now includes `marketIntelligence`
- engine refreshes market intelligence at startup, then every 15 minutes while market is open
  and hourly outside market hours
- missing `FRED_API_KEY` degrades safely to an unavailable macro snapshot; CoinGecko can run
  without an API key but supports `COINGECKO_API_KEY`

### ML Feature Additions
- live ML feature vectors now include:
  - `macroAvailable`
  - `macroRiskScore`
  - `macroRiskOff`
  - `yieldCurveSpread`
  - `ratesLevel`
  - `inflationPressure`
  - `unemploymentPressure`
  - `cryptoAvailable`
  - `cryptoRiskScore`
  - `cryptoRiskOff`
  - `btcDominance`
  - `cryptoMarketMomentum`
  - `cryptoLiquidity`
- these fields were added to feature engineering, logistic model training feature keys,
  telemetry feature labels, and signal-opportunity feature snapshots
- default fallback values are neutral, so model training remains stable when external
  providers are unavailable
- availability flags tell the model whether macro/crypto sidecar values are real provider
  observations or neutral fallbacks; this reduces the risk of mixing old legacy snapshots
  with new sidecar-enriched snapshots as if they had equal data coverage

### FinBERT Sentiment Provider
- sentiment provider stack now supports:
  - `SENTIMENT_PROVIDER=auto`
  - `SENTIMENT_PROVIDER=finbert`
  - `SENTIMENT_PROVIDER=claude`
  - `SENTIMENT_PROVIDER=keyword`
- FinBERT uses Hugging Face Inference API with `ProsusAI/finbert` by default
- FinBERT article digests are cached in `external_data_cache`
- FinBERT cache subject keys include a hash of `FINBERT_MODEL_ID`, so changing models
  cannot keep serving an old persisted score for the same article digest
- the in-memory sentiment cache is now provider-aware and includes the active
  provider/model namespace so switching `SENTIMENT_PROVIDER`, Hugging Face, or Claude
  availability does not keep serving stale keyword/old-provider scores
- queued background sentiment refreshes call `getSymbolSentiment(..., { forceRefresh: true })`
  so the route cache can refresh even when the short in-memory symbol cache is warm
- if FinBERT fails and Claude succeeds, the Claude result keeps a fallback note in
  `fallbackReason` and persisted reasoning, making degraded-provider sessions visible
- fallback order in `auto` mode:
  - FinBERT if `HUGGINGFACE_API_KEY` / `HF_TOKEN` exists
  - Claude if `ANTHROPIC_API_KEY` exists
  - keyword scoring
- dashboard sentiment types and stored sentiment mapping now preserve `finbert`
  and `ensemble` model labels

### New .env.example Keys
- `SENTIMENT_PROVIDER`
- `HUGGINGFACE_API_KEY`
- `FINBERT_MODEL_ID`
- `FINBERT_TIMEOUT_MS`
- `FINBERT_MAX_ARTICLES`
- `FINBERT_CACHE_TTL_MINUTES`
- `FRED_API_KEY`
- `FRED_TIMEOUT_MS`
- `MACRO_REGIME_CACHE_TTL_MINUTES`
- `COINGECKO_API_KEY`
- `COINGECKO_TIMEOUT_MS`
- `CRYPTO_REGIME_CACHE_TTL_MINUTES`

### Verification
- `npm run check` passed
- `npm run db:push` applied schema changes
- `npm run build` passed
- market-intelligence smoke test passed:
  - macro unavailable because `FRED_API_KEY` is not configured
  - crypto regime fetched successfully from CoinGecko and cached

## Canada Paper Lane (April 22, 2026)

### What Changed
- added a native TSX/TSXV paper-only lane so names like `HPS.A` can generate signals
  without being forced into the Alpaca executable universe
- added `canada_paper_trades` for an internal CAD paper ledger
- added provider adapters for:
  - Alpha Vantage daily global equity bars
  - Financial Modeling Prep stable EOD bars
- added Canadian strategy signals:
  - `canada_momentum`
  - `canada_mean_reversion`
  - `canada_breakout`
- Canadian signals are written to the existing `signals` table with `assetType=ca_stock`
- added engine-worker scheduling plus manual dashboard/API triggering
- added dashboard Market-tab Canada panel showing provider state, CAD equity/P&L,
  watchlist rows, open paper trades, and warnings

### Safety Rules
- this lane must remain paper-only until a real Canadian broker integration is explicitly
  designed and reviewed
- do not mix CAD Canada paper P&L into Alpaca account equity or circuit-breaker math
- keep provider scans slow and capped because free API tiers are limited
- use `CANADA_SYMBOL_OVERRIDES` when a provider uses a non-obvious class-share code

### New Env Keys
- `CANADA_SIGNALS_ENABLED`
- `CANADA_PAPER_TRADING_ENABLED`
- `CANADA_MARKET_DATA_PROVIDER`
- `ALPHA_VANTAGE_API_KEY`
- `FMP_API_KEY`
- `CANADA_WATCHLIST`
- `CANADA_MAX_SYMBOLS_PER_RUN`
- `CANADA_REFRESH_MINUTES`
- `CANADA_PROVIDER_DELAY_MS`
- `CANADA_DATA_TTL_HOURS`
- `CANADA_PAPER_CASH_CAD`
- `CANADA_MAX_OPEN_TRADES`
- `CANADA_TRADE_RISK_FRACTION`
- `CANADA_MIN_SIGNAL_STRENGTH`
- `CANADA_STOP_LOSS_PCT`
- `CANADA_TAKE_PROFIT_PCT`
- `CANADA_MAX_HOLD_DAYS`
- `CANADA_SYMBOL_OVERRIDES`

### Verification
- `npm run check` passed
- `npm run db:push` applied `canada_paper_trades`
- disabled-lane smoke test passed with `CANADA_SIGNALS_ENABLED=false`
- synthetic indicator/signal smoke test produced bullish Canada momentum for synthetic
  rising bars

## Runtime Quality Pass (April 22, 2026)

### What Changed
- added `TRADE_MIN_EXPECTED_VALUE_PCT` as a post-ML expected-value gate so entries must
  clear reward/risk math instead of relying on raw probability alone
- added separate momentum ML floors:
  - `MOMENTUM_MIN_ML_PROBABILITY`
  - `CRYPTO_MOMENTUM_MIN_ML_PROBABILITY`
- stock entries now have a configurable Toronto-time cutoff via:
  - `STOCK_ENTRY_CUTOFF_HOUR`
  - `STOCK_ENTRY_CUTOFF_MINUTE`
- after the stock cutoff, signals are still persisted as filtered rows so the dashboard
  explains why stock entries stopped instead of making signal flow look broken
- Alpaca stock REST snapshots now refresh in rotating batches via
  `ALPACA_STOCK_REST_BATCH_SIZE`
- QQE/SSL stock indicator history now refreshes in rotating batches via
  `TV_INDICATOR_STOCK_BATCH_SIZE`, while preserving previous snapshots for symbols not
  in the current batch
- default `ALPACA_BAR_FETCH_RPS` lowered from `5` to `2` to reduce 429 pressure
- reconciliation recovery now blocks same-day symbol/underlying imports by default via
  `RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL=false`
- crypto liquidation now floors close quantities to 8 decimals and uses the broker
  quantity when available, reducing insufficient-balance close errors from rounded crypto
  quantities
- Admin tuning UI exposes the new entry-quality, momentum, cutoff, and recovery controls

### Why
- April 22 showed profitable trade frequency but weak expectancy: wins were smaller than
  losses, so low-edge entries needed an explicit EV gate
- crypto was overrepresented because stock refreshes and late-day stock blocking were not
  visible enough; filtered stock rows now make that state observable
- Alpaca 429 bursts and rising heap usage pointed to too much full-watchlist refresh work
  as the symbol universe grew
- recovered broker positions still leaked after the grace window, so same-day recovery
  imports now default to off unless explicitly enabled for manual recovery work

### New Env Keys
- `TRADE_MIN_EXPECTED_VALUE_PCT`
- `MOMENTUM_MIN_ML_PROBABILITY`
- `CRYPTO_MOMENTUM_MIN_ML_PROBABILITY`
- `STOCK_ENTRY_CUTOFF_HOUR`
- `STOCK_ENTRY_CUTOFF_MINUTE`
- `RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL`
- `TV_INDICATOR_STOCK_BATCH_SIZE`
- `ALPACA_STOCK_REST_BATCH_SIZE`

### Verification
- `npm run check` passed
- `npm run build` passed
- no schema change; `npm run db:push` is not required for this pass

## Backtesting Automation Pass (April 25, 2026)

### What Changed
- added a Backtest page at `#/backtest` with configurable historical replay,
  walk-forward validation, training-example generation, live-readiness gates, and
  automatic pipeline status
- added server backtest modules under `server/backtest/`:
  - `historical-fetcher.ts`
  - `signal-replayer.ts`
  - `walk-forward.ts`
  - `training-generator.ts`
  - `readiness-evaluator.ts`
  - `run-manager.ts`
  - `auto-runner.ts`
- added SQLite tables:
  - `historical_bar_cache`
  - `backtest_runs`
  - `backtest_training_examples`
- added authenticated API routes:
  - `POST /api/backtest/run`
  - `GET /api/backtest/status`
  - `GET /api/backtest/results`
  - `POST /api/backtest/walk-forward`
  - `GET /api/backtest/walk-forward/results`
  - `POST /api/backtest/generate-training-data`
  - `GET /api/backtest/history`
  - `GET /api/backtest/readiness`
  - `GET /api/backtest/auto/status`
  - `POST /api/backtest/auto/start`
- added `npm run dev:backtest` for the LAN backtest workspace:
  - binds `HOST=0.0.0.0`
  - uses `PORT=5001`
  - skips live engine boot with `TRADEBOT_SKIP_ENGINE_BOOT=1`
  - sets `VITE_DEFAULT_ROUTE=/backtest`
  - starts the automatic backtest pipeline when market is closed
- `server/index.ts` logs LAN URLs when bound to `0.0.0.0`
- `client/src/main.tsx` supports `VITE_DEFAULT_ROUTE`
- `README.md` documents the backtest dev command

### LAN Debug Note
- the original `5001` issue was not a frontend redirect bug
- port `5001` was owned by a Node process launched from `Desktop/tradebot-india`
- stopping that process and starting this repo with `npm run dev:backtest` fixed LAN access
- active LAN URL during the pass was `http://10.0.0.177:5001/#/backtest`

### Replayer Performance Notes
- initial 32-symbol replay exposed a CPU hot path: the replayer repeatedly filtered full
  intraday bar arrays for every bar
- `signal-replayer.ts` now pre-indexes replay context by day and timestamp
- the replayer yields to the event loop during heavy replay so the LAN UI stays reachable
- interrupted queued/running backtest rows are marked failed on the next automation startup
  instead of remaining stuck as running after a server restart

### April 25 Results
- automatic backtest run `#7` completed for 32 symbols from `2025-10-26` to `2026-04-24`
- run `#7` generated `16,260` simulated trades
- run `#7` summary:
  - win rate: `45.12%`
  - net P&L: `-$414.73`
  - profit factor: `0.8417`
  - expectancy: about `-$0.0255` per trade
- training generation from run `#7` inserted `377` examples
- walk-forward run `#8` completed:
  - positive folds: `0/7`
  - average test expectancy: `-$0.0308`
  - worst fold P&L: `-$35.83`
  - best fold P&L: `-$1.28`
- a later manual/API-triggered auto run `#9` was started from the Backtest page after
  run `#8` completed; this was not an automation loop

### Current Interpretation
- the current strategy bundle is not ready for live-size promotion
- the broad replay and walk-forward both show negative expectancy
- sentiment and regime slices are useful diagnostics, but no fold was positive enough
  to justify loosening live gates
- next work should focus on reducing trade count and improving selectivity, not increasing
  frequency

### Recommended Next Steps
1. Inspect run `#7` by strategy, regime, and month to identify which combinations should be disabled or penalized.
2. Re-run backtests with stricter entry thresholds and higher cost assumptions:
   - higher `slippagePct`
   - higher `minBarDollarVolume`
   - stricter ML probability threshold
   - narrower strategy list, especially excluding weak slices
3. Use walk-forward run `#8` as the baseline. A candidate config should show multiple positive folds before any live gate is relaxed.
4. Keep live engine boot skipped in `dev:backtest`; use it for historical work only.
5. Do not mix synthetic backtest P&L into live Alpaca account or circuit-breaker math.

### Selective Optimization Pass (April 25, 2026)
- added first-class replay filters:
  - `mlThreshold`
  - `strategyMlThresholds`
  - `minSignalStrength`
  - `excludeHighVolatilityRegimes`
  - `excludeBearishRegimes`
  - `allowedRegimeTypes`
  - `allowedRegimeTrends`
  - `allowedRegimeVolatilities`
- the Backtest page now exposes global ML threshold, minimum signal strength,
  high-volatility skip, bearish skip, and a bullish/normal regime toggle
- auto backtest defaults now use the selective profile:
  - strategies: `momentum`, `mean_reversion`
  - `mlThreshold`: `0.75`
  - `strategyMlThresholds`: `momentum:0.75,mean_reversion:0.75`
  - `minSignalStrength`: `0.50`
  - allowed trends: `bullish`
  - allowed volatilities: `normal`
  - high-volatility and bearish regimes excluded
- auto runner now reuses a completed identical backtest/walk-forward run on restart
  unless `BACKTEST_AUTO_REUSE_COMPLETED=0` or a forced run is requested
- fixed an env parsing bug where missing numeric env vars became `0` because
  `Number("") === 0`; missing values now correctly fall back to defaults

### Selective Run Results
- run `#12` proved the first stricter profile was still too loose:
  - `313` trades
  - net P&L `-$12,347.14`
  - profit factor `0.5837`
- run `#14` is the current best in-sample candidate:
  - `60` trades
  - win rate `45.00%`
  - net P&L `+$1,184.38`
  - expectancy `+$19.74`
  - profit factor `1.2562`
  - max drawdown `1.61%`
  - momentum slice: `18` trades, `+$2,292.85`, profit factor `4.3192`
  - mean-reversion slice: `42` trades, `-$1,108.47`, profit factor `0.7181`
- run `#16` showed that switching naively to momentum-only is not safer:
  - `55` trades
  - net P&L `-$426.08`
  - profit factor `0.9042`
  - likely because removing mean-reversion freed position slots and admitted extra
    weak momentum trades
- walk-forward run `#18` completed for the run `#14` config:
  - aggregate out-of-sample trades: `31`
  - aggregate net P&L: `+$441.22`
  - aggregate profit factor: `1.4749`
  - aggregate expectancy: `+$14.23`
  - max drawdown: `0.38%`
  - positive folds: `2/7`
  - folds `1` through `5` produced zero out-of-sample trades; folds `6` and `7`
    produced all out-of-sample trades

### Updated Interpretation
- the selective profile is a real improvement over the broad baseline, but it is
  not ready for live gate relaxation because only `2/7` walk-forward folds traded
  profitably and the sample size is still small
- keep the profile as a research candidate, not a live-trading promotion
- next work should improve walk-forward visibility, expand history/symbol coverage,
  and tune the mean-reversion/ranging filters instead of adding raw trade frequency

### Broad Data Pass (April 25, 2026)
- default auto backtest coverage was expanded from `32` symbols / `180` calendar
  days to `80` symbols / `365` calendar days
- default walk-forward windows were expanded from `60/20/20` to `120/30/30`
  train/test/step days for more realistic fold samples
- walk-forward progress now maps inner train/test replay progress into the parent
  run, so the UI should show fold counts and real progress instead of staying near
  `5%` for long folds
- this is still research-only; larger coverage should be used to test whether the
  selective profile generalizes before live gates are relaxed

### Broad Run Results
- broad backtest run `#19` completed for `80` symbols from `2025-04-24` to
  `2026-04-24`
- run `#19` summary:
  - `520` trades
  - win rate `34.23%`
  - net P&L `-$20,130.92`
  - expectancy `-$38.71`
  - profit factor `0.5622`
  - max drawdown `20.70%`
- interpretation:
  - the 32-symbol/short-window positive result did not generalize
  - the expanded universe dragged badly; the core 32-symbol subset was still
    negative, but much less bad than the broader additions
  - best in-sample symbols in run `#19` included `AMZN`, `NOW`, `JPM`, `META`,
    `UNH`, `QQQ`, `ADBE`, `GOOGL`, and `CAT`
  - do not promote this selective profile live without further pruning and
    out-of-sample confirmation
- walk-forward run `#20` was started with the new 80-symbol / 365-day /
  `120/30/30` configuration and should be checked before choosing the next
  candidate universe

## Testing Commands

```bash
npm run check
npm run build
npm run db:push
npm run dev
npm run dev:backtest
node -e "const Database=require('better-sqlite3'); const db=new Database('data/trading-agent.db',{readonly:true}); console.log(db.prepare('select id, kind, status, completed_at from backtest_runs order by id desc limit 5').all())"
```

There is no dedicated automated test suite yet, so `check` and `build` are the main validation commands.

## Coding Guidelines
1. Never log passwords, Alpaca secrets, or session tokens.
2. Keep route responses safe for authenticated users only.
3. Update both storage implementations when interfaces change.
4. Preserve Toronto-time semantics for day-based analytics and reporting.
5. Keep trading-engine changes cautious around broker reconciliation and close lifecycle logic.
6. Prefer additive runtime safeguards over silent behavior changes.

## Backtest Reliability + Validation Follow-Up (April 28-29, 2026)

### Reliability Fixes
- SQLite backtest persistence was hitting `database is locked` during longer runs
- `server/db-storage.ts` now:
  - opens SQLite with a `busy_timeout`
  - sets WAL busy timeout explicitly
  - retries backtest-run writes, progress saves, training-example inserts, and WAL checkpoints on `SQLITE_BUSY`
- interrupted queued/running backtest rows are now reconciled on boot instead of lingering as `running`
  - `server/index.ts` calls boot-time backtest reconciliation
  - `server/backtest/auto-runner.ts` exposes reconciliation helpers

### Operator / UX Fixes
- login no longer collapses every failure into `Invalid credentials`
  - `client/src/pages/login.tsx` now surfaces the actual error message when available
- backtest automation can now be canceled cleanly:
  - `server/backtest/run-manager.ts` tracks cancellation state per active job
  - `server/backtest/auto-runner.ts` exposes stop logic
  - `POST /api/backtest/auto/stop` was added in `server/routes.ts`
- manual backtest/walk-forward symbol cap increased from `50` to `100`

### Walk-Forward ML Fix
- old walk-forward run `#29` produced `0` out-of-sample trades because fold-specific
  logistic models were still being judged against the broad replay threshold instead of
  the threshold implied by the fold model itself
- fixes:
  - fold training now stores a learned `decisionThreshold`
  - `server/ml/predictor.ts` reads `decisionThreshold` from model metadata
  - `server/backtest/signal-replayer.ts` respects the model threshold when a fold model
    is being used
  - `server/backtest/walk-forward.ts` only applies a fold model to the test window when
    that fold is both `trained` and `deploymentReady`; otherwise it falls back to the
    heuristic model
- result:
  - walk-forward run `#30` completed with `675` out-of-sample trades, proving the
    zero-trade bug was fixed

### Crypto Reconciliation Fix
- broker symbols like `ETHUSD` and `LTCUSD` were not reliably classified as crypto in
  all runtime paths because some logic only looked for `/` in the symbol
- `server/trading-engine.ts` now:
  - classifies tracked crypto trades by trade type / broker asset class
  - detects crypto dust positions
  - reconciles dust-sized crypto trades closed instead of repeatedly trying to liquidate
  - excludes crypto from the stock-only end-of-day flatten path
- practical result:
  - open dust rows were cleaned from the DB
  - repeated invalid/pointless close attempts on microscopic broker residue stopped

### Validation Results
- run `#30`:
  - full-universe walk-forward after the ML fix
  - `675` trades
  - net P&L `-$31,830.35`
  - positive folds `1/9`
- run `#31`:
  - first tuned pass, momentum-only, 12-symbol curated universe
  - `28` trades
  - net P&L `-$1,240.68`
  - max drawdown `2.26%`
  - much safer, but folds were mostly under-trained because the universe was too narrow
- run `#32`:
  - second tuned pass, momentum-only, 22-symbol medium universe
  - `181` trades
  - net P&L `-$10,899.49`
  - positive folds `2/9`
  - fold models trained again, but the strategy still failed validation

### Entry/Exit Observation From Run `#32`
- the loss shape was dominated by stock trades that survived until `end_of_day`
- late-day entries were a major drag:
  - earlier entries were modestly positive
  - entries from mid/late afternoon ET degraded sharply
- most trades did not reach the old `3%` take-profit, which was too wide for this
  intraday profile

### Current Tuning Direction
- a new backtest-only stock entry cutoff was added:
  - `stockEntryCutoffHourEt`
  - `stockEntryCutoffMinuteEt`
- backtest automation now supports:
  - `BACKTEST_AUTO_STOCK_ENTRY_CUTOFF_HOUR_ET`
  - `BACKTEST_AUTO_STOCK_ENTRY_CUTOFF_MINUTE_ET`
- current research preset in local `.env` is:
  - 22-symbol medium universe
  - `momentum` only
  - `mlThreshold=0.80`
  - `minSignalStrength=0.60`
  - bullish + trending + normal-vol only
  - `maxOpenTrades=3`
  - stock cutoff `15:30 ET`
  - stop loss `1.25%`
  - take profit `1.0%`
- walk-forward run `#33` was started on April 29, 2026 with that profile and should be
  checked before making further strategy changes

### Current Interpretation
- infrastructure and validation plumbing are in much better shape than they were on
  April 28
- the remaining problem is strategy quality, not the backtest framework
- future work should focus on:
  1. whether the late-day cutoff improves walk-forward expectancy
  2. whether tighter intraday exits reduce end-of-day bleed
  3. only then, whether symbol pruning or regime filters need another pass

### 2026-04-30 Logistic-v2 Sizer Pivot
- implemented `ml_runtime_config.ml_role` with values `"gate"` and `"sizer"`:
  - default is `"sizer"`
  - current runtime config is `live_model=heuristic-v1`, `shadow_model=logistic-v2`,
    `gate_mode=rank`, `ml_role=sizer`
- `server/ml/predictor.ts` now emits `confidenceMultiplier`:
  - `< 0.45 => 0.5x`
  - `0.45..0.52 => 1.0x`
  - `> 0.52 => 1.5x`
- live path:
  - heuristic still makes the live entry decision
  - when `ml_role=sizer`, shadow logistic-v2 only adjusts position budget by the
    bounded confidence multiplier after the normal heuristic gates pass
- walk-forward/backtest path:
  - first attempt run `#51` incorrectly disabled heuristic ML gating in sizer mode,
    producing `71` trades, `48.89%` win rate, PF `0.7744`, net P&L `-$2,518.35`
  - corrected implementation keeps heuristic-v1 threshold gating and applies
    logistic-v2 only as a size multiplier
- corrected walk-forward run `#52`:
  - `37` trades, matching heuristic baseline run `#46`
  - win rate `56.76%`
  - net P&L `$1,172.16` versus baseline `$856.12`
  - profit factor `1.2851` versus baseline `1.3163`
  - max drawdown `1.04%` versus baseline `0.69%`
  - positive folds `5/9`
  - all accepted trades received `1.5x`; logistic Platt scores remained compressed
    (`0.5301..0.5463`), so the sizer behaved like blanket leverage rather than
    selective sizing
- interpretation:
  - sizer integration works mechanically and preserves heuristic trade count
  - current logistic-v2 artifact is still not discriminative enough for selective
    sizing because every accepted signal lands above the `0.52` multiplier cutoff
  - profit factor target `> 1.35` was not met; the model increased absolute P&L but
    also increased drawdown and slightly worsened PF

### 2026-04-30 Heuristic-v1 Promotion
- conclusion from runs `#46` and `#52`:
  - heuristic-v1 remains the stronger live policy
  - logistic-v2 is not discriminative enough at individual-signal level with the
    current feature set
- added persistent promotion audit support:
  - new table `model_promotions`
  - migration `migrations/0004_add_model_promotions.sql`
  - `POST /api/admin/ml/promote` now accepts explicit `modelId`, optional
    `walkForwardRunId`, and logs validation metrics
- promoted `heuristic-v1` via the admin endpoint using walk-forward run `#46`:
  - win rate `0.5676`
  - profit factor `1.3163`
  - max drawdown `0.0069`
  - promotion timestamp `2026-04-30T04:38:35.996Z`
- current runtime config:
  - `live_model=heuristic-v1`
  - `shadow_model=logistic-v2`
  - `shadow_mode_enabled=true`
  - `gate_mode=rank`
  - `ml_role=gate`
- server was restarted normally after promotion, with the trading engine active; startup
  safe mode blocks new entries for the first 60 seconds
- next ML direction should be a separate research spike for a tree-based model or
  Python LightGBM sidecar; do not continue incremental logistic-v2 tuning unless new
  feature evidence appears

### 2026-04-30 LightGBM Sidecar Spike
- created isolated research prototype under `server/ml/python-sidecar/`:
  - local `.venv` with LightGBM, scikit-learn, pandas, FastAPI, uvicorn
  - `evaluate_lightgbm.py` reads `backtest_training_examples`
  - `app.py` exposes research-only `/health`, `/features`, and `/predict`
  - no TypeScript predictor/live integration was added
- evaluation uses the current logistic feature set plus NIM features:
  - 41 numeric features
  - chronological `60/20/20` split
  - parameter selection on the middle validation slice only
  - final number is untouched chronological test AUC
- important data-quality finding:
  - run 37 has 286 NIM-enriched rows, but only 92 unique trades after de-duping
    symbol/strategy/side/entry/exit
  - run 42 is essentially a subset of the same unique trade set
  - all NIM-enriched unique data currently also resolves to the same 92 unique trades
- results:
  - `run37`: LightGBM test AUC `0.5795`; heuristic test AUC `0.6136`
  - `run42`: LightGBM test AUC `0.3831`; heuristic test AUC `0.6364`
  - `run37_42_unique`: LightGBM test AUC `0.5795`; heuristic test AUC `0.6136`
  - `nim_all_unique`: LightGBM test AUC `0.5795`; heuristic test AUC `0.6136`
- sidecar smoke test:
  - `/health` loaded `artifacts/lightgbm_model.txt`
  - `/predict` returned a valid probability for a stored feature vector
- interpretation:
  - LightGBM does not clear the `> 0.60` integration bar on the honest de-duplicated
    data
  - do not wire the sidecar into `predictor.ts` yet
  - the next useful step is generating more unique NIM-enriched examples, not adding
    more model complexity

### 2026-04-30 Live Market Health Check
- issue observed after market open:
  - `/api/health` showed the market open, Alpaca connected, reconciliation clean,
    no open bot trades, and `heuristic-v1` live
  - runtime market data contained all 104 stock symbols plus 7 crypto symbols
  - persisted signals for the Toronto day were crypto-only until the engine worker
    was restarted
- safe action taken:
  - restarted the engine worker while there were no open bot trades
  - worker restarted cleanly and stock signals resumed, beginning with AAPL at
    `2026-04-30T14:01:33Z`
- bottleneck found:
  - live signal evaluation was still generating NIM features for every strategy
    signal, even though `live_model=heuristic-v1`
  - NIM macro calls were frequently aborting/rate-limited, which made the stock
    basket crawl symbol-by-symbol
- code change:
  - live heuristic evaluation now skips live NIM feature calls by default
  - NIM remains enabled for admin test routes, backtests, training data generation,
    historical replay, and any future logistic live promotion
  - set `NIM_LIVE_SIGNAL_FEATURES=true` only if a NIM-trained logistic model is
    intentionally promoted live and live API latency is acceptable

### 2026-05-01 Live Validation Report
- added `GET /api/admin/live-validation/daily?day=YYYY-MM-DD`
- report composes existing data only; no schema or execution changes:
  - runtime config (`live_model`, `shadow_model`, `gate_mode`, `ml_role`)
  - engine/market/reconciliation/circuit-breaker health
  - daily P&L summary, win rate, profit factor, realized P&L, open trade count
  - daily signal counts split by stock/crypto, status, and strategy
  - shadow-model agreement/disagreement and pending-resolution counts
  - explicit verdict with issues like `no_stock_signals`, non-clean reconciliation,
    non-running engine, or drawdown watch
- `npm.cmd run check -- --pretty false` passes
- endpoint requires the main Express process to restart before it is available in the
  running server; avoid restarting during an active market session solely for this
  report while bot trades are open
