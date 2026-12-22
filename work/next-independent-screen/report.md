# ETF channel breakout — December 22, 2026

Two completed-close channel breakout adaptations screened under the frozen [protocol](protocol.md). Both rejected. The pre-existing adjusted Yahoo snapshot was reused without new data downloads. Its SHA-256 matches the existing defensive-allocation benchmark evidence: `9408024b7d094ddfc2089d27bd4235729c21102624a1512a119c8a256db37396`. All twelve ETFs have the same validated 4,928-session calendar beginning May 2007. Evaluation starts in 2009.

| Metric | 20/10 channel | 55/20 channel |
|---|---:|---:|
| Historical trades, 2009–2025 | 957 | 470 |
| Return, 10 bps per side + $1 | +38.68% | +41.54% |
| Profit factor | 1.319 | 1.561 |
| Win rate | 40.96% | 48.09% |
| Daily NAV Sharpe | 0.379 | 0.425 |
| Max drawdown | 7.45% | 7.25% |
| Profitable blocks | 3/4 | 3/4 |
| Stress return, 20 bps per side + $1 | +18.16% | +30.99% |
| Stress PF | 1.149 | 1.409 |
| Chronological 2026 return | +1.99% | +0.97% |
| Chronological 2026 stress return | +1.15% | +0.54% |
| Chronological 2026 stress PF | 1.198 | 1.126 |
| Matched-null Sharpe, 97.5th percentile | 0.930 | 1.017 |
| Matched-null PF, 97.5th percentile | 1.907 | 2.655 |
| Empirical upper-tail Sharpe probability | .973 | .994 |

Block returns for 2009–12, 2013–16, 2017–20 and 2021–25 respectively: 20/10 +11.89%, −0.68%, +23.98%, +0.66%; 55/20 +14.43%, −2.79%, +16.77%, +8.97%. Both failed the minimum Sharpe benchmark comparison (SPY 0.859 and static 30% SPY / 20% AGG / 50% cash 0.940). Both also failed the predeclared simulated timing control (1,000 random circular shifts per variant, at least 317 admissible offsets for each sleeve/block). The 20/10 rule additionally missed the 48% win-rate and historical stress-PF gates; the 55/20 rule failed the stressed 2026 PF threshold of 1.15. Neither can qualify for formal broker-paper activation.

The diversified sleeve allocation contained drawdowns but the signal timing did not justify the allocation against controls. Fixed fund selection is conditional on surviving ETFs, with distributions reflected by adjusted historical prices. Neither historical nor previously viewed 2026 data constitutes a new prospective out-of-sample experiment. No parameter tuning or live orders performed.

Reproduction from the repository, with `$base` set to the external Codex workspace's `work` directory:

```powershell
npx.cmd tsx work/next-independent-screen/run.ts "$base\paper-candidate\protective-etfs.json" "$base\etf-pairs\xnys.json" "$base\data-repair\xnys-2020-2026.json" "$base\paper-candidate\protective-allocation-evidence.json" "$base\next-independent-screen\evidence.json"
npx.cmd tsc -p work/next-independent-screen/tsconfig.json --noEmit
```

The full replay output (trade schedules, metrics, gate decisions) remains outside Git in `work/next-independent-screen/evidence.json` within the Codex workspace. A repeat run generated the identical SHA-256 `af23f6918fb1b8b2f7c4f9c322161e0c11f1caf3c2a97ed8a9edfb5b9df427cd`. TypeScript checking passes. The [original 20/10 and 55/20 reference rules](https://www.tradingwithrayner.com/wp-content/uploads/2014/11/OriginalTurtleRules.pdf) were adapted to observable completed-bar and ETF-only execution as documented before replay.

The NVIDIA council reviewed the frozen 55/20 evidence, returning reject with 0.95 confidence and an unavailable risk role. The persisted review key begins `ab02596bd9b4`. Execution authority is none. It agreed that benchmark and timing-control underperformance and weak stress results were disqualifying. Its asserted statistical indistinguishability of Sharpe from zero was not established by a separate significance test, so use the deterministic results.

Reproduce or retrieve the cached review with `npx.cmd tsx work/next-independent-screen/council.ts "$base\next-independent-screen\evidence.json" "$base\next-independent-screen\council.json"`.
