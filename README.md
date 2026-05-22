# TradeBot AI - Autonomous Trading Workspace

A real-time paper-trading workspace built on Alpaca, with multi-strategy execution, risk controls, analytics, and an authenticated operator dashboard. Built with Express, React, Vite, Tailwind, and SQLite.

---

## Quick Start

1. Install Node.js 20+ and `npm`.
2. Clone this repo.
3. Run `npm install`.
4. Copy `.env.example` to `.env`.
5. Set your required env vars, especially `FINNHUB_API_KEY` if you want real news sentiment.
6. Run `npm run db:push`.
7. Create the first login user:

```bash
npx tsx server/scripts/create-user.ts
```

8. Run `npm run dev`.
9. Open `http://127.0.0.1:5000`.
10. Sign in with the username and password you created.

For Oracle Cloud Free Tier deployment, use the production runbook in
[`docs/oracle-free-tier-deployment.md`](docs/oracle-free-tier-deployment.md).
The repo includes Oracle-ready PM2, nginx, environment, bootstrap, deploy, and SQLite backup templates under
[`deploy/oracle`](deploy/oracle).

For the research-first strategy validation workflow, see
[`docs/research-validation-suite.md`](docs/research-validation-suite.md).

### First-user setup

`create-user.ts` will prompt for:
- username
- password
- Alpaca key ID
- Alpaca secret
- paper account `y/n`

You can also pass them as CLI args:

```bash
npx tsx server/scripts/create-user.ts <username> <password> <alpacaKeyId> <alpacaSecret> [y|n]
```

User management scripts:
- `npx tsx server/scripts/create-user.ts`
- `npx tsx server/scripts/list-users.ts`
- `npx tsx server/scripts/deactivate-user.ts <username>`

Important current runtime note:
- user accounts, sessions, runtime state, and broker/admin routes are user-scoped
- live trading now runs as one engine worker process per active user
- each worker loads that user's Alpaca credentials and per-user tuning profile before booting the trading engine
- this is designed for a small controlled deployment, not a large horizontally scaled multi-tenant platform

---

## What Not To Commit

- `.env`
- SQLite database files: `*.db`, `*.db-wal`, `*.db-shm`
- local runtime artifacts under `data/`

The local SQLite DB may contain saved Alpaca credentials and other sensitive runtime state.

---

## Configuration

Copy `.env.example` to `.env` and adjust as needed.

### Core setup

| Variable | Purpose |
|----------|---------|
| `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` | Legacy/global Alpaca credentials fallback |
| `FINNHUB_API_KEY` | Finnhub news API key for real sentiment ingestion |
| `HUGGINGFACE_API_KEY` | Optional FinBERT sentiment provider key |
| `ANTHROPIC_API_KEY` | Optional Claude sentiment fallback key |
| `FRED_API_KEY` | Optional macro regime sidecar input |
| `COINGECKO_API_KEY` | Optional CoinGecko demo key for crypto regime sidecar input |
| `ALPHA_VANTAGE_API_KEY` | Optional free key for Canadian TSX/TSXV daily bars |
| `FMP_API_KEY` | Optional free FMP key for Canadian daily bars if using `CANADA_MARKET_DATA_PROVIDER=fmp` |
| `SQLITE_PATH` | Optional SQLite file path, defaults to `data/trading-agent.db` |
| `STORAGE=memory` | Optional in-memory mode, no persistence |
| `PORT` | HTTP port, default `5000` |
| `HOST` | Bind address, default `127.0.0.1` |

The preferred credential path is now per-user Alpaca keys stored on the authenticated user record. The `.env` Alpaca vars remain as a fallback for older runtime paths and local development.

For the LAN backtest workspace, run `npm run dev:backtest`. It binds the app to `0.0.0.0:5001`, opens the client at `#/backtest`, skips live engine boot, and starts the automatic backtest pipeline when the market is closed.

