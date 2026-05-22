# Strategy Research and Validation Suite

This suite moves strategy discovery into historical research and keeps paper trading focused on execution validation. It does not enable real-money trading.

## Research Data Ingestion

Durable research data lives in source-aware tables:

- `research_market_bars`: OHLCV bars by `symbol`, `timeframe`, `source`, `timestamp`, and `available_at`.
- `research_events`: earnings/calendar, macro regime, news/sentiment, and options/volatility events with separate `event_time` and `available_at`.
- `strategy_experiments`: strategy/config/hypothesis metadata.
- `strategy_tournament_runs`: ranked validation reports and failure reasons.

Providers are controlled by environment flags. Disabled providers are skipped and are not called.

- Alpaca: `RESEARCH_ALPACA_ENABLED=true` by default.
- Polygon OHLCV fallback: `RESEARCH_POLYGON_ENABLED=false`, `POLYGON_API_KEY=...`.
- Alpha Vantage news/sentiment/fundamentals: `RESEARCH_ALPHA_VANTAGE_ENABLED=false`, `ALPHA_VANTAGE_API_KEY=...`.
- FRED macro: `RESEARCH_FRED_ENABLED=false`, `FRED_API_KEY=...`.
- Finnhub/FMP alternatives: `RESEARCH_FINNHUB_ENABLED=false`, `RESEARCH_FMP_ENABLED=false`.

Run schema updates with:

```powershell
npm.cmd run db:push
```

### Alpaca OHLCV Backfill

Alpaca historical bars can be ingested into `research_market_bars` with source-aware deduplication. Rows are keyed by `user_id`, `source`, `symbol`, `timeframe`, and `timestamp`, so rerunning a backfill updates existing bars instead of creating duplicates.

CLI:

```powershell
npm.cmd run research:backfill-bars -- --symbols AAPL,MSFT,NVDA,SPY --timeframe 5Min --start 2024-01-01 --end 2026-05-17 --source alpaca
```

API:

```bash
curl -X POST http://localhost:5000/api/research/data/backfill-bars \
  -H "Content-Type: application/json" \
  -d "{\"symbols\":\"AAPL,MSFT,NVDA,SPY\",\"timeframe\":\"5Min\",\"start\":\"2024-01-01\",\"end\":\"2026-05-17\",\"source\":\"alpaca\"}"
```

Supported Alpaca bar windows:

```powershell
npm.cmd run research:backfill-bars -- --symbols SPY,QQQ --timeframe 1Min --start 2026-01-01 --end 2026-05-17
npm.cmd run research:backfill-bars -- --symbols AAPL,MSFT --timeframe 5Min --start 2024-01-01 --end 2026-05-17
npm.cmd run research:backfill-bars -- --symbols NVDA,AMD --timeframe 15Min --start 2024-01-01 --end 2026-05-17
npm.cmd run research:backfill-bars -- --symbols SPY,QQQ,IWM --timeframe 1Day --start 2020-01-01 --end 2026-05-17
```

Notes:

- The backfill uses existing Alpaca credentials and fails cleanly if they are missing.
- It does not place orders and does not touch live engine processes.
- Stocks use the configured Alpaca stock feed, defaulting to `iex`; crypto symbols such as `BTC/USD` use Alpaca crypto bars.
- Per-symbol failures are reported without deleting or corrupting existing cached rows.
- Large intraday ranges can take time and may hit provider limits. Backfill in chunks by symbol group, timeframe, or date range when needed.
- Backtest historical fetching now checks `research_market_bars` first for Alpaca rows before falling back to older historical cache or live Alpaca fetches.

### FRED Macro Regime Backfill

FRED macro snapshots are stored as `research_events` with `category = macro_regime`, `provider = fred`, and `subject_key = US_MACRO`. They are intended as market-weather context for research, tournaments, and regime filters. They should not be treated as direct buy/sell triggers.

Enable FRED:

```powershell
$env:RESEARCH_FRED_ENABLED="true"
$env:FRED_API_KEY="..."
```

CLI:

```powershell
npm.cmd run research:backfill-macro -- --start 2020-01-01 --end 2026-05-17 --source fred
```

API:

```bash
curl -X POST http://localhost:5000/api/research/data/backfill-macro \
  -H "Content-Type: application/json" \
  -d "{\"start\":\"2020-01-01\",\"end\":\"2026-05-17\",\"source\":\"fred\"}"
```

Fetched FRED series:

- `DFF` and `FEDFUNDS`: Fed funds/rate regime
- `DGS10`: 10-year yield
- `DGS2`: 2-year yield
- `T10Y2Y`: yield curve
- `CPIAUCSL`: CPI/inflation context
- `UNRATE`: unemployment context
- `VIXCLS`: volatility regime
- `WALCL`: Fed balance sheet/liquidity proxy

Derived macro fields:

- `yieldCurveSlope`
- `rateTrend`
- `inflationTrend`
- `unemploymentTrend`
- `volatilityRegime`
- `liquidityTrend`
- `overallMacroRegime`: `risk_on`, `neutral`, or `risk_off`

No-lookahead behavior:

- FRED observations are normalized into lagged `available_at` timestamps.
- Backtests should use the helper lookup for the latest macro snapshot available at or before the bar/trade timestamp.
- Monthly series use conservative availability lags, so a backtest does not use a new CPI/unemployment observation before it would plausibly be known.
- The macro snapshot is context for tournament slicing and filters, not a standalone entry signal.

