# Original SEC 10-Q EPS drift, December 23, 2026

**Rejected.** The [frozen protocol](protocol.md) tests positive comparable quarterly diluted EPS growth at the filing acceptance time, followed by a five-session hold. The cohort was sampled from historical January 2020 membership using a reproducible hash before inspecting financial facts or returns. The research is motivated by evidence that the timing and novelty of disclosures can influence investor responses ([delayed disclosure study](https://ideas.repec.org/a/spr/reaccs/v25y2020i1d10.1007_s11142-019-09519-7.html)). A simple EPS comparison at the 10-Q is neither an earnings surprise nor a measure of disclosure novelty.

## Data audit

- Sources are official [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces), the [2020 Q1 master index](https://www.sec.gov/Archives/edgar/full-index/2020/QTR1/master.idx), original archived inline filings and the pinned historical membership/adjusted SIP snapshot. The current ticker list helps locate candidates, while historical cover-page ticker and CIK establish identity.
- All 24 panel identities matched first and last original eligible 10-Q covers. There were 384 unique original accessions, 381 exact comparable diluted EPS pairs, 44 independently checked first/last filing pairs all matching original inline XBRL values, periods and units, and zero invalid acceptance timestamps. Three EPS pairs were unavailable (HRB 2020-01-31 and 2020-07-31; ED 2026-06-30). No future amendments supply historical facts. A comparative number reported in that filing may itself be restated and is known only at the filing's observed acceptance.
- 226 positive events were executed across the two periods. Entry was no earlier than the next regular-session open after the Eastern acceptance date, with 10 bps per side plus $1, doubled variable costs for stress, daily close NAV, fixed 1.25% slot and cash accounting. The sample is bounded and the adjusted prices require raw execution validation before promotion.

## Research evidence

| Metric | 2020–2025 | Jan–Nov 2026 |
|---|---:|---:|
| Trades | 200 | 26 |
| Base return | -0.975% | -0.043% |
| Trade PF | 0.802 | 0.904 |
| Daily NAV Sharpe | -0.239 | -0.154 |
| Max drawdown | 1.713% | 0.271% |
| Stress return | -1.468% | -0.108% |
| Stress PF | 0.714 | 0.776 |
| Costed SPY Sharpe | 0.780 | 0.581 |
| Monthly 30/20/50 static Sharpe | 0.760 | 0.500 |
| Matched event selection p95 Sharpe | 0.269 | 0.294 |
| Matched event selection p95 PF | 1.206 | 1.161 |

Historical two-year blocks contain 70, 64 and 66 trades. Only the first block is positive. The historical baseline locks the PKI position at zero on the May 16, 2023 ticker change, which is a conservative valuation sensitivity, with no simulated sale proceeds. As a separate post-run sensitivity, reuse the previously verified PKI-to-RVTY economic terms and raw successor open ($115.65), applying the contemporaneous-adjusted-close conversion to raw shares and selling at the effective date open. The resolved trade loses $8.04. Historical total return improves to +0.273%, PF 1.074, Sharpe 0.106, stress return -0.229% and stress PF 0.941, with zero locked exits. This still fails PF, benchmark, stress and holdout gates. The sensitivity is selectively sourced and is not a new matched-null result. No promotion or broker activation.

The advisory NVIDIA council returned `reject` with confidence 0.85 and all roles available, authority `none`. Review key `ef6c402866d3bb01ccde1be7cf3ad73bd6bc21f2995a64bd6eb5b3b7abd5c32b`. The council misstated SPY return scale and proposed controls that were already run. The deterministic evidence governs.

Next, establish point-in-time links to original 8-K Item 2.02 earnings releases and compare disclosed items with the corresponding 10-Q. A distinct preregistered novel-disclosure or earnings-release reaction test is preferable to retuning the failed rule on repeatedly viewed 2026 data.

## Reproduction

Use the existing external Codex `work` directory as `$base`. The SEC user agent comes from local environment configuration. Raw downloaded SEC snapshots remain outside Git. Collection reuses cached responses and writes compact identity/fact evidence. Audit verifies sample endpoints independently of the companyfacts extraction.

```powershell
node work/sec-filing-pilot/collect.cjs "$base\sp500-membership" "$base\sec-filing-pilot"
python work/sec-filing-pilot/audit.py "$base\sec-filing-pilot"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-filing-pilot\filing-events.json" "$base\sec-filing-pilot\replay-evidence.json"
npx.cmd tsx work/sec-filing-pilot/council.ts "$base\sec-filing-pilot\replay-evidence.json" "$base\sec-filing-pilot\council-review.json"
```

Run through `lw run` when available. Collection evidence SHA256 `abf29b6fd4a2764129c959e13df0c359d1671f05132dc9d00387ce47616e6704`. Replay evidence SHA256 `abed23cae04f3291d9652e6a35767b3f16c3b18a3cd0cb58f93d820e8b2a1f1c`. The original frozen baseline before adding the explicit rename sensitivity is `1e506f9270a7ad7399e95b9195cc112d0b85b232226528c8c043081595221dd2`. The research scripts have no broker order dependencies.