Backtest automation defaults to a broader selective replay profile: up to `80` symbols, `365` calendar days, and `120/30/30` walk-forward train/test/step windows. Momentum and mean-reversion are enabled, high-volatility and bearish regimes are skipped, entries require bullish/normal regimes, global ML probability defaults to `0.75`, strategy overrides default to `momentum:0.75,mean_reversion:0.75`, and minimum signal strength defaults to `0.50`. Completed runs with an identical config are reused on restart by default. Override with `BACKTEST_AUTO_MAX_SYMBOLS`, `BACKTEST_AUTO_LOOKBACK_DAYS`, `BACKTEST_AUTO_WALK_FORWARD_TRAIN_DAYS`, `BACKTEST_AUTO_WALK_FORWARD_TEST_DAYS`, `BACKTEST_AUTO_WALK_FORWARD_STEP_DAYS`, `BACKTEST_AUTO_STRATEGIES`, `BACKTEST_AUTO_ML_THRESHOLD`, `BACKTEST_AUTO_STRATEGY_ML_THRESHOLDS`, `BACKTEST_AUTO_MIN_SIGNAL_STRENGTH`, `BACKTEST_AUTO_ALLOWED_REGIME_TYPES`, `BACKTEST_AUTO_ALLOWED_REGIME_TRENDS`, `BACKTEST_AUTO_ALLOWED_REGIME_VOLATILITIES`, `BACKTEST_AUTO_EXCLUDE_HIGH_VOLATILITY_REGIMES`, `BACKTEST_AUTO_EXCLUDE_BEARISH_REGIMES`, and `BACKTEST_AUTO_REUSE_COMPLETED`.

---

## Oracle Cloud Deployment

This repo is ready for a fresh Oracle Cloud Free Tier VM deployment. Use Ubuntu on `VM.Standard.A1.Flex`, keep the app bound to `127.0.0.1:5000`, and expose it only through nginx over HTTPS.

Deployment assets:

- `docs/oracle-free-tier-deployment.md` is the full step-by-step runbook.
- `deploy/oracle/bootstrap-ubuntu.sh` installs Node 20, PM2, nginx, certbot, SQLite, firewall rules, and the `tradebot` app user.
- `deploy/oracle/deploy-app.sh` clones or updates the repo, runs `npm ci`, `npm run db:push`, `npm run check`, `npm run build`, and starts/reloads PM2.
- `deploy/oracle/app.env.example` is the production `.env` starter for Oracle.
- `deploy/oracle/nginx-tradebot.conf.template` is the reverse-proxy template.
- `deploy/oracle/backup-sqlite.sh` creates safe SQLite backups with retention.

First deploy flow:

```bash
sudo apt-get update
sudo apt-get install -y git
git clone YOUR_REPO_URL /tmp/trading-bot
cd /tmp/trading-bot
sudo bash deploy/oracle/bootstrap-ubuntu.sh
sudo su - tradebot
REPO_URL=YOUR_REPO_URL BRANCH=main bash /tmp/trading-bot/deploy/oracle/deploy-app.sh
```

The first deploy creates `/opt/tradebot/app/.env` and stops. Fill secrets, then rerun `deploy-app.sh`. Keep `OPTIONS_TRADING=false` for the first fresh-server validation session unless you intentionally decide otherwise.

### Per-user tuning

Most live trading knobs can now be overridden per user from the Admin tab. These overrides are stored in SQLite and applied only to that user's engine worker at startup/restart.

The Admin tuning UI now also supports a per-user **daily trade floor**:
- set a minimum number of trades for the Toronto trading day
- while the user is below that floor, the worker can temporarily use a higher entry probability
- it can also temporarily lower the effective-confidence gate and raise exploration rates
- once the trade floor is reached, the engine falls back to the user's normal tuning profile

Recent signal-quality and observability additions:
- reconciliation health is now persisted per user and surfaced through `/api/health`
- the dashboard top bar now shows a live sync pill with broker-vs-DB reconciliation status
- the market-open badge now uses `/api/health` as its source of truth instead of the
  heavier dashboard payload
- the dashboard is now decomposed into independently polled slices:
  - `/api/dashboard/core`
  - `/api/dashboard/positions`
  - `/api/dashboard/signals`
  - `/api/dashboard/ml`
  - `/api/dashboard/analytics`
- dashboard ML readiness now uses direct DB aggregate counts instead of the recent-500
  trade slice
- `/api/dashboard/ml` now uses a dedicated short-lived cache because model-state data
  changes much less frequently than core runtime state
- the Signals tab now includes a live Signal Health widget built from aggregate counts
  over the last 5 minutes, 60 minutes, and the current Toronto day
- dashboard and analytics reads are now backed by lighter payload slices plus automatic
  SQLite indexes created at startup for the heaviest query paths
- during a dev-server or worker restart, the frontend can briefly look stale until the
  worker reconnects and the next polling cycle lands; `/api/signals/health` and the
  latest signal timestamp are the best source of truth during that gap
- daily reports now flag sessions where reconciliation divergence may make P&L less reliable
- sentiment scoring now supports a provider stack: FinBERT through Hugging Face,
  optional Claude fallback, and keyword fallback when no model key is configured
