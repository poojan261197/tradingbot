# Original quarterly asset-growth ranking — rejected (2026-12-23)

Frozen `protocol.md` adapts the published annual asset-growth effect to original quarterly figures. 45/48 development identities verified as in the gross-profitability pilot; 865 filing accessions, 724 valid same-quarter year-over-year original asset pairs, 687 events with at least 12 active earlier peers, 168 low-quartile signals. Exclusions: 134 missing/ambiguous prior-year report, 7 missing/ambiguous positive assets, 37 fewer than 12 peers. Three identities unverified, no replacements. Original numeric inline cross-checks remain pending. Gross profitability ranks or returns are not inputs.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 140 | 140 | 24 | 24 |
| Return | +7.833% | +7.442% | -0.263% | -0.322% |
| PF | 2.406 | 2.303 | .890 | .867 |
| Daily NAV Sharpe | .874 | .833 | -.150 | -.187 |
| Drawdown | 1.861% | | 1.954% | |

Historical counts 26/60/54, all positive blocks, matched p97.5 Sharpe .790/PF 2.311, costed SPY .780, static .760. Historical base clears these benchmark and matched numerical diagnostics, but the earliest fold misses minimum sample. Three historical entries skipped; 2026 one skipped and one CAG unresolved held exit valued at zero, a downside sensitivity with no verified sale proceeds. This mark materially limits interpretation of 2026 performance. Data, independent fold/sample, 2026, and fresh holdout gates remain unmet. Reserved issuer cohort unopened, no orders or promotion. NVIDIA council reject .72 with all roles available, authority none, key `afdd371cec05e98316a612eb7e8c871f064a97abd7753d29bb3b29e1c734a302`.

## Reproduction

Run against the same external `$base` with `lw run`.

```powershell
python work/sec-asset-growth/extract.py "$base" "$base\sec-gross-profitability\development" "$base\sec-asset-growth"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-asset-growth\asset-growth-events.json" "$base\sec-asset-growth\asset-growth-replay.json"
npx.cmd tsx work/sec-asset-growth/council.ts "$base\sec-asset-growth\asset-growth-replay.json" "$base\sec-asset-growth\council.json"
```

Event SHA256 `ca259e342f668980a1a15062c9f6a553b8293492d6b2a1040e2835fb0f18d8c5`, replay `aa6c5ca7b15e4832d04ef73a3ba96c07612110df363e65c3d763a2833124d84f`.
