# Original earnings release and 10-Q disclosure screens, December 23, 2026

Both [frozen hypotheses](protocol.md) failed promotion requirements. The original-filing dataset is reusable. SEC [Form 8-K guidance](https://www.sec.gov/rules-regulations/staff-guidance/corporation-finance-interpretations-cfis/exchange-act-form-8-k) and the [delayed disclosure study](https://ideas.repec.org/a/spr/reaccs/v25y2020i1d10.1007_s11142-019-09519-7.html) motivate investigating later incremental disclosures. SEC acceptance is a conservative available timestamp and may follow the actual press release. The absence of operating cash-flow wording in readable exhibits cannot establish that the information was never disclosed elsewhere.

## Evidence quality

- 538 original 8-K Item 2.02 filings from 24 already-audited CIK/security intervals. All 538 complete original submissions matched accession, CIK, form and the local SEC acceptance header; 532 included readable earnings/results release exhibits. Raw source cache is approximately 1.01 GB, outside Git.
- 384 original 10-Qs encountered 352 exact date-evidenced earlier release links and 351 comparable YTD CFO pairs. Unlinked: 17 without candidate, 10 with multiple candidates, 5 without express fiscal-period evidence. Of the linked releases, 275 contain cash-flow wording, leaving 77 eligible for the release-text absence proxy and 42 positive growth signals. All 77 eligible CFO pairs independently reconciled to original inline 10-Q XBRL values, unsegmented periods and USD units. This does not validate actual disclosure novelty.
- The release-reaction schedule has 532 eligible events, 116 positive signals, with no future-10-Q requirement. The shared daily NAV simulator reproduced the prior SEC EPS evidence SHA256 exactly. Both new schemes used 10 bps/side plus $1, 20 bps stress, and 256 matched event-selection sequences per candidate. Two hypotheses use p97.5 historical control thresholds.

| Historical 2020–25 | Original 8-K reaction | Incremental CFO proxy |
|---|---:|---:|
| Trades | 102 | 38 |
| Trades per two-year block | 41 / 40 / 21 | 16 / 12 / 10 |
| Return | +0.459% | +0.055% |
| Trade PF | 1.180 | 1.088 |
| Daily NAV Sharpe | 0.205 | 0.077 |
| Max drawdown | 1.171% | 0.273% |
| Stress return | +0.202% | -0.041% |
| Stress PF | 1.076 | 0.940 |
| Matched p97.5 Sharpe | 0.401 | 0.462 |
| Matched p97.5 PF | 1.392 | 1.810 |
| Jan–Nov 2026 base return | +0.094% | +0.023% |
| Jan–Nov 2026 stress return | +0.059% | +0.013% |
| Jan–Nov 2026 trades | 14 | 4 |

Both candidates have zero skipped or locked historical executions, so the prior rename sensitivity is unchanged. Costed SPY historical Sharpe 0.780 and static 30/20/50 Sharpe 0.760 decisively exceed both. Release continuation fails PF, two-year fold sample, cost PF, benchmark and matched null. The CFO proxy fails win rate, PF, sample, positive blocks, cost stress, benchmark and matched null. The 2026 diagnosis is repeatedly viewed, with insufficient samples. These are rejected candidates; no active paper activation.

NVIDIA fast advisory review completed with all roles available, reject confidence 0.42, execution authority none, review key `65c2d41c1f7e1e69f4a401c2988585d235fbf41f5dcf79b8d73f9086d759524f`. The council conflated positive blocks with gate passes and base with stressed returns; deterministic figures govern.

## Reproduction

Use the external Codex `work` directory as `$base` and run via `lw run` as specified in the repo instructions.

```powershell
node work/sec-earnings-release/collect.cjs "$base\sec-filing-pilot" "$base\sec-earnings-release"
python work/sec-earnings-release/extract.py "$base" "$base\sec-filing-pilot" "$base\sec-earnings-release"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-earnings-release\release_reaction-events.json" "$base\sec-earnings-release\release_reaction-replay.json"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-earnings-release\incremental_cfo-events.json" "$base\sec-earnings-release\incremental_cfo-replay.json"
node work/sec-earnings-release/audit-cfo.cjs "$base\sec-filing-pilot" "$base\sec-earnings-release"
python work/sec-earnings-release/audit-cfo.py "$base\sec-earnings-release"
npx.cmd tsx work/sec-earnings-release/council.ts "$base\sec-earnings-release\release_reaction-replay.json" "$base\sec-earnings-release\incremental_cfo-replay.json" "$base\sec-earnings-release\council.json"
```

Original submission manifest SHA256 `ba03fcef49383f1d17bb2cf0fbc751253599fe19605994a46c294afcac35a5c4`. Release replay SHA256 `6be63dfdceab830fbc7b8df89c511d8315d51bffa12684343bbd8826263d4ce2`; CFO replay SHA256 `e85264409516358787f2fe97786ff62a94dd3e47b31af2d6191916a57fba0e3f`. Cache and audit JSON remain outside the repository.

Next independent hypothesis: changes in the qualitative MD&A section of original 10-Qs, measured using a financial-language dictionary published before the historical test and an earlier original filing as the reference. The already downloaded original 10-Qs and verified release linkage provide the initial audit corpus. Freeze the extraction, decision and holding rules before examining returns.