### Macro-Aware Tournament Slicing

When a completed backtest or walk-forward run is converted into a tournament report, the runner now attaches the latest FRED macro snapshot available at or before each trade entry timestamp. If no snapshot was available, the trade is grouped under `unknown`.

Each strategy report includes `byMacroRegime` metrics for:

- `risk_on`
- `neutral`
- `risk_off`
- `unknown`

Each bucket includes trade count, total net P&L, win rate, profit factor, expectancy, and profit contribution percentage. The report also includes `allowedMacroRegimes`, which are the regimes where configured macro expectancy/profit-factor thresholds pass.

Optional macro-aware promotion gates:

- `rejectNegativeRiskOff`: reject if strategy total P&L is negative in `risk_off`
- `maxMacroProfitConcentrationPct`: reject if profits are too concentrated in one macro regime
- `minMacroRegimeExpectancy`: minimum expectancy for a regime to be considered allowed
- `minMacroRegimeProfitFactor`: minimum profit factor for a regime to be considered allowed
- `requireAllowedMacroRegime`: reject if no macro regime passes the configured macro thresholds

Environment equivalents:

```powershell
$env:STRATEGY_GATE_REJECT_NEGATIVE_RISK_OFF="true"
$env:STRATEGY_GATE_MAX_MACRO_PROFIT_CONCENTRATION_PCT="0.75"
$env:STRATEGY_GATE_MIN_MACRO_REGIME_EXPECTANCY="0"
$env:STRATEGY_GATE_MIN_MACRO_REGIME_PROFIT_FACTOR="1.05"
$env:STRATEGY_GATE_REQUIRE_ALLOWED_MACRO_REGIME="true"
```

The Backtest page Strategy Tournament panel shows the macro-regime breakdown for each ranked strategy. This is still research/paper validation only; it does not alter live order execution.

### Event-Aware Research Slicing

Event data is stored in `research_events` with source-aware keys and separate timestamps:

- `event_time`: when the catalyst occurs
- `available_at`: when the bot could reasonably know it

Tournament and sweep validation can use an event only when `available_at <= trade entry timestamp`. Scheduled future events such as upcoming earnings may be used as known risk context if the calendar row was already available; unavailable future rows are ignored.

Supported event ingestion:

- Manual macro calendar approximations for CPI/jobs and known FOMC dates
- Finnhub earnings calendar when `RESEARCH_FINNHUB_ENABLED=true` and `FINNHUB_API_KEY` is set
- FMP earnings calendar when `RESEARCH_FMP_ENABLED=true` and `FMP_API_KEY` is set

CLI:

```powershell
npm.cmd run research:backfill-events -- --start 2022-01-01 --end 2026-05-17 --symbols AAPL,MSFT --sources manual,finnhub
```

API:

```bash
curl -X POST http://localhost:5000/api/research/data/backfill-events \
  -H "Content-Type: application/json" \
  -d "{\"start\":\"2022-01-01\",\"end\":\"2026-05-17\",\"symbols\":\"AAPL,MSFT\",\"sources\":[\"manual\",\"finnhub\"]}"
```

Event lookup helpers:

- `getEventsAsOf(...)`
- `getNearestEarningsEventAsOf(...)`
- `getEventWindowFlagsAsOf(...)`

Tournament reports include `byEventContext` buckets:

- `earnings_window` and `non_earnings_window`
- `pre_earnings`, `post_earnings`, and `none`
- `macro_event_day` and `normal_day`
- `risk_low`, `risk_medium`, `risk_high`, and `risk_none`

Optional event-aware promotion gates:

- `minEarningsWindowExpectancy`: reject if earnings-window expectancy is below the threshold
- `maxMajorEventDayLoss`: reject if major macro-event-day P&L is worse than the configured loss
- `avoidEarningsWindow`: reject if the strategy traded inside earnings windows
- `allowedEventRiskLevels`: reject trades in disallowed event risk levels

Environment equivalents:

```powershell
$env:STRATEGY_GATE_MIN_EARNINGS_WINDOW_EXPECTANCY="0"
$env:STRATEGY_GATE_MAX_MAJOR_EVENT_DAY_LOSS="250"
$env:STRATEGY_GATE_AVOID_EARNINGS_WINDOW="false"
$env:STRATEGY_GATE_ALLOWED_EVENT_RISK_LEVELS="none,low,medium"
```

Event context is a risk and validation slice, not a direct trade trigger. Passing event slices improves paper-candidate quality, but it does not guarantee live profitability and does not enable live-money execution.

## Tournament Workflow

The tournament layer ranks strategy/config outputs from backtests and walk-forward reports. It calculates:

- total trades, win rate, profit factor, expectancy
- max drawdown and Sharpe-like score
- average hold time and exposure time
- slippage-adjusted P&L
- per-symbol, per-regime, and per-hour performance
- positive walk-forward folds
- paper-vs-backtest drift when paper validation data exists

Promotion statuses are:

`rejected`, `research_candidate`, `paper_candidate`, `paper_active`, `live_candidate`, `quarantined`.

Passing gates can only produce `paper_candidate`. It never promotes a strategy to live money.

Run a tournament from an existing completed backtest or walk-forward run:

```powershell
npm.cmd run research:tournament -- --run-id 52
```

In the app, open the Backtest page and use the Strategy Tournament panel to select a completed run, run the tournament, inspect ranked strategies, and see paper activation blocked until a strategy reaches `paper_candidate`.

