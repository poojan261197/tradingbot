# Low MAX stock selection - rejected 2026-12-23

See frozen protocol and Bali, Cakici, Whitelaw (2011). Independent reconstruction from the hashed adjusted universe verifies all 362 weekly selections, 182,236 eligible scores, 105 missing lookbacks and minimum member coverage .99211045. Previous high dollar-volume shock replay byte-identical.

| Metric | Historical base | Historical stress | Viewed 2026 base | Viewed 2026 stress |
|---|---:|---:|---:|---:|
| Lower-bound return | -16.816% | -24.578% | -3.760% | -5.140% |
| Lower-bound PF | .82859 | .74337 | .72548 | .63824 |
| Existing 28-event sensitivity return | -3.911% | -12.837% | -.787% | -2.207% |
| Existing 28-event sensitivity PF | .96968 | .86778 | .93703 | .81933 |

314 historical weeks, 104/104/105 changed weeks, win rate .5, Sharpe -.43963, DD18.39336%, zero positive blocks, one skip, 12 historical and three viewed-2026 locked holdings. 256 matched controls at p99.5 Sharpe .35825/PF1.15885, zero retention mismatch; SPY Sharpe .77980 and static .74338. Sample and win rate pass; other gates fail. Existing 28-term sensitivity retains three historical locks (FLIR, ALXN, WBA) and one viewed-2026 lock (DAY). Historical sensitivity DD12.54108%, Sharpe -.06425, one positive block. Both replay variants remain materially below the passive benchmark and stress requirements. No alternate rule tested, no broker orders.

Council manager request timed out; no valid manager response, reject with confidence 0 and no execution authority. Deterministic rejection remains decisive. Review c4b8c3628af80eab11d46abe136b5b2e8805c19e95eebe6f545601c6545fd56b.

External evidence SHA256 in work/low-max:
- baseline.json a9ece0049297e25a3b33a8d6c34b320ceac5bcc4322f3e769ecfc32950affdbf
- terminal.json f651a4e403265712c4f0feb7c982f349c39f8492b0509dabaa31efa72163ff7e
- council.json ed58915439a80c12fda09014f7840085c6aed50a85757ce12761b27c48f5141c

Reproduction: shared cross-sectional run.ts <universe> <ETF benchmark> <output> low_maximum_return [28-term file]; python work/low-max/audit.py <universe> <baseline>.
