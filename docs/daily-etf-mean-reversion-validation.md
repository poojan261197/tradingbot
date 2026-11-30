# Daily ETF Mean-Reversion Validation

Generated: 2026-06-23

## Scope

This document records tests of five supplied deterministic daily strategies:

- IBS ETF mean reversion: enter on IBS below 0.20 and exit above 0.80.
- RSI(2): long only when price is above its 200-day average and RSI(2) is below 5; exit on RSI(2) above 65 or a close above the five-day average.
- Cumulative RSI(2): same trend/exit rules; enter when the last two RSI(2) values sum below 10.
- Connors 3-day low: above 200-day average, below five-day average, then three successive lower highs and lower lows; exit above the five-day average.
- SPY month-turn: enter at the close of the second-to-last trading day and exit at the close of the fourth trading day of the following month.

Every simulation used completed daily closes, market-on-close execution assumptions, $100,000 initial capital, no commission, and 10 basis points of price slippage per side. The source material specifies no stop-loss. The research implementation imposes a 15% emergency loss floor, a 20-trading-day time stop, and 1% initial-capital risk cap. These safeguards must not be read as optimization inputs.

## Data Integrity Finding

SPY, QQQ, and IWM each contain a 349-day gap from `2024-06-28` to `2025-06-12`. The stored daily data also does not identify whether prices are split/dividend adjusted. A combined backtest across that discontinuity is invalid, and the later segment lacks the 200-day warm-up required by the MA-filtered systems.

The only usable contiguous segment was `2023-06-01` through `2024-06-28`.

On 2026-06-23, a targeted Alpaca backfill for SPY, QQQ, and IWM from `2024-06-28` through `2025-06-12` completed without an API error but returned zero bars for every symbol. The data gap is therefore still present. Investigate the Alpaca historical-data entitlement, feed selection, and request construction before rerunning any test.

### Repair Applied

The original failure was an append-only resume bug: with rows on both sides of a gap, the backfill started after the newest row and never fetched the interior range. Daily Alpaca backfills now replay the complete requested window using `adjustment=all`, the research feed defaults to `sip`, request pagination is retained, and a monthly continuity check rejects silent truncation.

Yahoo-adjusted daily OHLC is now stored as a separate `yahoo` source and is preferred by daily research when Alpaca does not provide a continuous, adjustment-provenanced series. The repair command is:

```powershell
npm.cmd run research:repair-daily-bars -- --symbols=SPY,QQQ,IWM --start=2010-01-01 --end=2025-12-31
```

The 2023-2025 Alpaca/Yahoo overlap contains 752 bars per ETF and no close differences above 0.5%. Long-range Alpaca data remains incomplete before 2016, so Yahoo is the validated long-run research source; this is recorded rather than silently blending providers.

## Results

| Strategy | Trades | Win rate | Net P&L | Profit factor | Max drawdown | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| IBS | 101 | 54.46% | $346.82 | 1.0985 | 1.44% | Fail: PF below 1.2 |
| RSI(2) | 14 | 78.57% | $198.25 | 1.4788 | 0.41% | Fail: fewer than 100 trades |
| Cumulative RSI(2) | 11 | 72.73% | $481.34 | 2.8314 | 0.26% | Fail: fewer than 100 trades |
| Connors 3-day low | 26 | 65.38% | -$49.45 | 0.9555 | 0.77% | Fail: fewer than 100 trades and PF below 1.2 |
| SPY month-turn | 13 | 38.46% | -$76.36 | 0.8819 | 0.34% | Fail: fewer than 100 trades and PF below 1.2 |

## Repaired-Data Retest (2012-01-01 to 2025-12-31)

| Strategy | Trades | Win rate | Net P&L | Profit factor | Max drawdown | Basic decision |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| IBS | 1,186 | 62.06% | $19,161.38 | 1.4202 | 3.52% | Pass |
| RSI(2) | 184 | 73.37% | $3,558.35 | 1.5498 | 1.56% | Pass |
| Cumulative RSI(2) | 102 | 76.47% | $3,002.48 | 2.1341 | 0.56% | Pass |
| Connors 3-day low | 243 | 67.49% | $3,543.26 | 1.4092 | 1.96% | Pass |
| SPY month-turn | 168 | 56.55% | $820.99 | 1.1083 | 1.22% | Fail: PF below 1.2 |

## Walk-Forward and Tournament

Eight non-overlapping two-year out-of-sample tests were run from 2010 through 2025, with one-year rolling training windows. The strict 30-trades-per-fold rule remains unchanged.

| Strategy | OOS trades | Positive folds | OOS PF | Fold trade range | Decision |
| --- | ---: | ---: | ---: | ---: | --- |
| IBS | 1,285 | 6/8 | 1.4039 | 79-207 | Passed; degradation ratio 0.99 |
| RSI(2) | 201 | 5/8 | 1.1812 | 16-36 | Failed: PF below 1.2 and fold counts below 30 |
| Cumulative RSI(2) | 111 | 6/8 | 1.1953 | 8-20 | Failed: PF below 1.2 and fold counts below 30 |
| Connors 3-day low | 261 | 5/8 | 1.0973 | 16-47 | Failed: PF below 1.2 and fold counts below 30 |

IBS evidence was persisted as basic backtest `#93`, walk-forward `#94`, and tournament `#1`. The initial scorer marked it `paper_candidate` under its configured metric gates, but it did not include the required controls. Tournament `#2` added the controls and rejected IBS: its OOS PF of `1.4039` beat the SPY buy-and-hold Sharpe (IBS `4.1955` versus SPY `0.8442`) but did not exceed the matched-random 95th percentile PF of `1.5509` (random mean `1.3862`, 5th percentile `1.2296`). The exit condition explains too much of the apparent edge. No paper activation was created, and no strategy was enabled in the execution engine.

### IBS Threshold Selection Audit

The original supplied rule, `IBS < 0.20`, was implemented first and failed the matched-random control in tournament `#2`. The follow-up `IBS < 0.10` was selected once from the supplied research rationale that a bottom-decile close represents a more meaningful session extreme. It was not chosen after a sweep of `0.05`, `0.10`, `0.15`, and `0.20`, and no other threshold was tested before its basic, walk-forward, and controlled tournament sequence.

This does not eliminate all research-selection risk: the 0.10 follow-up was motivated after seeing the 0.20 outcome. The paper period is therefore an implementation check, not a second claim of statistical discovery. The paper implementation must lock entry below `0.10`, exit above `0.80`, 10 bps per side research-cost assumption, and the documented safety floor/time stop. It must not expose threshold controls.

## Decision

IBS passed basic and strict walk-forward gates but failed the required matched-random tournament control. No paper activation or execution-engine strategy was created. The other strategies remain rejected. Before retesting other daily candidates, use the repaired, adjustment-provenanced series and non-overlapping walk-forward windows.
