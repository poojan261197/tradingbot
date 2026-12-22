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

## Expanded historical data and corporate actions

The complete staged research data batch succeeded for the 2020-01-02 to 2026-11-30 pinned historical universe, plus a 400-calendar-day lookback per interval. All 654 interval-specific files for 652 ticker labels were retrieved; 227 request batches (paginated through the existing Alpaca rate limiter), zero failed intervals, about 121 MB raw-response artifacts kept outside Git. Each request identifies the original ticker as of its first membership session in the evaluation range and records the source, interval, dates, and adjustment configuration. The new optional Alpaca `asof` parameter preserves the old default when omitted.

Validated 1,048,427 daily bars, with 874,862 of 874,925 expected membership-session observations (99.9928%). Rejected 101 zero-trade bars including periods before/after membership; no out-of-calendar observations, duplicate dates or invalid OHLC. The 63 absent valid membership sessions affect 28 intervals. Of these, 61 are after the last executable record and before effective removal for acquisitions, name changes or bankruptcy. The two interior BIIB gaps are documented trading halts on [November 6, 2020](https://infomemo.theocc.com/infomemos?number=47809) and [June 9, 2023](https://investors.biogen.com/news-releases/news-release-details/biogen-stock-trading-halted-today-fda-advisory-committee-review). These are genuine nonexecution periods, not missing prices to invent or interpolate.

The bounded terminal-actions batch retrieved 67 response sets covering 151 historical removals, without HTTP failures. Matching old ticker and action date within 14 days yielded candidate records for 66 removals (37 of 44 acquisitions, 25 of 27 renames, one of two spin-offs, three of 75 market-cap removals, zero of three bankruptcies). Of 27 tail-gap intervals, 22 have timestamp-near candidate actions. These matches still need identity, terms, announcement/settlement and raw-price verification before use. See [terminal audit](terminal-audit.md) for confirmed individual examples; SBNY remains unresolved. Never trade zero-volume bars or assign estimated settlement proceeds to realized cash.

Reproduce, with source snapshots and output in the external evidence folder:

```powershell
python work/sp500-membership/plan.py "$base\sp500-membership" "$base\etf-pairs\xnys.json" "$base\data-repair\xnys-2020-2026.json"
npx.cmd tsx work/sp500-membership/backfill.ts "$base\sp500-membership"
python work/sp500-membership/assemble.py "$base\sp500-membership"
npx.cmd tsx work/sp500-membership/actions-backfill.ts "$base\sp500-membership"
python work/sp500-membership/actions-audit.py "$base\sp500-membership"
```

The downloader caches each completed interval and corporate-action batch for restart/retry, and uses read-only market-data requests. Source plan hash `da266f38cb5938d279bf5e0cb7a8f120522cba23a2b218fcd9f8dd7d0b831b60`, raw interval fingerprint `50342d13fe12e5ccc9dc4794857bf98824a5a422676cde6852ab713e354078d3`, corporate-action fingerprint `8600f3b1f4d1403d056366f7a48cef5a7860c05c52e3ad0cdbf479621fde0e2a`. The compact assembled `universe-bars.json`, `coverage-daily.json`, and `terminal-matches.json` are outside Git. The assembled snapshot enables exploratory cross-sectional research, but its adjusted bars cannot replace validated raw execution and terminal-value accounting for formal promotion.