- external market-intelligence snapshots now cache FRED macro regime and CoinGecko
  crypto regime data in SQLite; those features are attached to live ML feature vectors
  as advisory inputs rather than direct trade triggers
- earnings-risk blocking and relative-strength filtering are now part of the live pre-trade flow
- signal replay analytics can now label historical signals and train a separate opportunity model
- the opportunity model is shadow-scored on live signals, but it does not control entries yet
- options anti-churn safeguards are now in place:
  - fill-confirmed pending-close lifecycle
  - minimum hold before normal auto-close
  - same-contract daily cap
  - underlying cooldown after close
  - recovery-close grace window before reconciliation can re-import a just-closed symbol
  - options-strategy cutoff hour
- native QQE MOD + SSL Hybrid indicator snapshots are now computed from Alpaca bars and
  attached to live signals in shadow mode for replay/ML analysis
- QQE/SSL refresh now uses range-based bar history so fresh `qqe*`, `ssl*`, and `tv*`
  fields stay populated instead of falling back to zeros when a multi-symbol limit fetch
  starves bar history
- primary regime state is now persisted in SQLite so a worker restart can recover the
  last valid regime instead of immediately reverting to `Insufficient data`
- Alpaca stock REST snapshots and QQE/SSL stock history refreshes now run in rotating
  batches to reduce 429 bursts and lower memory pressure as the watchlist grows
- low-edge entries can now be blocked with `TRADE_MIN_EXPECTED_VALUE_PCT`, while
  momentum-specific ML floors separately gate stock and crypto momentum entries
- late-day stock entries are now logged as explicit filtered signals after the configured
  Toronto cutoff instead of disappearing from the dashboard with no explanation
- reconciliation recovery now refuses same-day symbol re-imports by default, preventing
  closed broker positions from being recreated as phantom recovered trades later in the day

Environment variables still matter because they provide:
- global defaults for users who have no saved override
- infrastructure/runtime settings that are still intentionally shared
- safe local development bootstrapping

### Trading universe

Preferred env names:

| Variable | Purpose |
|----------|---------|
| `TRADE_WATCHLIST` | Stock watchlist |
| `TRADE_CRYPTO_SYMBOLS` | Crypto watchlist |
| `ALPACA_STOCK_REST_BATCH_SIZE` | Rotating stock snapshot batch size for REST fallback refreshes |
| `TV_INDICATOR_STOCK_BATCH_SIZE` | Rotating stock batch size for QQE/SSL range-bar refreshes |
| `TRADE_MIN_EXPECTED_VALUE_PCT` | Minimum expected value required after model probability and stop/target math |
| `MOMENTUM_MIN_ML_PROBABILITY` | Stock momentum model probability floor |
| `CRYPTO_MOMENTUM_MIN_ML_PROBABILITY` | Crypto momentum model probability floor |
| `STOCK_ENTRY_CUTOFF_HOUR` / `STOCK_ENTRY_CUTOFF_MINUTE` | Toronto-time cutoff for new stock entries |
| `RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL` | Allows same-day reconciliation recovery imports when explicitly set true |

Legacy names still supported:

| Variable | Purpose |
|----------|---------|
| `WATCHLIST_STOCKS` | Legacy stock watchlist |
| `WATCHLIST_CRYPTO` | Legacy crypto watchlist |

The default stock universe now includes a Canada-focused sleeve using Alpaca-supported US-listed Canadian shares, ADRs, and ETFs such as `EWC`, `RY`, `TD`, `SHOP`, `ENB`, `CNQ`, `CNI`, `CP`, `NTR`, `AEM`, `BCE`, `GIB`, `CLS`, and `DOOO`. Native TSX symbols like `HPS.A` are not included in the executable universe because Alpaca market data and trading are centered on US stocks/ETFs/ADRs; add those only after wiring a separate TSX data/broker path.

### Canadian TSX/TSXV paper lane

Native Canadian symbols are supported through a separate paper-only lane. This lane fetches TSX/TSXV daily bars from a free data provider, generates Canadian signals, and tracks a CAD paper ledger in `canada_paper_trades`. It never submits Alpaca orders.

Use this lane for:
- collecting Canadian signal/training data
- monitoring TSX names such as `HPS.A`
- validating daily/swing logic before any real Canadian broker integration

Key variables:

