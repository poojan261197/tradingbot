# Weekly cross-asset minimum-variance selection - rejected 2026-12-23

See frozen protocol. Eight fixed funds with 4,928 aligned adjusted trading sessions each, 56 triplets per date. Include AGG in variance calculation. Independent reconstruction verified 937/937 signals and all 52,472 candidate variances, maximum difference 1.3553e-19; earlier weekly sector low-volatility replay byte-identical.

| Metric | Historical base | Historical stress | Viewed 2026 base | Viewed 2026 stress |
|---|---:|---:|---:|---:|
| Return | 38.340% | 31.196% | .997% | .590% |
| PF | 1.25108 | 1.20709 | 1.12272 | 1.07309 |
| Sharpe | .58400 | .49067 | .38824 | .23547 |
| Drawdown | 11.977% | 12.417% | 2.672% | 2.731% |

888 historical cycles, 211 changes (39/51/46/75), 3,792 orders, win rate .55180. Base block returns +20.640%, +1.061%, +13.449%, +.016%; 4/4 positive versus 2/4 stress. 2026 49 cycles and 14 changes. Post-publication +16.301%. Costed SPY Sharpe .85907; monthly static .94001, weekly static .92500, equal eight-fund .72031. Matched 887 circular shifts p97.5 Sharpe .86739/PF1.39807 and 256 fixed labels .82490/PF1.38201. Reject passive benchmark, matched controls, viewed holdout PF, raw execution, prospective. All historical absolute checks and independent change sample pass. No broker orders.

Initial evidence omitted explicit raw-execution and prospective failure flags, which were added to final evidence without changing any metric or signal. Final council reject .58 all roles, authority none, review 6ff101cb6d241f9dd1fbf9d9b6e5653cb70f9697a36160814bfbe73e19dbf8af. Council proposes a matched comparison already present. Deterministic gates govern.

External SHA256 under work/minimum-variance-etfs:
- baseline.json 71cd7a67e3c85e7353025c849e16bc2ed28ab857a0336b312b0f1b3cdcb5cec4
- council-final.json ef0fe52556d6dd06a8314177c75ea48b2f161f757bc425184941e752fec8e136

Replay: work/next-hypothesis-dec22/run.ts <protective ETF snapshot> <same protective ETF snapshot> <old calendar> <new calendar> <output> minimum_variance. Audit: python work/minimum-variance-etfs/audit.py <protective ETF snapshot> <baseline>. No alternative covariance lookback or selection rule tested.
