# Strategy Validation Results

Generated: 2026-06-22

No new candidate strategy has completed the validation chain.

## Required Chain

Every candidate must pass:

1. Basic backtest.
2. Walk-forward validation.
3. Tournament comparison.
4. Minimum 30 trading days of paper validation.

The code contract is `server/research/strategy-validation-chain.ts`.

## Pre-Live Checklist

No strategy may go live unless every item is checked:

- [ ] Backtest run with minimum 100 trades
- [ ] Backtest profit factor > 1.2
- [ ] Walk-forward run with 8-10 folds
- [ ] Walk-forward profit factor > 1.2
- [ ] >50% of walk-forward folds profitable
- [ ] Walk-forward degradation ratio > 0.7
- [ ] Tournament run vs SPY buy-and-hold
- [ ] Tournament run vs random entry
- [ ] Strategy beats both baselines on Sharpe ratio
- [ ] Regime filter confirmed
- [ ] Position sizing validated, with no single trade risking >2%
- [ ] Paper activation created with conservative sizing
- [ ] Nightly evaluator monitoring active
- [ ] Auto-pause thresholds set, including 2x max drawdown trigger
- [ ] All results documented in this file
- [ ] `npm run check` passes
- [ ] `npm test` passes
- [ ] `npm run build` passes

Operational checklist contract: `server/research/prelive-checklist.ts`.

## Critical Rules

1. No strategy goes live without walk-forward validation.
   The original bot skipped this and lost $19,488.
2. Regime filter is not optional.
   Every strategy has a regime where it works and a regime where it fails.
3. Options are still suspended.
   Re-enable only after an options-native strategy passes the full evidence chain.
4. Backtest-only performance is not evidence.
   A strong backtest with weak walk-forward is curve fit until proven otherwise.
5. Low trade count invalidates statistics.
   If a strategy produces fewer than 30 trades per walk-forward fold, extend the test window before drawing conclusions.
6. Document every failure.
   Failed experiments are evidence and must stay in the research log.

## Results Table

| Strategy | Backtest | Walk-Forward | Tournament | Paper | Decision |
| --- | --- | --- | --- | --- | --- |
| Relative Strength Rotation | run `#83`: 160 trades, 48.13% win rate, PF 1.4134, +$23,092.81, 8.04% max drawdown | run `#84`: 111 OOS trades, PF 1.4569, 6/13 profitable folds, min fold trades 0 | not run | not run | failed: walk-forward profitable-fold and per-fold trade-count gates |
| Opening Range Breakout | not run | not run | not run | not run | runner implemented; intraday and VIX data ready for ten-symbol study, blocked on earnings events |
| Earnings Drift / PEAD | not run | not run | not run | not run | blocked on earnings/guidance data |
| VIX Mean Reversion | run `#85`: 3 trades, 100.00% win rate, PF 999, +$76.02, 0.00% max drawdown | not run | not run | not run | failed: only 3 trades, below 100-trade evidence gate |
| 50/200 Trend Pullback | run `#86`: 139 trades, 48.20% win rate, PF 1.521, +$25,751.87, 7.25% max drawdown | run `#87`: 21 OOS trades, PF 1.6839, 2/8 positive folds, 0-8 trades per fold | not run | not run | failed: profitable-fold and per-fold trade-count gates |
| QQE MOD + SSL Hybrid | run `#88`: 258 trades, 40.70% win rate, PF 0.9131, -$5,839.32, 16.78% max drawdown | not run | not run | not run | failed: losing basic backtest |
| QQE MOD + SSL Hybrid (5Min) | run `#91`: 1,027 trades, 13.15% win rate, PF 0.1707, -$40,763.35, 40.76% max drawdown | not run | not run | not run | failed: decisively losing intraday basic backtest |
| QQE MOD + SSL Hybrid (1Min) | run `#92`: 5,710 trades, 5.41% win rate, PF 0.0462, -$227,600.01, 227.60% max drawdown | not run | not run | not run | failed: decisively losing intraday basic backtest |
| Statistical Pairs Trading | not run | not run | not run | not run | blocked on adjusted-price provenance, short-borrow model, and paired-leg accounting |
| IBS ETF Mean Reversion | diagnostic contiguous window: 101 trades, 54.46% win rate, PF 1.0985, +$346.82, 1.44% max drawdown | not run | not run | not run | failed: PF below 1.2; underlying daily series also has a 349-day gap and no adjustment provenance |
| RSI(2) ETF Mean Reversion | diagnostic contiguous window: 14 trades, 78.57% win rate, PF 1.4788, +$198.25 | not run | not run | not run | failed: below 100-trade evidence minimum; data integrity blocker remains |
| Cumulative RSI(2) ETF Mean Reversion | diagnostic contiguous window: 11 trades, 72.73% win rate, PF 2.8314, +$481.34 | not run | not run | not run | failed: below 100-trade evidence minimum; data integrity blocker remains |
| Connors 3-Day Low | diagnostic contiguous window: 26 trades, 65.38% win rate, PF 0.9555, -$49.45 | not run | not run | not run | failed: below 100 trades and PF below 1.2 |
| SPY Month-Turn | diagnostic contiguous window: 13 trades, 38.46% win rate, PF 0.8819, -$76.36 | not run | not run | not run | failed: below 100 trades and PF below 1.2 |
| IBS ETF Mean Reversion | run `#93`: 1,186 trades, 62.06% win rate, PF 1.4202, +$19,161.38, 3.52% max drawdown | run `#94`: 1,285 OOS trades, PF 1.4039, 6/8 profitable folds, 79-207 trades per fold | run `#2`: beats SPY Sharpe (4.1955 vs 0.8442), fails matched-random p95 PF (1.4039 vs 1.5509) | not run | failed: entry signal does not beat matched-random control; paper blocked |
| RSI(2) ETF Mean Reversion | 184 trades, PF 1.5498 | 201 OOS trades, PF 1.1812, 5/8 positive folds, 16-36 trades per fold | not run | not run | failed: OOS PF below 1.2 and fold count below 30 |
| Cumulative RSI(2) ETF Mean Reversion | 102 trades, PF 2.1341 | 111 OOS trades, PF 1.1953, 6/8 positive folds, 8-20 trades per fold | not run | not run | failed: OOS PF below 1.2 and fold count below 30 |
| Connors 3-Day Low | 243 trades, PF 1.4092 | 261 OOS trades, PF 1.0973, 5/8 positive folds, 16-47 trades per fold | not run | not run | failed: OOS PF below 1.2 and fold count below 30 |
| SPY Month-Turn | 168 trades, PF 1.1083 | not run | not run | not run | failed basic PF gate |
| IBS 0.10 ETF Mean Reversion | run `#95`: 769 trades, 65.93% win rate, PF 1.7319, +$20,133.42, 2.01% max drawdown | run `#96`: 836 OOS trades, PF 1.6200, 8/8 profitable folds, 47-135 trades per fold | run `#3`: beats SPY Sharpe (4.7510 vs 0.8442) and random p95 PF (1.6200 vs 1.4938) | not run | passed research chain; paper-queued pending explicit implementation review |
| Trend Pullback + IBS Exit | 2,373 trades, PF 1.6885, 8.14% max drawdown | 2,520 OOS trades, PF 1.6832, 8/8 positive folds, 190-465 trades per fold | not run | not run | tournament baseline for the hybrid exit stack is required before paper consideration |