The run is read from `backtest_runs.result_json`. If the source is a walk-forward run, the tournament uses `aggregateTestResult` as the ranked out-of-sample result and the fold list for promotion gates.

API endpoints:

- `POST /api/research/tournament` with `{ "runId": 52 }`
- `GET /api/research/tournament/history?limit=20`

The saved tournament report includes each strategy status and explicit pass/fail reasons.

## Strategy Config Sweeps

A strategy sweep is a bounded research job that expands a small parameter grid into variants, runs each variant through historical walk-forward validation, feeds the completed result into the existing tournament runner, and persists the decision for comparison.

Sweeps are research/paper only:

- They do not place orders.
- They do not start or restart the live trading engine.
- They do not weaken tournament, walk-forward, macro, or paper activation gates.
- A passing variant can become `paper_candidate`; it is still not live-money approval.

CLI:

```powershell
npm.cmd run research:sweep -- --strategy momentum --symbols AAPL,MSFT --start 2022-01-01 --end 2026-05-17
```

Custom grid:

```powershell
npm.cmd run research:sweep -- --strategy momentum --symbols AAPL,MSFT --start 2022-01-01 --end 2026-05-17 --max-variants 12 --grid "{\"minSignalStrength\":[0.45,0.55],\"takeProfitPct\":[0.03,0.05],\"stopLossPct\":[0.02]}"
```

API:

```bash
curl -X POST http://localhost:5000/api/research/sweeps \
  -H "Content-Type: application/json" \
  -d "{\"strategy\":\"momentum\",\"symbols\":\"AAPL,MSFT\",\"start\":\"2022-01-01\",\"end\":\"2026-05-17\",\"maxVariants\":12,\"grid\":{\"minSignalStrength\":[0.45,0.55],\"takeProfitPct\":[0.03,0.05],\"stopLossPct\":[0.02]}}"
```

The API starts a background sweep job and returns immediately once the sweep run has been persisted:

```json
{
  "ok": true,
  "sweepRunId": 14,
  "jobId": "sweep-3",
  "status": "queued"
}
```

Polling and history:

- `GET /api/research/sweeps/history?limit=20`
- `GET /api/research/sweeps/:id`

`GET /api/research/sweeps/:id` returns the persisted sweep, variants completed so far, `topVariants`, and a `job` object with:

- `status`: `queued`, `running`, `cancel_requested`, `canceled`, `completed`, or `failed`
- `completedVariants` / `totalVariants`
- `currentVariantIndex`
- `currentPhase`
- `failureReason`

Cancellation:

```bash
curl -X POST http://localhost:5000/api/research/sweeps/14/cancel
```

Cancellation is cooperative. The runner stops between variants or safe checkpoints, marks the sweep `canceled`, and keeps completed variant evidence.

The CLI still runs synchronously and prints the final summary when the sweep finishes. Use the API/UI path for long sweeps that need progress polling or cancellation.

### Sweep Recovery After Restart

Async API sweep jobs are in-memory while the server is alive, but sweep runs and variants are persisted. On server startup the recovery worker inspects persisted sweeps with:

- `queued`
- `running`
- `cancel_requested`

Default recovery is conservative:

- stale `running` sweeps are marked `failed`
- `cancel_requested` sweeps are marked `canceled`
- stale `queued` sweeps are closed as `failed` unless a future safe resume snapshot is available
- completed variant rows are preserved as historical evidence
- incomplete variants are marked failed/canceled and cannot promote
- no trading engine, broker, or order path is called

Environment:

```env
RESEARCH_SWEEP_RECOVERY_ENABLED=true
RESEARCH_SWEEP_RECOVERY_MODE=fail_stale
RESEARCH_SWEEP_STALE_AFTER_MINUTES=30
```

Modes:

- `fail_stale`: default; close stale/interrupted work into truthful terminal states.
- `resume_queued`: parsed for future resume support; currently fails closed when a complete gate snapshot is not persisted.
- `resume_running`: parsed for future checkpoint resume support; currently fails closed when exact variant checkpoint resume is unavailable.

Manual recovery:

```powershell
npm.cmd run research:recover-sweeps
```

Optional flags:

```powershell
npm.cmd run research:recover-sweeps -- --mode fail_stale --stale-after-minutes 15 --limit 500
```

Supported first-slice grid keys:

- `mlThreshold`
- `minSignalStrength`
- `stopLossPct`
- `takeProfitPct`
- `useAtrExits`
- `atrStopMultiplier`
- `atrTpMultiplier`

Sweep guardrails:

- max variants cap, hard capped at `50`
- invalid or unsupported parameter keys are rejected
- sequential validation by default
- duplicate concurrent sweeps with the same user/config are refused
- cancellation preserves partial research evidence
- walk-forward evidence feeds tournament decisions
- rank includes a small complexity penalty so simpler configs win ties
- failed or incomplete validation cannot promote
- existing macro-aware tournament gates remain active

The Backtest page includes a compact Strategy Sweep panel for creating a sweep, polling progress, canceling active jobs, viewing recent sweeps, comparing top variants, failure reasons, and paper/research/rejected decisions.

Passing a sweep is not a profitability guarantee. It means a parameterized variant survived the current historical, walk-forward, tournament, and macro gates well enough to be considered for paper validation.

## Promotion Gates

Default research-to-paper gates:

