# Historical ETF pairs research

**Reject the fixed-universe distance-pairs strategy.** A USD 100,000 simulated account ended at USD 74,026 after 61 trades. Only one trade exited on convergence. The other 60 reached a holding deadline (46), an adverse spread stop (11), or the fold boundary (3). The selected direction lost USD 13,375 before execution and borrow costs.

| From Jan 3, 2007 through Dec 31, 2025 | Base pairs | Stressed pairs | SPY buy and hold |
|---|---:|---:|---:|
| Total return | −25.97% | −34.54% | +580.46% |
| Annualized return | −1.57% | −2.21% | +10.64% |
| Daily Sharpe, zero cash rate | −0.86 | −1.19 | 0.61 |
| Maximum drawdown | 26.56% | 34.85% | 55.19% |

The base strategy won 20 of 61 trades (32.79%). Its net profit factor was 0.21 and its mean net result was −$426 per trade. Four fills per trade cost $10,762 in aggregate, and assumed short borrow cost $1,836. Positions were open at 22.53% of daily closes. Cash earned 0%. Five of 38 non-overlapping test windows earned a positive return, seven recorded no trades and 26 lost money. QQQ/XLK was selected in 20 windows.

**Matched control.** In 5,000 seeded simulations the long and short directions were randomized for each actual pair and holding interval. The control returned −13.94% at the median and −3.01% at the 95th percentile. Its 5th percentile (−23.31%) also exceeded the strategy. This comparison is conditional on the strategy’s own exit schedule. SPY carried substantially more market exposure.

| Prespecified change, one at a time | Net return | Trades |
|---|---:|---:|
| Formation of 126 / 378 sessions | −17.03% / −17.22% | 78 / 54 |
| Entry at 1.5 / 2.5 standard deviations | −13.00% / −18.73% | 65 / 55 |
| Holding limit of 10 / 40 sessions | −17.85% / −19.90% | 79 / 48 |

**Method and scope.** The 252-session formation window ranks the ten possible pairs by squared distance between normalized prices. The minimum-distance pair can trade in the next 126 sessions. Signals come from a two-standard-deviation crossing at the close and both legs fill at the following open. Gross exposure at entry is capped at equity after costs. Daily marks include idle cash. The base model deducts 10 bps plus $1 per leg per order, and the stress model uses 20 bps plus $1. The modeled short borrow rate is 1% annually. This adapts a published stock-pairs study to five selected surviving ETFs. Publication predates the test period. Retrospective adjusted prices, modeled borrow availability, fractional units and simultaneous opening fills limit direct inference about execution. [Gatev, Goetzmann and Rouwenhorst](https://www.nber.org/papers/w7032)

The Yahoo snapshot contains all 5,283 expected XNYS sessions for each of IWM, QQQ, SPY, XLF and XLK from January 3, 2005 through December 31, 2025. Every date and OHLCV record passed validation. The test uses 4,780 daily marks per portfolio. Snapshot SHA-256 is `9c944fdcd42b9e10696eef3dfc6c8cf4ba5550bad1d3bbf0932c46d655bee07d`. The full run produces a daily equity series, fold results and a trade ledger in `evidence.json`. See the accompanying protocol for reproduction. [Yahoo adjusted-price methodology](https://help.yahoo.com/kb/SLN28256.html)
