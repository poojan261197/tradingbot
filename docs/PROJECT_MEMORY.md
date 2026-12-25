# Trading Bot Project Memory

Purpose: a compact, durable handoff for future maintainers and coding agents. Read this file before re-auditing the repository. It records verified state, safety constraints, and commands; it is not a profitability claim.

## Low-token startup protocol

Reusable Claude/Codex continuation prompt: [SESSION_PROMPT.md](SESSION_PROMPT.md).

1. Follow the persistent root `AGENTS.md` instructions, including the three `lw` startup checks. Read root `CLAUDE.md` and this file in full; do not begin with a repository-wide scan.
2. Use `lw explore "<specific question>"` to query the graph; verify behavior with `lw ask` or a short source read. Do not read the full graph report or Graphify skill.
3. Use `lw verify`, `lw run`, `lw json` and `lw web` for checks, scripts/backtests/laptop queries, evidence files and web pages. Use verbatim figures for decisions. If a worker fails, report once and use ordinary tools.
4. The persistent promotion requirements in root `AGENTS.md`, the invariants below, and the existing deterministic gates continue to apply in every continuation. Update this memory and the graph after material changes.
5. Owner instruction 2026-12-23: a rejection is a research result, not a stopping point. Checkpoint each completed experiment, `lw verify`, commit and push, then start the next independent hypothesis in the same turn. Continue to actual qualified active broker paper trading unless a decision only the owner can make or actual usage availability prevents progress.

## Scope and locations

- Primary PC repository: `C:\Users\pooja\OneDrive\Desktop\trading-bot`.
- GitHub repository: `poojan261197/tradingbot`.
- Laptop active repository: `C:\tradebot\trading-bot` on `LAPTOP-KDHER7C1`.
- Laptop code quarantine snapshot: `C:\Users\pooja\Documents\Codex\2026-11-30\https-github-com-poojan261197-tradingbot-https\work\laptop-code-snapshot`.
- Treat all counts, dates, results, and runtime status below as volatile unless marked otherwise. Volatile facts are current as of **2026-11-30 (America/Toronto)**.

**2026-12-23 migration checkpoint (LAPTOP-KDHER7C1):** Research work and the actual Alpaca paper benchmark monitor moved from GOD-PC to this laptop today. The owner reports the GOD-PC scheduled task is disabled. The working repository is now `C:\Users\pooja\OneDrive\Desktop\trading-bot`; the original laptop US bot at `C:\tradebot\trading-bot` stays stopped and may only be queried read-only locally. Keep the India bot untouched. Do not start a second dashboard or re-enable the PC task. The laptop task `TradeBot Desktop Paper Monitor` checks the loopback port 5001 every 15 minutes and at logon. Verified on arrival: port 5001 listening on 127.0.0.1, backtest HTTP 200, task last result 0, logs confirm isolated benchmark armed and trading-engine boot skipped. Latest persisted benchmark mark 19:34:03 UTC: status monitoring, no error, SPY 0.412204669, AGG 2.09721057, cash $499.41, equity $1,001.33. All three `lw` smoke checks passed. HEAD `4f7e5c9`; the transferred uncommitted collector panel-slice changes and gross-profitability protocol are being continued in place.

## Non-negotiable safety invariants

- Never imply that a strategy is guaranteed to be profitable.
- Keep real-money/live execution disabled unless the user explicitly authorizes it.
- During development, start the UI with `TRADEBOT_SKIP_ENGINE_BOOT=1`.
- Strategy promotion must fail closed. Initial actual broker-paper activation requires validated data, passing historical/walk-forward, tournament, cost and the applicable research controls. Paper-activation records commence prospective broker validation; passing post-activation paper validation is required for subsequent live-readiness review, which remains disabled without separate user authorization. This matches `server/research/paper-activation.ts` and `server/research/live-readiness.ts`.
- NVIDIA/LLM agents have `executionAuthority: none`; they may explain, challenge, and propose tests but may not place orders or override deterministic gates.
- Completed-close signals must execute no earlier than the next tradable open/bar. Do not reintroduce same-close look-ahead.
- Gap-through stops fill at the observed open, not at an unreachable stop price. When daily OHLC cannot resolve same-bar stop/target ordering, use the conservative stop-first assumption.
- Compare risk-adjusted performance using the same calendar frequency and portfolio NAV basis. Do not compare per-trade Sharpe with daily benchmark Sharpe.
- Research data must be point-in-time: `availableAt <= decision time`. Ingestion time is the safe fallback when publication time is unknown.
- Never commit `.env`, API keys, broker credentials, databases, logs, or laptop secrets.

## Architecture map

- `server/index.ts`: application startup, schedulers, engine boot policy.
- `server/routes.ts`: Express API surface; large integration boundary.
- `server/engine-manager.ts` and `server/engine-worker.ts`: per-user engine lifecycle and worker coordination.
- `server/trading-engine.ts`: stateful runtime orchestration. Pure indicators, strategy-signal construction, and ML signal telemetry were extracted to `server/trading-engine/` while public exports stayed stable.
- `server/alpaca-client.ts`: broker/paper-market integration and API rate limiting.
- `server/storage-types.ts`, `server/storage.ts`, `server/db-storage.ts`: storage interface plus memory/SQLite implementations.
- `shared/schema.ts`: database and shared application types.
- `server/backtest/`: deterministic simulators, signal replay, walk-forward adapters, and result types.
- `server/research/`: data quality, sweeps, tournament gates, paper activation/validation, execution costs, readiness, public context, and reporting.
- `server/ml/`: feature engineering, prediction, labeling, shadow evaluation, model training, Kronos, and signal-learning code.
- `server/nim/`: NVIDIA client, feature generation, multi-agent research council, and immutable evidence-hashed council review persistence.
- `server/strategies/`: runtime/paper strategy implementations.
- `client/`: React dashboard and research/backtest UI.
- `kronos-sidecar/`: separate Kronos Python service; do not conflate it with the quarantined laptop Kronos work.

## Storage and data facts (volatile, 2026-11-30)

### Current PC

- SQLite database: `data/trading-agent.db`.
- Shadow evaluations: approximately 2,954,023 total.
- Approximately 2.95 million are old, unresolved, and unlinked; 1,244 are trade-linked and 1,232 are resolved.
- Shadow prevention repair samples identical unresolved decision signatures hourly instead of inserting every engine tick.
- Shadow maintenance is dry-run-first, protects linked/resolved rows, requires exact confirmation for apply, and deletes at most 500 rows per batch.
- The runaway signal-shadow scheduler is disabled in local `.env`; do not re-enable it until backlog and API-budget behavior are reviewed.
- Research daily coverage includes roughly 2,951 adjusted Yahoo rows each for SPY, QQQ, and IWM (2015-03-09 through 2026-11-30), and roughly 1,440 each for XLF and XLK (2021-03-08 through 2026-11-27).
- SPY 30-minute research coverage was backfilled for the ORB investigation; daily and 5-minute datasets also exist, but verify coverage before every experiment.
- Historical-bar cache records may lack source/adjustment metadata. `available_at` on daily rows has sometimes represented the market open rather than true publication time; enforce bar date strictly before the decision open.
- **2026-12-21 repair:** Canonical separate `research_market_bars.source=alpaca_sip_raw` for SPY/QQQ/IWM, 2020-01-02 through 2026-11-30. 134,706 validated five-minute regular-session bars per symbol, 404,118 total. 1,733/1,737 sessions complete for each; the other four dates are official March 2020 circuit-breaker halts, never synthesized. Rerun fetched/upserted 0 and found zero unexplained gaps. Data repair entry point `server/scripts/repair-intraday-sessions.ts` uses exchange-calendar JSON generated by `work/data-repair/build_calendar.py`; old append-only backfill skips interior gaps. Canonical source is raw SIP with end-of-bar availability, independent of legacy feed.

### Laptop, read-only audit

- Active database: `C:\tradebot\trading-bot\data\trading-agent.db`, about 5.12 GB plus WAL.
- Approximately 1,273,643 cached bars across 56 symbols; daily data reached 2026-11-30 while 5-minute coverage stopped around 2026-05-20.
- Approximately 2,408 closed trades, historical net result about **-$21,823.86**, approximate PF 0.366.
- Approximately 5.15 million shadow-evaluation rows, overwhelmingly unresolved/unlinked.
- Laptop Git HEAD `783394c` is an ancestor of the PC branch; the PC was 14 commits ahead at audit time.
- Thirty-two modified/untracked source/config/test files were captured read-only in the quarantine snapshot. Do not copy them wholesale.
- Potentially salvageable laptop-only ideas: persistent Kronos forecasts, Kronos research CLI, signal-opportunity reports, controlled restart, and latest-signal query optimization. Port feature-by-feature against current abstractions.
- **2026-12-21:** Verified SSH restored to `LAPTOP-KDHER7C1` at `192.168.2.23` using the existing private key in the Codex workspace `work/laptop-ssh/`. Original 5.1 GB database queried read-only; no bulk copy. SPY/QQQ/IWM Alpaca research 5-minute rows: 55,708/60,120/52,866, with gaps. Latest closed-trade count 2,411; four Rayner trades +$11.73 (insufficient sample). Narrow remote query and daily summary tooling: `work/allocation-screen/laptop-query.cjs`.
- **2026-12-22 ownership conflict:** Older US laptop engine shared the same Alpaca paper account, imported the desktop's SPY benchmark holding and sold it at a 30-minute time exit. User explicitly authorized stopping the laptop trading engine. Laptop `.env` set `TRADEBOT_SKIP_ENGINE_BOOT=1`, `OPS_ENGINE_MAINTENANCE_ENABLED=false`; web app restarted via existing keepalive on port 5000. Logs verified engine boot skipped and maintenance disabled. SSH and original DB remain accessible; India app on port 5001 untouched. Do not start the laptop US worker while desktop owns these paper positions.
- Laptop vs repaired desktop SPY 2022–25: 601 complete laptop sessions vs 1,003 canonical sessions, median absolute matched open/close price discrepancy 0.70 bps. Laptop data remains unchanged; narrow compact summary compared via `work/data-repair/compare-laptop.ts`.
- **2026-12-22 11:41 Eastern recheck:** SSH and read-only DB query succeeded. SPY/QQQ/IWM laptop 5-minute counts remain 55,708/60,120/52,866. Closed trades total 2,416, with latest closure at 10:21 Eastern before the authorized shutdown. Both laptop engine-disable flags remain set.

## Corrected strategy evidence (volatile, 2026-11-30)

Promotion status: **no active signal-based strategy has qualified for formal broker-paper activation**. An explicitly authorized, separately classified actual paper benchmark is now running; see below.

- Historical IBS report #96 (PF about 1.62) was invalid for promotion because it used completed OHLC and same-close fills.
- Corrected IBS 0.10, SPY/QQQ/IWM, 10 bps plus $1: 476 trades, PF 1.4332, net PnL 8,560.82, max drawdown about 2.20%.
- Corrected IBS walk-forward: 359 OOS trades, PF 1.527, 6/8 positive folds.
- IBS still failed: actual PF 1.4332 did not beat matched-random p95 1.5314, and calendar NAV Sharpe 0.5284 did not beat SPY.
- Opening-range breakout on SPY: 102 trades, PF 0.1699, net PnL about -10,120.72; rejected.
- Trend pullback, 30 sessions: 793 OOS trades, PF 1.3929, stress PF 1.2917, 7/8 positive folds, Sharpe 0.8492.
- The same trend variant failed its weekly matched-random control: random p95 PF 1.4414 and p95 Sharpe 0.9096.
- Trend 10 sessions: PF 1.1418; stress PF 0.9895.
- Trend 10 sessions with corrected IBS exit: PF 1.0241; stress PF 0.7948.
- Relative-strength rotation, SPY 50-session filter: PF 1.1865; stress PF 1.041.
- Relative-strength rotation, SPY 20-session filter: PF 1.2623; stress PF 1.094. Both missed the PF > 1.3 gate and used a survivor basket.
- Rayner SPY-only: 31 trades, PF 3.0257, but too few trades per fold.
- Rayner three-ETF variants: 84-102 trades, PF 1.9900-2.3360, but only 6-8 trades per fold; failed the 30-trades-per-fold requirement.
- Weekly SPY/QQQ/IWM weakest-ETF reversal: 417 held-out trades, PF 1.1433 and Sharpe 0.420 at 10 bps/side versus SPY Sharpe 0.8143; stress PF 0.9261; rejected despite beating its matched permutation null.
- SPY first-half-hour-to-last-half-hour momentum: 292 complete-session trades; PF 0.1144 and return -43.36% at 10 bps/side, zero positive annual folds, and missing whole months; rejected and not implemented.
- Fixed-universe ETF distance pairs (SPY/QQQ/IWM/XLF/XLK), 2007-2025 OOS: 61 trades, return -25.97%, PF 0.21, Sharpe -0.86, max drawdown 26.56%, and only 5/38 positive folds. Stress return was -34.54%; the matched-random-direction p95 was -3.01%; every prespecified sensitivity lost money. Rejected. Reproduction protocol and compact report are in `work/etf-pairs/`; the large price snapshot/evidence ledger remain outside Git.
- QQE/SSL was decisively unprofitable in earlier research; do not revive it without a new falsifiable hypothesis.
- Stored legacy strategy families (momentum, mean reversal, sentiment, options) were net negative in laptop and/or PC audits.