- minimum trades: `30`
- minimum win rate: `0.48`
- minimum profit factor: `1.15`
- minimum expectancy: `0.01`
- maximum drawdown: `0.12`
- minimum positive fold ratio: `0.60`
- minimum positive folds: `2`
- maximum paper drift: `0.35`

Gate output is explicit:

- `Do not promote because ...`
- `Eligible for paper candidate because ...`

Macro gate failures are also explicit, for example:

- `risk_off macro regime P&L -120 < 0`
- `macro profit concentration 0.82 > 0.75`
- `no macro regime passed configured expectancy/profit-factor gates`

## Walk-Forward Validation

Walk-forward remains the core promotion mechanism. Existing runs use configurable train/test/step windows and aggregate only out-of-sample test trades.

Typical flow:

1. Run or queue a walk-forward validation from the existing backtest UI/API.
2. Feed the resulting `WalkForwardReport` plus the aggregate backtest result into the tournament report.
3. Review fold-level positives, trade count, profit factor, drawdown, and failure reasons.
4. Promote only to `paper_candidate` when all gates pass.

## Paper Trading Validation

Paper validates execution quality, not strategy discovery. The paper validation report compares:

- expected replay entry vs actual fill
- slippage
- rejected orders
- missed signals
- reconciliation divergence
- live data gaps
- paper-vs-research performance drift

Any execution blocker produces `Do not promote because ...`.

### Paper Outcome Feedback and Drift Monitoring

Activated paper candidates are continuously evaluated against the historical evidence that allowed them into paper. The validation run attributes closed paper trades back to:

- paper strategy activation
- source tournament run and backtest/walk-forward run
- sweep variant when the tournament came from a sweep
- strategy config snapshot and promotion gate snapshot
- latest macro regime available as of trade entry
- event context available as of trade entry

All macro and event attachment uses no-lookahead lookups. A paper trade entered before an event row's `available_at` timestamp is not allowed to use that row.

API:

```bash
curl -X POST http://localhost:5000/api/research/paper-validation/run \
  -H "Content-Type: application/json" \
  -d "{}"

curl "http://localhost:5000/api/research/paper-validation/history?limit=20"
curl "http://localhost:5000/api/research/paper-validation/active"
```

Optional targeted run:

```bash
curl -X POST http://localhost:5000/api/research/paper-validation/run \
  -H "Content-Type: application/json" \
  -d "{\"activationId\":7,\"gates\":{\"minPaperTrades\":5}}"
```

Drift report metrics:

- paper trade count, win rate, profit factor, expectancy, total P&L
- realized drawdown
- paper-vs-research expectancy drift
- drift by macro regime
- drift by event context
- failure reasons and paper status

Paper validation gates:

- `PAPER_VALIDATION_MIN_TRADES=10`
- `PAPER_VALIDATION_MAX_EXPECTANCY_DRIFT_PCT=0.5`
- `PAPER_VALIDATION_MAX_DRAWDOWN_PCT=0.08`
- `PAPER_VALIDATION_MIN_PROFIT_FACTOR=1.05`
- `PAPER_VALIDATION_REJECT_WORSE_RISK_OFF=true`
- `PAPER_VALIDATION_REJECT_WORSE_MAJOR_EVENT_DAY=true`
- `PAPER_VALIDATION_QUARANTINE_OVERRIDE=false`

Statuses:

- `pending`: not enough paper trades yet
- `passed`: paper behavior remains within drift gates
- `failed`: drift gates broke; activation is marked `failed_validation`
- `quarantined`: operator/config override; activation is marked `failed_validation`

A failed or quarantined paper validation demotes the paper activation before any live-money consideration. This does not submit orders, does not change broker mode, and does not enable live trading.

### Paper-Calibrated Execution Costs

Execution cost profiles make research stricter by feeding observed paper fill costs back into backtests, tournaments, and sweeps.

Paper order telemetry is the preferred source. It stores paper order lifecycle data:

- signal, submit, accepted, fill, canceled, and rejected timestamps when available
- symbol, side, requested quantity, filled quantity, requested/reference price, average fill price
- order type, time in force, broker status, rejection/cancel reason
- related trade ID, strategy/config/activation IDs when known
- no-lookahead macro regime and event context at signal/submission time
- raw broker payload JSON for auditability

Rebuild telemetry from existing broker order history:

```powershell
npm.cmd run research:order-telemetry -- --limit 100
```

Telemetry API:

```bash
curl -X POST http://localhost:5000/api/research/order-telemetry/rebuild \
  -H "Content-Type: application/json" \
  -d "{\"limit\":100}"

curl http://localhost:5000/api/research/order-telemetry/latest
```

Rebuild profiles:

```powershell
npm.cmd run research:execution-costs
```

API:

```bash
curl -X POST http://localhost:5000/api/research/execution-costs/rebuild
curl http://localhost:5000/api/research/execution-costs/latest
```

Profiles are stored in `execution_cost_profiles` with source, scope, sample size, average/p50/p90/p95 slippage bps, estimated spread bps, reject/missed rates, generation time, and payload JSON. Payloads include grouping by side, macro regime, event context, and time bucket when those no-lookahead lookups are available.

Source priority:

1. broker/order telemetry, when enough fill-price samples exist
2. closed paper trade inference
3. static configured slippage fallback

Environment:

- `RESEARCH_EXECUTION_COST_MODEL=static|paper_calibrated`
- `RESEARCH_DEFAULT_SLIPPAGE_BPS=10`
- `RESEARCH_MAX_ALLOWED_SLIPPAGE_BPS=75`
- `RESEARCH_REQUIRE_MIN_COST_SAMPLES=20`
- `STRATEGY_GATE_MAX_CALIBRATED_SLIPPAGE_BPS=75`
- `STRATEGY_GATE_REJECT_STATIC_COST_FALLBACK=false`
- `STRATEGY_GATE_REQUIRE_POSITIVE_EXPECTANCY_AFTER_COSTS=true`

If `paper_calibrated` mode lacks enough paper samples, research falls back to static costs and records the fallback reason. Tournament reports record which cost model was used, and cost gates can reject variants that only survive under unrealistically low fills. This remains research/paper-only and does not place orders or enable live-money trading.

### Paper Portfolio Allocation Research

Paper portfolio allocation evaluates approved paper candidates as a basket instead of treating each strategy as an isolated winner. It is a research report only; it does not submit orders, change broker mode, or allocate real capital.

CLI:

```powershell
npm.cmd run research:portfolio-allocation -- --mode expectancy_weighted
```

API:

```bash
curl -X POST http://localhost:5000/api/research/portfolio-allocation/run \
  -H "Content-Type: application/json" \
  -d "{\"mode\":\"expectancy_weighted\"}"

curl http://localhost:5000/api/research/portfolio-allocation/latest
```

Modes:

- `equal_weight`
- `expectancy_weighted`
- `inverse_drawdown_weighted`
- `capped_kelly`

Reports include:

- active paper activation IDs and source tournament/backtest references
- proposed strategy weights
- expected and paper expectancy
- realized paper return
- execution-cost-adjusted expectancy
- combined drawdown estimate
- symbol, sector, macro-regime, and event-context exposure
- strategy correlation from attributed paper trade P&L when enough samples exist
- latest paper execution cost profile metadata
- failure reasons when caps are breached

Research caps:

- max weight per strategy
- max symbol exposure
- max total drawdown
- max correlated allocation
- max macro concentration
- max event concentration

Failed, quarantined, paused, stopped, and incomplete candidates are excluded. A passing allocation report is still paper-only evidence; it does not imply live readiness or guarantee future profitability.

### Live-Readiness Governance

Live-readiness governance creates an auditable research-only checklist for paper-approved candidates and portfolios. It does not enable live trading, does not place orders, and does not create a "go live" action.

CLI:

```powershell
npm.cmd run research:live-readiness
```

API:

```bash
curl -X POST http://localhost:5000/api/research/live-readiness/run \
  -H "Content-Type: application/json" \
  -d "{}"

curl http://localhost:5000/api/research/live-readiness/latest
```

Readiness statuses:

- `not_ready`: required evidence is missing.
- `needs_more_paper_data`: evidence is structurally present, but paper sample size is below the configured threshold.
- `ready_for_review`: all required research and paper evidence is present and passing; this means human review, not automatic live trading.
- `blocked`: at least one required gate failed or the candidate is quarantined/failed.

Required evidence:

- paper activation
- passing tournament report
- macro and event gates embedded in the tournament decision
- sweep run/variant when the candidate came from a sweep
- passing paper validation report
- minimum paper trade count
- execution cost profile
- broker/order telemetry sample
- passing portfolio allocation report
- no active quarantine or failed validation status

Evidence bundles include IDs for paper activations, tournament runs, sweep runs/variants, paper validation reports, execution cost profile, telemetry sample size, and portfolio allocation report.

Environment:

- `LIVE_READINESS_MIN_PAPER_TRADES=20`
- `LIVE_READINESS_MIN_EXECUTION_COST_SAMPLES=20`
- `LIVE_READINESS_MIN_TELEMETRY_SAMPLES=20`
- `LIVE_READINESS_REQUIRE_TELEMETRY=true`
- `LIVE_READINESS_REQUIRE_PORTFOLIO_APPROVAL=true`

If telemetry is not required, low telemetry sample size becomes a warning instead of a blocker. Readiness never changes broker mode and never overrides paper-only gates.

### Daily Research Operations

The daily research operations runner refreshes the evidence chain and writes a concise digest. It is safe research plumbing only: it does not place orders, does not alter broker mode, and does not start or restart live trading processes.

CLI:

```powershell
npm.cmd run research:daily-report
```

Optional CLI flags:

```powershell
npm.cmd run research:daily-report -- --skip-order-telemetry
npm.cmd run research:daily-report -- --order-fetch-limit 100
npm.cmd run research:daily-report -- --signal-outcome-backfill-limit 500
```

API:

```bash
curl -X POST http://localhost:5000/api/research/daily-report/run \
  -H "Content-Type: application/json" \
  -d "{}"

curl http://localhost:5000/api/research/daily-report/latest
```

Step sequence:

1. recover stale/interrupted sweeps
2. run research data quality checks
3. label actionable blocked/candidate/executed signal outcomes and summarize shadow signals
4. rebuild paper order telemetry from existing broker order history when available
5. rebuild paper execution cost profiles
6. run paper outcome validation
7. run paper portfolio allocation
8. run live-readiness governance

Paper-dependent steps are skipped when no `paper_active` candidates exist. Step failures are isolated and recorded in the digest so later safe steps can still run.

The daily digest includes:

- step run/skipped/failed state
- active paper candidates
- failed or quarantined candidates
- latest paper drift status
- signal-shadow hit rate, clear sample count, block reasons, and missed opportunities
- execution cost source and sample size
- telemetry fill/reject/partial rates
- portfolio allocation status
- live-readiness status
- blockers, missing evidence, and candidates needing more paper data

Research health values:

- `healthy`: latest governance evidence is ready for human review.
- `needs_attention`: evidence exists but needs more paper data or a refresh step failed.
- `blocked`: a readiness or portfolio gate is blocking.
- `idle`: no paper candidates are active.

### Research Data Quality

Research data quality checks whether cached research evidence is fresh, complete, and internally sane before daily reports or readiness reports trust it.

CLI:

```powershell
npm.cmd run research:data-quality -- --symbols AAPL,MSFT,NVDA,SPY --timeframe 5Min --source alpaca
```

API:

```bash
curl -X POST http://localhost:5000/api/research/data-quality/run \
  -H "Content-Type: application/json" \
  -d "{\"symbols\":\"AAPL,MSFT,NVDA,SPY\",\"timeframe\":\"5Min\",\"source\":\"alpaca\"}"

curl http://localhost:5000/api/research/data-quality/latest
```

Checks include:

- missing OHLCV bars
- duplicate bar timestamps
- stale latest bar timestamp
- zero, negative, or non-finite OHLCV values
- impossible OHLC relationships
- extreme price jumps
- missing or stale macro snapshots
- missing event-calendar coverage
- stale execution cost profiles
- stale order telemetry
- insufficient symbol coverage for the configured universe

Statuses:

- `pass`: no blocking or warning data quality issues were found.
- `warn`: research can continue, but freshness or coverage concerns should be reviewed.
- `fail`: research evidence should not be trusted until the data issue is fixed.

Live-readiness governance blocks `ready_for_review` when the latest data quality report is `fail`. Daily research reports run data quality before refreshing paper validation, portfolio allocation, and readiness, and include stale sources, blocking reasons, and warnings in the daily digest.

### Evidence Export and Audit Bundle

Evidence export packages the latest research artifacts into reviewable JSON and Markdown. It is read-only and does not refresh evidence, place orders, or enable live trading.

CLI:

```powershell
npm.cmd run research:evidence-export
```

Output files are written under:

```text
research-exports/
```

API:

```bash
curl "http://localhost:5000/api/research/evidence-export/latest?format=json"
curl "http://localhost:5000/api/research/evidence-export/latest?format=markdown"
```

The bundle includes:

- data quality report
- daily research report
- live-readiness governance report
- latest tournament report
- sweep run and variants when available
- paper validation reports
- execution cost profile
- order telemetry summary
- portfolio allocation report

The Markdown summary includes generated time, readiness status, blockers, missing evidence, candidate IDs, key metrics, macro/event/cost/telemetry summaries, and an explicit safety statement that the bundle does not enable live trading.

Use the bundle as an audit artifact for human review and comparison over time. Missing evidence is represented explicitly instead of being silently omitted.

## Evidence Diff And Candidate Leaderboard

Evidence diffing compares the latest persisted research evidence against the previous persisted snapshot. It answers whether the research state is improving, stable, degrading, blocked, or simply waiting for more paper data.

Run:

```powershell
npm.cmd run research:evidence-diff
```

API:

```bash
curl "http://localhost:5000/api/research/evidence-diff/latest"
curl "http://localhost:5000/api/research/candidate-leaderboard"
```

The diff compares:

- live-readiness status
- blockers added and removed
- missing evidence added and removed
- paper validation status, trade count, and drift
- execution cost source/sample size and p95 slippage changes
- telemetry sample, fill, reject, and partial-fill changes
- data quality status
- portfolio allocation decision
- per-candidate status changes

The candidate leaderboard ranks paper candidates using conservative evidence:

- readiness and paper validation status
- paper trade count
- execution-cost-adjusted expectancy when available
- drawdown and drift penalties
- telemetry quality
- data quality status
- portfolio allocation inclusion
- active blockers

Trend statuses:

- `improving` means evidence quality or candidate status improved versus the prior snapshot.
- `stable` means no material evidence change was detected.
- `degrading` means status, drift, or blockers worsened.
- `blocked` means the current evidence contains blocking reasons or failed data quality.
- `needs_more_data` means the candidate is still mainly limited by paper sample size or missing evidence.

The Backtest/Research UI shows a compact leaderboard and latest-vs-previous evidence changes. There is no live-action button; this is for human review and audit only.

## Research Cleanup And Retention

Research cleanup prunes stale research artifacts while preserving active paper-candidate evidence. It is dry-run by default.

Run:

```powershell
npm.cmd run research:cleanup -- --dry-run
npm.cmd run research:cleanup -- --apply
```

API:

```bash
curl -X POST "http://localhost:5000/api/research/cleanup/run" \
  -H "Content-Type: application/json" \
  -d "{\"dryRun\":true}"

curl -X POST "http://localhost:5000/api/research/cleanup/run" \
  -H "Content-Type: application/json" \
  -d "{\"apply\":true,\"confirmationText\":\"APPLY CLEANUP\",\"archive\":true}"
```

Default retention:

- daily reports: 120 days
- data quality reports: 120 days
- live-readiness reports: 180 days
- paper validation reports: 180 days
- execution cost profiles: 180 days
- order telemetry rows: 90 days
- sweep runs and variants: 180 days
- tournament runs: 180 days
- evidence export files: 180 days
- minimum retained per artifact type: 10

Environment knobs:

```bash
RESEARCH_RETENTION_DAILY_REPORTS_DAYS=120
RESEARCH_RETENTION_DATA_QUALITY_DAYS=120
RESEARCH_RETENTION_LIVE_READINESS_DAYS=180
RESEARCH_RETENTION_PAPER_VALIDATION_DAYS=180
RESEARCH_RETENTION_EXECUTION_COST_DAYS=180
RESEARCH_RETENTION_ORDER_TELEMETRY_DAYS=90
RESEARCH_RETENTION_SWEEP_RUNS_DAYS=180
RESEARCH_RETENTION_TOURNAMENT_RUNS_DAYS=180
RESEARCH_RETENTION_EXPORT_FILES_DAYS=180
RESEARCH_RETENTION_KEEP_MINIMUM=10
RESEARCH_CLEANUP_ARCHIVE_BEFORE_DELETE=true
RESEARCH_ARCHIVE_DIR=research-archive
RESEARCH_EXPORT_DIR=research-exports
```

Archive behavior:

- Apply mode writes a timestamped JSON archive under `research-archive/` when `archive` is enabled.
- Old export files are copied into a timestamped archive subfolder before deletion.
- Dry-run never writes archives, deletes rows, or removes files.

Preservation behavior:

- Active and paused paper activations are not deleted.
- Paper validation reports linked to active/paused activations are preserved.
- Source tournament runs and sweep evidence referenced by active/paused candidates are preserved.
- Queued/running/cancel-requested sweeps are not deleted.

The Backtest/Research UI includes a compact maintenance panel with dry-run, eligible counts, archive status, and an apply button that requires the exact confirmation text `APPLY CLEANUP`.

## Paper Strategy Activation Layer

The paper strategy activation layer provides a paper-only activation mechanism for tournament-approved strategies:

- Tracks source tournament run ID and strategy name
- Maintains activation status: `paper_active`, `paused`, `stopped`, `failed_validation`
- Stores activation timestamp and configuration snapshots
- Maintains promotion gate snapshots for auditability
- Provides pause/stop functionality via API endpoints
- Requires the account to be configured for Alpaca paper mode
- Reuses an existing active row for the same source tournament and strategy instead of creating duplicates
- Acts as an execution allowlist inside the trading engine

### API Endpoints

- `POST /api/research/paper-activations` - Activate a strategy for paper trading
- `GET /api/research/paper-activations` - List active paper strategy activations
- `POST /api/research/paper-activations/:id/pause` - Pause a paper activation
- `POST /api/research/paper-activations/:id/stop` - Stop a paper activation

Example activation request:

```bash
curl -X POST http://localhost:5000/api/research/paper-activations \
  -H "Content-Type: application/json" \
  -d "{\"tournamentRunId\":52,\"strategy\":\"momentum\",\"notes\":\"operator review passed\"}"
```

Example list request:

```bash
curl "http://localhost:5000/api/research/paper-activations?status=paper_active&limit=20"
```

Example pause/stop requests:

```bash
curl -X POST http://localhost:5000/api/research/paper-activations/7/pause
curl -X POST http://localhost:5000/api/research/paper-activations/7/stop
```

### Activation Requirements

1. Strategy must be `paper_candidate` in the source tournament report
2. Source tournament run must be completed and have a parseable saved report
3. `rejected`, `research_candidate`, and `quarantined` strategies are blocked with explicit error messages
4. All source gate/failure data is stored in `promotion_gate_snapshot_json`
5. Activation config snapshots include `paperOnly: true`
6. Paper execution is never enabled for real-money trading

The Backtest page Strategy Tournament panel shows current activations and exposes pause/stop controls.

### Paper Execution Gate

The trading engine loads active `paper_strategy_activations` each tick and treats them as a paper-only allowlist:

- A generated strategy signal can become executable only when its strategy has `status = paper_active`.
- Missing active strategies fail closed with `EXECUTION BLOCKED: Strategy ... is not paper-active from a passed tournament`.
- Paused, stopped, rejected, research-only, and quarantined strategies are not eligible.
- If the engine user is not configured for Alpaca paper mode, all new entries fail closed.
- `executeTrade` repeats the same check as a final safety backstop, including for strategy paths that bypass normal candidate ranking.
- Existing open trades and close/flatten/reconciliation logic are not blocked by this gate.

## Signal Shadow Learning

The bot records generated signals even when execution is blocked. Those records can be labeled later against forward market data so research can answer: "Would the blocked signal have worked?"

Useful commands:

```powershell
npm.cmd run research:signal-shadow -- --limit 2500
npm.cmd run research:signal-shadow -- --backfill-limit 500 --statuses execution_blocked,candidate,executed
```

Useful endpoints:

```bash
GET  /api/research/signal-shadow/latest?limit=2500
POST /api/research/signal-shadow/run
```

Example run body:

```json
{
  "backfillLimit": 500,
  "limit": 2500,
  "actionableOnly": true,
  "statuses": ["execution_blocked", "candidate", "executed"],
  "strategies": ["momentum", "mean_reversion", "rayner_rsi_pullback"]
}
```

The shadow report is read-only. It may fetch historical bars to label old signals, but it does not place orders, activate strategies, weaken paper gates, or change live execution. It summarizes clear hit rate without letting neutral labels dominate, groups results by status/strategy/block reason, and lists missed opportunities where a blocked directional signal later resolved as favorable.

### Shadow Label Scheduler