| Variable | Purpose |
|----------|---------|
| `CANADA_SIGNALS_ENABLED` | Enables scheduled Canadian data scans and signal writes |
| `CANADA_PAPER_TRADING_ENABLED` | Allows the Canadian lane to open/close internal CAD paper trades |
| `CANADA_MARKET_DATA_PROVIDER` | `alpha_vantage` or `fmp` |
| `CANADA_WATCHLIST` | Comma-separated TSX/TSXV symbols, e.g. `HPS.A,SHOP,RY,TD` |
| `CANADA_MAX_SYMBOLS_PER_RUN` | Caps provider calls per scan to protect free tiers |
| `CANADA_PROVIDER_DELAY_MS` | Delay between provider calls; keep this conservative on free keys |
| `CANADA_PAPER_CASH_CAD` | Starting CAD paper cash |
| `CANADA_MIN_SIGNAL_STRENGTH` | Minimum Canadian signal strength before a paper entry is allowed |

Free credential steps:

1. Alpha Vantage: go to `https://www.alphavantage.co/support/#api-key`, request a free key, then set `ALPHA_VANTAGE_API_KEY`.
2. FMP alternative: create a free account at `https://site.financialmodelingprep.com/developer/docs`, copy the API key, set `FMP_API_KEY`, and set `CANADA_MARKET_DATA_PROVIDER=fmp`.
3. Restart the app after changing `.env`.
4. Open the dashboard Market tab and use `Run Canada scan` to force the first fetch.

Provider notes:
- Alpha Vantage documents Toronto symbols with `.TRT` and TSX Venture with `.TRV`, for example `SHOP.TRT`.
- The app maps `HPS.A` to `HPS-A.TRT` for Alpha Vantage and `HPS-A.TO` for FMP. Use `CANADA_SYMBOL_OVERRIDES` if a provider expects a different code.
- Free tiers are slow enough that this should be treated as delayed daily/swing data, not high-frequency intraday execution data.

Options routing:

| Variable | Purpose |
|----------|---------|
| `OPTIONS_TRADING` | Enable options entries |
| `PREFER_LISTED_OPTIONS` | Prefer listed options routing |
| `OPTIONS_MAX_CONTRACTS` | Max contracts per options order |
| `CONTRACT_DAILY_MAX` | Max times the same symbol / OCC contract can trade in one Toronto day |
| `UNDERLYING_COOLDOWN_MINUTES` | Cooldown after a close before re-entering the same underlying |
| `MIN_HOLD_BEFORE_CLOSE_SECONDS` | Minimum hold time before normal auto-close logic can exit |
| `RECOVERY_CLOSE_GRACE_SECONDS` | Grace window before reconciliation may re-import a just-closed symbol |
| `OPTIONS_CUTOFF_HOUR` | Block new dedicated `options` strategy entries after this ET hour |

### WebSocket market data

The app opens two Alpaca stream sessions: one for stocks and one for crypto. Do not run multiple copies of the app with the same Alpaca credentials or you may hit stream limits.

| Variable | Default | Purpose |
|----------|---------|---------|
| `ALPACA_WS_ENABLED` | `1` | Enable or disable streaming |
| `ALPACA_STOCK_STREAM_FEED` | `iex` | Stock stream feed |
| `ALPACA_DATA_STREAM_USE_SANDBOX` | unset | Use Alpaca sandbox data streams |
| `ALPACA_WS_HEALTH_MAX_AGE_MS` | `90000` | Stream health timeout |
| `ALPACA_REST_TTL_STREAMING_MS` | `60000` | REST snapshot throttle while streaming is healthy |
| `ALPACA_OPTIONS_FEED` | `indicative` | Options market-data feed |
| `ALPACA_DATA_API_ROOT` | Alpaca default | Override Alpaca data root if needed |
| `ALPACA_STOCK_STREAM_MAX_SYMBOLS` | `30` | Caps the stock websocket subscription set |
| `ALPACA_STOCK_STREAM_INCLUDE_TRADES` | `0` | Re-enable stock trade-stream subscriptions if needed |

### Regime, risk, and ML tuning

