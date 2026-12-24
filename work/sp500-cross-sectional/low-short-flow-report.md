# Low off-exchange short-sale intensity — rejected 2026-12-23

Frozen prior regular session FINRA consolidated short volume share, ascending 20 historical members each weekly open. 30% stock sleeve, 20% AGG, 50% cash, same costs, price-universe and eligibility/retention matched controls as earlier stock diagnostics. Source extraction verified all raw file hashes, aggregate volume sums and historical membership. 363 decisions' source dates, 182,826 security-date ratios, min coverage .998012 of reconstructed member symbols, including the last date beyond the 362 portfolio decisions. Independent audit reproduced all 362 selected stock lists and eligibility counts, with identical score artifact SHA. A preliminary invocation used the existing reversal fallback due to a failed text edit, was discarded before inspecting results, and the actual FINRA branch was confirmed and rerun.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Downside return | -3.626% | -18.549% | -5.681% | -7.810% |
| Downside PF | .98017 | .83546 | .65070 | .55025 |
| Existing 23-event sensitivity return | 7.881% | -8.743% | -4.238% | -6.398% |
| Existing 23-event sensitivity PF | 1.09329 | .92687 | .73143 | .61905 |
| Expanded 28-event sensitivity return | 13.279% | -4.141% | -1.307% | -3.531% |
| Expanded 28-event sensitivity PF | 1.14674 | .97311 | .91090 | .76411 |

314 historical cycles, 104/104/105 changed weeks, two positive blocks, downside Sharpe -.05165 and DD13.857%; costed SPY .77980/static .74338. Matched 256 p99.2857 Sharpe .12877/PF1.05407, no retention mismatch. Baseline locked ten historical and three 2026 positions. Audit of five additional official economic events (WCG, NBL, WRK, MMC, WBD) plus existing 23 terms retrieved all required raw previous/successor marks and removed the remaining five locks under explicitly assumed settlement dates. Historical sensitivity Sharpe .32327 and DD12.9267%, one skipped execution, all historical PF, benchmark, drawdown, stress and viewed 2026 gates still fail. Selective terminal evidence does not establish matched null significance or verified account delivery. Data still have 63 missing membership bars, archive first-publication audit absent, no prospective evidence. No orders.

Council rejected baseline .85, all roles, authority none, review 36fec0c72285cc3fe6dd606c7a0501ec51b67261f6d0938d5955928ca49dbe17. Subsequent term audit resolves all modeled locks without qualifying strategy.

External work evidence (SHA256):

- sp500-cross-sectional/low-short-flow-scores.json e9da1fcdfa4d2c7d9632fe0ba4793dbe8b7bca003d5d6a15a0805fab9d4b1392
- sp500-cross-sectional/low-short-flow.json aaea4220d0d2b4e32ba14bf22e3b2e83e2efbf8a87838755a44cf2adae80fd0f
- sp500-cross-sectional/low-short-flow-terminal.json 22cf62c40bec7fda12f5060d22e94ee3e07d562035d1c117ca53b9441419943a
- sp500-membership/low-short-terminal-marks.json d82d8caedf7bc2fc65ef6df583db3a5a6ef125733439d22b1c18a9576a2167ee
- sp500-membership/terminal-marks-28.json f131051ba06d93a016ac369338661007a7e880b0ea4d5421d118b99a9a6ae62d
- sp500-cross-sectional/low-short-flow-terminal-28.json a2a8a0e36c3747d5710e637b97940e7923d31db9db93c6e40664b727607977f3

Reproduce low-short-flow.ts <universe> <aggregate source> <raw directory> <scores output> [replay file to audit], then run.ts with family low_short_flow, fifth path score artifact, optional sixth path terminal evidence. Generate five raw marks with terminal-marks.ts and low-short-held-events.json; combine with prior 23 using combine-terminal-marks.ts <output> <prior> <additional>. Earlier source artifacts preserved.
