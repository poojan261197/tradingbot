# Original operating cash-flow yield — rejected (2026-12-23)

Frozen `protocol.md` adapts the cash-flow-to-price characteristic to original reported operating cash flow, annualized by the actual 70–290-day duration and divided by same-accession original share count times identity-scoped earlier raw close. Reused book-to-market cohort, verified identities and raw source; twelve multiple-cover-symbol issuers excluded. Among 613 filings of remaining issuers, 561 available valid yields, 508 ranked events, 145 high-quartile signals. 52 missing/ambiguous flow or shares, 53 insufficient peers. Original numeric inline and share-class/split validation pending. Prior book-to-market event hash reproduced exactly after sharing the extractor.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 128 | 128 | 16 | 16 |
| Return | +1.649% | +1.321% | +0.826% | +0.784% |
| PF | 1.168 | 1.133 | 2.136 | 2.065 |
| Daily NAV Sharpe | .151 | .123 | 1.139 | |
| Drawdown | 4.092% | | .579% | |

Historical 44/45/39 entry counts, two positive blocks. Matched p97.5 Sharpe .357/PF 1.446, SPY .780/static .760. Historical no skipped, three locked exits (ADS 2020-06-22, CXO 2021-01-19, RE 2023-07-10) valued at zero with no proceeds; 2026 one skipped and no locked. 285/285 ordinary raw entry/exit marks checked; total across six development cohort replays 1,954/1,954. Reject historical PF, stress PF, benchmark, matched, data/execution and fresh holdout gates despite positive 2026 diagnostic. NVIDIA reject .48, authority none, all roles available, key `fcd77ffe47cdc4c9a5fd063760f1e251b6561c05a8d65e0433565ee09e24e922`. No paper orders; reserved cohort unopened.

## Reproduction

Use external `$base` and `lw run`.

```powershell
python work/sec-book-to-market/extract.py "$base" "$base\sec-gross-profitability\development" "$base\sec-cash-flow-yield" cash_flow
python work/sec-filing-pilot/replay.py "$base" "$base\sec-cash-flow-yield\cash-flow-yield-events.json" "$base\sec-cash-flow-yield\cash-flow-yield-replay.json"
npx.cmd tsx work/sec-gross-profitability/council.ts "$base\sec-cash-flow-yield\cash-flow-yield-replay.json" "$base\sec-cash-flow-yield\council.json"
python work/sec-book-to-market/audit_raw.py "$base" "$base\sec-cash-flow-yield\cash-flow-yield-replay.json"
```

Event hash `24bf97c0a652b63b3ec0b860c45bb59653b60658b6ecb66e2970329e0631f919`, replay `b3016986978d1cfafd3701a061a1118a5e03e551bd124f4c8af9d1bd6e5884d0`.
