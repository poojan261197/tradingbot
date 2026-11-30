# Supplied Strategy Screening

Generated: 2026-06-23

This document screens the eight strategies supplied in `pasted-text.txt`. A strategy is only tested when its rules are deterministic, its required data is present, and its execution model can be represented without hiding risk. None of these entries are paper-activation approvals.

| Supplied strategy | Outcome | Evidence or blocker |
| --- | --- | --- |
| VWAP Mean Reversion + ORB | blocked | Existing ORB runner has 30-minute range, volume, VIX, and five-minute exits. Earnings-event coverage is still absent, and the supplied VWAP-band/confluence rules have not been operationalized. |
| 50/200 Trend Following | walk-forward failed | Basic run `#86` passed: 139 trades, 48.20% win rate, PF 1.521, +$25,751.87, 7.25% max drawdown. Walk-forward `#87` failed: 2/8 positive folds and 0-8 test trades per fold. |
| Smart Money Concepts / ICT | not testable as supplied | Terms such as order block, liquidity grab, FVG, and CHoCH have no objective rule definitions in the supplied text. A discretionary visual framework is not a valid automated backtest specification. |
| Statistical Arbitrage / Pairs | blocked | Current pipeline requires adjusted-price provenance, short-borrow model, and atomic paired-leg accounting before a market-neutral test can be trusted. |
| Gap-and-Go | blocked | Requires catalyst/news/earnings data, pre-market relative-volume definition, and small-cap spread/slippage model. Earnings/news calendar coverage is absent. |
| Fibonacci + RSI Divergence | not testable as supplied | Swing selection, Fibonacci anchor points, candlestick confirmation, and divergence thresholds are discretionary. The supplied 4-hour data is also not present. |
| Macro Theme Position Trading | blocked | Requires a structured theme universe, weekly adjusted bars, and macro/event data. The current macro-regime and economic-calendar feeds are absent. |
| ML Regime Filtering | rejected as an entry strategy | Existing local models have approximately coin-flip or worse holdout AUC and remain logging-only. The regime detector can be a risk gate, but it cannot create alpha without a validated base strategy. |

## Tested Rule Set: 50/200 Trend Pullback

The testable text was converted into this explicit daily rule set:

- Stock close above its 200-day EMA and 50-day EMA above 200-day EMA.
- SPY close above its 200-day EMA.
- ADX(14) at least 25.
- A completed bar in the prior ten trading days touches the 50-day EMA, with the latest completed close back above it.
- Enter at the next daily open.
- Stop at the lowest low of the pullback window; target at 2R; 30-trading-day time stop.
- Position risk is capped at 1% of initial capital, with no more than five concurrent positions.

### Basic Backtest #86

- Period: 2023-06-01 through 2025-12-31.
- Universe: 37-stock liquid research universe.
- Result: 139 trades, 48.20% win rate, +$25,751.87 net P&L, PF 1.521, 7.25% max drawdown, Sharpe 2.3779.
- Basic-gate decision: passed.

### Walk-Forward #87

- Configuration: 182-day training window, 30-day test window, 100-day step.
- Result: 8 folds, 21 OOS trades, 52.38% win rate, +$3,419.34 net P&L, PF 1.6839, 3.03% max drawdown.
- Decision: failed. Only 2/8 folds were positive, and fold trade counts ranged from 0 to 8, below the required 30 per fold. The aggregate result does not override these consistency failures.

## Safety Conclusion

No supplied strategy is eligible for tournament, paper activation, or execution. Backtest performance alone is not sufficient evidence, and untestable/discretionary descriptions are intentionally not converted into arbitrary rules.
