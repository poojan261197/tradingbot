# 52-week closing-high proximity — rejected (2026-12-23)

Frozen weekly reference-price rank in `high-proximity-protocol.md`; 20 selected historical members, with complete 252-session adjusted closing history and no future membership checks. Reused the same weekly stock-portfolio replay and costed benchmarks without changing earlier families. Matched selection controls use the same eligibility pools and retention, 256 seeded paths, p99 PF/Sharpe.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Return | -25.181% | -34.961% | -5.783% | -7.838% |
| Weekly-cycle PF | .734 | .626 | .706 | |
| Daily NAV Sharpe | -.777 | | | |
| Drawdown | 28.344% | | | |

314 historical weekly cycles, changed weeks 104/104/105, all three blocks negative; 47 changed weeks in the 2026 diagnostic. Costed SPY .780, weekly static .743; matched p99 Sharpe .210 and PF 1.090, no retention mismatch. Eight historical and three 2026 unresolved held exits valued at zero as downside sensitivities. No absolute, benchmark, matched, risk, cost, holdout or data qualification. No paper activation. Council rejected .88, all roles available, authority none, key `e07e512c475097f90bdfa8731e08b41482d0461406a37c66caa317601c26c48d`. Council cited a 50% win-rate threshold; the frozen pilot's actual gate is 48% and passed. Deterministic gates govern.

## Reproduction

Run via `lw run` against external Codex `$base`.

```powershell
npx.cmd tsx work/sp500-cross-sectional/run.ts "$base\sp500-membership\universe-bars.json" "$base\paper-candidate\protective-etfs.json" "$base\sp500-cross-sectional\high-proximity.json" high_proximity
npx.cmd tsx work/sp500-cross-sectional/council.ts "$base\sp500-cross-sectional\high-proximity.json" "$base\sp500-cross-sectional\high-proximity-council.json" fast
```

Evidence hash `ad78739af548547651602d9a324997f7fe671080ec759b3c897483727035f03c`.