| Variable | Purpose |
|----------|---------|
| `REGIME_LOOKBACK_DAYS` | ATR/ADX regime lookback |
| `REGIME_REFRESH_MINUTES` | Intraday refresh cadence for daily-bar regime snapshots |
| `VOLATILITY_THRESHOLD` | High-volatility regime threshold |
| `RECONCILIATION_QTY_TOLERANCE` | Ignore tiny broker-vs-DB quantity dust during reconciliation |
| `TRADE_CORRELATION_LOOKBACK` | Correlation lookback |
| `TRADE_CORRELATION_REDUCE_AT` | Reduce size above this correlation |
| `TRADE_MAX_CORRELATION` | Block entries above this correlation |
| `TRADE_ATR_STOP_MULTIPLIER` | ATR-based stop sizing |
| `TRADE_TAKE_PROFIT_RR` | Dynamic reward/risk ratio |
| `KELLY_FRACTION` | Kelly sizing fraction |
| `MAX_SECTOR_EXPOSURE` | Sector concentration cap |
| `CIRCUIT_BREAKER_ENABLED` | Enable circuit breaker |
| `CIRCUIT_BREAKER_DAILY_LOSS_PCT` | Daily drawdown trip threshold |
| `CIRCUIT_BREAKER_CONSECUTIVE_LOSSES` | Consecutive-loss trip threshold |
| `CIRCUIT_BREAKER_COOLDOWN_MINUTES` | Auto-resume cooldown |
| `BREAKER_RESET_COOLDOWN_MINUTES` | Legacy/manual-reset knob; runtime now defaults this to `0` so reset resumes immediately |
| `STARTUP_WARMUP_SECONDS` | Startup safe-mode delay before new entries |
| `RESTART_ENTRY_BLOCK_MINUTES` | Extra restart entry block window |
| `ENGINE_TICK_INTERVAL_MS` | Trading-engine loop interval; overlapping ticks are skipped |
| `ML_PREDICTION_THRESHOLD` | Minimum ML probability to allow a trade |
| `ML_EXPLORATION_RATE` | Fraction of logistic-skipped trades allowed through for data collection |
| `ML_UNCERTAIN_EXPLORATION_RATE` | Higher exploration rate used while regime is uncertain |
| `TRADE_MIN_EFFECTIVE_CONFIDENCE` | Final post-weight execution gate after ML/regime approval |
| `TRADE_MIN_DAILY_TARGET` | Minimum number of trades to reach before temporary daily-target relaxations are disabled |
| `TRADE_DAILY_TARGET_ENTRY_PROBABILITY` | Temporary entry probability while still below the daily trade target |
| `TRADE_DAILY_TARGET_MIN_EFFECTIVE_CONFIDENCE` | Temporary effective-confidence gate while still below the daily trade target |
| `TRADE_DAILY_TARGET_ML_EXPLORATION_RATE` | Temporary normal-regime exploration rate while still below the daily trade target |
| `TRADE_DAILY_TARGET_ML_UNCERTAIN_EXPLORATION_RATE` | Temporary uncertain-regime exploration rate while still below the daily trade target |
| `MOMENTUM_OVERRIDE_THRESHOLD` | Lets very strong momentum signals bypass uncertain-regime blocking |
| `OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH` | Minimum signal strength required to allow options during uncertain regime |
| `SYMBOL_COOLDOWN_MINUTES` | Cooldown before re-entering the same underlying |
| `BLOCK_MEAN_REVERSION_IN_UNCERTAIN` | Hard block mean reversion while regime is uncertain |
| `CLAUDE_SENTIMENT_RPM` | Global cap for Claude sentiment requests per minute |
| `EARNINGS_GUARD_ENABLED` / `EARNINGS_GUARD_HOURS` | Block new entries close to earnings |
| `RS_FILTER_ENABLED` | Enable relative-strength ranking vs SPY |
| `RS_LEADER_THRESHOLD_BONUS` | Lower effective-confidence gate for leaders |
| `RS_LAGGARD_THRESHOLD_PENALTY` | Raise effective-confidence gate for laggards |
| `ML_TRAINING_TARGET_TRADES` | Feature-rich trades needed before ML is train-ready |
| `ML_LOGISTIC_EPOCHS` / `ML_LOGISTIC_LEARNING_RATE` / `ML_LOGISTIC_L2_PENALTY` | Logistic training knobs |
| `SIGNAL_NEUTRAL_BAND` | Neutral band used when labeling signal outcomes |
| `SIGNAL_LABEL_HORIZON_MINUTES` | Primary signal-label horizon before the 5-minute fallback check |
| `SIGNAL_LABEL_HORIZON_MOMENTUM_MINUTES` | Strategy-specific signal-label horizon for momentum |
| `SIGNAL_LABEL_HORIZON_MEAN_REVERSION_MINUTES` | Strategy-specific signal-label horizon for mean reversion |
| `SIGNAL_LABEL_HORIZON_SENTIMENT_MINUTES` | Strategy-specific signal-label horizon for sentiment |
| `SIGNAL_LABEL_HORIZON_OPTIONS_MINUTES` | Strategy-specific signal-label horizon for options |
| `SIGNAL_OUTCOME_BATCH_LIMIT` | Max signals to label in one backfill pass |
| `SIGNAL_MODEL_MIN_SAMPLES` | Minimum clear labeled signals before opportunity-model training |
| `SIGNAL_MODEL_EPOCHS` / `SIGNAL_MODEL_LEARNING_RATE` / `SIGNAL_MODEL_L2_PENALTY` | Signal opportunity model training knobs |
| `SENTIMENT_TTL_MINUTES` | Cached sentiment lifetime before a symbol is considered stale |
| `SENTIMENT_BATCH_SIZE` | Number of symbols to refresh per Finnhub sentiment batch |
| `SENTIMENT_BATCH_DELAY_MS` | Delay between Finnhub sentiment refresh batches |
| `TV_INDICATORS_ENABLED` | Enable native QQE/SSL indicator snapshot refresh |
| `TV_QQE_TIMEFRAME` | Alpaca timeframe used for QQE MOD shadow snapshots |
| `TV_SSL_TIMEFRAME` | Alpaca timeframe used for SSL Hybrid shadow snapshots |
| `TV_INDICATOR_BAR_LIMIT` | Number of bars cached for QQE/SSL calculations |
| `TV_INDICATOR_REFRESH_MS` | Refresh cadence for TradingView-style indicator snapshots |
| `WEIGHT_REDUCE_THRESHOLD` / `WEIGHT_BOOST_THRESHOLD` | Weight recommendation thresholds |
| `WEIGHT_MIN_SAMPLE` / `WEIGHT_AUTO_SAMPLE` / `WEIGHT_ADJUSTMENT_STEP` | Recommendation sample gates and adjustment size |

