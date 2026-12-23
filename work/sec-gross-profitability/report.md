# Original quarterly gross profitability ranking — rejected (2026-12-23)

Frozen rules in `protocol.md`, based on the gross-profitability premium. The new development cohort consists of ranks 24–71 of the original January 2020 S&P 500 membership hash order. 45/48 identities verified via first/last filing cover; RTN and XEC have no original 10-Q during their selected membership intervals, CMA has no matched CIK lead. No substitutions. Of 865 original filings, 299 same-accession quarterly gross profit and asset observations were unambiguous. 566 did not qualify and 115 observations lacked 12 prior eligible peers. 184 ranked events, 55 high-quartile signals. Acceptance times precede the next session, with peer observations no older than 150 days and peer membership checked at decision time. All facts come from company-facts rows with original filing/accession/period, with original inline numeric reconciliation still pending. No raw execution validation or terminal settlement completeness.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 53 | 53 | 2 | 2 |
| Return | +1.525% | +1.387% | -0.082% | -0.087% |
| PF | 1.721 | 1.638 | .660 | .643 |
| Daily NAV Sharpe | .393 | .359 | -.294 | |
| Drawdown | 1.086% | | .460% | |

Historical entry counts 18/19/16. Matched issuer/block p97.5 Sharpe .499/PF 1.920; costed SPY Sharpe .780 and monthly static .760. No skipped or locked exits. Reject for historical benchmark, matched control, fold sample, incomplete coverage and negative 2026 diagnostic. Independent reserved issuer cohort remains untested and no promotion or orders. NVIDIA review reject .82, all roles available, authority none, review `40fa7f7962715869b43830030fe1ccd7e343085fd2a425af068e9453e576e075`.

## Reproduction

Use external Codex work directory as `$base`. Run with `lw run`.

```powershell
node work/sec-filing-pilot/collect.cjs "$base\sp500-membership" "$base\sec-gross-profitability\development" 24 48
python work/sec-gross-profitability/extract.py "$base" "$base\sec-gross-profitability\development"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-gross-profitability\development\profitability-events.json" "$base\sec-gross-profitability\development\profitability-replay.json"
npx.cmd tsx work/sec-gross-profitability/council.ts "$base\sec-gross-profitability\development\profitability-replay.json" "$base\sec-gross-profitability\development\council.json"
```

Collection hash `31091239b9ac0c2d511c4d14cf08699c53a96e23bc91fbf458fde86d2b8e7c94`, event hash `e283bb20db949d2159071b2823c008b70b9083803c1ec1273f9caec45e468d8c`, replay hash `c1c4cbde0c16ece0e0b9df408c1d80fd402ba718818820b578e15b075ee6144a`.
