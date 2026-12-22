# VIX-conditioned small-cap rotation — 2026-12-22

Decision: reject the frozen [protocol](protocol.md). The rule earns positive returns at base and stress costs, but has excessive drawdown, lower risk-adjusted returns than the existing static paper benchmark, fails the matched timing control and produces too few independent rotations.

| Metric | Base 2009–2025 | Stress 2009–2025 | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Return | +135.09% | +129.80% | +1.64% | +1.41% |
| Profit factor (monthly NAV cycles) | 2.068 | 2.030 | 1.408 | 1.345 |
| Daily Sharpe | 0.857 | 0.835 | 0.373 | 0.324 |
| Daily max drawdown | 14.39% | 14.75% | 3.48% | 3.49% |
| Monthly cycles | 204 | 204 | 11 | 11 |
| Rotation switches | 33 | 33 | 2 | 2 |

All four historical blocks were positive, with seven, four, nine and thirteen switches respectively. The $100,000 replay made 443 delta orders and assigned the small-cap sleeve in 23.04% of historical months. The post-publication 2023–2025 subset returned +24.01% with zero size rotations. Its gains cannot establish the quality of the conditional signal.

Costed calendar Sharpe comparisons: SPY 0.859, the 30% SPY/20% AGG/50% cash paper-control allocation 0.940, and the static average-exposure mixture 0.875, versus 0.857 for rotation. The existing static benchmark reproduced exactly, including +129.83% historical return and 11.11% max drawdown. All 203 nonzero circular shifts produced a 95th percentile timing-null Sharpe of 0.904 and monthly PF of 2.120. The candidate misses both thresholds, the 12% drawdown gate and the independent-rotation sample threshold. No orders or activation.

Data reused from the cached [Cboe VIX history](https://www.cboe.com/tradable-products/vix/vix-historical-data/) and adjusted Yahoo ETF snapshot. The protocol adapts the conditional-premium finding reported by [Bansal, Connolly and Stivers (2022)](https://doi.org/10.1002/fut.22343). It tests a sparse ETF allocation rather than their equity factor portfolios. Adjusted quotes are revisable, and 2026 was already used for other strategy research, so its chronological separation alone cannot establish a fresh prospective test.

Reproduce with the external Codex workspace's `work` directory as `$base`:

```powershell
npx.cmd tsx work/vix-size-rotation/run.ts "$base\paper-candidate\protective-etfs.json" "$base\strategy-next-agent\VIX_History.csv" "$base\etf-pairs\xnys.json" "$base\data-repair\xnys-2020-2026.json" "$base\vix-size-rotation\evidence.json"
npx.cmd tsc -p work/vix-size-rotation/tsconfig.json --noEmit
```

The evidence records all monthly signal dates, thresholds, regimes and deterministic gates. Source hashes:

- ETF snapshot: `9408024b7d094ddfc2089d27bd4235729c21102624a1512a119c8a256db37396`
- VIX CSV: `f54fe722794a70702b1bce883bdf1abf827fb88d4123acf2cf8f7ed06408f586`