Legacy env name still supported for signal labeling:
- `SIGNAL_OUTCOME_NEUTRAL_BAND_PCT`

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server |
| `npm run build` | Production build |
| `npm run check` | TypeScript typecheck |
| `npm run db:push` | Apply Drizzle schema to SQLite |

---

## Features

- Username/password login with SQLite-backed server sessions
- Per-user dashboard access and user-scoped broker/admin routes
- CLI-managed users only; no public signup flow
- One live engine worker per active user for concurrent small-scale multi-user trading
- Per-user Alpaca credentials stored on the user record
- Per-user trading tuning from the Admin page, persisted in SQLite
- Per-user daily trade floor that can temporarily relax entry throttles until a minimum daily trade count is reached
- Alpaca paper trading for stocks, crypto, and options-aware workflows
- Multiple strategies: momentum, sentiment, mean reversion, options
- Real news sentiment via Finnhub
- Claude-backed sentiment scoring with automatic keyword fallback
- Earnings guard blocking near-term earnings exposure
- Relative-strength prefilter vs SPY with signal-tier badges
- Market regime detection with ATR/ADX context
- Native QQE MOD + SSL Hybrid shadow snapshots computed from Alpaca bars
- Portfolio risk controls: Kelly sizing, sector caps, correlation checks, ATR exits
- Drawdown circuit breaker with cooldown protection
- Reconciliation health logging, `/api/health`, and dashboard sync visibility
- Dashboard slice routes so core, positions, signals, ML, and analytics can load independently
- Fill-confirmed close lifecycle with pending-close tracking instead of immediate local closure
- Anti-churn safeguards for options and rapid re-entry:
  - min hold before normal auto-close
  - same-contract daily cap
  - underlying cooldown after close
  - reconciliation recovery dedup after recent closes
  - options-strategy cutoff hour
- Deferred liquidation sweep at next market open for after-hours option flatten cases
- ML telemetry, feature snapshots, heuristic + logistic models, and shadow mode
- Signal replay learning pipeline with per-signal feature snapshots, shadow snapshots, and forward outcome labels
- Separate signal-opportunity model trained from labeled signals, shadow-scored in live runtime only
- Strategy-specific signal-label horizons for momentum, mean reversion, sentiment, and options
- Uncertain-regime live safeguards: heuristic fallback, exploration sampling, momentum override, and strength-aware options pause
- Startup recovery and broker-position reattachment for recovered bot positions
- Persisted regime-state fallback so worker restarts can recover the last valid regime snapshot
- Stale close protection so ghost dashboard positions do not keep generating bogus exits
- Stock websocket symbol-cap protection to avoid Alpaca `405 symbol limit exceeded`
- Logistic live runtime model card separated from historical calibration summary
- `Execution Blocked` signal state for ML passes that still fail final broker/execution constraints
- Exploration trades for ongoing ML data collection when logistic is live
- Strategy x regime attribution analytics
- Weight recommendation engine with Apply, Dismiss, and Apply All Eligible flows
- Redesigned Analytics workspace with denser terminal-style charts, attribution, and expandable trade inspection
- Dashboard with portfolio, positions, signals, Agent Brain analytics, and admin controls

