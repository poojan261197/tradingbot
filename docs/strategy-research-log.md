# Strategy Research Log

Generated: 2026-06-22

This is the running research ledger. It records what was tested, why it was tested, and what data is still missing. Entries here are not activation approvals.

## Current Safety Baseline

- Disabled from new paper entries: `sentiment`, `momentum`, `options`, `mean_reversion`.
- Options execution suspended until an options-native strategy passes the full validation chain.
- ML is `logging_only`.
- No new candidate strategy has passed validation.
- No candidate may leave research unless `server/research/prelive-checklist.ts` passes every item.

## Critical Rules

1. No walk-forward validation, no live or paper activation.
2. Regime filter gates every future candidate signal.
3. Options remain suspended until an options-native strategy is validated.
4. Backtest-only results are not evidence.
5. Fewer than 30 trades per walk-forward fold means the fold is not statistically useful.
6. Every failed experiment stays documented here.

## Candidate Queue

| Candidate | Status | Reason |
| --- | --- | --- |
| Relative Strength Rotation | walk-forward failed | Expanded-universe backtest `#83` passed, but walk-forward `#84` had only 6/13 profitable folds and 0-15 trades per fold. Tournament and paper are blocked. |
| Opening Range Breakout | blocked on earnings events | Dedicated no-lookahead runner is implemented. `30Min`, `5Min`, and prior-day VIX coverage are complete for the ten-symbol ORB study universe; earnings-day exclusions remain unavailable. |
| Earnings Drift / PEAD | blocked on data | Needs EPS/revenue actuals vs estimates and guidance classification. |
| VIX Mean Reversion | basic backtest failed | Fixed-rule SPY-only backtest `#85` produced only 3 trades. Its positive P&L is not statistically meaningful and it does not meet the 100-trade evidence gate. |
| 50/200 Trend Pullback | walk-forward failed | Basic run `#86` passed, but walk-forward `#87` had only 2/8 profitable folds and 0-8 trades per fold. |
| QQE MOD + SSL Hybrid | basic backtest failed | Literal daily confluence test `#88` made 258 trades, lost $5,839.32, and had PF 0.9131. |
| Statistical Pairs Trading | blocked on market-neutral data/accounting | Daily coverage for MSFT/GOOGL, JPM/BAC, XOM/CVX, and COST/WMT is refreshed through 2026-06-12, but price-adjustment provenance, borrow/shortability data, and atomic paired-leg accounting are absent. |
| Daily ETF Mean-Reversion Set | blocked on data integrity | IBS, RSI(2), cumulative RSI(2), Connors 3-day low, and month-turn rules are implemented and screened. A 349-day daily-bar gap and absent adjustment provenance make the results diagnostics only; no candidate passed the basic gate on a contiguous window. |
| IBS ETF Mean Reversion | rejected | After daily-data repair and strict walk-forward, runs `#93` and `#94` passed. Tournament `#2` added controls and failed the matched-random PF gate; no paper activation was created. |
| IBS 0.10 ETF Mean Reversion | paper review queue | Tightened entry run `#95`, walk-forward `#96`, and controlled tournament `#3` passed. No paper activation yet; implementation must be reviewed as a distinct configuration. |
| Trend Pullback + IBS Exit | tournament pending | Established 12-stock universe passed basic and strict walk-forward; matched-random control for the hybrid exit stack is not implemented yet. |

## Data Source Work

Created scaffolds:

- `server/data/earnings-calendar.ts`
- `server/data/vix-feed.ts`
- `server/research/pairs-correlation.ts`
- `server/research/regime-detector.ts`
- `server/research/strategy-sizing-framework.ts`

Created research-only strategy specs:

- `server/strategies/relative-strength-rotation.ts`
- `server/strategies/opening-range-breakout.ts`
- `server/strategies/earnings-drift.ts`
- `server/strategies/vix-mean-reversion.ts`
- `server/strategies/pairs-trading.ts`

Backfill CLI now supports:

```powershell
npm.cmd run research:backfill-bars -- --interval=30min --lookback=365
```

When `--symbols` is omitted, it uses a default liquid research universe.

## Experiment Log

### 2026-06-22 - Relative Strength Rotation basic backtest #82

- Daily bars were verified for AAPL, MSFT, NVDA, GOOGL, META, AMZN, TSLA, JPM, V, UNH, and SPY from 2022-09-01 through 2024-06-28.
- The dedicated runner makes decisions from bars strictly before the entry day and enters at the following daily open.
- Configuration: 20-day return/volatility rank, top decile, 50-day trend filter, SPY above 50-day MA, positive five-day relative return versus SPY, 8% anti-chase cap, 4% stop, 8% target, 15-day maximum hold, five open positions maximum.
- Result: 93 trades, 46.24% win rate, PF 1.2538, +$7,905.09 net P&L, 8.25% maximum drawdown, 0.9151 Sharpe ratio.
- Decision: failed the basic backtest gate because the strategy did not reach the required 100 trades. No walk-forward, tournament, or paper activation was run.

### 2026-06-22 - Relative Strength Rotation expanded-universe backtest #83 and walk-forward #84

- Backfilled the full 50-symbol research list from 2022-09-01 through 2024-06-28; the RSR stock-only universe contains 37 symbols after index/sector ETF exclusions.
- Backtest #83 used the same RSR rules as #82, without parameter changes. Result: 160 trades, 48.13% win rate, +$23,092.81 net P&L, PF 1.4134, 8.04% maximum drawdown, Sharpe 1.8932. The basic gate passed.
- Walk-forward #84 used 182-day training, 30-day testing, and 30-day steps. Aggregate OOS result: 111 trades, 49.55% win rate, +$14,615.16 net P&L, PF 1.4569, 9.77% maximum drawdown.
- Walk-forward failed its hard gates: 6/13 profitable folds (46.2%, required >50%) and 0-15 test trades per fold (required >=30 each). Tournament and paper activation were not run.

### 2026-06-22 - Opening Range Breakout data population and runner

- Backfilled `$VIX` from Yahoo and SVXY/UVXY from Alpaca for 2024-01-01 through 2026-06-13. Stored coverage: 639 `$VIX` daily rows, 2024-01-02 through 2026-06-12.
- Backfilled `30Min` Alpaca bars for the 50-symbol research universe. Stored coverage: 300,414 rows, 2024-01-02 through 2026-06-12. This is sufficient 30-minute history for an eventual multi-fold study.
- Backfilled `5Min` bars for SPY, QQQ, AAPL, MSFT, NVDA, AMZN, META, GOOGL, TSLA, and JPM in three bounded batches. These ten symbols now have continuous endpoint coverage from 2024-01-02 through 2026-06-12; the database contains 695,059 `5Min` rows across 50 symbols.
- Implemented `server/backtest/opening-range-breakout.ts`. It forms the 09:30-10:00 America/New_York range from a completed 30-minute bar, requires 150% of a trailing 20-bar volume average, excludes ranges wider than 2%, applies prior-day VIX sizing/skip rules, uses 5-minute bars for stop/target handling and the 15:45 ET hard-flat exit, and never holds overnight.
- The runner refuses a date range with incomplete 30-minute or five-minute endpoint coverage. The pipeline also blocks ORB until `30Min`, `5Min`, `$VIX`, and earnings-event coverage all exist.
- Attempted the Alpha Vantage earnings backfill for 2024-01-01 through 2026-06-13. It wrote zero rows because `ALPHA_VANTAGE_API_KEY` is not configured. No credentials were logged.
- Decision: no ORB basic backtest, walk-forward, tournament, or paper activation was run. The only current runner gate is an earnings provider key and populated earnings events; paper activation remains locked behind the full evidence chain.

### 2026-06-22 - VIX Mean Reversion basic backtest #85

