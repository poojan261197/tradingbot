# High dollar-volume shock — rejected 2026-12-23

See frozen protocol. Raw SIP 654 interval snapshots tied to original membership plan, valid 50 prior complete sessions, most recent five-session VWAP dollar-volume sum divided by median of nine previous disjoint five-session sums. 362 decision dates, 182,108 eligible scores, minimum member coverage .99211045, 233 missing raw lookback member-decisions. All 362 ranked selections independently checked from raw source, score artifact byte-identical; previous low option-stock volume replay byte-identical. Raw file hashes embedded.

| Metric | Historical base | Historical stress | Viewed 2026 base | Viewed 2026 stress |
|---|---:|---:|---:|---:|
| Lower-bound return | -33.750% | -43.497% | -2.052% | -4.223% |
| Lower-bound PF | .70694 | .61338 | .87711 | .75107 |
| Existing 28-event sensitivity return | -28.121% | -38.651% | 2.473% | 0.205% |
| Existing 28-event sensitivity PF | .75617 | .65562 | 1.21931 | 1.02572 |

314 historical weeks, 104/104/105 changed weeks, win rate .47134, Sharpe -.85405, DD35.19416%, 0/3 positive blocks, 56 skipped executions, 12 historical and four 2026 locked positions. Costed SPY Sharpe .77980, static .74338, matched 256 p99.444 Sharpe .20071/PF1.08635, retention mismatch zero. Only sample gate passes. Existing 28-term sensitivity eliminates five historical and three 2026 locks but remains negative historically and fails stress PF in 2026. Historical sensitivity Sharpe -.67069, DD29.70637%, 0/3 positive blocks and 56 skips. Remaining historical locks MYL, ALXN, KSU, TWTR, HES, PARA, WBA; 2026 PSKY. The remaining terminal cases are useful data repair leads, but the severe baseline and corrected losses reject this candidate. No broker orders and no promotion.

Council reject .92, all roles, authority none, review 17501a7241950356ef2f9bb422a03a75a6b763fce6307e2512011b31bc4da4db. Council flags hypothetical artifact-mismatch risk despite verified hashes and proposes a costed benchmark already present; deterministic evidence controls.

External SHA256 evidence under work/volume-shock:

- scores.json 0d3e9069aa906d57744df76cc00b29d444ab6c62ca0e490b3305f9b32fb8e20b (audit-scores.json identical)
- baseline.json 9c5903739bea94a2d51d7ed5a47846803695f611f25942fb1ae1ec7992207691
- terminal.json 9fc7e96a314e3a19d3fa8cb4b8b64e3a7b286816152410544b3efadb33f68a6d
- council.json 2aa65bc61f408acbf8208cf3f6463da8312237bec171a8eefd8ca541aa8fa8e0

Reproduction: python work/volume-shock/assemble.py <membership directory> <scores output> [baseline to audit]; shared cross-sectional run.ts <universe> <ETF benchmark> <output> high_volume_shock <scores> [28-term file]. Source artifact frozen before replay. No alternate rule or threshold tested.