---

## Project Structure

```text
trading-agent/
|-- client/src/           React dashboard
|-- server/               Express API, trading engine, analytics, Alpaca integration
|-- shared/schema.ts      Drizzle schema and shared types
|-- data/                 Local SQLite database
|-- drizzle.config.ts     Drizzle config
|-- .env.example          Env template
`-- README.md
```

---

## Selected API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/login` | Sign in and set the session cookie |
| POST | `/api/auth/logout` | End the current session |
| GET | `/api/auth/me` | Resolve the current signed-in user |
| GET | `/api/dashboard` | Aggregated dashboard payload |
| GET | `/api/trades` | Bot trades |
| GET | `/api/signals` | Signal log for a Toronto calendar day |
| GET | `/api/signals/health` | Aggregate signal flow, blocker, and recency metrics |
| GET | `/api/market-intelligence` | Cached macro and crypto regime sidecar snapshot |
| GET | `/api/canada/summary` | Canadian paper-lane CAD ledger, cached market rows, and recent Canada signals |
| POST | `/api/canada/run` | Manually run a Canadian data/signal/paper-trading scan |
| GET | `/api/sentiment` | Batch sentiment snapshot |
| GET | `/api/sentiment/:symbol` | Sentiment history for one symbol |
| GET | `/api/ml/signal-label-stats` | Clear-vs-neutral signal label distribution and recommendation |
| GET | `/api/analytics/signal-learning/summary` | Signal-label coverage and latest opportunity-model summary |
| GET | `/api/analytics/signal-replay` | Paged replay list of labeled signals |
| GET | `/api/analytics/signal-replay/:id` | Single signal replay detail with chart and outcome ladder |
| POST | `/api/admin/ml/backfill-signal-outcomes` | Label pending historical signals |
| POST | `/api/admin/ml/train-signal-model` | Train the signal opportunity model |
| GET | `/api/health` | Per-user engine health and latest reconciliation summary |
| GET | `/api/reconciliation/history` | Recent reconciliation history for the signed-in user |
| GET | `/api/circuit-breaker` | Current circuit breaker status |
| GET | `/api/analytics/attribution` | Strategy x regime attribution report |
| GET | `/api/analytics/performance/summary` | Closed-trade summary strip metrics |
| GET | `/api/analytics/performance/daily` | Daily realized P&L time series |
| GET | `/api/analytics/performance/winrate` | Rolling win-rate time series |
| GET | `/api/analytics/performance/strategies` | Strategy-level performance breakdown |
| GET | `/api/analytics/performance/trades` | Paginated expandable trade log |
| GET | `/api/analytics/recommendations` | Current-regime weight recommendations |
| GET | `/api/admin/alpaca-credentials` | Masked Alpaca credential status |
| PUT | `/api/admin/alpaca-credentials` | Save Alpaca credentials to SQLite |
| DELETE | `/api/admin/alpaca-credentials` | Remove Alpaca credentials from SQLite |
| GET | `/api/admin/tuning-config` | Get the current user's effective tuning profile |
| PUT | `/api/admin/tuning-config` | Save a per-user tuning profile and restart that user's engine worker |
| DELETE | `/api/admin/tuning-config` | Remove a per-user tuning profile and fall back to env defaults |
| POST | `/api/admin/ml/backfill` | Reconstruct historical feature snapshots |
| POST | `/api/admin/ml/train` | Train logistic candidate model |
| POST | `/api/admin/ml/promote` | Promote live ML model if gates pass |
| POST | `/api/admin/circuit-breaker/trip` | Manual breaker trip |
| POST | `/api/admin/circuit-breaker/reset` | Manual breaker reset |
| POST | `/api/admin/weights/apply` | Apply one weight recommendation |
| POST | `/api/admin/weights/dismiss` | Dismiss one recommendation |
| POST | `/api/admin/weights/apply-all-eligible` | Apply all high-confidence recommendations |