All strategy work must include realistic costs, stress costs, non-overlapping walk-forward folds, a matched-random or appropriate null control, portfolio constraints, and a point-in-time universe. Current-index survivor baskets cannot support promotion claims.

### December 21, 2026 research phase

- Six fixed-rule candidates rejected. Full methodology, results and snapshot hashes: `work/allocation-screen/report.md` and its three frozen protocols.
- Five-ETF monthly SMA10: PF 1.38, +53.72% base, +24.05% stress, 12.96% DD, Sharpe 0.54. Twelve-month absolute momentum and top-two momentum also failed controls and benchmarks.
- SPY turn of month (2018–25): PF 1.05, +3.72% base, −14.24% stress. Inverse-variance SPY: PF 1.61, +47.57% base, +32.26% stress, 12.95% DD, Sharpe 0.57 vs SPY 0.78, 4/4 positive blocks; failed null, drawdown, and benchmark.
- Inverse-variance 2026 holdout (Jan–Nov, 229 verified sessions): −0.67% base, −2.26% stress, 11.64% realized annual volatility; SPY +7.50%. No retuning or activation.
- Laptop SPY overnight-gap reversal (2022–25): 99 trades, PF 0.15, −24.81% base and −38.33% stress. Only 578/1,003 sessions eligible, rejected. Query transfers compact daily summaries and no DB copy.
- NVIDIA persisted review of inverse-variance: reject, confidence 0.60, all roles available; review key `550eb9f293a2` prefix. Standalone evidence provenance is caller-supplied with artifact hash. Council output contained an invalid p-value/Sharpe comparison and drawdown/volatility conflation; deterministic gates take precedence.
- Full cached snapshots and generated JSON are in the Codex workspace `work/allocation-screen/` outside Git. Reuse snapshots and council review keys before requesting new data/models.

### December 21 dataset-repair and forward-paper phase

- Canonical repaired SIP tests 2020–25: SPY gap replication 227 trades, −42.72% base, PF .187; opening selloff 98 trades, +2.78% base, −3.72% stress, PF 1.119; overnight selloff 680 trades, −33.63% base, PF .651. Overnight 2026 holdout +8.42% base/+3.27% stress but all earlier blocks lost. All rejected; no broker-paper activation.
- Independent Cboe weekly screens 2013–25: VIX3M>VIX −0.07% base/−36.13% stress, 2026 −4.89%; positive variance-premium +5.99% base/−28.50% stress, 2026 −2.46%. Both rejected. Evidence outside Git in Codex `work/strategy-next-agent/`.
- NVIDIA persisted reject review on overnight selloff (key `7995b71ad081`, all roles available). Deterministic metrics take precedence; circuit-breaker periods cannot be filled with invented trades. Evidence and open-data source findings in `work/data-repair/report.md`.

### December 21–22 expanded candidate phase

- Twelve-ETF frozen pullbacks 2007–25, 2026 separate holdout (5,512 complete sessions per ETF). Rayner PF 1.602, +25.19% base, −2.38% holdout; Connors RSI2<5 PF 1.115, −18.18% stress, +3.18% holdout; RSI2<10 PF 1.127, −30.52% stress, +3.70% holdout. All rejected. Repaired SIP three-ETF cross-check 5,199 complete observations, mean adjusted-open discrepancy 1.68 bps; subset metrics diagnostic, not a promotion.
- Defensive breadth allocations 2009–25: VAA PF 1.673, +62.94% base/+42.59% stress, +1.44% holdout; PAA PF 1.838, +52.34% base/+43.47% stress, +7.43% holdout. Both fail static benchmark and matched timing controls. NVIDIA PAA review reject 0.98, key `0b85f2ea3422` prefix, context/risk roles unavailable.
- Predeclared static comparator 30% SPY/20% AGG/50% cash: +129.83% base/+129.14% stress, monthly PF 2.151, daily Sharpe .940, DD 11.11%, 4/4 positive blocks, 2026 +2.14% base/+2.03% stress. Paper benchmark control admissible on absolute-risk and cost checks, no timing-alpha claim.
- Reproduction/evidence report `work/paper-candidate/report.md`, external cached artifacts in Codex `work/paper-candidate/`.

### December 22 continuation

- Frozen twelve-ETF 20/10 and 55/20 channel breakouts, 2009–25. Respectively 957/470 trades, PF 1.319/1.561, base +38.68%/+41.54%, stress +18.16%/+30.99%, daily Sharpe .379/.425, max DD 7.45%/7.25%. Both pass historical drawdown but fail costed SPY (.859), static portfolio (.940), and matched timing null Sharpe (.930/1.017). Both positive in 2026, but 55/20 stressed holdout PF 1.126 misses the 1.15 gate. NVIDIA 55/20 persisted review reject .95, one risk role unavailable, key `ab02596bd9b4` prefix; deterministic evidence governs. Reproduction and evidence in `work/next-independent-screen/`.
- VIX-conditioned small-cap rotation (prior two-month-lagged VIX above trailing 60-month 80th percentile, 30% IWM instead of SPY; 20% AGG and 50% cash): +135.09% base/+129.80% stress, PF 2.068, daily Sharpe .857, DD 14.39%, 33 switches in 204 months. 2026 +1.64% base/+1.41% stress. Fails drawdown, independent rotations, passive and matched timing comparisons. Reproduction `work/vix-size-rotation/`; cached Cboe/adjusted ETF data, no new market API calls. All three candidates rejected. Chronological 2026 tests have now been repeatedly viewed; a fresh prospective holdout is needed for any revised hypothesis.
- Pre-FOMC drift on repaired SIP SPY, 47 scheduled trades in 2020–25 and 7 in January–November 2026. Prior afternoon to 13:55: base +4.81%, PF 1.460, Sharpe .340, positive matched timing control, stress −4.60%, PF .708, 2026 −2.72%. Morning-only: base −4.88%, PF .393, Sharpe −1.058, stress −13.42%, 2026 −2.50%. Both fail formal gates. All 54 known events eligible; canceled 2020 meeting excluded before window per published calendar. Frozen protocol and replay in `work/fomc-drift/`; evidence SHA256 `56b97203d567fab99374938cad7ca77b8073386b9f91f8946e8aba96e61afad0`.
- Sector ETF residual-momentum rotation 2009–25: +123.44% base, monthly PF 2.173, daily Sharpe .919, DD 9.93%, 4/4 positive blocks; stress +116.43%, PF 2.110; 2026 +4.33%/+4.07% stress. Rejected because static portfolio Sharpe .940, matched timing null Sharpe 1.154, matched symbol null .968, both null PF thresholds and independent selection-change sample failed. See `work/residual-momentum-screen/`, evidence SHA256 `e2fbc8dcc711a5d7b73aeca2e4ceada156350844ca50d917bba0086955ce8b69`. Both new TypeScript screens pass their checks. No active signal candidate has qualified.

### December 22 after-reset research

- Weekly sector ETF low-volatility (63-day volatility, three lowest of eight sectors): +87.37% base, PF 1.405, Sharpe .869, DD 9.25%; +80.39% stress, 2026 +.65% base/+.23% stress. Fails static monthly and weekly benchmarks, both matched nulls, sample of changed selections, and holdout PF. Reproduction `work/next-hypothesis-dec22/`, evidence SHA256 `d36eb46a44db2e170b73e01716c758d570f9552db250afd13ad9a82ac78c57ca`.
- Pinned S&P 500 historical member stock screens 2020–25, 314 weekly cycles and 48 in 2026. Medium-term weekly momentum: +13.82% base, PF 1.116, Sharpe .287, DD 13.45%, stress +7.97%, 2026 +12.36% base/+11.71% stress; matched-null Sharpe .414, static .743, SPY .780. Five-session weekly reversal: +14.55% base, PF 1.119, Sharpe .259, DD 27.30%, stress −4.74%, 2026 −2.56%/−5.18%. Low-beta stock selection: −7.93% base, PF .914, DD 18.00%, stress −10.15%, 2026 +3.29%/+2.85%. All fail formal gates including data/terminal validation. The zero valuation of unresolved holdings is a downside sensitivity, no simulated sale or verified recovery. Reproduction `work/sp500-cross-sectional/`; evidence hashes `fdc22c4c1f7a` and `581fe6f6359a` prefixes.
- Verified primary-source economic terms and dated raw executable marks for 17 held-exit examples; all marks retrieved successfully. Separate settlement sensitivity converts adjusted units to raw share quantities, models unconditional terms with an explicit assumed settlement date and actual successor opens, leaves ABMD's CVR unresolved, and uses no future proceeds before availability. Momentum +19.41%, PF 1.16, Sharpe .38, DD 12.71%; reversal +26.23%, PF 1.19, Sharpe .41, DD 26.14%; low beta +1.36%, PF 1.03, Sharpe .07. All still fail historical PF and benchmarks. No matched-null comparison with selective settlement evidence. XEC's 2020 index removal was a market-cap demotion despite upstream acquired flag. Evidence `terminal-marks.json` and `terminal-sensitivity.json`; primary terms `work/sp500-membership/verified-held-events.json` and `held-exit-audit.md`.
- Broad historical S&P 500 breadth timing of QQQ only (no SPY/AGG account overlap): five-session advance/decline +0 threshold returned −12.97% base, PF .777, Sharpe −.418, DD 20.87%, stress −20.83%; 2026 +1.68%/+0.46% stress. 50-day above-SMA majority returned +17.48%, PF 1.65, Sharpe .56, DD 7.76%, stress +13.17%; 2026 +.06%/−.42% stress and only 19/21/22 historical trades per block. Both fail benchmark, matched timing, cost/holdout or sample requirements. Minimum constituent coverage 99.41%/99.21%, all 356/140 intended order dates had complete raw QQQ session marks. Evidence `work/sp500-breadth/`, SHA256 `1278457fd716994b6ec7515b084394c305981e9b527653e0cd57746cdee234da`.
- Frozen walk-forward weekly stock ridge learner: six price-return/volatility ranks, 104 strictly earlier labelled weeks per fit, 257 prediction weeks, 181,576 valid and 223 unresolved labels. 2022–25 base −17.29%, PF .837, Sharpe −.457, DD 24.33%, stress −24.95%; 2026 +4.42%/+3.41% stress PF1.131. Failed absolute, benchmark, matched-null, label, execution and holdout gates. Reproduction `work/sp500-cross-sectional/ml-ridge.py`, `ml-ridge-report.md`, evidence hash `31dd7d07970b` prefix. Model remained separate from broker execution.

### December 23 SEC filing research

- Frozen 24-member historical S&P sample, chosen by hash from January 2, 2020 membership before inspecting earnings or returns. Official SEC submissions, companyfacts and original inline filing covers linked by CIK/accession; current ticker directory used only as an identity lead, including a historical 2020 Q1 master-index fallback. All 24 identities verified at their first/last eligible filings, 384 distinct original 10-Q accessions, 381 comparable same-accession diluted EPS pairs, 44/44 available endpoint pairs independently verified against the original XBRL contexts and units. Three unavailable pairs (two HRB, one ED); no acceptance-time parse errors. Cache and scripts `work/sec-filing-pilot/`, filings hash `abf29b6fd4a2` prefix. Original vs amended filings explicitly separated; prior-year comparative values are as of the original current filing. This is a bounded point-in-time pilot, not full universe or earnings-announcement coverage.
- Five-session long-only post-10-Q drift on positive YoY EPS growth: 200 historical trades in 2020–25, 70/64/66 per block, base −0.97%, PF .802, daily NAV Sharpe −.239, DD 1.71%, 1/3 positive blocks, stress −1.47% PF .714. Matched security/block event-selection (256 permutations) p95 Sharpe .269, PF 1.206; costed SPY Sharpe .780, 30/20/50 monthly static .760. 2026 26 trades, −0.04% base/−0.11% stress. Baseline has one unresolved PKI rename exit (zero downside mark). Separate verified PKI→RVTY successor-open sensitivity: +0.27%, PF 1.074, Sharpe .106, stress −0.23%, PF .941, zero locked exits. Still rejected; no tournament or activation. Evidence SHA256 `abed23cae04f3291d9652e6a35767b3f16c3b18a3cd0cb58f93d820e8b2a1f1c`; see `work/sec-filing-pilot/report.md`.
- NVIDIA fast v2 persisted rejection .85, all roles available, authority none, review key `ef6c402866d3` prefix. Council misstated SPY return scale (actual +131.30%, not +1.31%) and suggested controls already run; deterministic evidence governs. Next distinct direction: link original 8-K Item 2.02 earnings releases to original 10-Qs by CIK and period, verify release time and actual disclosed items. Measure incremental filing disclosure or earnings-release reaction, rather than tuning rejected 10-Q EPS drift. Use a fresh frozen protocol and prospective validation.

