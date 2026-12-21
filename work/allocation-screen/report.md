# Strategy research phase — December 21, 2026

Six fixed-rule candidates were screened. None qualified for broker-paper promotion. No execution gates were changed. Results are simulated with the protocols in this directory and model 10 basis points plus $1 per fill, doubled proportional cost for stress.

| Candidate | Test years | Trades | Net return | Stress return | PF | Daily Sharpe | Max DD | Positive folds |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Five-ETF 10-month SMA | 2013–25 | 533 | +53.72% | +24.05% | 1.38 | 0.54 | 12.96% | 4/5 |
| Five-ETF 12-month absolute momentum | 2013–25 | 530 | +41.90% | +14.66% | 1.27 | 0.37 | 22.34% | 3/5 |
| Top-two 12-month momentum | 2013–25 | 291 | +74.45% | +30.31% | 1.32 | 0.42 | 29.00% | 3/5 |
| SPY turn of month | 2018–25 | 95 | +3.72% | −14.24% | 1.05 | 0.10 | 12.54% | 2/4 |
| SPY monthly inverse variance | 2018–25 | 96 | +47.57% | +32.26% | 1.61 | 0.57 | 12.95% | 4/4 |
| SPY overnight-gap reversal (laptop) | 2022–25 | 99 | −24.81% | −38.33% | 0.15 | −3.19 | 24.93% | 0/4 |

All six missed their respective matched timing controls and SPY risk-adjusted benchmark. The three diversified candidates used 5,283 exact calendar sessions per fund for 2005–2025. The five ETFs are SPY, EFA, IEF, GLD and VNQ. SPY buy-and-hold Sharpe was 0.891 in 2013–25, 0.779 in 2018–25 and 0.665 in 2022–25.

The monthly inverse-variance candidate had the strongest base profit factor and all four historical blocks profitable. It failed drawdown, benchmark and random-control gates. Its stress PF was 1.41. A fresh 2026 holdout from January 2 to November 30, using the same rule and exact independent calendar (229 sessions), returned −0.67% base, −2.26% stress and a realized annualized volatility of 11.64% versus its 10% variance-scaling target. SPY buy-and-hold returned +7.50%, with 15.49% realized volatility. No parameters were altered for the holdout.

## Laptop evidence

The verified SSH connection to LAPTOP-KDHER7C1 was restored. The original 5.1 GB database was queried read-only. Its SPY research cache has 55,708 Alpaca five-minute rows between December 29, 2021 and May 15, 2026. QQQ has 60,120 and IWM 52,866. For the 2022–25 SPY screen, only 578/1,003 scheduled sessions had a complete current and prior regular session. Eligible annual counts were 169/251, 122/250, 162/252, and 125/250. The 90% quality gate failed in every year. The conditional complete-day sample uses full-day quality information retroactively and cannot establish prospective performance. Only daily close NAV was marked; intraday drawdown can be worse. The strategy lost money in every block and under both costs.

The laptop trade ledger had 2,411 closed trades. Legacy results remained negative: momentum −$4,220.16 (PF 0.568), mean reversion −$12,545.89 (PF 0.164), options −$2,899.65 (PF 0.435), and sentiment −$2,209.65 (PF 0.510). Four Rayner trades totaled +$11.73, an insufficient sample for promotion. The database was never copied in bulk.

## NVIDIA council

Persistent research-only review of the inverse-variance result returned reject at confidence 0.60, with all roles available and execution authority none. Review key starts `550eb9f293a2`. The standalone evidence is explicitly caller-supplied with source artifact hash, without a stored tournament ID. The council proposed independent OOS testing, which was completed above. Its language incorrectly compared a p-value with a Sharpe statistic and equated volatility targeting with a drawdown cap; the deterministic metrics and gates take precedence.

## Reproduction and evidence

Scripts and frozen protocols live in this directory. The full raw price snapshots and evidence JSON files are kept locally outside Git. Snapshot SHA-256:

- Diversified Yahoo prices: `b389bfb8836f9832898b79167d8ecd171e838fd838038e33432ca277b3a1d87a`
- Laptop opening summaries: `f75ad9e0f0413a8030c679f7f93c34fbd4f5f80deaa06378dc3bf39ef3522200`
- Untouched 2026 Yahoo SPY: `32270f88bee494ad9eaccbc302082462fbfe737d4a999decfe5df133a6a85f0c`

Sources: [Faber tactical allocation](https://mebfaber.com/2017/12/13/episode-86-quantitative-approach-tactical-asset-allocation/), [Moskowitz, Ooi and Pedersen](https://fairmodel.econ.yale.edu/ec439/mosk.pdf), [McConnell and Xu](https://www.tandfonline.com/doi/abs/10.2469/faj.v64.n2.11), [Moreira and Muir](https://www.nber.org/papers/w22208), and [overnight ETF return research](https://www.sciencedirect.com/science/article/pii/S1059056016301563).
