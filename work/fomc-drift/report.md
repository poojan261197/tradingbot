# Scheduled pre-FOMC SPY drift — December 22, 2026

Both frozen rules rejected for broker-paper activation. The prior-session strategy shows historical timing evidence, but the edge disappears under stress costs and reverses in the chronological holdout. The morning-only rule loses money.

| Metric | Prior afternoon → 13:55 | Meeting morning → 13:55 |
|---|---:|---:|
| Trades, 2020–2025 | 47 | 47 |
| Base return | +4.81% | −4.88% |
| Base PF | 1.460 | 0.393 |
| Base daily Sharpe | 0.340 | −1.058 |
| Intraday drawdown | 4.04% | 5.77% |
| Positive two-year blocks | 1/3 | 0/3 |
| Stress return | −4.60% | −13.42% |
| Stress PF | 0.708 | 0.069 |
| January–November 2026 return | −2.72% | −2.50% |
| 2026 stress return | −4.07% | −3.85% |
| 2026 trades | 7 | 7 |
| Matched-null PF, 97.5th percentile | 1.314 | 0.773 |
| Matched-null daily Sharpe, 97.5th percentile | 0.274 | −0.263 |
| Matched-null Sharpe empirical upper tail | 0.013 | 0.756 |

SPY adjusted costed buy-and-hold on the same 2020–2025 calendar returned +129.54%, daily Sharpe 0.774. The overnight rule beat both matched timing thresholds, with a small conditional empirical upper-tail fraction, but failed sample, stability, benchmark, cost-stress and holdout gates. Each historical block has only 15–16 independent announcements. Morning-only failed performance and sample gates. Do not retune the windows using these results, count concurrent ETF positions as additional independent events, or promote either rule. The conditional control is diagnostic, not a guarantee of significance across changing market regimes or repeated strategy searches.

All 54 scheduled events through November 2026 were eligible. The source calendar contains 1,737 XNYS sessions, 1,733 complete in canonical SIP; the four March 2020 halt sessions were excluded without synthesis. Each simulated trade uses fixed open prices and exits five minutes before the scheduled announcement. Raw ETF distributions are omitted in active fills; SPY benchmark uses adjusted data. No new price API calls. The official calendars and paper references are in the frozen [protocol](protocol.md).

Reproduce from the repository root, with `$base` pointing to the external Codex workspace's `work` directory:

```powershell
npx.cmd tsx work/fomc-drift/run.ts "$base\data-repair\xnys-2020-2026.json" "$base\paper-candidate\protective-etfs.json" "$base\fomc-drift\evidence.json"
npx.cmd tsc -p work/fomc-drift/tsconfig.json --noEmit
```

Full replay evidence, economic assumptions, selected event dates, match counts and hashes remain in the external Codex evidence file. The TypeScript check passed.