### December 23 original earnings releases and incremental 10-Qs

- Reused 24-member SEC panel and official submissions metadata. Retrieved 538 original 8-K Item 2.02 submissions; all 538 matched accession, CIK, form and Eastern acceptance header, 532 readable earnings release exhibits. Raw cache ~1.01 GB outside Git. Of 384 original 10-Qs, 352 linked to exactly one earlier release with express matching period, 351 exact CFO pairs. 275 linked releases explicitly mention cash-flow wording; 77 satisfy conservative text absence, all 77 same-accession YTD CFO pairs verified against original inline XBRL, 42 positive growth signals. This is a proxy, not complete cross-channel disclosure novelty. `work/sec-earnings-release/`; submission manifest SHA `ba03fcef4938` prefix.
- Original 8-K relative-return continuation (>2 points vs SPY after first full session, next open five-session hold): 102 historical trades (41/40/21), base +0.459%, PF 1.180, daily Sharpe .205, DD 1.171%, stress +0.202% PF 1.076. Matched p97.5 Sharpe .401/PF 1.392, SPY .780/static .760. 2026 14 trades +.094%/+0.059% stress. Incremental CFO proxy: 38 historical trades (16/12/10), base +0.055%, PF 1.088, Sharpe .077, DD .273%, stress −.041% PF .940. Matched p97.5 Sharpe .462/PF 1.810. 2026 4 trades +.023%/+.013% stress. Both fail multiple historical, cost, benchmark, null and sample gates; zero skipped/locked historical exits. Replay hashes `6be63dfdceab` and `e85264409516`; report `work/sec-earnings-release/report.md`. Prior EPS evidence reproduced byte-for-byte after sharing replay with new inputs.
- NVIDIA fast council reject .42, all roles available, authority none, key `65c2d41c1f7e` prefix; council conflated base and stress and positive blocks with passes. No orders or active strategy promotion. Next distinct candidate: point-in-time original 10-Q MD&A language change relative to earlier original disclosure, with a fixed pre-test financial dictionary and frozen methodology.

### Original MD&A tone change (2026-12-23, rejected)

- `work/sec-mdna-tone/`: frozen 24-name original 10-Q MD&A year-over-year tone improvement, 2018 Loughran–McDonald dictionary, next-open entry, 20-session hold, 1.25% NAV slot, base/stress 10/20 bps plus $1 each side. 452/453 originals verified (384 current, 68 references); 405 scored, 334 eligible, 177 positive. One oversize legacy source, 39 current unscored, 11 unpaired. Ten hash-selected excerpt boundaries inspected; possible in-text heading truncations and novelty ambiguity remain. Manifest `1f22d18c7bde`, dictionary `8fc9dbfc2e66`, event hash `ffde04f6b8f5`.
- Historical 151 trades (56/56/39), return +1.419%, PF 1.260, daily NAV Sharpe .255, DD 2.287%; stress +1.034%, PF 1.184. Historical matched p97.5 Sharpe .862/PF 2.219, costed SPY .780 and static .760. One locked exit. 2026 already-viewed diagnostic 26 trades, +.320%/+.255% stress, PF 1.443/1.337. Historical PF, benchmark, matched control, stressed early fold and data/execution gates failed. Replay `9d8be657abc4`. Prior release replay unchanged byte-for-byte.
- NVIDIA council fast reject .55, no unavailable roles, execution authority none (key `395f7383e2bd`). Full provenance, reproduction, figures and limitations in `work/sec-mdna-tone/report.md`. No promotion or orders.

### Original quarterly cash-flow accrual quality (2026-12-23, rejected)

- Frozen 17-name nonfinancial subset, 253 original 10-Qs, 252 fully reconciled against inline XBRL and same-accession SEC facts (income, CFO, beginning/end assets), 194 negative accrual signals. Signal is YTD income less YTD CFO scaled by average assets, strictly negative, next open, 60 sessions, same 1.25% slots and costs; no outcome tuning. 162 use ProfitLoss, 90 NetIncomeLoss fallback. One ambiguous CFO. Evidence `work/sec-accrual-quality/report.md`; events `690c5fc9f1a5`, replay `11753bcfb0099`.
- Strong historical diagnostic 161 trades (62/50/49), base +10.177%, PF 2.782, daily Sharpe 1.049, DD 2.679%; stress +9.715%, PF 2.666. Historical matched p97.5 Sharpe 1.009/PF 2.672 and costed SPY .780/static .760. However 2026 20 trades, base −.134% PF .880, stress −.184% PF .840, both negative; matched Sharpe .182/PF 1.172. 10/3 skipped historical/2026, no locked exits. Reject due to negative diagnostic, insufficient fresh holdout and outstanding formal data/validation gates. Historical block counts are by entry, and trades can cross block boundaries. This candidate must not be retuned to previously viewed 2026. Council reject .68, all roles available, authority none, key `17165706f50a`.



### Original quarterly gross profitability rank (2026-12-23, rejected)

- Frozen 48-member development cohort; verified 45 identities (RTN/XEC no eligible 10-Q, CMA unresolved). 865 original filings, 299 unambiguous quarterly gross-profit/assets facts, 184 events with at least 12 prior active peers, 55 upper-quartile signals. Same 60-session hold and prior SEC cost/slot rules. Original inline numeric audit and raw execution still pending. Historical 53 trades (18/19/16), base +1.525%, PF 1.721, Sharpe .393, DD 1.086%, stress +1.387% PF 1.638; matched p97.5 Sharpe .499/PF 1.920, SPY .780/static .760. 2026 two trades, base -.082% PF .660, stress -.087% PF .643. No skipped/locked exits. Rejected for benchmark, null, sample, data and 2026 gates; reserved 48-issuer holdout remains unopened. Council reject .82, all roles available, authority none, key `40fa7f796271` prefix. Reproduction `work/sec-gross-profitability/report.md`; manifest `31091239b9ac`, event `e283bb20db94`, replay `c1c4cbde0c16` prefixes.

### Original quarterly asset growth rank (2026-12-23, rejected)

- Same frozen 48-issuer development cohort, 45 verified, 865 original accessions, 724 strictly earlier same-quarter original year-over-year asset comparisons, 687 eligible ranked events, 168 low-quartile signals. 134 missing/ambiguous prior-year, 7 missing assets, 37 insufficient peers. Historical 140 trades (26/60/54), +7.833%, PF 2.406, Sharpe .874, DD 1.861%, stress +7.442% PF 2.303. Base matched p97.5 Sharpe .790/PF 2.311, SPY .780/static .760. 2026 24 trades, -.263% PF .890, stress -.322% PF .867. 3/1 skipped historical/2026 and one 2026 locked CAG exit (zero lower-bound valuation, no verified recovery). Reject historical earliest fold sample, unresolved-exit/data, negative 2026 downside diagnostic and fresh temporal holdout gates. Reserved cohort untouched. NVIDIA reject .72, all roles available, authority none, key `afdd371cec05`. Reproduction `work/sec-asset-growth/report.md`, event hash `ca259e342f66`, replay `aa6c5ca7b15e` prefixes. No broker orders.

### Broad-stock 52-week closing-high proximity (2026-12-23, rejected)

- Frozen published reference-price rank, weekly twenty historical members at 1.5% each and 20% AGG, 252 complete adjusted closes. Historical 314 cycles, changed 104/104/105 weeks, base -25.181%, PF .734, daily Sharpe -.777, DD 28.344%, 0/3 positive blocks. Stress -34.961% PF .626; 2026 -5.783% base PF .706/-7.838% stress. Matched p99 Sharpe .210/PF 1.090, SPY .780/static .743; zero retention mismatch. Eight historical/three 2026 unresolved exits are zero lower-bound valuations. Reject all absolute, cost, benchmark, null, data and holdout diagnostics. Council reject .88, all roles available, authority none, key `e07e512c4750`; stated win-rate threshold incorrectly (frozen 48% passed). Reproduction `work/sp500-cross-sectional/high-proximity-report.md`, hash `ad78739af548` prefix. No active strategy orders.

### Original common stock repurchase intensity (2026-12-23, rejected)

- Frozen original repurchase cash/assets annualized by actual 70–290 day reported flow duration, same development cohort 45/48 identities, 865 accessions, 623 valid facts, 572 eligible and 143 high-quartile signals. 242 missing/ambiguous repurchase/assets, 51 insufficient peers. Historical 122 trades (43/40/39), +3.254%, PF 1.410, daily Sharpe .364, DD 3.498%, stress +2.933% PF 1.364. Only one positive historical block, matched p97.5 Sharpe .658/PF 1.922, SPY .780/static .760. 2026 17 trades, +1.816% PF 4.444/+1.769% stress PF 4.269; 3/1 skipped, 2/0 locked historical/2026. Reject historical matched, benchmark, consistency, data and fresh holdout gates despite positive diagnostic. Gross-profitability extraction reproduced its prior event hash exactly after shared adapter extension. NVIDIA corrected reject .58, all roles available, authority none, key `3726f1875fa8`; initial review `fa384004121a` invalid due to stale adapter description. Reproduction `work/sec-repurchase-intensity/report.md`, events `477deb429d1b`, replay `650288852336`. Reserved cohort unopened, no orders.

### Original filing acceleration (2026-12-23, rejected)

- Frozen same-quarter year-over-year original filing lag comparison using exchange-session counts from fiscal report to Eastern original acceptance, strictly shorter lag, 20-session hold. 45/48 verified, 865 accessions, 732 comparable events, 359 acceleration signals; 133 missing/ambiguous prior-year reports, original acceptance header audit pending. Historical 288 trades (76/118/94), +.766%, PF 1.090, daily Sharpe .086, DD 3.166%, stress +.040% PF 1.005. Only last block positive; matched p97.5 Sharpe .525/PF 1.723, SPY .780/static .760. 2026 71 trades +.475% PF 1.209/+.296% stress PF 1.125. Zero skipped/locked exits. Reject historical PF, matched, benchmark, consistency, stressed diagnostic and formal data gates. Council manager unavailable key `51d22a4857d0`, authority none; deterministic rejection governs. Reproduction `work/sec-filing-timeliness/report.md`; events `1384d20c1118`, replay `a29270348884`. Reserved cohort unopened; no broker activation.

### Original quarterly book-to-market (2026-12-23, rejected); raw SIP audit

- Frozen original positive stockholders' equity divided by original share count times strictly prior raw close. 45/48 verified, 12 multiple cover symbols excluded, 613 remaining original filings, 540 valid ratios, 482 eligible, 123 high-quartile signals. Historical 104 trades (36/38/30), +3.339%, PF 1.492, daily NAV Sharpe .328, DD 3.366%, stress +3.064% PF 1.445. Matched p97.5 .349/PF 1.510, SPY .780/static .760. 2026 16 trades +1.130% PF 7.827/+1.088% stress PF 7.206. Three skipped and two zero-mark locked historical exits, zero 2026. Reject matched, benchmark, data/execution and fresh holdout; council reject .62 all roles, authority none key `3cba768d6e93`, conflated historical/holdout stress PF. Original inline and share-class validation pending. Report `work/sec-book-to-market/report.md`, events `745be1d69c42`, replay `54263f933b70`. No paper activation, reserved cohort unopened.
- Source-aware SIP raw download for frozen cohort, 25 calls with 45/45 snapshots, zero failures, distinct `daily-raw-da266f38cb59` cache. Valid 71,952/71,954 membership sessions; only missing CXO 2021-01-19/20. Raw nonlocked entry/exit open mark audit across five new SEC cohorts 1,669/1,669 validated. Locked cases: CAG 2026-06-30, FB 2022-06-09, RHI 2024-06-24, CXO 2021-01-19, RE 2023-07-10. Raw mark availability is distinct from full raw execution and economic terminal returns. `work/sec-book-to-market/audit_raw.py`. Cached original adjusted universe unchanged.

### Original operating cash-flow yield rank (2026-12-23, rejected)

- Frozen original YTD CFO annualized by observed duration, divided by original share-count times raw earlier close; same 45/48 identities, twelve multi-symbol cover exclusions. 613 filings, 561 valid ratios, 508 ranked, 145 upper-quartile signals. Historical 128 trades (44/45/39), +1.649%, PF 1.168, daily Sharpe .151, DD 4.092%, stress +1.321% PF 1.133. Matched p97.5 .357/PF 1.446, SPY .780/static .760. 2026 16 trades +.826% PF 2.136/+.784% stress PF 2.065. No historical skipped, three locked ADS/CXO/RE; 2026 one skipped, no locked. 285/285 ordinary raw marks available, cumulative 1,954/1,954 across six cohort studies. Book-to-market event hash reproduced unchanged after shared extractor extension. Reject historical absolute, matched, benchmark, stress, data and fresh holdout; council reject .48 all roles and authority none `fcd77ffe47cd`. Reproduction `work/sec-cash-flow-yield/report.md`, event `24bf97c0a652`, replay `b3016986978d` prefixes. No orders, reserved cohort unopened.