- Implemented `server/backtest/vix-mean-reversion.ts` as a research-only SPY strategy. It enters only after a prior-day `$VIX` rise of at least 20% over three trading days, `$VIX` at or above 25, and `$VIX` above its 20-day average.
- All SPY entries and exits occur at the next daily open from previously known VIX closes. Exit conditions are VIX normalization to its 20-day average, another 15% VIX rise from the trigger, or ten trading days. Exposure is capped at 2% of initial capital. SVXY and UVXY are explicitly excluded.
- Run `#85` covered 2024-02-01 through 2026-06-12 with fixed parameters. Result: 3 trades, 100% win rate, +$76.02 net P&L, PF 999 (no losses), 0% maximum drawdown, Sharpe 2.0915.
- Decision: failed the basic evidence gate. Three trades are not enough for the required minimum of 100 and cannot support a walk-forward, tournament, or paper decision. The strategy is marked `backtest_fail` in the pipeline.

### 2026-06-23 - Statistical Pairs Trading data audit

- Refreshed daily bars for GOOGL, JPM, BAC, XOM, CVX, COST, and WMT through 2026-06-12. The candidate pairs now have current daily price coverage for correlation research.
- Did not run a pairs backtest. The stored research-bar records do not retain corporate-action adjustment provenance, and the system has neither a short-borrow/shortability model nor an atomic paired-leg accounting model.
- The strategy pipeline now explicitly reports `adjusted_price_metadata`, `short_borrow_model`, and `paired_leg_accounting` as missing. A conventional single-leg stock backtest would be false evidence for a market-neutral strategy.

### 2026-06-23 - Intraday data-quality correction

- The initial five-minute quality report incorrectly treated overnight and extended-hours boundaries as missing-bar failures. The validator now ignores only expected cross-session gaps and retains failures for missing bars inside the 09:30-16:00 America/New_York regular session.
- The corrected report reduced 293 apparent issues to four stale-bar blockers. Backfilled SPY, QQQ, AAPL, MSFT, NVDA, AMZN, META, GOOGL, TSLA, and JPM five-minute bars for 2026-06-13 through 2026-06-22 (4,144 rows).
- Data quality report `#7` is now `warn` with zero blockers. Remaining warnings are missing macro snapshots, event-calendar coverage, paper execution-cost profiles, and order telemetry. These warnings continue to block event-driven research; they do not invalidate stored price bars.

### 2026-06-23 - Supplied 50/200 trend-pullback test: runs #86 and #87

- Converted the supplied 50/200 EMA trend-following description into deterministic daily rules: 50/200 EMA alignment, SPY above its 200-day EMA, ADX(14) at least 25, completed 50-EMA pullback, next-open entry, recent-swing stop, 2R target, 30-day time stop, and 1% risk cap.
- Basic backtest `#86` (2023-06-01 through 2025-12-31, 37 liquid stocks): 139 trades, 48.20% win rate, +$25,751.87 net P&L, PF 1.521, 7.25% max drawdown, Sharpe 2.3779. It passed the basic numerical gate.
- Walk-forward `#87` (182-day train, 30-day test, 100-day step): 8 folds, 21 OOS trades, 52.38% win rate, +$3,419.34 net P&L, PF 1.6839, 3.03% max drawdown. Only 2/8 folds were positive, with 0-8 trades per fold.
- Decision: failed. No tournament or paper activation. The complete supplied-strategy screen is in `docs/supplied-strategy-screening.md`.

### 2026-06-23 - QQE MOD + SSL Hybrid basic backtest #88

- Verified that QQE MOD and SSL Hybrid are already calculated in `shared/indicators/tradingview-hybrid.ts` with the supplied defaults. SSL `plotarrow` is an exit cross, not an entry signal.
- Tested a strict daily long-only confluence: QQE up highlight, bullish SSL baseline and continuation, no high-risk flag, and no false-breakout warning. Entries execute at the next daily open. QQE down, SSL exit-long, or bearish SSL baseline exit at the next open; a 2-ATR stop and 30-day time stop are explicit safety assumptions because the scripts do not define entry risk.
- Run `#88` (2023-06-01 through 2025-12-31, 37 liquid stocks): 258 trades, 40.70% win rate, -$5,839.32 net P&L, PF 0.9131, 16.78% maximum drawdown, Sharpe -0.2238.
- Decision: failed the basic evidence gate. No walk-forward, tournament, or paper activation. Full details are in `docs/qqe-ssl-hybrid-validation.md`.

