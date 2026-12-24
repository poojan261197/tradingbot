# Cboe equity put/call allocation - rejected 2026-12-23

See frozen protocol. Cboe C1 legacy CSV and 374 explicit dated daily webpages, 755/755 observations (381 legacy and 374 daily), no failures/rate limits. All counts and displayed ratio independently verified from raw table HTML/CSV; 728/728 decision dates and median signals independently matched. Source rebuilt from cache byte-identically; preceding AAII replay byte-identical. No retrospective parameter changes.

| Metric | Historical base | Historical stress | Viewed 2026 base | Viewed 2026 stress |
|---|---:|---:|---:|---:|
| Return | 39.292% | 18.886% | -2.157% | -3.316% |
| PF | 1.26983 | 1.13778 | .79450 | .69263 |
| Sharpe | .55173 | .29876 | -.53920 | -.84523 |
| Drawdown | 10.390% | 11.356% | 3.948% | 4.875% |

Historical 679 cycles, 257 changes (85/80/92), 321 SPY/358 IEF selections, 1,617 orders, win rate .54934, 3/3 positive blocks. Stress 2/3 positive blocks. Viewed 2026 49 cycles and 19 changes. SPY Sharpe .89487, monthly static .93874, weekly static .91700, equal-risk .87670, IEF static .25835. Matched 678 circular timings p97.5 Sharpe .69615/PF1.33138, swapped labels .13029/PF1.05110. Complete coverage, sample, historical absolute and consistency pass. Benchmark, matched, cost stress, viewed holdout, publication, raw execution and prospective fail. No order activation.

Council reject .68 all roles, authority none, review e5cae3c82637d94b413f3f4a589d4b5f1a8532c31cf2a56bf21e41a724ec9459. Council identifies 3/3 positive historical blocks as weak consistency despite passing the explicit consistency gate. Deterministic result governs.

External evidence SHA256 under work/put-call-flow:
- equitypc.csv 2e73b05586b558d6763c8ab110edf9ee8bc1989384bd2b568da93dc80aa29349
- source.json 2d7707561302f42f51d9227f1d76fb116d92c807fdfcc62a434c1e0d95843516 (audit-source identical)
- baseline.json db2eba6864775c2f0b68069ea4add7f2b2db71a5babc579645940ee50ee69297
- council.json e3f2e0b51bad49b5bd57c2f2e6ba3de08b2938459c9b80a705eabaebe4bd2db8

Reproduction: python work/put-call-flow/collect.py <old calendar> <recent calendar> <source cache> <source JSON>; shared credit-spread-allocation/run.ts <protective ETF snapshot> <source JSON> <old calendar> <recent calendar> <baseline> putCall; python work/put-call-flow/audit.py <source cache> <source JSON> <baseline>. Source cache gzip pages store raw HTML and source JSON hashes individual decompressed pages.