### Original direct Form 4 insider purchases (2026-12-23, rejected)

- Frozen original single officer/director direct common stock code P acquisition at least $50k, 20-session hold. SEC 27 original quarterly archives (289,308,446 bytes), 45/48 verified identities, 19,733 original Form 4 archive records matched to original acceptance, 57 cached-only accessions, 1,433 symbol exclusions; 12,735 eligible forms, 174 qualified, collapsed to 4,371 issuer/date decisions and 142 positives. Historical 100 trades (33/36/31), +.305%, PF 1.047, daily Sharpe .049, DD 2.132%, stress +.054% PF 1.008; matched p97.5 .0855/PF1.085, SPY .780/static .760. Jan–Sep 2026 four trades -.422% PF .0375/-.431% stress PF .0313. 37 historical skipped and two locked ADS/FMC; 2026 one skipped and no locked. 206/206 ordinary raw execution marks available; cumulative 2,160/2,160 across seven studies. Prior cash-flow yield replay byte-identical after optional diagnostic end. Reject historical absolute, stress, benchmark, matched, consistency, data and fresh holdout. Council reject .85 all roles, authority none, key 11cb15f6c2e4; proposed tests already run. Code P may include private purchases; original XML, footnotes/currency pending; reserved cohort unopened. Report work/sec-insider-purchases/report.md, events 46b24c336f12, replay 8f60984a9ede. No orders.

### Regular quarterly cash dividend increase (2026-12-23, rejected)

- Frozen 45/48 verified cohort, 24 bounded historical Alpaca corporate-action calls and snapshots, 1,199 cash dividends and 3 split records, 15 special/foreign/unknown excluded, 144 membership/date and 39 nonquarterly exclusions, one split-adjusted pair, 959 eligible decisions/200 increases. Later of ex-date/process date proxy, next open and 60-session hold. Historical 177 trades (55/65/57), +4.645%, PF 1.514, daily Sharpe .362, DD 3.697%, stress +4.174% PF1.452; negative 2022–23. Matched p97.5 .957/PF2.597, SPY .780/static .760. Viewed 2026 22 trades +1.500% PF3.787/+1.441% stress PF3.608. No skipped/locked exits, 398/398 ordinary raw marks audited, cumulative 2,558/2,558 across eight studies. Reject benchmarks, matched, consistency, original announcement/PIT availability and fresh holdout. Council reject .72, all roles, authority none key 4cf6f398774a. Reserved issuers unopened, no orders. Report work/dividend-increase/report.md, events fb89b90bf975, replay 1083a4971392.

### CFTC commercial hedging-pressure ETF rotation (2026-12-23, rejected)

- Official Legacy Futures Only 1,707 rows (569 per SPY/GLD/IEF proxy) 2016–2026, conservative report +14 days and additional 2023/2025 delay embargoes, 156 earlier reports for own-market percentile, 30% highest commercial net-short percentile proxy/20% AGG/50% cash weekly. 15 fallback weeks. Historical 314 cycles 45 changes (13/14/18), +14.600%, PF1.189, daily Sharpe .448, DD12.750%, stress +11.284% PF1.147; 2/3 blocks positive. SPY .780, monthly/weekly static .760/.743, equal-risk .897, matched p97.5 timing 1.365/PF1.654 and label .799/PF1.396. Viewed 2026 49 cycles 17 changes -7.918% PF.598/-8.962% stress PF.553. Reject sample, PF, DD, consistency, benchmark, matched, stress, holdout and original publication/proxy/execution data. Council reject .82 all roles, authority none ce0a485989b3; compared differing benchmark and 2026 windows, same-window evidence governs. Report work/cftc-hedging-pressure/report.md, raw data 3c97b40f7121, evidence e0543d5fa5cf. No activation.

### Philadelphia Fed ADS real-time vintage allocation (2026-12-23, rejected)

- Downloaded official all-vintage archive 173,426,304 bytes; streamed 24,400 workbook rows and 1,589 original vintage columns 2008-12-05–2026-12-23, 1,589 finite recent endpoints, independent 17/17 exact cell audit. Frozen earlier published vintage >0 SPY otherwise IEF 30%/20% AGG/50% cash weekly, before Jan9 2009 publication/static fallback two weeks. Historical 888 cycles, 177 switches (36/43/40/58), +23.825% PF1.138 daily Sharpe .323 DD12.517%, stress +10.866% PF1.068, 3/4 positive blocks. SPY .859, monthly/weekly static .940/.925, equal risk .998, 887 circular-shift null p97.5 .873/PF1.424, label swap .780/PF1.392. Viewed 2026 49 cycles/15 switches -1.819% PF.796/-2.804% stress PF.698. Reject absolute PF, DD, matched, benchmark, cost, 2026, archival publication and execution/fresh validation. Council reject .68, all roles, authority none 8e415dcdfad9; understated passed gates. Report work/ads-vintage-allocation/report.md, archive 89d448d84e2a, vintage endpoints 861acda01577, replay cb67c3ad6ec0. No activation.

### First-release Baa credit spread trend allocation (2026-12-23, rejected)

- ALFRED BAA10Y output type 4 initial releases, recovered from 2,000-vintage request limit via three observation windows. 3,351 unique observations from Jan27 2014 (first release Jan28), 145 missing/3,206 finite, no original pre-2014 observations, 293 fallback weeks. Frozen weekly 30% SPY if spread below 20 earlier available observations else IEF/20% AGG/50% cash. Historical 888 cycles 126 changes (0/30/30/66), +78.420% PF1.370 daily Sharpe .799 DD16.035%, stress +64.731% PF1.312, 4/4 positive base. SPY .859, monthly/weekly static .940/.925, matched timing p97.5 1.014/PF1.503, label .411/PF1.195. 2026 49 cycles/9 changes +2.815% PF1.406/+2.150% stress PF1.297. Covered interval March3 2014–2025 +31.815%, PF1.274 Sharpe .639 vs same-window SPY .826/static .854. Reject sample, DD, benchmark, matched, diagnostic switch count, data/execution and fresh holdout. Council reject .42 all roles, authority none c16dd460200b; contradictory sample/controls reasoning, deterministic gates govern. Report work/credit-spread-allocation/report.md, source b74845ebc1ab, evidence dda27288a0d9. No activation.

### Original quarterly current-ratio improvement (2026-12-23, rejected)

- Frozen same-accession original current assets/current liabilities increase relative to strictly earlier same fiscal-quarter original, 45/48 verified identities, 865 original filings, 704 valid ratios, 595 comparable pairs, 272 positives. Historical 229 trades (49/96/84), +6.456%, PF1.609, daily Sharpe .521, DD3.401%, stress +5.836% PF1.540, all 3 blocks positive. Matched p97.5 .652/PF1.887, SPY .780/static .760. Viewed 2026 35 trades +1.387% PF1.635/+1.296% stress PF1.587. Historical 7 skipped, zero locked; 2026 one skipped and one locked CAG 2026-06-30. Ordinary raw marks 527/527, cumulative 3,085/3,085 over nine cohort studies. Reject benchmark, matched, data/execution and fresh holdout. Council reject .55 all roles, authority none 4a1fadf0170d. Unopened reserved issuer cohort, no actual-paper activation. Report work/sec-current-ratio/report.md, events f1c6aa0df98f, replay 416463dfd8c6.

### Original quarterly operating efficiency improvement (2026-12-23, rejected)

- Frozen original annualized quarterly revenue/ending asset ratio increases versus earlier original same-quarter ratio using identical revenue tag. 45/48 verified, 865 original filings, 817 valid ratios, 666 eligible pairs, 416 positives. Historical 335 trades (86/136/113), +7.721%, PF1.487, daily Sharpe .402, DD6.698%, stress +6.807% PF1.422; 2/3 positive blocks. Matched p97.5 .590/PF1.774, SPY .780/static .760. Viewed 2026 70 trades +3.412% PF1.965/+3.225% stress PF1.898. Historical eight skipped, two locked FB/RE; 2026 three skipped, one locked CAG. Ordinary execution marks 807/807, cumulative 3,892/3,892 across ten cohort replays. Reject benchmarks, matched, consistency, data/execution and fresh holdout. Council reject .55 all roles, authority none 8c77a9267ac7. Reserve unopened, no orders. Report work/sec-operating-efficiency/report.md, events 0ed3f86f2a4c, replay 61d98e0fc587.

### Original annual Piotroski-style strength (2026-12-23, rejected for coverage)

- Rebuilt the stopped NIM shift 20261223-1651 draft as a lead on main; its collector was quarterly, scoring unfinished and formulas differed from the paper. Preserve the frozen 8–9 threshold/60-session hold and existing development cohort, explicitly require nine annual original-accession components. 45/48 quarterly-cover verified identities, 382 original annual accessions, 332 membership filings; 14 missing comparable prior year, 307 incomplete facts (245 missing explicit issuance proceeds), two incompatible, nine complete and zero positive. Missing 17 relevant submission archives. Historical/2026 no trades, returns zero, PF undefined, daily Sharpe zero, SPY .780/static .760, null p97.5 zero. Rejected for coverage and numerical/sample/validation gates; insufficient information to assess the effect. Council reject .96 all roles, authority none key 764109d3a0e7; misstated undefined holdout PF as zero. Reserved cohort unopened. Reproduction work/sec-piotroski/report.md, events bc3d67b1e57b/replay dc1206bdf01e. Shift branch remains checked out in watcher worktree, deletion skipped, never pushed. Benchmark 23:34 UTC monitoring with error null, equity 1002.8091778020819, cash 499.40696380208186, unchanged SPY/AGG holdings, listener 3872; Rayner sandbox reported SPY adjusted calendar mismatch.

### QQQ first-half-hour to last-half-hour intraday momentum (2026-12-23, rejected)

- Frozen published positive prior close to first-half-hour return, QQQ buy 15:30/sell 15:55, 30% sleeve. 1,733/1,737 canonical raw SIP sessions, 13 early closes excluded from entries, 1,487 historical / 228 diagnostic eligible. Historical 843 trades (303/262/278), -41.330%, PF .137, Sharpe -7.871, daily DD 41.684%, intraday DD 41.790%, 0/3 positive blocks, stress -64.843% PF .044. Matched p95 Sharpe -7.135/PF .168, SPY .780/static .760. 2026 123 trades -6.637% PF .087, stress -13.275% PF .006. Reject all numerical gates except sample, raw signal corporate-action reconciliation and untouched holdout incomplete. Council reject .94 all roles, authority none key 1c40efd9ef0f; suggested already-run controls. Evidence 9524b23ddd75; reproduction work/intraday-momentum/report.md. No orders.

### Original unemployment-claims risk-premium allocation (2026-12-23, rejected)

- Official initial-release ALFRED ICSA 914 observations from May 2009 and USPRIV 251 from Jan 2006; 910 strictly earlier payroll-normalized claims. Frozen latest four mean versus prior 52-week median, high selects 30% SPY otherwise IEF, 20% AGG and 50% cash; 141 static fallback weeks. Historical 888 cycles/52 switches (5/8/20/19), +54.127%, PF1.300, Sharpe .642, DD11.199%, 3/4 positive blocks, stress +48.893% PF1.273. Matched timing p97.5 .845/PF1.396, swap .689/PF1.334; SPY .859/static monthly .940/weekly .925/equal .998. 2026 49 cycles/zero changes +2.013% PF1.199/+1.893% stress PF1.187. Covered-period Sharpe .628 vs SPY .888/static .941. Reject data, independent-switch sample, benchmark, matched and diagnostic changes, execution and fresh holdout. Council reject .68 all roles, authority none f0dfb207e408; mischaracterized three positive blocks. Prior Baa replay byte-identical after shared adapter extension. Report work/claims-risk-premium/report.md, source f5381811413f/evidence a82a041e8b5b. No orders.

## NVIDIA NIM and council