The app can run a small research-only scheduler that labels actionable blocked/candidate/executed signals in the background. It is designed to collect learning evidence while the bot stays conservative.

Env controls:

```powershell
RESEARCH_SIGNAL_SHADOW_SCHEDULER_ENABLED=true
RESEARCH_SIGNAL_SHADOW_INTERVAL_MINUTES=30
RESEARCH_SIGNAL_SHADOW_BATCH_LIMIT=250
RESEARCH_SIGNAL_SHADOW_MIN_AGE_MINUTES=90
RESEARCH_SIGNAL_SHADOW_STALE_AFTER_MINUTES=240
RESEARCH_SIGNAL_SHADOW_STATUSES=execution_blocked,candidate,executed,filtered
RESEARCH_SIGNAL_SHADOW_STRATEGIES=
```

`filtered` is included so disabled-but-generated signals, including options signals blocked by `OPTIONS_MASTER_ENABLE`, are still labeled as shadow outcomes. This keeps options execution disabled while preserving the data needed to learn whether those setups would have worked.

Options signals remain execution-disabled unless the options master lock is explicitly changed. For research labels, the shadow learner treats disabled options rows as actionable when their raw direction or reason implies an options bias: calls/sell-puts are evaluated as bullish underlying moves, and puts/sell-calls are evaluated as bearish underlying moves.

API:

```bash
curl http://localhost:5000/api/research/signal-shadow/scheduler
curl -X POST http://localhost:5000/api/research/signal-shadow/scheduler/run
```

The scheduler never places orders and never changes paper/live gates. It skips overlapping runs, reports latest label freshness, and exposes pending eligible sample counts in the Research UI and daily report.

### Signal Gate Suggestions

Gate suggestions turn shadow outcomes into research-only experiment ideas. They group blocked/candidate signals by strategy and normalized block reason, then recommend one of:

- `create_research_sweep`: blocked clear signals look favorable enough to test a parameter sweep
- `test_gate_relaxation`: evidence is promising but no preset sweep is available
- `keep_gate`: the gate appears protective
- `collect_more_data`: sample size or edge is inconclusive

API:

```bash
curl http://localhost:5000/api/research/signal-gate-recommendations/latest
curl "http://localhost:5000/api/research/signal-gate-recommendations/latest?limit=5000&minClearSamples=5"
```

The Research UI can copy a suggested sweep into the Strategy Sweep form. It does not auto-run the sweep, does not activate paper trading, and does not change live gates. Any suggested variant still has to pass historical validation, tournament gates, paper activation, and paper drift monitoring.

## Tests

Run:

```powershell
npm.cmd test
npm.cmd run check
```

Current focused coverage includes:

- provider disabling/fallback and historical bar upsert dedupe
- Alpaca research bar backfill validation, source metadata persistence, partial failure reporting, and CLI parsing
- FRED macro provider disabled/missing-key behavior, series normalization, date alignment, derived regime classification, no-lookahead lookup, upsert/dedupe, and CLI parsing
- event provider disabled/missing-key behavior, earnings upsert/dedupe, manual macro-calendar partial success, no-lookahead event lookup, and CLI parsing
- stale data and event availability rules
- no-lookahead checks for news, earnings/calendar, macro snapshots, and model label windows
- walk-forward split boundary validation
- tournament ranking, minimum sample enforcement, promotion gates, quarantine, and per-regime metrics
- macro-aware tournament slicing, no-lookahead macro attachment, and macro gate failures
- event-aware tournament slicing, no-lookahead event attachment, and event gate failures
- strategy sweep grid expansion, max variant caps, invalid parameter rejection, persistence, tournament integration, failed validation rejection, macro gate preservation, and CLI parsing
- paper activation rejection for non-candidates, duplicate protection, malformed report rejection, pause/stop transitions, and listing behavior
- paper execution gate allowlist behavior, fail-closed no-active-strategy behavior, and paper-mode-only blocking
- paper-vs-research drift reporting
- paper outcome attribution to activation/sweep/tournament, no-lookahead macro/event attachment, pending insufficient samples, drift failures, quarantine override, and macro/event-specific paper failures
- paper portfolio allocation modes, caps, demotion exclusion, calibrated cost inclusion, and correlation/drawdown blocking
- live-readiness governance statuses, missing evidence, paper sample gating, failed validation blocking, telemetry warning/blocking, and evidence bundles
- daily research operations step ordering, skipped prerequisites, failure isolation, digest summaries, and research-only wording
- research data quality missing/stale/invalid bar detection, macro/event freshness warnings, readiness blocking, and daily digest inclusion
- evidence export JSON/Markdown bundles with evidence IDs, missing evidence, safety statements, and parseable audit output
- evidence diff readiness improvement/degradation, blocker add/remove detection, candidate leaderboard ranking, insufficient-data status, blocked candidate ordering, and research-only safety behavior
- research cleanup dry-run safety, apply deletion of eligible stale artifacts, archive writing, recent artifact preservation, active-candidate evidence preservation, and no live/order path calls
- signal shadow reporting for blocked/filtered signals, missed-opportunity ranking, clear-label hit rates, directional bearish/options returns, and status/strategy filters
- max open trades, duplicate prevention, symbol cooldown, sector cap, correlation block/reduction
- crypto long-only and options-disabled defaults
- buying power, expected value, market closed, and late-day cutoff blocks
- logistic models staying shadow/sizer unless explicit validation and approval are present
