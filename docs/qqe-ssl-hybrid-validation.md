# QQE MOD + SSL Hybrid Validation

Generated: 2026-06-23

## Indicator Interpretation

- QQE MOD blue/red highlights are treated as bullish/bearish signal conditions.
- SSL Hybrid `plotarrow(codiff)` and `exit_long`/`exit_short` logic are exit crosses. They are not buy/sell entry arrows in the supplied Pine script.
- The supplied scripts do not define position sizing or a protective entry stop. This research test adds a 2-ATR stop, 1% initial-capital risk cap, and 30-trading-day time stop. These are explicit safeguards, not claimed Pine defaults.

## Fixed Research Rules

The test uses daily bars, matching the SSL Hybrid script's daily-chart guidance.

1. On a completed bar, require QQE `upSignal`, SSL bullish baseline, SSL bullish continuation, no high-risk flag, and no SSL false-breakout warning.
2. Enter long at the next daily open.
3. Exit at the next daily open after QQE `downSignal`, SSL `exit_long`, or a bearish SSL baseline; also exit on a 2-ATR stop or 30-day time stop.
4. Maximum five positions; no shorts, options, leverage, or paper activation.

## Basic Backtest #88

- Period: 2023-06-01 through 2025-12-31.
- Universe: 37-stock liquid research universe.
- Trades: 258.
- Win rate: 40.70%.
- Net P&L: -$5,839.32.
- Profit factor: 0.9131.
- Maximum drawdown: 16.78%.
- Sharpe ratio: -0.2238.

## Decision

Failed the basic backtest gate because profit factor is below 1.2 and total P&L is negative. No walk-forward, tournament, or paper activation was run. Do not tune the parameters based on this failure or route this indicator combination into live/paper execution.

## Intraday Tests

The daily SSL script notes daily-chart use, but the requested one-minute and five-minute tests were run as a separate intraday experiment. They use regular-session bars only, a 150-bar indicator warm-up, next-bar entries from completed signals, a 2-ATR stop, 1% initial-capital risk cap, and forced end-of-session exits.

The first test interpretation allowed a persistent QQE highlight to re-enter after an exit. That is not a reasonable reading of a buy/sell arrow, so runs `#89` (5-minute) and `#90` (one-minute) are retained only as diagnostics and are not the canonical result.

The canonical intraday tests enter only on the first bar of a new QQE/SSL confluence transition:

| Run | Timeframe | Window | Symbols | Trades | Win rate | Net P&L | PF | Max drawdown | Decision |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| #91 | 5-minute | 2026-03-23 through 2026-06-22 | 10 | 1,027 | 13.15% | -$40,763.35 | 0.1707 | 40.76% | failed |
| #92 | 1-minute | 2026-03-23 through 2026-06-22 | 10 | 5,710 | 5.41% | -$227,600.01 | 0.0462 | 227.60% | failed |

The one-minute maximum drawdown exceeds initial capital because the historical simulator sizes every new trade from fixed initial capital rather than reducing notional after losses. This does not soften the conclusion: both intraday variants are decisively unprofitable before any walk-forward test.

No parameter search, threshold relaxation, tournament, or paper activation was performed.