- NIM uses the OpenAI-compatible NVIDIA endpoint configured in `server/nim/nim-client.ts`.
- Keys are loaded from role-specific pools, `NIM_API_KEYS`, and legacy `NIM_API_KEY`, with de-duplication.
- Two shared keys were configured locally as of 2026-11-30. Never copy their values into code, logs, docs, commits, or chat summaries.
- The client uses round-robin selection, per-key requests-per-minute windows, queue timeout, cooldown after HTTP 429/503, and failover.
- Role models are configurable for sentiment, reasoning, general, and code work.
- Historical NIM feature replay stays disabled unless every input has point-in-time provenance.
- The deep council uses technical, context, risk, bull, bear, and manager roles. It returns structured JSON and cannot activate or execute strategies.
- A live council run on the strongest trend candidate returned `reject` with 0.95 confidence because data quality and random-control/tournament gates failed.
- Council reviews are persisted as `research_events` keyed by a canonical evidence hash, prompt version, mode, and model configuration. Linked backtest/tournament metrics and deterministic gates are re-derived server-side; caller gate claims are ignored.
- The backtest dashboard contains a research-only council panel showing provider capacity, unavailable roles, the latest decision, evidence hash, required next steps, and review history. It exposes no activation or order control.
- Live persistence smoke test on stored tournament/backtest #8: first request created the review, the identical second request returned `reused: true`, the research manager returned `reject`, one context role was unavailable, and `executionAuthority` remained `none`.
- Run council reviews asynchronously on new evidence snapshots or material drift, never per tick or in the order path. A council timeout must not affect execution or protective exits.
- 2026-12-22 after-reset: deep/fast v1 review of broad-stock momentum returned invalid/unavailable JSON despite working provider keys. Clarified JSON enums, array item types and length limits and bumped council prompt version to v2, preserving prior evidence history. Fast v2 review completed with all four roles available, decision revise/confidence .58, key `53f6080a66c8`, execution authority none. Identical rerun reused persisted review. Deterministic historical, terminal, benchmark and null failures still block activation.

## Prospective Rayner observer

- `server/research/rayner-forward-observer.ts` runs the frozen `rayner_etf3_daily_rsi10_v1` SPY/QQQ/IWM variant with a SHA-256 configuration hash.
- This is observation-only: `brokerOrderAllowed: false`, no order-client dependency, no paper activation, and no live-money authority.
- Replay and observer share pure Rayner entry/exit rules. Completed-close signals remain pending until a later session open exists.
- Observations are idempotently stored in `research_events` under `strategy_forward_observation`; restarts update the same user/provider/symbol/session row instead of duplicating it.
- Local scheduler is enabled once daily as of 2026-11-30. The first cycle recorded one `no_signal` observation each for SPY, QQQ, and IWM with no errors.
- **2026-12-22 repair:** Observer had stopped producing fresh records because startup delayed a full daily interval and Yahoo daily cache ended Nov 30. Scheduler now runs on startup, aligns daily cycles to 00:15 UTC, validates 650-day calendar coverage, and backfills missing adjusted daily history per symbol before observation. Late signals are marked stale and cannot schedule retrospective entries; repeated runs preserve prior same-session signals. Live diagnostic refreshed SPY/QQQ/IWM through Dec 21 and persisted 3 no-signal observations, then dashboard restart completed and reused them without errors. Existing sandbox remains the independent after-close portfolio.
- This forward evidence cannot repair a failed historical tournament. Broker paper orders remain blocked until the same immutable configuration passes data, walk-forward, cost, null-control, and tournament gates.

## Local forward paper sandbox

- `server/research/rayner-paper-sandbox.ts` runs a distinct prospective research portfolio for frozen Rayner SPY/QQQ/IWM. $10,000 starting cash, one share per symbol, 10 bps/side and $0.50 per fill. Adjusted Yahoo signals, raw SIP simulated fills and marks, independent Alpaca calendar. No broker order calls, no actual paper activation.
- Enabled locally with `RESEARCH_RAYNER_PAPER_SANDBOX_ENABLED=1`. Startup checks and hourly checks after 17:00 Eastern skip already-recorded sessions before requesting data. Each session has a persisted `research_paper_sandbox` event (config hash `ff08e4effa31` prefix). Pending orders schedule for next regular session open; missed-session signals never backfilled. Dividends omitted; unexplained raw price jumps >35% halt for review.
- First persisted session 2026-12-21: $10,000 cash/equity, 0 positions/orders/trades; RSI SPY 58.30, QQQ 60.86, IWM 51.49 so no signal. Repeat run reused snapshot. Dashboard panel on backtest page exposes status, equity, cash, P&L, positions and pending orders. Manual command: `npx.cmd tsx server/scripts/run-rayner-paper-sandbox.ts`.
- This is an internal simulated paper portfolio, not Alpaca broker-paper trading. Actual strategy promotion remains at zero; do not create a false tournament or activate a failed candidate.

## Actual Alpaca paper benchmark

- User explicitly requested actual Alpaca paper; the separate control portfolio is `server/research/alpaca-paper-benchmark.ts`, 30% SPY/20% AGG/50% cash on $1,000 research capital. This is a passive actual-paper research comparator, not formal promotion of a rejected active signal. It uses the hard-coded paper endpoint, verifies the user paper flag, persists intents, uses deterministic client IDs, and halts on ownership discrepancies. Monthly delta orders after final session close; $1 minimum change and maximum $500 buy. Actual cash ledger excludes dividends pending attribution.
- Initial $300 SPY/$200 AGG day orders accepted 2026-12-21, filled 2026-12-22; external laptop SPY sale was verified and reconciled, then user-authorized recovery restored SPY. Current verified holdings 0.412204669 SPY at $727.066 and 2.09721057 AGG at $95.36, cash $499.41, marked equity ~$999.05, status monitoring (2026-12-22 11:08 Eastern). Evidence SHA256 `247401eb4308e0e52dc1f646fb9bd4cb198040ac49b63bafc9c57cf0f9be48eb`. Actual broker IDs in local `research_events`, category `alpaca_paper_research_benchmark`.
- Desktop `.env` enabled `RESEARCH_ALPACA_PAPER_BENCHMARK_ENABLED=1`; dashboard startup arms monitor every 15 minutes and leaves trading-engine boot skipped. Manual refresh `npx.cmd tsx server/scripts/run-alpaca-paper-benchmark.ts`; restore external closure only after explicit isolation and verified exact broker order, `--restore-external <broker-id>`. Never cancel or modify unrelated positions/orders.
- Desktop Windows scheduled task `TradeBot Desktop Paper Monitor` checks every 15 minutes via `ensure-paper-benchmark-monitor.ps1`. It restarts the loopback dashboard safely with engine boot disabled and avoids duplicate launches using a named mutex. Tested independent restart and task result 0; dashboard HTTP 200 and benchmark monitoring persisted. This operates independently of Codex usage, while the PC is available.
- 2026-12-22: Added a Windows user-logon trigger to the existing monitor and verified both logon and 15-minute triggers enabled. The task uses the interactive `pooja` principal; it starts after sign-in, with `StartWhenAvailable` enabled. The owner enabled ChatGPT startup in Task Manager. Local research resumes at the next available heartbeat after app launch; a full reboot has not been tested.
- Backtest UI shows actual Alpaca paper monitor separately from Rayner internal simulation.
- **2026-12-22 11:48 Eastern:** After controlled desktop dashboard restart, broker benchmark still monitoring without error, SPY 0.412204669, AGG 2.09721057, cash $499.41, equity $998.92. HTTP 200, worker boot skipped, Rayner observer and sandbox armed, scheduled task result 0.
- **2026-12-22 16:05 Eastern:** paper benchmark remains monitoring without error, same shares/cash, marked equity $999.79. Desktop HTTP 200, laptop SSH port reachable, scheduled task last run 0. No active paper strategy rows.
- **16:24 Eastern:** controlled dashboard restart after council prompt/Alpaca client changes; HTTP 200, Rayner cycle completed with no new observations, worker boot skipped. Benchmark still monitoring, equity $999.73, same holdings and no error.
- **2026-12-23 13:27 Eastern:** independent benchmark refresh verified status monitoring, no error, holdings SPY 0.412204669 and AGG 2.09721057, cash $499.41, marked equity $1,001.01. Desktop backtest HTTP 200 and Windows monitor last task result 0. Read-only database check: 9 Rayner forward events and 2 sandbox sessions through December 22, 3 paper-order telemetry records, zero active strategy activation and validation rows. Laptop SSH/read-only DB audit succeeded (2,416 closed trades, unchanged SPY/QQQ/IWM five-minute bar counts); laptop `TRADEBOT_SKIP_ENGINE_BOOT=1` and `OPS_ENGINE_MAINTENANCE_ENABLED=false` verified. No new broker orders placed for this research.
- **2026-12-23 13:45 Eastern:** benchmark refresh still monitoring, no error, same shares and cash, equity $1,001.37. No new research orders.

## Usage-aware continuation

- User asked to resume work at usage reset and subsequently explicitly requested using the remaining allowance. Previous GOD-PC heartbeat `04058320-a969-413f-a681-34892a5d907a` was absent from laptop automation storage. Current laptop-thread heartbeat `ee9301b9-7ac7-479c-92c4-994be55bbc3c` created ACTIVE 2026-12-23 around 15:38 Eastern, every three hours, with initial resumption after the 18:26:40 Eastern primary usage reset; inspect actual usage windows first, checkpoint each completed experiment promptly around 90%, reserve the final few percent for persistence, and stop starting new work at 95% or when ordinary usage is unavailable. Reschedule beyond reported limiting reset where supported. Stop only when independent active-signal candidate passes all promotion gates and runs actual paper or user cancels. Never purchase usage credits. Reuse cached data, evidence hashes, project memory and code-only Graphify.
- **2026-12-22 11:53 Eastern checkpoint:** five-hour usage 78%, weekly 28%; reported limiting reset 16:02:10 Eastern. The existing active heartbeat was re-anchored to 16:05 Eastern, then every two hours. Its first action remains checking actual usage, with a post-reset continuation condition.
- User explicitly requested continued work during the remaining allowance. Completed the FOMC and residual-momentum screens and S&P membership audit during this window, then saved the results near the limit. The heartbeat remains active with the same reset anchor and updated allowance policy.
- **2026-12-22 16:07 Eastern:** reset verified, five-hour usage 0%, weekly 31%. Automated heartbeat resumed successfully, retrieved the complete historical membership interval batch, audited terminal data and tested additional strategies.
- **2026-12-22 after-reset checkpoint:** five-hour usage 93%, weekly 46%; next reset 21:07:07 Eastern. All seven new strategy diagnostics are complete and rejected. Re-anchored active heartbeat to 21:10 Eastern and then every two hours; verify the reset before new experiments. Existing actual paper monitor remains running.
- **Startup and weekly usage:** Heartbeat now explicitly checks both usage windows; if either reaches the checkpoint threshold, re-anchor to the latest reset among limiting windows. At this check five-hour usage was 97%, weekly 46%, with weekly reset December 28 at 17:35 Eastern. On a missed run while PC is off, resume from the saved memory at the next available local heartbeat after app starts. Invoke the existing dashboard monitor if needed.

## Public context adapters

- Sources: SEC submissions/company facts, ALFRED/FRED vintages, GDELT news, BLS calendar, BEA schedule, and CFTC positioning.
- Scheduler implementation: `server/research/public-context-scheduler.ts`; local interval was one day with a 14-day lookback.
- Provider failures are isolated per SEC symbol, ALFRED series, and GDELT window. Successful rows survive partial failures.
- Retries are bounded, honor `Retry-After`, and sanitize error messages.
- CFTC report dates are not treated as publication times; until joined to an official release calendar, `availableAt` is observed ingestion time.
- One verification run built/upserted 575 rows: BLS 3, BEA 5, CFTC 567. A reliability rerun recovered SEC 16 and ALFRED 28 rows. GDELT remained externally rate-limited.

## Graphify

- Persistent graph lives in `graphify-out/`. The shared artifacts `graph.json`, `GRAPH_REPORT.md` and `graph.html` are tracked in GitHub so Claude and Codex can reuse them on other machines. Local extraction caches, manifests and backups are ignored.
- As of 2026-11-30 after the council/pairs update: 5,188 nodes, 12,610 edges, 218 communities. Because the graph exceeds 5,000 nodes, `graph.html` is an aggregated 218-community view; CLI queries retain node-level lookup.
- 2026-12-21 allocation/laptop research refresh: 5,262 nodes, 12,741 edges; code-only extraction (no LLM token cost). Graphify reported partial extraction of `client/src/pages/analytics.tsx` around line 905 despite TypeScript passing; consult source for that region. Full graph remains at `graphify-out/graph.json`.
- 2026-12-21 intraday repair and local paper-sandbox refresh: 5,385 nodes, 13,001 edges, 232 communities; code-only, zero LLM tokens. The HTML is aggregated; same existing analytics.tsx extraction warning.
- 2026-12-22 actual Alpaca paper benchmark and expanded research: 5,462 nodes, 13,203 edges, 238 communities; zero LLM tokens. PowerShell keepalive file has no extracted internal symbols, but is documented here.
- 2026-12-22 continuation added three reproducible strategy screens and observer scheduling/refresh changes. Shared graph snapshots are refreshed by the pre-commit hook; use the current report for counts.
- High-coupling nodes include `MemStorage` (241 edges), `cn()` (235), `IStorage` (227), `DbStorage` (192), `registerRoutes()` (176), `Dashboard()` (81), and `startTradingEngine()` (79).
- Query before rereading the whole repo:
  - `graphify query "<question>" --budget 3000`
  - `graphify path "<node A>" "<node B>"`
  - `graphify explain "<node>"`
