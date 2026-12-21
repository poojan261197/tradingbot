# Monthly diversified allocation screen

Frozen before the first replay. Test three published-rule-inspired long-only allocations across SPY, EFA, IEF, GLD and VNQ (all available by 2005). The fixed set is selected today, so the experiment is conditional on these surviving funds. Sources: [Faber's tactical allocation research](https://mebfaber.com/2017/12/13/episode-86-quantitative-approach-tactical-asset-allocation/) and [Moskowitz, Ooi and Pedersen's time-series momentum study](https://fairmodel.econ.yale.edu/ec439/mosk.pdf). The latter studied futures; the ETF implementation is an adaptation.

* SMA10: allocate 20% per fund if previous completed month's close exceeds its trailing ten monthly closes.
* Absolute12: allocate 20% per fund if its previous completed month's close exceeds its close twelve months earlier.
* Top2 absolute12: allocate 50% to each of the two highest positive twelve-month returns, leaving any unused sleeve in cash.

Use adjusted Yahoo OHLCV 2005–2025 and the independent XNYS calendar from the previous pairs experiment. Hold from first open of each month through next first open (last test close for final month). Each monthly sleeve is liquidated and re-entered, even if unchanged, to conservatively charge 10 bps plus $1 per fill, 20 bps in stress. No leverage, shorting or interest on cash.

Test January 2013–December 2025, after both publications. Fixed chronological blocks 2013–15, 2016–18, 2019–21, 2022–23, 2024–25. Compare daily calendar Sharpe with a monthly equal-weight allocation and SPY buy-and-hold, including entry/exit costs. Compare each candidate's Sharpe against the 155 nonzero circular shifts of its weight sequence and require the Bonferroni-adjusted upper-tail threshold for three candidates. The shifts preserve the weight sequence but are a diagnostic, not an exact exchangeability test under changing market regimes.

Require at least 30 closed sleeve trades, at least 12 invested months in each block, 48% win rate, net PF >=1.15, positive expectancy, maximum daily NAV drawdown <=12%, at least 3/5 positive blocks, positive stress return and stress PF >=1.15, and superior risk-adjusted performance against both benchmarks and the adjusted null threshold. Sleeve trades are cross-correlated; the monthly sample and daily NAV are also reported. This is historical screening, and a passing result would require independent forward validation and an implementation compatible with the existing paper execution gate.

Run from repository root: `npx tsx work/allocation-screen/run.ts <snapshot-directory> <xnys-calendar-json>`. Preserve the price snapshot and full evidence locally outside Git.
