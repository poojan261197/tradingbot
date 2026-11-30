# Strategy Audit Report

Generated: 2026-06-13

## Immediate Decision

All currently active live-paper entry strategies are disabled for new entries:

- `sentiment`
- `momentum`
- `options`
- `mean_reversion`

This is a reversible tuning-config kill switch, not code deletion. The engine still runs health checks, reconciliation, exit logic, and position management. Existing legacy positions are allowed to wind down through the current exit logic.

Options execution is suspended independently with the architectural reason: `Options execution suspended - no validated options-native strategy`.

## Active Strategy Evidence

Latest stored evaluator evidence for user 1:

| Strategy | Trades | Win Rate | Total P&L | Profit Factor | Recommendation |
| --- | ---: | ---: | ---: | ---: | --- |
| sentiment | 284 | 13.03% | -$2,048.68 | 0.5050 | disable |
| momentum | 738 | 33.74% | -$2,254.34 | 0.6283 | disable |
| options | 226 | 19.47% | -$2,870.65 | 0.4370 | disable |
| mean_reversion | 335 | 25.07% | -$12,314.36 | 0.1575 | disable |

Adaptive threshold evaluation did not find a profitable high-confidence bucket for any disabled strategy. Each threshold row recommends `keep_threshold`, not raising allocation or re-enabling.

## Legacy Positions

Open positions from disabled strategies remain open and are winding down:

| Strategy | Open Count | Entry Exposure |
| --- | ---: | ---: |
| mean_reversion | 2 | $505.96 |
| momentum | 1 | $496.19 |

No forced liquidation was performed.

## ML / NIM Decision

ML is set to `logging_only`, so it can keep collecting shadow evidence but does not gate trades or size positions. The research evidence remains weak:

- `logistic-v2` holdout AUC: 0.5076
- signal-opportunity model AUC: 0.4666
- clear signal label rate: 1.96%
- probability buckets, including high-confidence buckets, have negative average P&L

NIM remains out of the execution decision path unless an API key and an explicit feature-improvement experiment are available.

## Research Schema / DB

The active SQLite database contains the research pipeline tables required for this pass:

- `research_market_bars`
- `research_events`
- `execution_cost_profiles`
- `paper_order_telemetry`
- `strategy_sweep_runs`
- `strategy_sweep_variants`
- `strategy_tournament_runs`
- `paper_strategy_activations`
- `paper_validation_reports`
- `model_promotions`
- `signal_gate_recommendation_actions`
- `strategy_evaluations`

`strategy_evaluations` now includes `user_id`, `type`, rolling performance metrics, and recommendations.

## Data Quality

Active daily research bars:

- 80 symbols
- 18,014 rows
- date range: 2025-06-12 to 2026-06-12
- no lookahead timestamp violations found (`available_at < timestamp`: 0)
- only 2 symbols currently have at least 252 daily rows: AAPL and MSFT

Data-quality command result:

- Default 5-minute check: failed because AAPL, MSFT, NVDA, and SPY have no `5Min` OHLCV bars.
- Daily check for AAPL/MSFT/NVDA/SPY: failed because the checker treats weekend/market-calendar gaps as blocking gaps, and macro/events/cost/telemetry research context is still missing.

Conclusion: daily bars are usable only with care and no-lookahead timestamps look clean, but the research pipeline is not yet fully trustworthy for intraday or macro/event-aware validation.

## Candidate Walk-Forward Results

Rayner RSI Pullback:

- Walk-forward run: `#80`
- Aggregate profit factor: 1.9258
- Trades: 89
- Failed validation gate because only 9 of 22 folds were profitable and several folds had insufficient trades.

DMC / market-filter approach:

- Walk-forward run: `#81`
- Aggregate profit factor: 1.0367
- Positive folds: 15 of 22
- Failed validation gate because aggregate profit factor did not exceed 1.2.

No candidate passed the required chain, so no new paper activation was created.

## Safety Loop Added

The nightly evaluator now records:

- rolling 30-day win rate
- average P&L
- total P&L
- profit factor
- Sharpe-like score
- disable/hold/increase recommendations
- threshold-adjustment recommendations

For paper candidates that pass future gates, paper activation now stores a 30-trading-day minimum, conservative initial sizing, and auto-pause controls. Nightly validation pauses an activation if paper drawdown exceeds 2x the source walk-forward max fold drawdown or paper win rate falls below the source walk-forward minimum fold win rate.