- After code changes: `graphify . --update --code-only`, then `graphify cluster-only .`, then `graphify export html`.
- The tracked `.githooks/pre-commit` refreshes and stages the three shared artifacts when enabled locally and the working tree matches staged source. Check existing hook configuration before enabling with `git config --local core.hooksPath .githooks`. If deferred or unsuccessful, refresh manually after staging the source work and commit the three artifacts. Because the graph is generated before the commit is finalized, its built-at hash identifies the parent commit. Read `graphify-out/GRAPH_REPORT.md` for counts and extraction warnings.
- The Graphify SQL extra (`tree-sitter-sql`) was installed in Graphify's `uv` interpreter on 2026-11-30 and restored on the laptop on 2026-12-23 after the first migration graph refresh reported it missing. Rebuild the graph after material code changes so migration AST nodes are included.
- The supplemental local `references/update.md` may be ACL-blocked; the supported CLI update path above is the established fallback.

## Safe local commands

Run from `C:\Users\pooja\OneDrive\Desktop\trading-bot`.

```powershell
npm.cmd test
npm.cmd run build
git diff --check
```

Start the dashboard without starting trading engines:

```powershell
$env:NODE_ENV='development'
$env:PORT='5001'
$env:HOST='127.0.0.1'
$env:TRADEBOT_SKIP_ENGINE_BOOT='1'
$env:VITE_DEFAULT_ROUTE='/backtest'
npm.cmd run dev
```

- Dashboard/backtest URL: `http://127.0.0.1:5001/backtest`.
- Expected startup logs: signal-shadow scheduler disabled, public-context scheduler armed, engine boot skipped.
- An unauthenticated shell request to protected `/api/*` routes returns HTTP 401 even when the signed-in browser works.
- Before any schema push, make a fresh database backup and expect existing-index idempotence issues until `db:push` is repaired.

## Known blockers and debt

- `server/trading-engine.ts` is a very large orchestration module and should be decomposed without changing its stable public exports.
- `server/routes.ts`, storage abstractions, and the dashboard are also high-coupling areas.
- The local shadow backlog needs archival/controlled cleanup; prevention is implemented, but bulk deletion has not been performed.
- Point-in-time index membership and delisting returns are missing for broad stock-selection research.
- Daily cache provenance and adjustment metadata are incomplete.
- Broker execution-cost and order-telemetry samples remain insufficient for live-readiness claims.
- The laptop WIP conflicts with current schema, storage, routes, engine, and runtime files.
- `db:push` is not fully idempotent when indexes already exist.
- External sources may rate-limit, especially GDELT and large Alpaca backfills.
- Kronos service health and usefulness require separate verification; no Kronos output should bypass deterministic gates.

## Current priorities

1. Continue screening independent active strategies on repaired, verified datasets with frozen rules, realistic costs, nonoverlapping holdouts, matched controls and risk-adjusted benchmarks. Avoid reusing the viewed 2026 results for parameter tuning; record new prospective evidence. Promote only after all deterministic gates pass.
   - Next independent research direction: independent slow-moving cross-asset or macroeconomic signals with original publication availability and low turnover. Annual Piotroski requires better original inline and issuance coverage before revisiting. Continue repairing seven observed SEC-held exit economics (ADS, CXO, FB, RE, RHI, FMC, CAG) and keep reserved issuer cohort sealed until a genuine historical pass. Avoid retuning rejected price, EPS, release reaction, CFO growth, tone or accrual models on viewed 2026 data. Extend validated raw execution and terminal settlement coverage before formal promotion.
2. Monitor the actual Alpaca paper benchmark and keep desktop ownership isolated from the laptop US engine. Accumulate broker execution telemetry and prospective Rayner observer/sandbox evidence.
3. Use the NVIDIA council asynchronously on new immutable evidence or material drift. Reuse previous reviews and preserve execution independence.
4. Validate point-in-time universe membership and delisting data before broad stock promotion. Pinned `fja05680/sp500` commit `f4ded53582bf`, 764 membership snapshots and 1,419 intervals, 1996–2026. **2026-12-22 after-reset:** downloaded all 654 overlapping intervals (652 tickers) from historical SIP, 227 bounded batches, zero failed intervals, 1,048,427 positive-trade valid daily bars and 874,862/874,925 membership sessions (99.9928%). 101 zero-trade bars rejected; 63 absent membership observations include 61 trailing acquisition/rename/bankruptcy dates and two known BIIB halts. Corporate-action cache 151 removal intervals (67 calls), 66 candidate matches; 22/27 gap removals match near-date action records. Raw adjusted prices, compact `universe-bars.json`, gap/match evidence stored externally in `work/sp500-membership/`, plan hash `da266f38cb59`. Scripts `plan.py`, `backfill.ts`, `assemble.py`, `actions-backfill.ts`, `actions-audit.py`. Terminal audit confirms XLNX/CERN/TWTR and FB terms, zero-volume placeholders for SBNY and pre-rename META rejected, SIVBQ ultimate zero recovery confirmed and SBNY unresolved. Next implement verified terminal settlement sensitivity and raw execution before formal broad-stock promotion. Membership alone cannot establish survivorship-free returns.
5. Continue decomposing `trading-engine.ts` one stateful responsibility at a time, with parity tests.
6. Archive or safely prune stale shadow rows after a verified database backup.
7. Reconcile laptop features selectively; never overwrite the current PC tree with the laptop snapshot.

## Maintenance rule

Update this file in the same change whenever a material architecture, safety rule, dataset, experiment result, runtime state, or operational command changes. Keep volatile facts dated, revise superseded priorities, replace stale facts instead of appending long histories, and never add credentials. Root `CLAUDE.md` holds durable handoff instructions and imports this file; revise its dated milestone when a meaningful project milestone changes. Refresh Graphify for material code changes and verify the hook or manual refresh before ending the session.

Latest verification (2026-12-23): `lw` startup checks passed; full `lw verify` passed 297 tests, TypeScript, build and diff. SEC 8-K collection and extraction re-ran with identical event hashes, prior EPS replay was byte-identical, 77/77 original CFO pairs passed, and the new council TypeScript check passed. MD&A original source extraction and 20-session replay completed; the original 8-K replay remained byte-identical. Full `lw verify` passed all 297 tests, check/build/diff after MD&A and cash-accrual changes. Active strategy count remains zero; authorized paper control continues independently.

Laptop migration and gross-profitability checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff. No active broker-paper candidate qualified.

Asset-growth checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff.

52-week-high checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff. Targeted broad-stock runner TypeScript check passed. Benchmark read-only mark at 19:49 UTC monitoring without error, SPY and AGG shares unchanged, equity `1001.2668798020818`; 5001 remains listening.

Repurchase-intensity checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff. Prior gross-profitability event evidence identical.

Filing-acceleration checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff.

Book-to-market/raw SIP checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff; targeted historical-data downloader TypeScript check passed.

Cash-flow yield checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff; prior book-to-market event evidence reproduced byte-for-byte.

Form 4 purchases checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff. Prior cash-flow yield replay reproduced byte-for-byte.

Dividend increase checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff.

CFTC hedging-pressure checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff; targeted CFTC rotation TypeScript check passed.

ADS vintage checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff; targeted rotation TypeScript check passed and 17/17 original workbook cell endpoints matched.

Credit spread checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff; targeted credit spread rotation TypeScript check passed.

Current ratio checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff.

December 23 laptop usage checkpoint: fourteen new independent hypotheses completed this thread, all deterministically rejected; five-hour Codex allowance reached 95% at 20:41 UTC (reset 23:26:40 UTC), weekly 63%. All evidence external and tracked reports preserved. Laptop-thread heartbeat ee9301b9-7ac7-479c-92c4-994be55bbc3c ACTIVE, three-hour interval, resume after limiting reset with no purchased credits. Latest read-only Alpaca benchmark mark 20:34 UTC monitoring/error null, equity 1001.5407438020818, cash 499.40696380208186, SPY .412204669 and AGG 2.09721057, listener PID3872 at 127.0.0.1:5001, keepalive log confirms isolated benchmark and disabled engine. Actual active broker strategy count remains zero. No real-money operations or India/laptop secondary bot changes.

Operating efficiency checkpoint: full `lw verify` passed TypeScript, 71 test files / 297 tests, build and diff.

Annual financial-strength checkpoint: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff.

QQQ intraday momentum checkpoint: targeted TypeScript check and full lw verify passed TypeScript, 71 test files / 297 tests, build and diff.

Claims risk-premium checkpoint: targeted shared runner TypeScript check and full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; Baa evidence byte-identical.

Low market-model residual-volatility checkpoint (2026-12-23): frozen weekly historical-membership screen of lowest 20 market-model residual volatilities over 126 sessions, 314 cycles, baseline -1.588%, PF .99549, Sharpe -.01210, stress -3.898%, viewed 2026 -.187%. Council reject .94, risk unavailable. Audited six additional merger terms and retrieved all raw marks; combined with 17 prior cases in separate expanded sensitivity. Zero residual held locks, +11.525%, PF 1.14497, Sharpe .31424, stress +8.912% PF 1.11477, 2026 +2.894% PF 1.29101. Historical PF, stress, benchmark and data/reproducible execution gates still fail; assumed settlements and unresolved HOLX CVR cannot establish broker execution. No paper change. Reproduction, evidence hashes and caveats in work/sp500-cross-sectional/low-idiosyncratic-volatility-report.md.
Low residual-volatility checkpoint: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; both targeted work TypeScript checks passed.

Retail industry relative-return lead/lag checkpoint (2026-12-23): 4,928/4,928 aligned Yahoo adjusted XRT sessions, 2,743 later SIP sessions, 1/566 overlapping decision disagreements. Frozen 21-session XRT relative to SPY, weekly SPY/IEF with AGG and cash. 888 historical cycles, 194 changes (47/42/43/62), +68.778%, PF1.348, Sharpe .74333, DD14.555%, 4/4 positive blocks; stress +49.601% PF1.260. SPY .859, static .940/.925, equal-risk .998, timing null .857/PF1.414. Viewed 2026 -1.579% PF.858/-2.394% stress PF.792. Reject drawdown, benchmark, matched controls, holdout and execution/prospective gates. Council reject .88, all roles, authority none. Prior Baa and claims outputs byte-identical. See work/retail-lead-lag/report.md. No paper orders.
Retail lead/lag checkpoint: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted shared and retail TypeScript checks passed.

Equity-to-corporate-credit lead/lag checkpoint (2026-12-23): fixed preceding five-session SPY return selects weekly HYG or LQD with AGG and cash, 4,928 validated calendar sessions, zero fallback. 888 cycles/430 switches (103/107/93/127), -3.830%, PF .97631, daily Sharpe -.05901, DD17.289%, stress -26.114% PF .79153, 2/4 base positive blocks. SPY .859, HYG static .828/.805, LQD static .575, equal-risk .756, circular null .416/PF1.186, label .432/PF1.190. Viewed 2026 -2.295% PF .654/-3.678% stress PF .501. Reject absolute, drawdown, consistency, benchmark, matched, stress and holdout. Council reject .88 all roles authority none. Prior Baa, claims and retail evidence byte-identical. Reproduction work/equity-credit-lead-lag/report.md. No paper orders. Benchmark listener confirmed 127.0.0.1:5001 PID3872 at 19:01 local, existing keepalive logs show isolated benchmark and the previously noted unrelated Rayner daily-calendar skip.
Equity-to-credit checkpoint: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted shared TypeScript check passed.

FINRA aggregate short-flow timing checkpoint (2026-12-23): 390 official consolidated NMS files 2019–26 (133,820,233 bytes), no parse failures, min matched reconstructed historical membership 99.8012%, source byte-identical from saved raw archive. Frozen prior session aggregate short-volume share below prior 26 weekly median selects SPY otherwise IEF/AGG/cash. 314 historical cycles/105 changes (26/38/41), +10.042%, PF1.15116, Sharpe .33224, DD13.247%, 2/3 positive blocks. Stress +3.105% PF1.053. SPY .780, static .760/.743, equal .614, timing .739/PF1.353. Viewed 2026 -.0285% PF1.0055/-1.094% stress PF.899. Reject numerical, execution, archive publication, prospective gates. Council reject .81, technical unavailable, authority none; council misread positive holdout expectancy and passing consistency. Official FINRA flow includes market-making and omits exchange prints. Reproduction/evidence hashes in work/finra-short-flow/report.md. No orders.
FINRA aggregate short-flow checkpoint: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; both targeted TypeScript checks passed.

