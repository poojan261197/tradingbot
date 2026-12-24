# Equity-to-credit lead/lag — rejected 2026-12-23

Frozen weekly five-session prior SPY return signal selects 30% HYG if positive and 30% LQD otherwise, 20% AGG and 50% cash. All 4,928 sessions in the shared cached adjusted ETF snapshot validated against the canonical calendar for all four instruments, with zero fallbacks. The published predictor concerns daily corporate bond indexes, and ETF prices may incorporate information sooner.

2009–25 888 weekly cycles, 430 changes (103/107/93/127), 530 HYG and 358 LQD selections, historical return -3.830%, PF .97631, Sharpe -.05901, DD17.289%, 2/4 positive blocks, stress -26.114% PF .79153. Costed SPY Sharpe .85907; HYG/AGG static monthly .82794 and weekly .80535, investment-grade static .57455, equal risk .75628. Matched 887 timing p97.5 .41593/PF1.18579, label swap .43242/PF1.18955. Viewed 2026 49 cycles, 23 changes, -2.295% PF .65416, stress -3.678% PF .50119. Reject absolute return, drawdown, consistency, benchmarks, matched controls and stress/holdout; coverage/sample/win rate pass the pilot. No orders.

Council reject .88, all roles available, authority none, key e66a83d5dad228f5246518c3a782bed0c314103a45513164f703cfeb322ce39a. Comparative benchmarks and controls were already evaluated. Deterministic gates govern.

External work/equity-credit-lead-lag/evidence.json SHA256 d9798398fe43785a430fede34f6850122ec191fe32911cadfc8342c73a6a3809 and council.json. Reproduce shared credit-spread-allocation/run.ts passing the cached protective-etfs.json for both price and signal arguments, both canonical calendars, output path and equityCredit. Previous Baa, claims and retail evidence reproduced byte-for-byte; targeted TypeScript check passed.
