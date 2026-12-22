# Sector ETF market-residual momentum results

## Decision

Reject the frozen [protocol](protocol.md). The long-only sector allocation had positive historical and chronological holdout returns with low portfolio drawdown. It failed the static paper benchmark, both matched null controls, and two blocks' independent selection-change sample requirement.

| Metric | 2009–25 base | 2009–25 stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Return | +123.44% | +116.43% | +4.33% | +4.07% |
| Monthly PF | 2.173 | 2.110 | 1.926 | 1.844 |
| Calendar NAV Sharpe | 0.919 | 0.883 | 1.138 | 1.070 |
| Daily max drawdown | 9.93% | 9.94% | 3.64% | 3.64% |
| Monthly portfolio cycles | 204 | 204 | 11 | 11 |
| Changed-selection months | 121 | 121 | 5 | 5 |

The four historical blocks returned +23.77%, +17.53%, +21.27% and +26.66%, with independent changed-selection counts 28, 31, 29 and 33, respectively. There were 964 delta orders. Post-publication 2012–25 return was +82.96%, Sharpe 0.879. Portfolio monthly PF is on marked NAV return cycles, not independent closed trades.

| Historical benchmark | Return | Calendar NAV Sharpe |
|---|---:|---:|
| SPY buy and hold | +934.03% | 0.859 |
| Static 30% SPY / 20% AGG | +129.83% | 0.940 |
| Equal sector 30% / 20% AGG | +116.65% | 0.914 |
| Raw momentum 30% / 20% AGG | +104.99% | 0.831 |

The prior static paper comparator reproduced exactly. The 203 timing shifts produced a 95th percentile Sharpe of 1.154 and PF 2.585. The 256 sector-label permutations produced Sharpe 0.968 and PF 2.267 at the 95th percentile. Upper-tail Sharpe fractions were 0.221 and 0.206, respectively. Candidate performance fails both controls. No broker orders or activation.

This is an ETF and single-market-factor adaptation of [Blitz, Huij and Martens (2011)](https://doi.org/10.1016/j.jempfin.2011.01.003), with eight fixed surviving sector ETFs and Yahoo dividend-adjusted price series. All 5,512 expected sessions were verified for the sector universe, and AGG's shorter warmup snapshot matches its expected calendar. Historical prices are revisable and the 2026 period has been explored for other hypotheses, so prospective confirmation is still necessary.

## Reproduction

Use the external Codex workspace's `work` directory as `$base`:

```powershell
npx.cmd tsx work/residual-momentum-screen/run.ts "$base\paper-candidate\etf-adjusted-2005-2026.json" "$base\paper-candidate\protective-etfs.json" "$base\etf-pairs\xnys.json" "$base\data-repair\xnys-2020-2026.json" "$base\residual-momentum-screen\evidence.json"
npx.cmd tsc -p work/residual-momentum-screen/tsconfig.json --noEmit
```

Full evidence and monthly signal scores remain outside Git in `work/residual-momentum-screen/evidence.json`. Evidence SHA-256 `e2fbc8dcc711a5d7b73aeca2e4ceada156350844ca50d917bba0086955ce8b69`. No market API or NVIDIA calls were needed for this screen.
