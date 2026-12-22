# Historical S&P 500 market breadth timing — December 22, 2026

Both frozen rules rejected for actual paper promotion. They used the new interval-scoped historical membership snapshot, trading only QQQ at the next regular-session open after a completed signal. No individual constituents were traded. See [frozen protocol](protocol.md).

| Metric | AD5 | SMA50 breadth |
|---|---:|---:|
| 2020–25 base return | −12.97% | +17.48% |
| Closed trades | 158 | 62 |
| Profit factor | 0.777 | 1.65 |
| Daily NAV Sharpe | −.418 | .56 |
| Daily maximum drawdown | 20.87% | 7.76% |
| Positive calendar blocks | 1/3 | 2/3 |
| Stress return | −20.83% | +13.17% |
| Stress PF | .655 | 1.46 |
| 2026 base return | +1.68% | +0.06% |
| 2026 stress return | +0.46% | −0.42% |
| 2026 PF, base/stress | 1.20 / 1.05 | 1.01 / .92 |
| 2026 closed trades | 20 | 8 |

Historical two-year block returns: AD5 +3.21%, −8.91%, −7.42% (50/50/58 closed trades); SMA50 +14.29%, −3.05%, +6.02% (19/21/22 closed trades). Post-publication subsets 2022–25 for AD5 and 2025 for SMA50 returned −15.76% and +2.93%, respectively. SMA50 passed cost-stress and historical drawdown gates but failed the minimum 30 closed trades per block, same-calendar benchmarks, conditioned timing null, and holdout.

| Historical benchmark | Return | Daily Sharpe |
|---|---:|---:|
| QQQ costed buy-and-hold | +198.92% | .850 |
| SPY costed buy-and-hold | +131.30% | .780 |
| Initial 30% QQQ/70% cash, no rebalance | +59.67% | .836 |
| Monthly SPY/AGG/cash paper-control allocation | +32.31% | .760 |
| AD5 matched null (97.5th percentiles) | PF 1.817 | .992 |
| SMA50 matched null (97.5th percentiles) | PF 4.328 | 1.265 |

The two 1,000-trial matched nulls independently circular-shift the annual target sequence. Their trade counts range 157–162 for AD5 and 62–66 for SMA50, close to the originals. The empirical upper-tail Sharpe fractions are .998 and .662. These diagnostics do not show timing skill. The 2026 split is chronological and has been repeatedly seen across prior tests, which limits evidentiary strength.

## New dataset quality

All 1,737 exchange sessions for January 2020–November 2026 had >=95% evaluable constituent coverage in both indicators. Minimum usable fraction: 99.41% AD and 99.21% SMA; means 99.99% and 99.88%. Every decision after initial warmup had a usable signal. AD5 was deliberately flat for its first five execution sessions, SMA50 for the first session. Interval identity, membership inclusions/exclusions, and all constituent bar gaps were respected. Positive trade-price checks occurred in the assembly and replay. The data are retrospective adjusted closes with potentially revised inputs; surviving date coverage does not independently prove historical availability or constituent delisting returns.

Raw daily QQQ execution-price diagnostic used the canonical repaired SIP bars. All 356 AD5 / 140 SMA50 distinct intended entry/exit days were complete; mean absolute discrepancy of same-session open/close ratios against adjusted Yahoo marks was 1.856 / 1.474 bps. This is a cross-feed mark check rather than a second raw-return strategy simulation.

## Reproduction

Run from repo root, with `$base` pointing to the external Codex workspace's `work` directory:

```powershell
npx.cmd tsx work/sp500-breadth/run.ts "$base\sp500-membership\universe-bars.json" "$base\paper-candidate\etf-adjusted-2005-2026.json" "$base\paper-candidate\protective-etfs.json" "$base\data-repair\xnys-2020-2026.json" "$base\sp500-breadth\evidence.json"
npx.cmd tsc -p work/sp500-breadth/tsconfig.json --noEmit
```

The full external evidence contains source hashes, all daily breadth scores, trade ledgers, control metrics and deterministic gate outcomes. Evidence SHA-256 `1278457fd716994b6ec7515b084394c305981e9b527653e0cd57746cdee234da`. TypeScript verification passed. No external data requests, no broker order submissions and no changes to the existing actual-paper benchmark.
