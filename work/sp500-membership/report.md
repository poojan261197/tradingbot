# Historical S&P 500 membership coverage audit — 2026-12-22

The public [fja05680/sp500 dataset](https://github.com/fja05680/sp500) supplies effective-date membership snapshots, ticker intervals and documented changes. The repository recently rebuilt historical tickers under their names at the time. Pin the dataset to commit [f4ded53582bf937f7c002fb0f27640603f8c841e](https://github.com/fja05680/sp500/tree/f4ded53582bf937f7c002fb0f27640603f8c841e). Historical membership, ticker intervals, changes and upstream MIT license were downloaded and retained in the external Codex workspace `work/sp500-membership/`; the audit records their hashes.

The snapshot dates are strictly increasing, with 764 snapshots from 1996-01-02 to 2026-12-04, and 1,419 ticker intervals. Reconstructing every membership snapshot from the intervals matches exactly. During 2020–2025 there are 629 distinct tickers, including 126 absent at the end of 2025; 211 of 252 change records have source links. The remaining records need provenance review. Membership reconstruction itself does not establish announcement availability or security identity through reused symbols and changes.

| 2020–2025 exact ticker overlap | Desktop | Laptop |
|---|---:|---:|
| Membership tickers with any overlapping research daily bars | 0 | 36 |
| Membership tickers with any overlapping legacy daily bars | 0 | 36 |
| Departed tickers in either daily cache | 0 | 0 |

Laptop coverage was queried through SSH using a read-only SQLite connection. The results reflect coarse first/last date overlap and ticker matches, not complete sessions or reliable terminal returns. Broad stock-rotation promotion remains blocked, even though a promising membership source is available. Never substitute current constituents for the historical universe.

Next investigate a bounded sample of departed, renamed and bankrupt names using [Alpaca historical bars](https://docs.alpaca.markets/us/reference/stockbars). Its `asof` parameter controls symbol identity mapping. Also audit [corporate actions](https://docs.alpaca.markets/us/reference/corporateactions-1) for mergers, cash proceeds, worthless removal, identifier changes, coverage gaps and event availability. Examples from the pinned list include XLNX, CERN, TWTR, FB, SIVB and SBNY. Even successfully returned prices before removal do not establish delisting returns or point-in-time identity. Do not buy data or launch a full backfill until the limited read-only pilot establishes completeness and reproducibility.

Reproduce using `coverage.cjs` on both repositories (read-only, same user ID), saving the two JSON outputs as `desktop-coverage.json` and `laptop-coverage.json` beside the pinned source files. Run:

```powershell
python work/sp500-membership/audit.py "$base\sp500-membership"
```

The audit writes `audit.json` in that directory. Source data and coverage outputs remain outside Git.

## Read-only Alpaca pilot

The bounded pilot returned historical SIP daily bars for all six symbols with HTTP 200, using a date before each historical removal as `asof`. XLNX 14 bars, CERN 14, TWTR 13, FB 16, SIVB 12 and SBNY 18. Corporate-action responses were also HTTP 200. XLNX, CERN, TWTR and FB returned stock merger, cash merger or name-change records as appropriate, with an additional XLNX dividend. SIVB and SBNY returned no corporate-action records in the queried 21-day prior/3-day following window. Their terminal investor proceeds remain unverified. The next step is a wider corporate-action date range and identity/terminal-return checks against primary records, before constructing a point-in-time strategy universe.

Reproduce with `npx.cmd tsx work/sp500-membership/alpaca-pilot.ts "$base\sp500-membership\alpaca-pilot.json"`. Evidence is stored outside Git. This makes twelve bounded market-data GET requests and submits no orders.
