# Weekly low-volatility sector selection — December 22, 2026

Reject for paper promotion. The frozen rule ranked eight sector ETFs each week on 63 prior completed daily returns, allocating 10% to each of the three lowest-volatility funds, 20% AGG and 50% cash. See the [prespecified protocol](protocol.md). All cached adjusted-price series matched the exact 5,512-session calendar for their respective coverage windows. No broker calls or new data downloads.

| Metric | 2009–25 base | 2009–25 stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Portfolio return | +87.37% | +80.39% | +0.65% | +0.23% |
| Weekly NAV-cycle PF | 1.405 | 1.378 | 1.071 | 1.029 |
| Daily NAV Sharpe | .869 | .817 | .192 | .081 |
| Maximum daily drawdown | 9.25% | 9.33% | 3.49% | 3.62% |
| Weekly cycles | 888 | 888 | 49 | 49 |
| Distinct changed-selection weeks | 163 | 163 | 15 | 15 |
| Delta orders, including liquidation | 3,720 | 3,720 | 211 | 211 |

All four historical calendar blocks were positive (+20.29%, +15.41%, +24.09% and +8.76% respectively), but there were only 9/52/44/58 changed-selection weeks. The first block fails the independent-change minimum of 30. Post-publication 2012–25 returned +60.15%.

| Comparator | Historical return | Daily NAV Sharpe |
|---|---:|---:|
| SPY buy-and-hold | +934.03% | .859 |
| Monthly static 30% SPY/20% AGG/50% cash | +129.83% | .940 |
| Weekly static allocation | +129.17% | .925 |
| Weekly equal-sector allocation | +109.55% | .861 |
| Circular time-shift null, 95th percentile | — | .988 |
| Fixed sector-label null, 95th percentile | — | .950 |

The 887 timing shifts and 256 fixed label permutations preserve the target-selection sequence or its shape. Their 95th percentile weekly-cycle PF values are 1.485 and 1.466, respectively; the candidate misses both. Empirical upper-tail Sharpe fractions are .438 and .284. These are conditional diagnostics. The candidate also fails the static benchmark's risk-adjusted return and 2026 PF >=1.15 requirement. Repeated 2026 use across other research means this chronological split is not prospective evidence. No parameter revisions or activation are justified by these results.

Reproduce from the repository, with `$base` pointing to the external Codex workspace's `work` directory:

```powershell
npx.cmd tsx work/next-hypothesis-dec22/run.ts "$base\paper-candidate\etf-adjusted-2005-2026.json" "$base\paper-candidate\protective-etfs.json" "$base\etf-pairs\xnys.json" "$base\data-repair\xnys-2020-2026.json" "$base\next-hypothesis-dec22\evidence.json"
npx.cmd tsc -p work/next-hypothesis-dec22/tsconfig.json --noEmit
```

TypeScript verification passed. Evidence contains frozen scores, sample counts, costs, gate outcomes, and input hashes. Its SHA-256 is `d36eb46a44db2e170b73e01716c758d570f9552db250afd13ad9a82ac78c57ca`. Evidence and source price snapshots remain outside Git. The ETF rule is an adaptation of published equity low-volatility research, not a replication of its historical individual-stock portfolios.
