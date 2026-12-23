# Low market-model residual volatility — rejected (2026-12-23)

The frozen protocol uses the 126-session residual standard deviation proxy, 20 historical S&P 500 stocks, 30% aggregate stock weight, 20% AGG and 50% cash. The same weekly replay and cost assumptions apply.

| Metric | Historical base | Historical stress | 2026 base | 2026 stress |
|---|---:|---:|---:|---:|
| Return | -1.588% | -3.898% | -.187% | -.531% |
| PF | .99549 | .97014 | .99428 | .96778 |
| Return with assumed terminal settlements | 11.525% | 8.912% | 2.894% | 2.541% |
| PF with assumed terminal settlements | 1.14497 | 1.11477 | 1.29101 | 1.25408 |

314 historical cycles, 97/99/97 changed weeks, 53.185% win rate, Sharpe -.01210, drawdown 13.0013%, one positive historical block. The 256 matched controls' p99.1667 thresholds are Sharpe .51180 and PF 1.23052 (maximum retention mismatch 3). Costed SPY and static Sharpe .77980 and .74338. Only sample and win-rate gates passed. Historical and viewed-2026 source coverage remains 63 missing membership observations.

The downside replay zero-marked eight historical and two 2026 unresolved terminal positions. A separate assumed-settlement diagnostic combined the pre-existing 17-event evidence with six new official merger terms and raw prior marks, including actual ANSS consideration of .3399 SNPS shares plus $199.91 cash. Six additional market-data observations were retrieved successfully. HOLX uses the $76 unconditional cash component; the CVR remains unvalued. EA closed August 4 with first unresolved session August 5. All ten candidate locks were resolved in the sensitivity, with historical Sharpe .31424, two positive blocks, unchanged 13.0013% drawdown, one skipped execution. Even with these assumptions historical PF and stress PF remain below the 1.15 gate and historical Sharpe below both benchmarks. Matched controls were not recomputed with the selectively sourced settlement terms. Actual broker delivery and timing remain unverified. No prospective or paper qualification.

Council reviewed baseline and rejected at .94 confidence, risk role unavailable, execution authority none. Key 298a57ffa88fcb2085e5a0c6d596133011043c94975056a324b42d2587c9d04d. Deterministic gates govern.

Evidence files in external Codex work cache:

- sp500-cross-sectional/low-idiosyncratic-volatility.json SHA256 e97e181f19076d87b411bfd83c6ac9d2fa1046cfe044b91bb1e6aade7ae6370c
- sp500-membership/low-idio-terminal-marks.json SHA256 dd7ba5a3a1bf9e0088305971fc4431ffcde86e282b17c573970ca7a4fd1cdbec
- sp500-membership/terminal-marks-expanded.json SHA256 96bcde1042f68f8f742685ee1e98790feb4562d2b6daf025935c954260aa9b06 (append six marks to original seventeen with identical universe SHA and unique security IDs)
- sp500-cross-sectional/low-idiosyncratic-volatility-terminal.json SHA256 9d80d0fbbb0a332e723dd805ab55575dfdd77748a0cb721814d7733f011b3ade

Reproduce with the existing runner family low_idiosyncratic_volatility and optionally the expanded terminal file as fifth argument. Generate new marks using sp500-membership/terminal-marks.ts with universe path, new output path and work/sp500-membership/low-idio-held-events.json; the original terms and earlier evidence remain unchanged.
