# Original common-stock repurchase intensity — rejected (2026-12-23)

Frozen in `protocol.md`. Actual original same-accession cash paid for common-stock repurchases normalized to assets and observed fiscal duration. Same 48-issuer development cohort (45 verified), 865 original 10-Q accessions, 623 qualifying facts, 572 eligible ranked events, 143 high-quartile signals. 242 missing/ambiguous repurchase or assets, 51 insufficient peers; no substituted facts or identities. Original inline numerical validation pending. The earlier gross-profitability extractor was extended to reuse peer-ranking logic; its default output hash reproduced exactly.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 122 | 122 | 17 | 17 |
| Return | +3.254% | +2.933% | +1.816% | +1.769% |
| PF | 1.410 | 1.364 | 4.444 | 4.269 |
| Daily NAV Sharpe | .364 | .330 | 1.339 | |
| Drawdown | 3.498% | | .854% | |

Historical entry counts 43/40/39, only first block positive. Matched p97.5 Sharpe .658/PF 1.922, costed SPY .780/static .760. Historical 3 skipped and 2 locked exits (zero downside marks), 2026 one skipped, no locked exits. Reject historical benchmark, matched, consistency, data and fresh temporal gates despite positive viewed 2026 diagnostic. Reserved issuer cohort remains unopened; no promotion or orders.

Corrected NVIDIA review reject .58, all roles available, authority none, key `3726f1875fa8d4d218eda16fd9b7c1f6ba2c54df85893b65522761f3d33cccaf`. An initial advisory review `fa384004121a` used the old gross-profitability description due to an adapter edit error and is invalid; use the corrected evidence-linked review only. Neither had execution authority.

## Reproduction

Run with `lw run` against external `$base`.

```powershell
python work/sec-gross-profitability/extract.py "$base" "$base\sec-gross-profitability\development" repurchase "$base\sec-repurchase-intensity"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-repurchase-intensity\repurchase-events.json" "$base\sec-repurchase-intensity\repurchase-replay.json"
npx.cmd tsx work/sec-gross-profitability/council.ts "$base\sec-repurchase-intensity\repurchase-replay.json" "$base\sec-repurchase-intensity\council-corrected.json"
```

Event hash `477deb429d1bf42e4491315e1abdfdd22c2be80abe632c825e595095775eb815`, replay `65028885233623e849e46fbd95995cfd1d7b5b005956ed875187039aa44608e4`.