### 2026-06-23 - QQE MOD + SSL Hybrid intraday tests: runs #91 and #92

- Added regular-session-only 5-minute and 1-minute replay support using 150 completed bars of indicator warm-up, next-bar entry, 2-ATR stop, 1% fixed-initial-capital risk cap, and mandatory end-of-session exit.
- A persistent QQE highlight is not treated as a new arrow. The canonical intraday interpretation enters only on the first bar of a new QQE/SSL confluence transition.
- Five-minute run `#91` (ten liquid symbols, 2026-03-23 through 2026-06-22): 1,027 trades, 13.15% win rate, -$40,763.35 net P&L, PF 0.1707, 40.76% maximum drawdown.
- One-minute run `#92` (same universe/window): 5,710 trades, 5.41% win rate, -$227,600.01 net P&L, PF 0.0462. Fixed-capital sizing allows drawdown to exceed initial capital in this diagnostic replay; it is not an execution recommendation.
- Decision: both intraday variants fail decisively. No walk-forward, parameter search, tournament, paper activation, or execution is allowed.

### 2026-06-23 - Supplied daily ETF mean-reversion set: diagnostic tests

- Implemented deterministic, completed-close research runners for IBS, Connors RSI(2), cumulative two-day RSI(2), Connors 3-day lower-high/lower-low, and SPY month-turn. The rules use long-only ETF entries and model 10 bps per side slippage.
- Source descriptions omit stops. The runner therefore adds a documented 15% emergency loss floor, a 20-trading-day time stop, and a 1% initial-capital risk cap. These are safety assumptions, not claimed source-strategy parameters.
- A data audit found the same 349-day gap in SPY, QQQ, and IWM: `2024-06-28` through `2025-06-12`. Research-bar records also lack corporate-action adjustment provenance. The concatenated 2023-06-01 through 2025-12-31 result is therefore not usable evidence.
- The only contiguous pre-gap window, 2023-06-01 through 2024-06-28, produced: IBS 101 trades, 54.46% win rate, +$346.82, PF 1.0985, 1.44% max drawdown; RSI(2) 14 trades, PF 1.4788; cumulative RSI(2) 11 trades, PF 2.8314; Connors 3-day low 26 trades, -$49.45, PF 0.9555; month-turn 13 trades, -$76.36, PF 0.8819.
- Decision: all five fail the basic evidence gate. IBS reaches 100 trades but misses PF > 1.2; RSI(2), cumulative RSI(2), Connors, and month-turn fail the 100-trade minimum, with Connors and month-turn also below PF 1.0. No walk-forward, tournament, paper activation, parameter search, or execution was run.
- The post-gap 2025-06-12 through 2025-12-31 slice cannot test MA-filtered strategies because its preceding 200-day warm-up is absent. It does show IBS 43 trades with PF 1.5447, which remains insufficient on its own.
- Attempted a targeted Alpaca `1Day` backfill for SPY, QQQ, and IWM over the exact `2024-06-28` to `2025-06-12` gap. The script completed with zero API errors but fetched and upserted zero bars for all three symbols. The gap remains unresolved; no retest is authorized.

### 2026-06-23 - Daily-bar infrastructure repair and retest

