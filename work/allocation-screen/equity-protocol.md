# SPY calendar and volatility screens

Frozen before replay. Source: [McConnell and Xu, Equity Returns at the Turn of the Month](https://www.tandfonline.com/doi/abs/10.2469/faj.v64.n2.11) and [Moreira and Muir, Volatility Managed Portfolios](https://www.nber.org/papers/w22208).

* Calendar: buy SPY at the final scheduled session open of a month, sell at the third scheduled session close of the next month. No price information is required to schedule either fill. Test only full windows entirely inside 2018–2025.
* Volatility: at each first monthly open allocate SPY at min(100%, annualized target variance 0.01 divided by sample variance of the prior 21 daily log returns annualized by 252). Cash earns zero. Liquidate and re-enter monthly at the same open, including the full round-trip cost. Exit final position at the test-end close. This capped long-only implementation is an adaptation of the published variance scaling.

Both begin with $100,000, use the validated adjusted SPY snapshot from the allocation screen, and charge 10 bps plus $1 per order (20 bps stress). Compare daily NAV Sharpe to full-period SPY buy-and-hold including costs. Assess four frozen two-year blocks from 2018 through 2025. Calendar control samples one four-session holding window wholly inside each corresponding entry month (1,000 deterministic simulations). Volatility control uses all 95 nonzero circular shifts of the monthly exposure sequence. These controls are diagnostics, with a Bonferroni cutoff of 0.025 for two hypotheses.

Pass requires at least 30 closed trades, 48% win rate, PF >= 1.15, positive expectancy, base drawdown <= 12%, three of four profitable blocks, positive stress net return and stress PF >= 1.15, daily Sharpe above buy-and-hold and the 97.5th-percentile control with empirical upper-tail fraction <= 0.025. No parameters will be changed based on the results.
