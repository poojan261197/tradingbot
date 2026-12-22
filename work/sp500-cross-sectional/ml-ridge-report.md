# Frozen walk-forward ridge learner — 2026-12-22

Rejected. The [frozen protocol](ml-ridge-protocol.md) used six ranked price features, 104 completed training weeks, and weekly refitting with every training exit strictly earlier than each order date. The decision artifact records all 257 predictions, coefficient vectors, training dates and label counts. There were 181,576 established training/diagnostic labels and 223 unresolved labels, disclosed and excluded from coefficient estimation. No future label was used to rank its own week.

| Metric | 2022–2025 | 2026 chronological holdout |
|---|---:|---:|
| Base return | −17.29% | +4.42% |
| Weekly PF | 0.837 | 1.162 |
| Base daily Sharpe | −0.457 | — |
| Historical drawdown | 24.33% | — |
| Stress return | −24.95% | +3.41% |
| Weeks | 209 | 48 |

Historical changed-selection weeks were 103 and 105. The matched retention 98.75th percentile Sharpe/PF thresholds were −.005/.997; SPY and the static allocation Sharpe benchmarks were .676 and .613. Four historical target slots were skipped, no held positions were locked. Fresh 2026 stress PF 1.131 misses the 1.15 gate; the historical performance, benchmark, null and data-quality failures are decisive. The 2026 period is repeatedly viewed. Do not tune or promote this model from its holdout result.

Reproduce from the repository with `$base` pointing to the external Codex workspace's work directory:

```powershell
python work/sp500-cross-sectional/ml-ridge.py "$base\sp500-membership\universe-bars.json" "$base\sp500-cross-sectional\ml-decisions.json"
npx.cmd tsx work/sp500-cross-sectional/run.ts "$base\sp500-membership\universe-bars.json" "$base\paper-candidate\protective-etfs.json" "$base\sp500-cross-sectional\ml-evidence.json" ml_ridge "$base\sp500-cross-sectional\ml-decisions.json"
npx.cmd tsc -p work/sp500-cross-sectional/tsconfig.json --noEmit
```

Evidence SHA256 `31dd7d07970b12ba0c679895b19498ca6ad6939b9446addf4202b903173c045f`. Python used installed NumPy 2.4.2. TypeScript check passed; no broker orders.
