# Original quarterly filing acceleration — rejected (2026-12-23)

Frozen `protocol.md` measures the number of exchange sessions between original reporting period end and original acceptance, relative to the strictly earlier accepted same-quarter prior-year filing. 45/48 verified identities, 865 original filings, 732 comparable timing events and 359 acceleration signals. 133 unavailable or ambiguous prior-year quarters. Original submission metadata supplied acceptance timestamps; original SEC header corroboration still pending. The proxy is neither statutory deadline violation nor earnings-release timing. No adjusted-fundamental data were used.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 288 | 288 | 71 | 71 |
| Return | +0.766% | +0.040% | +0.475% | +0.296% |
| PF | 1.090 | 1.005 | 1.209 | 1.125 |
| Daily NAV Sharpe | .086 | .012 | .260 | |
| Drawdown | 3.166% | | 1.461% | |

Historical entry counts 76/118/94; only last block positive. Matched p97.5 Sharpe .525/PF 1.723; costed SPY .780/static .760. No skipped or locked exits in either interval. Historical PF, consistency, matched, benchmark and stressed holdout gates failed, along with formal data/validation requirements. Reserved issuer cohort unopened. NVIDIA review manager unavailable, authority none, key `51d22a4857d026baec92c9abdffc34a7f1108d8996331d1da89b2b4fd7521f61`; deterministic rejection does not depend on the advisory call. No activation or orders.

## Reproduction

Use external `$base` and `lw run`.

```powershell
python work/sec-filing-timeliness/extract.py "$base" "$base\sec-gross-profitability\development" "$base\sec-filing-timeliness"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-filing-timeliness\timeliness-events.json" "$base\sec-filing-timeliness\timeliness-replay.json"
npx.cmd tsx work/sec-gross-profitability/council.ts "$base\sec-filing-timeliness\timeliness-replay.json" "$base\sec-filing-timeliness\council.json"
```

Event hash `1384d20c111860a252024be4f53ca1910ea5af29a8fcb44cc1c190a6dfb7ced1`, replay hash `a29270348884c58e69421c53d3b906c2776e3dd8fada1eb1c9cf26588f521784`.
