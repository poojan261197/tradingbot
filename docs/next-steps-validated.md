# Next Steps Validated

Generated: 2026-06-22

## What Is Validated

Validated for safety:

- New live-paper entries from `sentiment`, `momentum`, `options`, and `mean_reversion` are disabled by config.
- Options execution is blocked until an options-native strategy completes the validation chain.
- Existing positions are not force-closed; they are shown as legacy positions winding down.
- ML is `logging_only` and no longer gates execution.
- Research storage includes evaluator rows, gate review audit rows, and paper validation artifacts.
- Nightly evaluator stores strategy performance and adaptive threshold recommendations.
- Paper activation metadata now requires 30 trading days, conservative sizing, and automatic pause checks.

## What Is Not Validated

No strategy is validated for new paper activation.

Relative Strength Rotation expanded-universe backtest `#83` passed its basic gates, but walk-forward `#84` failed: only 6/13 profitable folds and 0-15 test trades per fold, versus a required profitable majority and 30 trades per fold. It is not eligible for tournament or paper activation.

Rayner RSI Pullback did not pass walk-forward consistency despite a positive aggregate result. DMC / market-filter did not clear the required aggregate profit factor. Therefore the correct current answer is: no candidate works well enough to activate.

## Required Before Any New Paper Activation

1. Fix data quality for the intended timeframe.
   - Configure an earnings-calendar provider before ORB or PEAD validation; ORB explicitly excludes earnings days and its runner will not bypass that rule.
   - Adjust daily data-quality checks to use a market calendar so weekends and market holidays are not false blockers.
   - Add macro regime snapshots, event context, execution cost profiles, and paper order telemetry.

2. Re-run walk-forward validation with the existing hard gates.
   - 8-10+ folds.
   - 6-month minimum training window.
   - 1-month test window.
   - More than 50% profitable folds.
   - Aggregate profit factor greater than 1.2.
   - Minimum 30 test trades per fold.

3. Only if a candidate passes, run a tournament against baselines.
   - Buy-and-hold SPY.
   - Random entry with the same exit logic.

4. Only if tournament status is `paper_candidate`, use `POST /api/research/paper-activations`.
   - Initial sizing is broker-minimum.
   - Run at least 30 trading days.
   - Then use `POST /api/research/paper-validation/run`.
   - Treat paper as validated only if it matches or exceeds walk-forward expectations.
   - Candidate evidence must satisfy `server/research/strategy-validation-chain.ts`.

## Options Research Path

Do not route stock signals into calls or puts. Future options work should be options-native, for example:

- covered calls only against existing stock positions
- cash-secured puts only with explicit assignment tolerance
- defined-risk spreads backed by volatility edge
- calendars only when term structure supports the trade

Any options strategy must pass backtest, walk-forward, tournament, paper activation, and paper validation before execution can be re-enabled.

## Next Research Ideas

Prioritize feature quality before model complexity:

- relative strength versus market and sector, not absolute momentum
- volume profile anomalies
- VIX and yield-curve regime features
- time-of-day and calendar seasonality
- options-flow imbalance only if clean data is available

Keep ML in shadow/logging mode until holdout AUC reliably exceeds 0.55 and high-probability buckets show positive realized P&L.

## Phase 1 Research Candidates

The next strategy work should start from [current-market-strategy-research-plan.md](/c:/Users/pooja/OneDrive/Desktop/trading-bot/docs/current-market-strategy-research-plan.md), not from live code.

Immediate data gap:

- Relative Strength Rotation needs top-200 daily OHLCV coverage and no-lookahead relative-rank construction.
- Opening Range Breakout has `30Min`, `$VIX`, and multi-year `5Min` coverage for its ten-symbol study universe plus a dedicated runner. It remains blocked by earnings/event coverage.
- VIX Mean Reversion run `#85` is not viable evidence: its three trades fail the minimum trade-count gate. Do not loosen the gate or activate it.
- Statistical Pairs Trading has current daily pair-member coverage, but it must not be backtested until adjusted-price provenance, short-borrow assumptions, and atomic two-leg accounting are implemented.
- Intraday price-bar quality report `#7` has zero blockers after a session-aware validation correction and June refresh. Its remaining warning-level event and execution-data gaps still prevent event-driven candidate validation.
- Earnings Drift needs earnings surprise data with EPS/revenue actuals versus estimates, plus guidance classification.
- VIX Mean Reversion needs no-lookahead VIX history and optional tiny-size SVXY proxy research.
- Statistical Pairs Trading needs adjusted daily pair histories, correlation-stability validation, shortability modeling, and paired-leg accounting.

The backfill command now accepts the requested opening-range alias:

```powershell
npm.cmd run research:backfill-bars -- --symbols SPY,QQQ,AAPL,MSFT,NVDA --interval=30min --start 2024-01-01 --end 2025-12-31 --source alpaca
```
