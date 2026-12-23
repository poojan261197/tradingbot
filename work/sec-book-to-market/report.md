# Original quarterly book-to-market — rejected (2026-12-23)

Frozen `protocol.md`. Original positive stockholders' equity divided by same-accession common share count times the actual earlier identity-scoped raw close. 45/48 issuer identities verified; 12 excluded for multiple endpoint cover symbols. Among 613 filings of remaining issuers, 540 eligible book-to-market inputs, 482 ranked events, 123 high-quartile signals. Exclusions: 34 missing/ambiguous equity or shares, 39 nonpositive equity/shares, 58 insufficient prior peers. Original inline numerical reconciliation and economic share-class/split validation pending. No missing raw valuation closes among those otherwise eligible.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 104 | 104 | 16 | 16 |
| Return | +3.339% | +3.064% | +1.130% | +1.088% |
| PF | 1.492 | 1.445 | 7.827 | 7.206 |
| Daily NAV Sharpe | .328 | .302 | 1.573 | |
| Drawdown | 3.366% | | .377% | |

Historical entry counts 36/38/30, all positive continuous diagnostic blocks. Matched p97.5 Sharpe .349/PF 1.510, costed SPY .780/static .760. Three skipped historical entries and two zero lower-bound unresolved exits (CXO 2021-01-19 and RE 2023-07-10); no 2026 skipped/locked. Reject historical benchmark, matched, data/execution and fresh holdout gates despite positive viewed 2026. Council reject .62, all roles available, authority none, key `3cba768d6e93c5e8b6aee49188d2042651d6c92269541a7f866c383cb850c21e`. Council mixed historical stressed PF and 2026 stressed PF; deterministic figures above govern. Reserved issuer cohort unopened, no promotion or orders.

## Raw daily execution data progress

Extended the source-aware historical SIP downloader with `raw` adjustment and optional verified-issuer cohort, preserving the adjusted cache. 25 bounded historical-data calls, 45/45 identity-scoped snapshots, no request failures. 71,952/71,954 valid expected membership sessions, two missing CXO merger-window bars 2021-01-19/20. All 1,669 nonlocked entry/exit marks across five SEC development-cohort research replays were present and positive-trade validated (gross profitability 110, asset growth 327, repurchase 276, timeliness 718, book-to-market 238). Five locked exits require separate terminal settlement economic audit: CAG 2026-06-30; FB 2022-06-09; RHI 2024-06-24; CXO 2021-01-19; RE 2023-07-10. Raw bar availability is an execution-data audit, with adjusted portfolio replay and no complete corporate-action cash ledger yet.

## Reproduction

Run with `lw run`, the existing external `$base`, and paper market-data credentials only.

```powershell
npx.cmd tsx work/sp500-membership/backfill.ts "$base\sp500-membership" 1000 raw "$base\sec-gross-profitability\development\filing-events.json"
python work/sec-book-to-market/extract.py "$base" "$base\sec-gross-profitability\development" "$base\sec-book-to-market"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-book-to-market\book-to-market-events.json" "$base\sec-book-to-market\book-to-market-replay.json"
npx.cmd tsx work/sec-gross-profitability/council.ts "$base\sec-book-to-market\book-to-market-replay.json" "$base\sec-book-to-market\council.json"
```

`audit_raw.py` takes `$base` and any of the five development replay JSON paths, emits raw mark availability/known locks. Event SHA256 `745be1d69c42ea2bcc183987a22872366fb970cd7890f5159195d09de1714d53`, replay `54263f933b7093d3711fe1bc1d5187c10bc2bf4c2342944a6fddc5c1822dbb29`.
