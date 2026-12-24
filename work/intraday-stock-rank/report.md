# Intraday-return winner rank - rejected 2026-12-23

See frozen protocol. Select 20 historical S&P 500 constituents by descending trailing 21-session adjusted intraday log return. Independent price audit reconstructed 362/362 weekly selections, 182,239 scores, 102 missing lookbacks, minimum eligible share .99211045; prior low MAX replay and selection audit unchanged.

| Metric | Historical base | Historical stress | Viewed 2026 base | Viewed 2026 stress |
|---|---:|---:|---:|---:|
| Return | -8.391% | -17.583% | +5.036% | +3.526% |
| PF | .94073 | .85888 | 1.27759 | 1.19425 |
| Sharpe | -.15072 | -.37801 | .67086 | .48563 |
| DD | 20.043% | 25.310% | 7.176% | 7.512% |

314 historical weeks, 104/104/105 changes, win rate .52229, 2/3 base positive blocks and zero stress positive blocks. Historical three skips and two locked holdings (COG, TWTR), viewed 2026 no skips or locks. 256 matched controls p99.545 Sharpe .33454 and PF1.14656, zero retention mismatch; SPY Sharpe .77980/static .74338. Sample, win rate, base consistency and viewed holdout pass; historical absolute, benchmark, matched, stress, continuity, execution and prospective gates fail. The existing 28-term sensitivity is numerically identical because neither locked identity is covered. Even recovering two typical 1.5% slots would not resolve the historical stress loss and benchmark gap. No other rule or parameter evaluated. No orders.

Council completed reject .78, technical role unavailable, authority none. Council's statements about profitability/drawdown of matched controls are unsupported by the supplied summary; deterministic gate results govern. Review dfa7164073819eafd7c3d5cd0397914fa48124927c3f65a28f245059071e8558.

External evidence SHA256 under work/intraday-stock-rank:
- baseline.json 6464ec80299e935b2aaa40f61ff5c66f7aea0bcd073be668d7fcf33844a2f193
- terminal.json 3b3038e7d2d7a15018dabea4f921bc9c26c75521cdb77a118d11744966f61614
- council.json e6025dc104c79485348156d5afdd0578833590cea0186b45377d2d2428a0dce9

Reproduction: shared cross-sectional run.ts <universe> <ETF benchmark> <output> high_intraday_return [28-term file]; python work/low-max/audit.py <universe> <baseline>.