Most `/api/*` routes now require an authenticated session. `/api/auth/*` routes are the main exception.

---

## Signal Statuses

The Signals tab now separates signal lifecycle stages more clearly:

- `Executed`: a real order was submitted
- `Filtered`: blocked by ML, regime compatibility, sentiment, breaker, or other pre-trade filters
- `Execution Blocked`: passed ML/regime but failed a downstream execution gate such as bearish crypto long-only routing or minimum effective confidence
- `Candidate`: passed ML/regime and remains eligible for execution

This distinction matters because `candidate` no longer implies "guaranteed to place an order on the next loop".

---

## Troubleshooting

- `Alpaca API credentials are not configured`
  Create a user with Alpaca credentials, or set the legacy fallback `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` in `.env`.

- Login screen appears but no account works
  Create the first user with `npx tsx server/scripts/create-user.ts`.

- Login works locally but not after deployment
  In production, the session cookie is `Secure`. Put the app behind HTTPS (Nginx/Caddy/ALB) so browser login sessions persist.

- No real sentiment data
  Set `FINNHUB_API_KEY`. Without it, sentiment behavior is much more limited.

- Claude sentiment never appears and everything says keyword fallback
  Make sure `ANTHROPIC_API_KEY` is set in the server environment so engine workers inherit it at startup.

- Finnhub rate-limit errors appear near market open
  Check earnings-guard and sentiment load. Both now use caching, but an invalid or rate-limited Finnhub key can still degrade startup-time signal quality.

- Reconciliation pill shows `UNKNOWN` or stale data
  Check `/api/health`. Grey means the engine is stopped, the sync is stale, or no reconciliation pass has been written yet.

- Market badge says `Closed` during US market hours
  `/api/health` is now the source of truth for market status. If the browser still shows stale status after a deploy, hard refresh the page so it picks up the latest frontend bundle.

- `Port 127.0.0.1:5000 is already in use`
  Another dev server is already running. Stop it before launching another `npm run dev`.

- `406 connection limit exceeded` or `405 symbol limit exceeded`
  Do not run multiple app instances with the same Alpaca credentials. The app now caps the stock websocket subscription set, but duplicate runtimes can still hit broker stream limits.

- Lots of candidates but no trades
  Check whether the Signals tab shows `Execution Blocked` rows. Common reasons are bearish crypto in Alpaca paper long-only mode or a post-weight effective confidence below `TRADE_MIN_EFFECTIVE_CONFIDENCE`.

- The bot is trading too conservatively for this user
  Use the Admin tuning page to raise `tradeEntryProbability`, lower `tradeMinEffectiveConfidence`, or set a `tradeMinDailyTarget` with daily-target overrides so the worker temporarily loosens up until it reaches the floor.

- Strong stocks move but options/equities still do not fire
  Check uncertain-regime behavior: the engine can now use `ML_UNCERTAIN_EXPLORATION_RATE`, `MOMENTUM_OVERRIDE_THRESHOLD`, and `OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH` to keep strong moves tradable while regime confidence is low.

- Broker positions show as recovered or external in the dashboard
  `Recovered` means the broker still had a live position and the bot reattached it to tracking on reconciliation. `External` means the broker position could not be linked back to an open bot trade.

- Logistic model is live but the dashboard still shows `heuristic-v1`
  The `Live Runtime Model` card shows the active filter. The `ML Calibration Summary` card is historical baseline/calibration data and may still show `heuristic-v1 baseline`.

- First run / empty DB
  Run `npm run db:push`.

- Windows bind errors
  Keep `HOST=127.0.0.1` or set `HOST` explicitly.

---

## Tech Stack

- Frontend: React 18, Tailwind, shadcn/ui, Recharts, TanStack Query, Wouter
- Backend: Express 5, TypeScript, Drizzle ORM, better-sqlite3
- External APIs: Alpaca, Finnhub

---

## Important Notes

- Paper trading only by default
- Not financial advice
- `.env` and SQLite files are gitignored for safety
- If you save secrets in SQLite via the dashboard, protect the local machine and filesystem accordingly
- This is now suitable for a small controlled multi-user deployment: each active user gets a dedicated engine worker process
- Per-user tuning overrides are stored in SQLite and applied only to that user's worker
- The daily trade floor is also per-user and only relaxes that user's worker until the target count is met for the Toronto day
- Active users auto-start their engine workers on server boot
- This is still a lightweight single-host architecture using SQLite and worker processes, not a high-scale SaaS control plane

---

## License

Educational use. Not for production trading with real money.