## Previously Tested Candidates

| Strategy | Evidence | Decision |
| --- | --- | --- |
| Rayner RSI Pullback | Walk-forward run `#80`; aggregate PF 1.9258; 89 trades; 9/22 profitable folds | failed fold consistency and trade-count requirements |
| DMC / market-filter | Walk-forward run `#81`; aggregate PF 1.0367; 15/22 profitable folds | failed aggregate PF > 1.2 requirement |

## Relative Strength Rotation: Runs #82 - #84

- Window: 2023-01-01 through 2024-06-30.
- Universe: AAPL, MSFT, NVDA, GOOGL, META, AMZN, TSLA, JPM, V, UNH; SPY used only as the market filter.
- Rules: top-decile 20-day return/volatility rank, 50-day trend filter, positive five-day relative return versus SPY, no more than 8% five-day run-up, SPY above 50-day MA, 4% stop, 8% target, 15-day maximum hold.
- Result: 93 trades, 46.24% win rate, +$7,905.09 net P&L, $85.00 expectancy, 1.2538 profit factor, 8.25% maximum drawdown, 0.9151 Sharpe ratio.
- Initial run #82 used ten stocks and failed the basic evidence gate with 93 trades.
- Expanded-universe run #83 used the 37-stock liquid research universe with unchanged rules: 160 trades, 48.13% win rate, +$23,092.81 net P&L, $144.33 expectancy, 1.4134 profit factor, 8.04% maximum drawdown, and 1.8932 Sharpe ratio. It passed the basic gates.
- Walk-forward run #84 used 182-day training windows, 30-day test windows, and 30-day steps from 2023-01-01 through 2024-06-30. Aggregate OOS result: 111 trades, 49.55% win rate, +$14,615.16 net P&L, 1.4569 PF, and 9.77% maximum drawdown.
- Walk-forward decision: failed. Only 6 of 13 folds were profitable (46.2%, below the required majority) and fold trade counts ranged from 0 to 15, below the 30-trade minimum. Do not run a tournament or paper activation.

## Active Data Snapshot

- Daily research bars exist.
- `30Min` intraday bars: 300,414 rows across 50 symbols, 2024-01-02 through 2026-06-12.
- `5Min` intraday bars: 695,059 rows across 50 symbols. The ten-symbol ORB universe has endpoint coverage from 2024-01-02 through 2026-06-12.
- Earnings research events: 0. The Alpha Vantage backfill was blocked by the missing `ALPHA_VANTAGE_API_KEY`.
- VIX/SVXY/UVXY research bars are populated; `$VIX` has 639 daily rows, 2024-01-02 through 2026-06-12.
- Regime detector exists, but complete regime validation is blocked until VIX and breadth data are populated.

Until these data gaps are closed, validation results for Strategies A-E should remain `not run`.

## Expected Timeline

Week 1: data infrastructure.

- Backfill 30-minute bars.
- Integrate earnings calendar feed.
- Integrate VIX data feed.
- Build and populate regime detector inputs.
- Verify all research schema tables exist.

Week 2-3: backtest all five candidates.

- Run basic backtests.
- Eliminate any strategy with profit factor below 1.0 immediately.
- Proceed to walk-forward only with survivors.

Week 3-4: walk-forward validation.

- Run 10-fold walk-forward on each survivor.
- Document actual numbers.
- Run tournament comparisons.

Week 5+: paper activation for survivors only.

- Activate with minimum sizing.
- Monitor with nightly evaluator.
- Do not touch for 30 trading days.
- Run paper validation comparison.
