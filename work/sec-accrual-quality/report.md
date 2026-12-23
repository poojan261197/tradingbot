# Original quarterly cash-flow accrual screen — rejected (2026-12-23)

Rules frozen in `protocol.md`, motivated by [Sloan (1996)](https://www.cuhk.edu.hk/acy2/workshop/June2009Wasley/1996TAR%29.pdf). A 17-name subset of the verified 24-member panel excludes seven financial/real-estate businesses by the predefined pilot rule. All four observations per eligible event (income, CFO, beginning and ending assets) matched non-dimensional USD inline XBRL in the hashed original filing and the SEC company-facts row for the same original accession, filing date, form and period. Of 253 original 10-Qs, 252 eligible, with one ambiguous/absent CFO; 194 negative accrual signals. Consolidated ProfitLoss used in 162 cases, NetIncomeLoss fallback in 90. The latter may differ from consolidated earnings where noncontrolling interests are material. Inputs are point-in-time original facts; earlier public availability outside the filing remains untested.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 161 | 161 | 20 | 20 |
| Return | +10.177% | +9.715% | -0.134% | -0.184% |
| PF | 2.782 | 2.666 | .880 | .840 |
| Daily NAV Sharpe | 1.049 | 1.005 | -.142 | -.196 |
| Drawdown | 2.679% | 2.722% | 1.152% | 1.165% |

Historical 2020–25 continuous NAV diagnostic: 62/50/49 trades by entry block; base PF 3.258/1.945/3.914, stressed PF 3.141/1.874/3.660. Matched historical p97.5 Sharpe 1.009/PF 2.672, costed SPY .780 and static .760. The historical screen clears these numerical diagnostic thresholds. 2026 matched p97.5 .182/1.172, actual base is below both with only 20 trades. Ten historical and three 2026 entries skipped by the replay constraints, zero locked exits. Historical terminal rename sensitivity unchanged. Trades can cross historical diagnostic block boundaries; independent purged walk-forward, validated raw execution and a fresh holdout are still missing. Reject: negative repeatedly-viewed 2026 diagnostic and no qualified formal evidence. No promotion or orders.

NVIDIA fast advisory review completed; reject confidence .68, all roles available, authority none, review key `17165706f50a4c28c51ac64f84770303bcff6d131330fe9358343707ffc7659e`.

## Reproduction

Use the external Codex work directory as `$base` with `lw run`.

```powershell
python work/sec-accrual-quality/extract.py "$base" "$base\sec-filing-pilot" "$base\sec-earnings-release" "$base\sec-mdna-tone" "$base\sec-accrual-quality"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-accrual-quality\accrual-events.json" "$base\sec-accrual-quality\accrual-replay.json"
npx.cmd tsx work/sec-accrual-quality/council.ts "$base\sec-accrual-quality\accrual-replay.json" "$base\sec-accrual-quality\council.json"
```

Original filing manifest `1f22d18c7bdee768968d811e5884af881e6d03d0d2c8a7661181fe691da33c95`, events `690c5fc9f1a58339adc11b0bef0beb420da20a60fd0b77af7630218bf0c3122c`, replay `11753bcfb009957a701feae4066df7aaa113ced4e4172ca3d104b3f93739f670`. Per-CIK company-facts hashes and original fact audit stored in external JSON.
