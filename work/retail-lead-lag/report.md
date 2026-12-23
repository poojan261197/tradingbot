# Retail industry relative-return lead/lag — rejected 2026-12-23

Frozen XRT versus SPY 21-session relative-return signal from preceding completed close, 30% SPY when retail leads, otherwise IEF, 20% AGG and 50% cash. Hong, Torous and Valkanov motivate retail's positive predictive association. Reuse the Baa weekly replay with unchanged earlier outputs.

SIP returned 2,743 sessions from 2016-01-04 onward. The Yahoo adjusted XRT snapshot, consistent with the existing ETF price source, supplied all 4,928 canonical sessions (2007-05-01 through 2026-11-30), positive OHLCV, zero fallback weeks. Among 566 signals covered by both XRT sources, one selection differs; maximum 21-session gross return ratio discrepancy .00381526. Older XRT SIP and authenticated raw execution remain unavailable; these source checks establish historical coverage only.

2009–25 888 cycles, 194 switches (47/42/43/62), 438 SPY and 450 IEF weeks, return +68.778%, PF1.3482, Sharpe .74333, DD14.5548%, 4/4 positive blocks. Stress +49.601%, PF1.2602, Sharpe .57501, DD15.7014%. SPY .85907, static monthly .94001/weekly .92500, equal-risk .99812. Timing null p97.5 .85657/PF1.41369 over 887 permutations and label-swap .36317/PF1.16743. Viewed 2026 49 cycles/12 switches, -1.579% PF.85849 and stress -2.394% PF.79153. Reject drawdown, benchmark, timing control and diagnostic holdout; no prospective validation or orders.

Council reject .88, all roles, authority none, review d606f689919b57bfac3505fceb1e101acbcce37d196b22181b4ab638d4721a58. Existing matched null was already run. Prior Baa and claims shared runner evidence reproduced byte-for-byte.

External Codex work/retail-lead-lag evidence:

- xrt.json (SIP) SHA256 60db58702ce043e6a4ccbff02f8b30a44c4065eadb0b1353f6dfa0c23607eee1
- xrt-yahoo.json SHA256 0d38dc0ce9cbc6c83de0a5c2a155096c113bee02ee949410cca833671c3da81f
- evidence.json SHA256 48233d7cac42533496582d445b07a6e12c90ce645c800841db409c8dd2a99941
- overlap-audit.json, council.json.

Reproduce collect.ts <output> using sip or yahoo provider, then work/credit-spread-allocation/run.ts with cached protective ETFs, XRT Yahoo snapshot, the two canonical calendars, output and retail argument. audit.ts accepts SIP, Yahoo, evidence and audit output paths.
