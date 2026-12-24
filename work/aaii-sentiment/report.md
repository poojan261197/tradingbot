# AAII contrarian sentiment allocation — rejected 2026-12-23

Frozen four-week mean bull-minus-bear spread below median of 52 earlier four-observation means selects SPY with IEF otherwise, 30% active, 20% AGG, 50% cash. Official AAII XLS archive ended September 10, 2026. Supplemented using the official recent-results table with 7 overlaps and 11 new rounded observations before the November cutoff, maximum overlap error 0.000499. Extracted 1,038 survey observations from 2007-01-04 to 2026-11-26, 57 fallback decisions from 2021-01-11 through 2022-02-07. Missing January 13, 2021 software-error survey confirmed in official AAII announcement; preceding corrected row embargoed until Jan 22, rather than assuming it was known January 7. The only share-sum discrepancy above .0015 is Jan 18, 2007, with total 1.002, outside replay warmup. Source re-extracted byte-identically. An independent Python audit reproduced all 937 weekly decisions, means, medians and fallbacks. Prior aggregate FINRA allocation remained byte-identical.

Historical 888 cycles and 90 independent changes (22/24/24/20), +51.44844%, PF 1.25695, Sharpe .52223, DD10.86855%, 4/4 positive blocks. Stress +42.86154% PF1.21826. Standalone SPY Sharpe .85907, monthly static .94001, weekly static .92500, equal-risk .99812. Matched 887 circular permutations p97.5 Sharpe .95266/PF1.46952 and label swap .80055/PF1.35699. Viewed 2026 49 cycles, five changes, +1.19508% PF1.12448, stress +.77528% PF1.08272. Coverage, sample, benchmark, matched null, holdout fail; positive risk and cost checks do not qualify. Raw execution and complete historical first-publication version unverified. No orders.

Council reject .55, all roles, authority none, review ac5ee497baf96b681674f2ebc40d7c30ae9b31f833b53dce04d5ed87e900a17d. Council erroneously compared the 2026 return to the full historical static return and proposed already-run matched simulations. Existing deterministic comparisons govern.

External SHA256 evidence under work/aaii-sentiment:

- sentiment.xls 05a1f32f9f57faad123b5df5aba05cbbd76963b46906cc00dbe6550779a7030d
- recent.html c8b0f140f44b1d403f4999c86f7d25a274823151c64e39fb1e2172e490145dd5
- source.json 65b76de37174c7c4e8badeba88d99dd78328ff09e180663873866756e28dc9ea (audit-source.json identical)
- baseline.json 66ea63ce7c1cfcc39419a363ba4bac42960f007c5f251c13fb801fab6cd3b265
- council.json aef0c3a17344d282f638503159751769a7630d009295781992d5d99ac82bdec5

Reproduction: `python -m pip install --target <external pydeps> xlrd==2.0.2`; set PYTHONPATH to the standalone dependency directory for extraction only; `python work/aaii-sentiment/extract.py <XLS> <recent HTML> <source output>`; shared credit-spread-allocation/run.ts <protective ETF snapshot> <AAII source> <old calendar> <recent calendar> <output> aaii; audit.py <source> <replay>. No project dependencies changed.
