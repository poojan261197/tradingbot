# Options Autopsy

Generated from the active SQLite database (`data/trading-agent.db`) on 2026-06-12.

## Summary

Options execution is suspended until there is a validated options-native strategy.

The active database contains 941 closed option trades with total P&L of -$20,348 and a 14.45% win rate. There are no currently open option trades in the DB. The losses were not caused by contracts slowly expiring worthless; the average hold time was about 0.026 days, or 37 minutes. This points to a structural execution and signal-design problem: stock signals were being converted into very short-dated option trades, adding spread, leverage, and adverse price sensitivity to signals that already had no edge.

## Core Metrics

| Metric | Value |
| --- | ---: |
| Option trades | 941 |
| Closed option trades | 941 |
| Open option trades | 0 |
| Win rate | 14.45% |
| Total P&L | -$20,348 |
| Average days held | 0.026 |
| Average DTE at entry | 1.33 |
| Average delta at entry | unavailable |
| Expired worthless | 0 |
| Losses > 50% of premium paid | 0 |

Delta was not available in `ml_features_json` or trade metadata, so delta-at-entry cannot be audited from the current records.

## By Strategy

| Strategy | Trades | Win Rate | P&L | Avg Days Held | Avg DTE |
| --- | ---: | ---: | ---: | ---: | ---: |
| mean_reversion | 225 | 18.22% | -$12,271.50 | 0.018 | 1.68 |
| momentum | 283 | 14.13% | -$3,212.40 | 0.030 | 0.90 |
| options | 199 | 19.10% | -$2,930.35 | 0.020 | 1.60 |
| sentiment | 234 | 7.26% | -$1,933.75 | 0.033 | 1.30 |

## Entry Time Of Day

| Entry Hour ET | Trades | Win Rate | P&L |
| ---: | ---: | ---: | ---: |
| 9 | 111 | 8.11% | -$3,642.60 |
| 10 | 97 | 7.22% | -$1,860.75 |
| 11 | 249 | 10.04% | -$6,734.25 |
| 12 | 151 | 11.26% | -$1,815.00 |
| 13 | 77 | 15.58% | -$1,429.50 |
| 14 | 190 | 25.26% | -$3,974.15 |
| 15 | 61 | 29.51% | -$891.75 |
| 16 | 5 | 0.00% | $0.00 |

The worst damage came from late morning. Even the better win-rate hours remained negative.

## Diagnosis

The options layer was not a real options strategy. It treated options as a leveraged wrapper around stock momentum, sentiment, and mean-reversion signals. That creates three problems:

1. A losing stock signal remains losing after translation to options.
2. Near-expiry contracts magnify small timing errors and expose trades to wide spreads.
3. The bot lacked options-native entry criteria such as implied volatility edge, term structure, skew, delta targeting, spread construction, or premium-selling risk controls.

The average DTE of 1.33 days is especially concerning. These were essentially short-horizon directional bets in contracts with rapid gamma and spread sensitivity, while the underlying strategies had no validated edge.

## Recommendation

Do not route stock signals through options.

Future options work should be treated as a separate research track. Candidates worth researching are:

- Covered calls only against existing long stock positions.
- Cash-secured puts on a restricted watchlist with explicit assignment willingness.
- Defined-risk spreads when volatility and directional assumptions are both independently validated.
- Calendar spreads only when term structure gives a measurable edge.

Any future options strategy must pass the same chain before paper activation: backtest, walk-forward validation, tournament comparison, then a paper activation gate.