FINRA low cross-sectional short-flow checkpoint (2026-12-23): 182,826 member/date ratios across 363 source dates, hashes and totals verified, all 362 replay selections independently reproduced. Lowest-prior-day short share 20-stock sleeve. Historical 314 cycles, 104/104/105 changes, baseline -3.626% PF .98017, Sharpe -.05165, DD13.857%, stress -18.549% PF .83546, viewed 2026 -5.681% PF .65070. Matched p99.2857 Sharpe .12877/PF1.054; SPY .780/static .743. Added WCG/NBL/WRK/MMC/WBD official terminal terms and five raw marks to previous 23. All locks resolved in assumed sensitivity, +13.279% PF1.14674 Sharpe .32327 DD12.927%, stress -4.141% PF .97311, viewed 2026 -1.307% PF .91090 and stress -3.531% PF .76411. One skipped execution, stress, benchmarks, holdout and data still fail. Council reject .85 all roles authority none. No orders. Reproduction and hashes in work/sp500-cross-sectional/low-short-flow-report.md.
FINRA low cross-sectional short-flow checkpoint: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted membership and cross-sectional TypeScript checks passed.

Option-to-stock volume checkpoint (2026-12-23): froze Johnson–So low O/S weekly historical-member ranking. Official four-venue Cboe stock-option daily export 8 periods, 479,452,530 bytes, validated full stock-session and venue coverage, including exclusion of equity holiday 2025-01-09 index-only data. Raw SIP membership backfill 223 attempts, 609 additional intervals, 654/654 cached, zero failures. 362 decisions, 180,754 scores, min coverage .980119, missing raw 29, missing options 1,558. Source byte-identical and all 362 decision selections audited, prior FINRA replay byte-identical. Historical 314 weeks, changes 104/104/105, -15.688% PF.86251 Sharpe -.36636 DD19.00765%, stress -24.295% PF.77790, 0/3 positive blocks, 2026 +1.308% PF1.11681/-0.265% PF.98805 stress. Existing 28-event sensitivity -12.911% PF.88975, stress -21.793% PF.80262, historical locks 5 and 2026 lock 1. SPY Sharpe .77980/static .74338, matched .34453/PF1.15208. Reject numerical, execution, archive publication and prospective gates. Council reject .88 all roles authority none. No orders. Reproduction and hashes in work/option-stock-volume/report.md.

Option-to-stock volume verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted cross-sectional TypeScript check passed.

High dollar-volume shock checkpoint (2026-12-23): frozen Gervais/Kaniel/Mingelgrin-inspired rank (last 5-session raw SIP dollar volume divided by median previous nine 5-session sums). 654 interval raw snapshots, 362 decisions, 182,108 scores, min coverage .99211045, 233 missing lookbacks, all selections audited and scores/prior O/S replay byte-identical. 314 historical weeks, changes 104/104/105, -33.750% PF.70694 Sharpe -.85405 DD35.19416%, stress -43.497% PF.61338, zero positive blocks, viewed 2026 -2.052% PF.87711/-4.223% PF.75107 stress. Existing 28-event sensitivity -28.121% PF.75617, stress -38.651% PF.65562, 2026 +2.473% PF1.21931/+0.205% PF1.02572 stress; 7/1 residual locks, 56 historical skips. Costed SPY .77980/static .74338; matched .20071/PF1.08635. Reject all but sample gate; council reject .92 all roles authority none. No orders. Details and hashes work/volume-shock/report.md.

High dollar-volume shock verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted cross-sectional TypeScript check passed.

AAII contrarian sentiment checkpoint (2026-12-23): official XLS and AAII recent-results table, 1,038 rows, 7 overlap/11 supplement before cutoff, maximum error .000499; official Jan 13 2021 no survey and corrected Jan 7 row embargoed, 57 fallback weeks. Frozen four-week bull-bear mean vs 52 preceding means median selects SPY or IEF with AGG/cash. Independent 937/937 signals and statistics checked, source and prior FINRA replay byte-identical. 888 historical cycles, 90 changes (22/24/24/20), +51.448% PF1.25695 Sharpe .52223 DD10.86855%, 4/4 positive blocks; stress +42.862% PF1.21826. SPY .85907/static .94001/.92500/equal .99812, timing .95266/PF1.46952, label .80055/PF1.35699. Viewed 2026 5 changes, +1.195% PF1.12448/+0.775% PF1.08272 stress. Reject coverage, sample, benchmark, matched, holdout and execution/prospective. Council reject .55 all roles, authority none; cross-period benchmark comparison incorrect. No orders. Reproduction work/aaii-sentiment/report.md.

AAII sentiment verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted shared allocation and imported AAII TypeScript check passed.

Low MAX stock selection checkpoint (2026-12-23): Bali/Cakici/Whitelaw-inspired 21-session maximum daily return rank ascending, weekly historical S&P 500 20-stock sleeve. 362/362 audited decisions, 182,236 scores, 105 uncovered lookbacks, min .99211045; prior dollar-volume replay identical. Historical 314 cycles, 104/104/105 changes, -16.816% PF.82859 Sharpe -.43963 DD18.39336%, 0/3 positive blocks; stress -24.578% PF.74337, viewed 2026 -3.760% PF.72548/-5.140% PF.63824 stress. Matched .35825/PF1.15885 vs SPY .77980/static .74338. 28-event sensitivity -3.911% PF.96968/-12.837% PF.86778 stress, 2026 -.787%/-2.207%, historical three locks and one skip, 2026 one lock. Reject all but sample and win rate; council manager timed out, no authority. Report work/low-max/report.md. No orders.

Low MAX verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted cross-sectional TypeScript check passed.

Intraday-return winner stock rank checkpoint (2026-12-23): Lou/Polk/Skouras-inspired trailing 21 completed open-to-close log returns, descending prior-close rank, next weekly open-to-open historical S&P 500 sleeve. All 362 selections audited, 182,239 scores, 102 missing lookbacks, min .99211045; prior low MAX replay and audit unchanged. Historical 314 cycles/104/104/105 changed weeks, -8.391% PF.94073 Sharpe -.15072 DD20.043%, 2/3 positive blocks, stress -17.583% PF.85888. Matched .33454/PF1.14656 vs SPY .77980/static .74338. Viewed 2026 +5.036% PF1.27759/+3.526% PF1.19425 stress, passes viewed holdout. 28-event sensitivity identical; remaining locks COG/TWTR and three historical skips. Reject historical absolute, benchmark, matched, cost stress, execution, data and prospective gates. Council reject .78 technical unavailable authority none. Report work/intraday-stock-rank/report.md. No orders.

Intraday stock rank verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted cross-sectional TypeScript check passed.

Weekly cross-asset minimum-variance ETF checkpoint (2026-12-23): frozen Clarke/de Silva/Thorley-inspired 56 equal-weight triplets of eight different-risk ETFs, 63-session covariance including 20% AGG, 30% risky assets and 50% cash. 4,928 aligned adjusted observations per fund, 937/937 selections and 52,472 scores audited, max variance error 1.3553e-19; prior sector-volatility replay byte-identical. 888 historical cycles, 211 changes (39/51/46/75), +38.340% PF1.25108 Sharpe .58400 DD11.977%, 4/4 positive blocks; stress +31.196% PF1.20709. SPY .85907/static .94001/.92500/equal .72031, matched timing .86739/PF1.39807 and label .82490/PF1.38201. Viewed 2026 14 changes, +.997% PF1.12272/+.590% PF1.07309 stress. Reject comparative, holdout, raw execution and prospective gates. Final council reject .58 all roles authority none. No orders. Work/minimum-variance-etfs/report.md. Paper listener PID3872 127.0.0.1:5001 confirmed at 19:58 local and latest logs show completed Rayner observer and local paper sandbox mark.

Minimum-variance ETFs verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted council and shared runner TypeScript check passed.

In-progress Cboe equity put/call research (2026-12-23 20:07 local): frozen protocol work/put-call-flow/protocol.md and collector work/put-call-flow/collect.py. Official equitypc.csv ends 2019-10-04; date-selected C1 daily HTML pages support 2019-10-07 onward and each saved gzip retains date, ratio and counts. Collector launched via lw run, accumulating post-2019 dates sequentially into the external Codex 2026-11-30 work/put-call-flow directory; resumable using existing cached pages. Current 53 pages through 2020-10-09. Shared allocation and council adapters and independent HTML-table audit authored and targeted TypeScript passes. After source collection, run frozen putCall mode, audit every source/selection, regression-check prior AAII, council, record evidence, full lw verify, commit and push. No outcome yet, no orders.

Cboe in-progress checkpoint 20:12 local: 208 cached validated daily pages through 2023-09-29. Paper benchmark read-only mark 2026-12-24T01:04:03.518Z, status monitoring/error null, equity 1002.3268988020818, cash 499.40696380208186, SPY .412204669/AGG 2.09721057. Collector proceeding. Follow protocol, no outcome yet.

In-progress Cboe verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted shared allocation TypeScript passed.

Completed Cboe put/call checkpoint (2026-12-23): supersedes the in-progress entries. 755/755 source observations (381 legacy, 374 C1 daily pages), zero gaps, 728/728 signal decisions and source rows independently audited, source/prior AAII replay byte-identical. Frozen high prior-session ratio vs median preceding 26 weekly observations selects SPY else IEF. Historical 679 cycles, 257 changes (85/80/92), +39.292% PF1.26983 Sharpe .55173 DD10.390%, 3/3 positive blocks, stress +18.886% PF1.13778. SPY .89487/static .93874/.91700/equal .87670/IEF .25835, matched timing .69615/PF1.33138 and label .13029/PF1.05110. Viewed 2026 -2.157% PF.79450/-3.316% PF.69263 stress, 19 changes. Reject matched, benchmarks, stress, holdout, publication, execution and prospective. Council reject .68 all roles authority none. No orders. Report work/put-call-flow/report.md.

Cboe put/call verification: full lw verify passed TypeScript, 71 test files / 297 tests, build and diff; targeted shared allocation TypeScript passed.

In-progress next hypothesis (20:20 local, 98% primary usage): Amihud (2002) high daily price-impact stock rank, frozen protocol work/amihud-illiquidity/protocol.md; source assembler authored using existing raw/adjusted point-in-time archive, needs execution and external family/council registration then full audit, terminal sensitivity, report, verification and push. No scores viewed yet. Existing complete Cboe checkpoint 3fadeeb pushed.

Amihud in-progress: source scores generated, 654 raw intervals, 362 decision dates, 182048 scores, 293 missing lookbacks min .99211045. External family and council registered; baseline next, then audit and terminal sensitivity. Scores external work/amihud-illiquidity/scores.json.


## NIM worker results (unverified)

Copied from the NIM shift notes at local commits 9b0f279, d432f73 and f6c13ad. Sample sizes are historical unless shown as source events or coverage. Latest review found no passes. Output spot-checks confirmed four sector and ETF screen rejections and the January screen drawdown failure. The January raw output gives SPY Sharpe as zero and marks the benchmark comparison true, conflicting with the note. The benchmark result remains unresolved.