- Root cause: the research backfill resumed only after the latest existing bar. When historical rows existed both before and after a missing interval, it skipped the interval entirely. Daily fetches now always replay the requested window, preserve Alpaca pagination, request `adjustment=all`, and default research reads to the SIP feed. A monthly weekday-count and long-gap check rejects partial responses.
- Added a separately stored Yahoo adjusted-ohlc source and a `research:repair-daily-bars` command. The historical fetcher now refuses incomplete or unprovenanced daily Alpaca data and selects a continuous, adjustment-provenanced source without mixing providers.
- Repair from 2023-01-01 through 2025-12-31 returned 752 bars per ETF from both Alpaca and Yahoo; no overlapping close differed by more than 0.5%. A 2010-2025 Alpaca replay still lacks the older portion, and the continuity check correctly rejects it. Yahoo supplied 4,024 adjusted daily bars per ETF and is the long-run research source.
- Retested with 2012-01-01 through 2025-12-31: IBS 1,186 trades/PF 1.4202; RSI(2) 184/PF 1.5498; cumulative RSI(2) 102/PF 2.1341; Connors 3-day low 243/PF 1.4092; month-turn 168/PF 1.1083. Month-turn failed the basic gate.
- Strict eight-fold two-year walk-forward: IBS `#94` passed with 1,285 OOS trades, PF 1.4039, 6/8 positive folds, and 79-207 trades per fold. RSI(2), cumulative RSI(2), and Connors failed PF and/or the 30-trades-per-fold requirement; no criteria were loosened.
- IBS basic run `#93` and tournament `#1` are persisted. Tournament `#2` added the required SPY and 1,000-run matched-random controls. IBS beat SPY on Sharpe (4.1955 versus 0.8442), but its PF 1.4039 fell below the random p95 PF 1.5509. Pipeline status is `blocked`; no paper activation, trade, or engine enablement was performed.

### 2026-06-23 - Exit-rule follow-up experiments

- Tightened `IBS < 0.10` on SPY/QQQ/IWM: basic run `#95` (2012-2025) made 769 trades, 65.93% win rate, +$20,133.42, PF 1.7319, 2.01% drawdown, Sharpe 5.1641. Walk-forward `#96` made 836 OOS trades, PF 1.6200, 8/8 positive folds, and 47-135 trades per fold.
- Threshold audit: `0.10` was one literature-motivated follow-up after the supplied `0.20` rule failed the matched-random control. No threshold sweep was performed before runs `#95` and `#96`; this selection history is recorded in the validation report.
- Controlled tournament `#3` passed: IBS 0.10 OOS PF 1.6200 exceeds its 1,000-run matched-random p95 PF 1.4938 (mean 1.2861); IBS Sharpe 4.7510 exceeds SPY buy-and-hold Sharpe 0.8442. This is a distinct configuration from the failed 0.20 candidate. It is paper-queued only; no activation was created.
- Trend pullback plus IBS exit: on AAPL, MSFT, NVDA, AMZN, GOOGL, JPM, BAC, XOM, CVX, COST, WMT, and UNH, fixed rules with a 10-day time stop produced 2,373 basic trades, PF 1.6885, 8.14% drawdown, Sharpe 9.7366. Eight two-year OOS folds produced 2,520 trades, PF 1.6832, 8/8 positive folds, and 190-465 trades per fold.
- The hybrid has not run a tournament. Its random baseline must preserve its distinct swing stop, 2R target, 10-day stop, and IBS exit; reusing the IBS-only control would be invalid. No paper decision is permitted for it.
- OOS-conditioned hybrid control: folds 1-4 cleared their own conditional-random p95 PF, while folds 5-8 failed consecutively. Fold-level average daily range was 1.86% in folds 1-4 versus 2.24% in folds 5-8. This is an association, not a sufficient causal rule: fold 1 passed despite a 2.19% average range, comparable to fold 8's 2.22%. No volatility filter or normalized IBS threshold was added because the diagnostic does not justify a pre-specified, non-fitted rule.

## Open Questions

- Which provider should be authoritative for guidance classification in PEAD?
- Should VIX be stored as `research_market_bars` from Yahoo/CBOE, or as `research_events` through the macro pipeline?
- Should pairs trading add a parent `pair_trades` table before paper validation?
- Which top-200 liquidity universe source should be used for Relative Strength Rotation?
- Which breadth universe should power the regime detector: S&P 500, top 200 liquidity, or the bot watchlist?
