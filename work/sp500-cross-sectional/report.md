# Historical S&P 500 cross-sectional diagnostic — December 22, 2026

All three separately frozen stock strategies rejected. The expanded historical membership universe, not a present-day list, was used. See [momentum and reversal protocol](protocol.md) and [low-beta protocol](low-beta-protocol.md). Each strategy runs 314 independent weekly calendar cycles from 2020–2025 and 48 separately initialized cycles January–November 2026.

| Metric | 6–1 momentum | 5-session reversal | Low beta |
|---|---:|---:|---:|
| Historical base return | +13.82% | +14.55% | −7.93% |
| Weekly-cycle PF | 1.116 | 1.119 | 0.914 |
| Daily NAV Sharpe | .287 | .259 | −.232 |
| Daily drawdown | 13.45% | 27.30% | 18.00% |
| Historical stress return | +7.97% | −4.74% | −10.15% |
| 2026 return | +12.36% | −2.56% | +3.29% |
| 2026 stress return | +11.71% | −5.18% | +2.85% |
| Matched-null Sharpe threshold | .414 | .046 | .571 |
| Matched-null PF threshold | 1.180 | 1.019 | 1.262 |
| Historical unresolved positions | 3 | 6 | 6 |
| Historical skipped target slots | 1 | 10 | 3 |

Costed SPY buy-and-hold over the exact same historical calendar returned +131.30%, Sharpe .780; weekly static 30% SPY/20% AGG/50% cash returned +32.25%, Sharpe .743. All three strategies missed those Sharpe thresholds and historical drawdown and PF requirements. Momentum had positive chronological holdout performance, including PF 1.495 base and 1.469 stress, but its historical stress PF 1.075 and timing-selection null fail. Reversal beat its matched random selection thresholds but failed several absolute criteria including stress and holdout. Low beta did not beat its matched null. The first historical block had at least 77 changed-selection weeks for all rules; sample-count gates passed.

The lower-bound diagnostic transfers positions with unverifiable terminal identity or non-executable bars into locked capital valued at zero, with no realized sale or assumed cash proceeds. Three momentum positions required this treatment: LB (name change with spin-off), XLNX (stock merger), ABMD (cash merger). The strategy does not get credit for corporate-action terms that this ledger has yet to model. Even positive candidates would fail current execution, full data and independent prospective validation gates. The 2026 dates have been repeatedly viewed. No broker orders or activation.

Data: 654 pinned membership intervals, 1,048,427 valid daily bars, 99.9928% membership-session coverage. Eligibility required 127 continuous valid historical sessions, with minimum 499 eligible historical names. Missing and zero-trade observations are documented in [membership coverage](../sp500-membership/report.md). As-of symbol mapping and retrospective adjustments are documented evidence, not a verified live execution feed.

The NVIDIA deep and first fast review returned invalid/unavailable structured responses. After tightening the documented output fields and versioning the council prompt, the fast review completed with all roles available, revision recommendation, and confidence .58. Persisted review key `53f6080a66c8` prefix, with execution authority none. Council comments about terminal proceeds and weak risk-adjusted performance are useful hypotheses; its reference to .00049 expectancy is the historical value, not the 2026 value. Deterministic metrics and failed gates govern.

Reproduce with external Codex workspace `work` as `$base`:

```powershell
npx.cmd tsx work/sp500-cross-sectional/run.ts "$base\sp500-membership\universe-bars.json" "$base\paper-candidate\protective-etfs.json" "$base\sp500-cross-sectional\evidence.json"
npx.cmd tsx work/sp500-cross-sectional/run.ts "$base\sp500-membership\universe-bars.json" "$base\paper-candidate\protective-etfs.json" "$base\sp500-cross-sectional\low-beta-evidence.json" low_beta
npx.cmd tsx work/sp500-cross-sectional/council.ts "$base\sp500-cross-sectional\evidence.json" "$base\sp500-cross-sectional\council-v2.json" fast
npx.cmd tsc -p work/sp500-cross-sectional/tsconfig.json --noEmit
```

Evidence SHA256: `fdc22c4c1f7aace71947362acab9fa4a3c270e0d72e4df379175c31fca40a376` (momentum/reversal), `581fe6f6359aaee59749c2fa0ab791132acedd025c3ad536de71a813019779d9` (low beta). TypeScript validation passed.

## Terminal proceeds sensitivity

Verified primary-source terms for all 17 held-exit examples and retrieved all corresponding prior raw and successor executable marks. The [terminal sensitivity protocol](terminal-sensitivity-protocol.md) assumes availability one regular session after mergers/spin-offs and same-day for ordinary removals and simple renames. It converts adjusted shares into raw underlying shares, accounts for unconditional consideration, marks pending claims at zero until assumed settlement, and treats ABMD's nontransferable contingent value right as unresolved. Actual settlement timing and fractions remain unverified. It does not apply matched-control comparisons to the changed proceeds model.

| Strategy | Base | PF | Sharpe | DD | Stress | 2026 | Historical known settlement events | Remaining locked positions |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Momentum | +19.41% | 1.16 | .38 | 12.71% | +13.27% | +12.36% | 3 | 0 |
| Reversal | +26.23% | 1.19 | .41 | 26.14% | +5.05% | −1.13% | 6 | 0 |
| Low beta | +1.36% | 1.03 | .07 | 10.95% | −1.07% | +4.73% | 6 | 0 |

The revised proceeds diagnostic improves historical results without lifting any candidate to the historical PF 1.20 gate or either benchmark Sharpe. The cash and stock event model remains assumption-based, and the baseline matched-control results remain the only comparable control evidence. No promotion. The process identified an upstream removal-reason error for XEC: it continued trading after its March 2020 index demotion and did not enter its eventual merger until 2021. See the [primary-source held-exit audit](../sp500-membership/held-exit-audit.md).

```powershell
npx.cmd tsx work/sp500-membership/terminal-marks.ts "$base\sp500-membership\universe-bars.json" "$base\sp500-membership\terminal-marks.json"
npx.cmd tsx work/sp500-cross-sectional/run.ts "$base\sp500-membership\universe-bars.json" "$base\paper-candidate\protective-etfs.json" "$base\sp500-cross-sectional\terminal-sensitivity.json" terminal_sensitivity "$base\sp500-membership\terminal-marks.json"
```
