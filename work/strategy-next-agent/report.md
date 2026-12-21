# Weekly volatility-conditioned SPY strategy results

## Decision

Reject both independent frozen hypotheses. Neither qualifies for broker-paper activation. The original thresholds and parameters in `protocol.md` were left unchanged after seeing performance.

| Rule | Trades | Return | Profit factor | Daily Sharpe | Max daily drawdown | Positive blocks | Stress return | Stress PF |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| VIX3M > VIX | 635 | -0.07% | 0.9995 | 0.0215 | 12.18% | 1/4 | -36.13% | 0.7328 |
| VIX² > 21-session realized variance | 559 | +5.99% | 1.0453 | 0.1173 | 8.10% | 2/4 | -28.50% | 0.7697 |
| 35% SPY every eligible week | 676 | +17.56% | 1.1013 | 0.2538 | 10.79% | 3/4 | — | — |
| Fully invested SPY buy and hold | 1 | +487.44% | — | 0.8913 | 33.72% | 4/4 | — | — |

2013–2025, 3,270 calendar sessions and 676 eligible nonoverlapping weeks. Each active week invests 35% of current NAV at first session open and exits at last session close. Prior-week completed-close inputs only. Base cost 10 bps plus $1 per side; stress 20 bps plus $1 per side. The SPY benchmarks also use transaction costs. The every-week control is especially relevant because it has the same position size and weekly execution mechanics.

| Rule | 1,000 within-year matched null Sharpe (97.5th percentile) | Null PF (97.5th percentile) | Sharpe upper-tail fraction | PF upper-tail fraction |
|---|---:|---:|---:|---:|
| VIX3M > VIX | 0.4176 | 1.1858 | 1.000 | 1.000 |
| Positive variance-premium proxy | 0.5155 | 1.2596 | 0.9101 | 0.9071 |

Both signals underperform their own matched timing null and the every-week benchmark. The term-slope rule passes only the sample-size gate; the positive-premium rule passes sample size and daily drawdown only.

### January–November 2026 final holdout

| Rule | Trades | Base return | Stress return | Base PF | Stress PF |
|---|---:|---:|---:|---:|---:|
| VIX3M > VIX | 43 | -4.89% | -7.70% | 0.6231 | 0.4609 |
| Positive variance-premium proxy | 42 | -2.46% | -5.28% | 0.7514 | 0.5296 |
| SPY buy and hold | 1 | +7.50% | — | — | — |

All 229 scheduled sessions, 47 eligible weeks. The final partial week beginning November 30 is omitted from trading. This follow-up uses the previously cached, independently calendar-validated 2026 snapshot, without new parameter selection.

## Reproduction

Run from the repository root:

```powershell
npx.cmd tsx work/strategy-next-agent/run.ts <output-directory> <allocation-screen-evidence-directory> <historical-xnys-json> <exchange-calendars-dependency-directory>
```

The raw public Cboe CSVs and full daily NAV/evidence JSON live in the external Codex workspace `work/strategy-next-agent/`; they are reused on repeat runs. Historical SPY prices and the 2026 holdout use existing immutable Yahoo snapshots; no repeated market-data API requests.

Hashes (SHA-256):

- SPY historical snapshot: `b389bfb8836f9832898b79167d8ecd171e838fd838038e33432ca277b3a1d87a`
- SPY holdout snapshot: `32270f88bee494ad9eaccbc302082462fbfe737d4a999decfe5df133a6a85f0c`
- Cboe VIX: `f54fe722794a70702b1bce883bdf1abf827fb88d4123acf2cf8f7ed06408f586`
- Cboe VIX3M: `aa600f5ef1974ecd25260fa49dc0b6bea8fe9b13043babd258e49c6091259b54`

The positive-premium proxy uses daily realized variation and a weekly execution horizon, deliberately weaker than the high-frequency/quarterly academic setting. The term-spread strategy uses volatility indexes, not futures. Neither result disproves the published research. Adjusted daily bars are historical and can be revised; short-horizon transaction costs and overnight exposure are modeled explicitly as in the protocol. Mark-to-close drawdown cannot establish intraday risk.

Primary sources: [Cboe volatility-index histories](https://www.cboe.com/tradable-products/vix/vix-historical-data/), [Johnson (2017)](https://www.travislakejohnson.com/pdfs/Johnson%20VIXTS%202017%20%28JFQA%29.pdf), [Bollerslev and Zhou](https://www.federalreserve.gov/econres/feds/expected-stock-returns-and-variance-risk-premia.htm), and [VIX Futures as a Market Timing Indicator](https://doi.org/10.3390/jrfm12030113).