| Strategy | Date | Sample size | Verdict | Failed gates |
| --- | --- | --- | --- | --- |
| Amihud, lowest-score sleeve (same family as pending high-score run) | 2026-12-23 | 314 weekly cycles | Rejected | dataComplete, executable, drawdown, benchmark, matchedNull, holdout, prospective |
| VIX mean reversion | 2026-12-23 | 12 trades | Rejected | benchmark, matchedNull, stress (drawdown and profitFactor) |
| Post-earnings drift, SUE (main tested EPS drift) | 2026-12-23 | 212 weeks | Rejected | executable, profitFactor, drawdown, benchmark, matchedNull, stress, holdout, prospective |
| R&D intensity | 2026-12-23 | 89 weeks | Rejected | executable, sample, winRate, profitFactor, drawdown, matchedNull, stress, holdout, prospective |
| Cash-based operating profitability | 2026-12-23 | 47 weeks | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, matchedNull, stress, holdout, prospective |
| Same-calendar-month seasonality | 2026-12-23 | 72 cycles | Rejected | sample, winRate, profitFactor, expectancy, drawdown, benchmark, matchedNull, stress, holdout, prospective |
| Betting against beta (main tested long-only low beta) | 2026-12-23 | 72 cycles | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, consistency, benchmark, matchedNull, stress, holdout, prospective |
| Time-series momentum (main tested absolute ETF momentum) | 2026-12-23 | 72 cycles | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, consistency, benchmark, matchedNull, stress, holdout, prospective |
| SPY turn of month (main duplicate) | 2026-12-24 | 73 cycles | Rejected | sample, winRate, profitFactor, expectancy, drawdown, consistency, benchmark, matchedNull, stress, holdout, prospective |
| Net equity issuance | 2026-12-24 | 302 events | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, consistency, matchedNull, stress, holdout, prospective |
| Return on assets | 2026-12-24 | 320 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Return on equity | 2026-12-24 | 277 events | Rejected | executable, drawdown, holdout, prospective |
| Short-term reversal (main tested five-session reversal) | 2026-12-24 | 552 tickers, 0 trades | Rejected | executable, winRate, profitFactor, expectancy, consistency, benchmark, matchedNull, stress, holdout, prospective, plus sample in the initial run |
| Investment-to-assets / asset growth (main duplicate) | 2026-12-24 | 320 events | Rejected | executable, winRate, profitFactor, expectancy, drawdown, stress, holdout, prospective |
| Idiosyncratic volatility (main tested low residual volatility) | 2026-12-24 | 72 cycles | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, benchmark, matchedNull, stress, holdout, prospective |
| Long-term reversal | 2026-12-24 | 72 cycles | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, benchmark, matchedNull, stress, holdout, prospective |
| Cross-sectional momentum (main tested medium-term momentum) | 2026-12-24 | 72 cycles | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, benchmark, matchedNull, stress, holdout, prospective |
| Sloan accruals (main tested cash-flow accrual quality) | 2026-12-24 | 207 events | Rejected | winRate, profitFactor, expectancy, drawdown, stress, holdout, prospective |
| Net operating assets | 2026-12-24 | 301 events | Rejected | executable, winRate, profitFactor, drawdown, stress, holdout, prospective |
| Operating leverage | 2026-12-24 | 301 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Book leverage | 2026-12-24 | 320 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Inventory growth | 2026-12-24 | 95 events | Rejected | executable, sample, drawdown, holdout, prospective |
| External finance | 2026-12-24 | 302 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Dividend payout ratio | 2026-12-24 | 235 events | Rejected | executable, drawdown, holdout, prospective |
| Enterprise multiple (EV/EBITDA) | 2026-12-24 | 94 events | Rejected | executable, sample, drawdown, holdout, prospective |
| Price-to-book (main tested book-to-market) | 2026-12-24 | 258 events | Rejected | executable, winRate, drawdown, holdout, prospective |
| Return on investment | 2026-12-24 | 301 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| MAX daily return (main tested low MAX) | 2026-12-24 | 72 cycles | Rejected | sample, drawdown, benchmark, prospective |
| Working-capital accrual | 2026-12-24 | 95 events | Rejected | executable, sample, drawdown, benchmark, holdout, prospective |
| Operating accruals | 2026-12-24 | 76 events | Rejected | executable, sample, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| Operating margin | 2026-12-24 | 226 events | Rejected | executable, profitFactor, expectancy, drawdown, benchmark, stress, holdout, prospective |
| Discretionary accruals | 2026-12-24 | 43 events | Rejected | sample, winRate, drawdown, benchmark, stress, holdout, prospective |
| Composite equity issuance | 2026-12-24 | 300 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Cash-flow-to-assets | 2026-12-24 | 320 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Advertising intensity | 2026-12-24 | 113 events | Rejected | executable, drawdown, holdout, prospective |
| Asset turnover (main tested operating efficiency improvement) | 2026-12-24 | 264 events | Rejected | executable, winRate, profitFactor, drawdown, stress, holdout, prospective |
| Return on invested capital | 2026-12-24 | 81 weeks | Rejected | executable, sample, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| Capex/assets | 2026-12-24 | 199 weeks | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Gross profitability (main duplicate) | 2026-12-24 | 91 weeks | Rejected | executable, sample, drawdown, holdout, prospective |
| Sales growth | 2026-12-24 | 245 events | Rejected | executable, winRate, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| Sales-to-price | 2026-12-24 | 245 events | Rejected | executable, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| Distance-to-default | 2026-12-24 | 193 events | Rejected | executable, winRate, profitFactor, expectancy, drawdown, benchmark, stress, holdout, prospective |
| Earnings-to-price | 2026-12-24 | 228 and 320 events | Rejected | executable, winRate, profitFactor, expectancy, drawdown, benchmark, stress, holdout, prospective (228 events) / executable, profitFactor, drawdown, benchmark, stress, holdout, prospective (320 events) |
| Dividend yield | 2026-12-24 | 244 events | Rejected | winRate, profitFactor, expectancy, drawdown, benchmark, stress, holdout, prospective |
| Organizational capital | 2026-12-24 | 153 events | Rejected | executable, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| 52-week high proximity (main duplicate) | 2026-12-24 | 72 cycles | Rejected | executable, sample, winRate, profitFactor, expectancy, drawdown, benchmark, stress, holdout, prospective |
| Cash-flow-to-market (main duplicate of operating cash-flow yield) | 2026-12-24 | 302 events | Rejected | executable, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| Investment growth (YoY capex) | 2026-12-24 | 283 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Repurchase yield (main tested repurchase/assets) | 2026-12-24 | 242 events | Rejected | executable, profitFactor, expectancy, drawdown, stress, holdout, prospective |
| Abnormal investment | 2026-12-24 | 265 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Net payout yield | 2026-12-24 | 124 events | Rejected | executable, profitFactor, drawdown, stress, holdout, prospective |
| Net profit margin | 2026-12-24 | 245 events | Rejected | executable, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| Share turnover | 2026-12-24 | 302 events | Rejected | executable, profitFactor, drawdown, benchmark, stress, holdout, prospective |
| SEC annual Piotroski (main duplicate) | 2026-12-23 | — | Protocol started | — |
| SEC dividend increase/initiation/omission (main already tested increases) | 2026-12-24 | 0 events in mirrored facts | Data blocked | Missing in-window dividend facts |
| SEC non-operating accruals | 2026-12-24 | 2–16 of 24 issuers per cited input | Data blocked | Sparse XBRL coverage |
| Cash-flow-to-price (main tested operating cash-flow yield) | 2026-12-24 | — | Data blocked in initial pilot | Operating cash flow absent in pilot facts |
| Payout yield | 2026-12-24 | — | Data blocked | Gate results unavailable |
| Equity duration | 2026-12-24 | — | Data blocked | Gate results unavailable |
| Industry momentum | 2026-12-24 | — | Data blocked | Missing industry classifications |
| Labor efficiency | 2026-12-24 | 0 of 24 issuers with employee counts | Data blocked | Missing employee counts |
| Sector correlation regime | 2026-12-24 | 385 decisions | Rejected | benchmark, drawdown |
| Sector dispersion equal weighting | 2026-12-24 | 389 decisions | Rejected | benchmark, drawdown |
| Sector downside capture | 2026-12-24 | 378 decisions | Rejected | benchmark, drawdown, negative return |
| Signed ETF dollar volume | 2026-12-24 | 542 decisions | Rejected | benchmark, drawdown |
| Amihud, highest-score sleeve (main duplicate of pending run) | 2026-12-24 | 362 decision dates scored | Data blocked | Missing AGG and 2026 SPY marks in worker cache |
| VIX term slope | 2026-12-24 | 676 weeks | Rejected | benchmark, drawdown, holdout |
| Variance premium | 2026-12-24 | 676 weeks | Rejected | benchmark, holdout |
| Weekly minimum-variance ETF (main duplicate) | 2026-12-24 | 888 cycles | Rejected | comparative, holdout, raw execution, prospective |
| High dollar-volume shock (main duplicate) | 2026-12-24 | 314 weeks | Rejected | numerical, execution, archive publication, prospective |
| Low option-to-stock volume (main duplicate) | 2026-12-24 | 314 weeks | Rejected | numerical, execution, archive publication, prospective |
| Cboe equity put/call flow (main duplicate) | 2026-12-24 | 679 cycles | Rejected | matched, benchmark, stress, holdout, publication, execution, prospective |
| Broad ETF weekly reversal | 2026-12-24 | 417 trades | Rejected | benchmark, drawdown, cost sensitivity |
| SPY first-to-last half-hour momentum (main tested QQQ variant) | 2026-12-24 | 292 trades | Rejected | benchmark, drawdown, stress, holdout, winRate |
| January effect, IWM versus SPY | 2026-12-24 | 135 months, 44 trades | Rejected | drawdown, benchmark reported failed with conflicting raw output |
| VIX size rotation | 2026-12-24 | 204 months | Rejected | drawdown, benchmark, matchedNull, independentRotations |
| SPY price-path efficiency | 2026-12-24 | 564 trades | Rejected | profitFactor, winRate, expectancy, drawdown, benchmark, matchedNull. Stress unrun |
| SPY five-day variance ratio | 2026-12-24 | 564 trades | Rejected | benchmark, matchedNull, drawdown. Stress unrun |
| SPY range-to-close volatility ratio | 2026-12-24 | 564 trades | Rejected | profitFactor, winRate, expectancy, drawdown, benchmark, matchedNull, stress |
| Return/volume rank correlation, initial and liquidity-filtered | 2026-12-24–25 | 127 months, 550 stocks. Retest 5,060 trades | INVALID | Penny-stock compounding produced about 3.5e+40% return in both runs. Reported diagnostics include 2026 |
| Halloween / sell in May | 2026-12-24 | 130 trades | Rejected | benchmark, matchedNull, consistency, drawdown |
| Weekday / weekend effect | 2026-12-24 | 1,019 trades | Rejected | benchmark, matchedNull, profitFactor, winRate, expectancy, drawdown, consistency, stress |
| 200-session moving-average trend (main tested monthly SMA variants) | 2026-12-24 | 20 trades | Rejected | benchmark, matchedNull, consistency, drawdown |
| Golden/death cross | 2026-12-24 | 12 trades | Rejected | benchmark, matchedNull, consistency, drawdown |
| Pre-holiday effect | 2026-12-24 | 199 trades | Rejected | benchmark, matchedNull, profitFactor, winRate, expectancy, drawdown, consistency, stress |
| January effect (prior worker tested IWM/SPY variant) | 2026-12-24 | 21 trades | Rejected | benchmark, matchedNull, consistency |
| Santa Claus rally | 2026-12-24 | 22 trades | Rejected | benchmark, matchedNull, consistency |
| SPY turn of month (main duplicate, different implementation) | 2026-12-24 | 260 trades | Rejected | profitFactor, winRate, expectancy, benchmark, matchedNull, consistency, drawdown |
| 12-month momentum (main tested absolute ETF momentum) | 2026-12-24 | 291 trades | Rejected | benchmark, matchedNull, consistency, winRate |
| RSI mean reversion (main tested Connors RSI variants) | 2026-12-24 | 107 trades | Rejected | benchmark, consistency |
| Bollinger Bands mean reversion | 2026-12-24 | 149 trades | Rejected | benchmark, consistency. Raw output also misses matchedNull |
| MACD crossover | 2026-12-24 | 236 trades | Rejected | benchmark, matchedNull, consistency, winRate |
| Stochastic oscillator mean reversion | 2026-12-24 | 287 trades | Rejected | benchmark, matchedNull, profitFactor, expectancy, drawdown, consistency |
| Volatility-managed timing | 2026-12-25 | 539 trades | Rejected | profitFactor, expectancy, benchmark, consistency, drawdown |
| Idiosyncratic skewness | 2026-12-25 | — | Incomplete | Matched-null run too slow to produce a result |
| Downside beta | 2026-12-25 | — | Incomplete | Matched-null run too slow to produce a result |

The 2026-12-24–25 additions are from local branch `nim-shift/20261224-1806`. The two new verdicts reporting at most two failed gates were spot-checked. RSI and Bollinger both trail SPY in return and Sharpe. The Bollinger file reports 85/1,000 null exceedances and an observed matched return below the null 95th percentile, contrary to the note's matched-null pass. No promotion pass was reported.

Main's high-Amihud setup was already committed at 55433bf. The prior NIM rejection used the low-score sleeve. The worker's high-score attempt produced no result, so main's frozen high-score setup remains pending.

Wide-data review (2026-12-24) rejected the build checkpoint. The three pinned membership CSV hashes and the reserved-list hash match. Preflight did not reconcile the 654 audited intervals and listed 78 development and 17 issuer-holdout CIKs, with all 48 reserved CIKs present in the allowlist and persisted in plaintext. Archive SHA-256 values were recorded, but the downloads were discarded and no published manifest, output hashes or qualifying coverage were available. Submissions logged six GET attempts and the build notes report a wrong-path companyfacts attempt. The queue calls for a clean offline preflight and firewall fixtures before any decision to authorize a fresh acquisition.

Wide-data review (2026-12-25) remains blocked before acquisition. The offline report counts 654 audited intervals, 48 development assignments (40 eligible), 385 unassigned and 41 of 48 reserved CIKs. Zero known reserved overlap is provisional. The worker reports 25 synthetic checks for ZIP filtering and request journaling. The fixtures exercise stand-alone helpers and leave ticker reuse, resume, time boundaries and share classes unproven in the builder. A cleanup proposal exists. Complete historical identity verification offline and freeze the verified allowlist and splits before any payload access. Keep the old staging on hold. Wide development screens require the frozen publication and coverage checks.

Judge review (2026-12-25) held the eight-file patch on its local branch. The flag defaults off. The patch uses instance-local quota and deduplication, assumes the served model revision, polls mutable signal rows, and evaluates pooled returns with weekly grouping in place of the frozen matched eight-week statistic. The queue records the required repairs. Forward collection remains off.
