# Low option-to-stock volume — rejected 2026-12-23

See the frozen protocol. Official Cboe four-exchange daily stock-option volume archive, eight source periods (2019-12 plus 2020–2026), 479,452,530 bytes. Monthly endpoint returned 429 after two months; documented annual export provided daily rows. The 2025-01-09 archive has only index-option rows (SPX/SPXW/VIX/XSP) on the equity-market holiday; stock-product calendar and all four venue checks passed on every expected calendar session. Dates after November 30, 2026 were excluded. SIP raw stock volume backfill completed 223 attempted batches, 609 new intervals, 654/654 valid cached identity intervals, zero failures. Original raw source file SHA256s are embedded in the score artifact, alongside Cboe source hashes. 362 decision rows, 180,754 scores, minimum member score coverage 98.0119%; 29 member-decisions missing full raw shares and 1,558 missing positive exact-class option volume. The saved archive reassembled byte-for-byte and independently reproduced all 362 decisions. The prior FINRA low-stock-flow replay remains byte-identical.

| Metric | Historical base | Historical stress | Viewed 2026 base | Viewed 2026 stress |
|---|---:|---:|---:|---:|
| Lower-bound return | -15.688% | -24.295% | 1.308% | -0.265% |
| Lower-bound PF | .86251 | .77790 | 1.11681 | .98805 |
| Existing 28-event assumed sensitivity return | -12.911% | -21.793% | 1.308% | -0.265% |
| Existing 28-event assumed sensitivity PF | .88975 | .80262 | 1.11681 | .98805 |

314 historical weeks, changes 104/104/105; historical win rate .50318, Sharpe -.36636, DD19.00765%, 0/3 positive blocks, 10 skipped executions, seven historical locks and one 2026 lock. Costed SPY Sharpe .77980, static .74338, matched 256 p99.375 Sharpe .34453/PF1.15208, retention mismatch zero. Only sample and win-rate gates pass. Existing 28-term diagnostic resolves NBL and PEAK, leaving five historical and one 2026 lock; Sharpe -.29015, DD17.71009%, 1/3 positive blocks, 10 skipped executions. Negative base/stress, benchmark and matched failures are decisive for this screen. Outstanding AIV, INFO, PBCT, CDAY, IPG, EQR event identities/terms remain separate ongoing data repair. Cboe volume represents only four options venues, exact stock option classes, and historical symbol matches; first-publication timing and actual broker fills unverified, no prospective evidence. No orders.

Advisory NIM council reject .88, all roles present, authority none, review b581e84c9e550ecefa97d7946c0b1823650ecdf5d11a644c4b1a0313c966d499. The first review call failed due to a companion-strategy assumption in the shared council adapter; corrected and re-run on the same immutable artifact.

External evidence under `work/option-stock-volume` (SHA256):

- scores.json 406f00357cbecfc1e957cad56911880ed33d114e4c612e88eed53345104d9ff1 (audit-scores.json identical)
- baseline.json baaaad6896c84ec6ac410e2544eef8322924280d72d7604267b4677439db9ef4
- terminal.json d85be5aa39059f59ea8593b761472cf7070c9478603b8eb7b028ffd8ff7bb1cd
- council.json 850e349039a912e1244cb719192c7746d13004446ee791dbda70310f21409912

Reproduction: `sp500-membership/backfill.ts <membership directory> Infinity raw`; `python work/option-stock-volume/assemble.py <membership directory> <option archive directory> <scores output> [baseline for audit]`; `sp500-cross-sectional/run.ts <universe> <ETF benchmark> <output> low_option_stock_volume <scores> [28-term file]`; council.ts with baseline and fast mode. Retained monthly probes are supplemental only. Source hashes and score artifacts stored externally; prior evidence preserved.
