# TradeBot AI — Agent Handoff

This is the US/Alpaca trading bot in `C:\Users\pooja\OneDrive\Desktop\trading-bot` ([GitHub](https://github.com/poojan261197/tradingbot)). The following project memory is authoritative for dated operational facts, strategy evidence and pending work.

@docs/PROJECT_MEMORY.md

The reusable prompt for starting a fresh Claude or Codex session is [docs/SESSION_PROMPT.md](docs/SESSION_PROMPT.md).

Permanent cross-agent workflow and promotion requirements are in [AGENTS.md](AGENTS.md). Follow the `lw` startup checks before research; use the `lw` rules throughout every continuation.

## Mission

Build a locally operated trading research system that learns from historical data, discovers and rigorously tests strategies, and runs qualified strategies on actual Alpaca paper trading. Continue empirical research until at least one independent active strategy passes validation and starts broker-paper trading. Profitability must be established by evidence over time.

The application uses TypeScript, Express, React/Vite, Drizzle and SQLite. It contains deterministic backtesting, strategy tournaments, forward observation, paper activation gates, Alpaca integration, ML, NVIDIA research, public context ingestion and a research dashboard.

## Where we left off (2026-12-23)

- Since 2026-12-23 LAPTOP-KDHER7C1 runs the authorized actual Alpaca paper benchmark (30% SPY, 20% AGG, 50% cash, initially $1,000), with monthly rebalancing and independent monitoring. Both holdings were verified at the broker.
- No active signal-based strategy has passed formal promotion. Continue testing distinct hypotheses using repaired datasets and conservative controls. Use the benchmark for comparison.
- The Rayner forward observer and local paper sandbox collect evidence without submitting broker orders. The observer's stale data and startup scheduling were repaired; it refreshes missing adjusted bars and records only timely signals.
- The December 22 continuation tested 20/10 and 55/20 ETF channels and VIX-conditioned size rotation. All three failed one or more deterministic gates despite positive historical returns. Detailed results are in project memory and `work/next-independent-screen/`, `work/vix-size-rotation/`.
- The December 23 SEC pilot verified 24 historical security identities and 381 exact same-accession EPS pairs. Frozen five-session post-10-Q EPS drift failed absolute performance, costs, matched event selection and benchmark gates, including after a PKI rename sensitivity. Reuse `work/sec-filing-pilot/` and the cached SEC snapshots for a distinct original 8-K earnings-release and novel 10-Q disclosure study.
- Original Item 2.02 and incremental 10-Q CFO screens subsequently verified 538 original submissions, 352 fiscal-period links and 77 original CFO pairs. Both failed deterministic promotion gates. Original 10-Q MD&A tone improvement also failed historical PF, benchmarks and matched controls despite positive 2026 diagnostics. Original cash-flow accrual quality passed several historical numerical pilot thresholds but lost money in 2026 and was rejected. The frozen gross-profitability rank then verified 45/48 development issuers and ranked 184 events, but failed sample, matched-control, benchmark and 2026 diagnostics. The subsequent frozen low asset-growth rank passed historical base matched and benchmark diagnostics but missed earliest fold sample, had an unresolved 2026 held exit and negative 2026 diagnostic; rejected. The broad-member frozen 52-week-high proximity rank then lost money historically and in 2026, failing benchmark, matched, cost and drawdown gates. The original repurchase-intensity rank was also rejected for historical benchmarks, matched controls, consistency and data despite positive 2026 diagnostics. Original filing acceleration also failed historical PF, benchmark, matched and stress diagnostics. The original book-to-market screen established 45 raw daily SIP snapshots and verified all 1,669 ordinary entry/exit marks across five development-cohort replays, but failed benchmark, matched and data/validation gates. The subsequent operating cash-flow yield also failed historical cost, PF, benchmark and matched controls; 1,954 ordinary raw marks now verified across six replays. The original Form 4 insider purchase screen added 27 official source archives and failed historical PF, cost, benchmark and matched gates, with negative Jan–Sep 2026; 2,160 ordinary raw marks audited across seven studies. Regular quarterly dividend increases added 24 historical action snapshots but failed historical benchmark and matched controls despite positive 2026; 2,558 ordinary raw price marks audited across eight studies. CFTC commercial hedging-pressure ETF rotation also failed historical PF, drawdown, benchmark, matched controls and diagnostic 2026. The ADS real-time vintage allocation added a 1,589-vintage archive with 17 independently reconciled endpoints, but failed historical PF, DD, stress, benchmark and matched controls, plus negative 2026. The original ALFRED Baa credit-spread trend rotation passed PF and cost but failed data coverage, changes, drawdown, matched and benchmark, even in its covered period. Original quarterly current-ratio improvement passed PF and stress but failed historical benchmark, matched controls and execution/validation; 3,085 ordinary raw marks audited across nine cohort studies. Operating efficiency also failed historical benchmark, matched and consistency; 3,892 ordinary raw marks now audited across ten studies. Annual Piotroski-style strength subsequently failed coverage (nine complete scores, no positive events), and QQQ first-to-last-half-hour momentum failed historical, cost, benchmark and matched gates. Continue independent slower-moving hypotheses and repair held exit economics. Continue past rejected experiments in the same turn as directed in `AGENTS.md`.
- The laptop contains years of collected data, including an approximately 5.1 GB SQLite database. On this laptop, query the original `C:\tradebot\trading-bot` database locally and read-only. The older laptop US trading engine was stopped with the user's approval to prevent interference with desktop paper positions. Keep laptop SSH, web access and data available. The India bot is outside scope.
- Canonical repaired SPY/QQQ/IWM five-minute SIP data covers 2020 through November 2026, including 404,118 validated bars. Use the exact source and calendar checks described in project memory.
- NVIDIA NIM supports multiple key pools, fallback, bounded rate limits, asynchronous council reviews and evidence-hash caching. Use the council on meaningful new evidence and keep deterministic execution independent of model availability.
- Laptop dashboard: http://127.0.0.1:5001/backtest. The corresponding GOD-PC monitor task was disabled during migration. The Windows scheduled monitor operates independently of coding-agent sessions.

Verify current runtime, broker state, working tree and dataset coverage before relying on this dated snapshot.

## Research and implementation rules

- Follow the validation and execution invariants in project memory. Keep real-money execution disabled. Do not loosen promotion gates to increase trade frequency.
- Use completed bars, next-tradable-open execution, point-in-time inputs, realistic costs, independent holdouts and matched controls. Benchmark on the same daily NAV basis.
- Use the original laptop database read-only through local queries. Preserve the original database and avoid bulk transfers. Evaluate external datasets for provenance, availability dates and coverage.
- Keep NVIDIA roles advisory and requests off the order path. Never expose API keys or broker credentials. Keys belong in local environment configuration.
- Preserve public TypeScript APIs while splitting stateful responsibilities from `server/trading-engine.ts`. Prefer existing storage contracts and pure reusable strategy logic.
- Preserve existing user-scoped broker and storage behavior. The owner requested local deployment and strategy work, with security/authentication review outside project scope.
- For development, boot the dashboard with `TRADEBOT_SKIP_ENGINE_BOOT=1`. Verify process ownership and use documented restart commands before changing established services.

## Low-context workflow

1. Follow the `lw` startup smoke checks in `AGENTS.md`, read the imported project memory and use `git status --short` before edits.
2. Query the existing graph with `lw explore "<question>"`. Confirm behavior with `lw ask` or a short source read. Use direct Graphify queries only if `lw` is unavailable.
3. Inspect relevant sources and existing tests. Use `docs/research-validation-suite.md` for research criteria.
4. Reuse cached datasets, previous research evidence and council reviews. Record hypotheses, data provenance, results, failures, source paths and next actions.
5. Verify targeted behavior with `lw verify` and run the full `lw verify` before committing. Use the ordinary package scripts and diff check only if `lw` is unavailable.
6. Check available usage before expensive work. Checkpoint in memory before usage exhaustion and resume after the reported reset when scheduling tools support it. The existing Codex heartbeat is documented in memory.

## Keep the handoff current

- Update `docs/PROJECT_MEMORY.md` in the same change whenever architecture, validated data, experiment results, active runtime or operational procedures materially change. Date volatile observations and revise superseded priorities.
- This file contains durable instructions and a dated handoff. Update it when the mission, conventions or milestone changes. The native memory import loads the latest detailed state on the next Claude session.
- Refresh Graphify after material code changes using the documented commands. The tracked pre-commit hook refreshes and stages the three shared graph artifacts when the working tree matches the staged source. On a new clone, enable it with `git config --local core.hooksPath .githooks` after checking existing hook configuration.
- Commit handoff, memory and the shared Graphify artifacts with relevant work. Keep local datasets, credentials, raw logs and Graphify caches/backups outside commits.
- Before ending a session, leave enough verified context in project memory for Claude or Codex to resume with a focused graph query.

- Low market-model residual-volatility stock ranking (2026-12-23): rejected baseline and assumed-terminal sensitivity; report work/sp500-cross-sectional/low-idiosyncratic-volatility-report.md. Six additional official merger terms and raw marks extend terminal sensitivity without altering prior evidence.

- Retail industry lead/lag allocation (2026-12-23): rejected drawdown, comparative and holdout gates; report work/retail-lead-lag/report.md. Full adjusted history and overlapping SIP audit preserved.

- Equity-to-corporate-credit lead/lag (2026-12-23): rejected absolute, risk, comparative and holdout gates; work/equity-credit-lead-lag/report.md.

- FINRA aggregate off-exchange short-flow timing (2026-12-23): rejected numerical and comparative gates, work/finra-short-flow/report.md. 390 verified official source files cached for further independently frozen hypotheses.

- Cross-sectional low off-exchange short-sale intensity (2026-12-23): rejected baseline and full assumed-terminal sensitivity. Five additional verified economic events extend terminal evidence to 28 cases. Report work/sp500-cross-sectional/low-short-flow-report.md.
- Weekly low option-to-stock volume (2026-12-23): rejected historical, stress, benchmark and holdout gates. Official Cboe annual daily archive and complete 654-interval SIP raw backfill preserved, with all 362 selections independently audited. Report work/option-stock-volume/report.md.
- Weekly high dollar-volume shock (2026-12-23): rejected all but sample gate, including severe cost-stressed loss after existing terminal sensitivity. Audited all 362 selections, work/volume-shock/report.md.
- Weekly AAII contrarian sentiment (2026-12-23): positive absolute checks but rejected coverage, selection-change, passive and matched benchmarks, and viewed holdout. 937 decisions independently reproduced, work/aaii-sentiment/report.md.

- Weekly low MAX return stock selection (2026-12-23): rejected costed baseline and terminal sensitivity, all 362 decisions independently audited, work/low-max/report.md.

- Weekly stock intraday-return continuation (2026-12-23): rejected historical gates although viewed 2026 passes; all 362 selections independently audited, work/intraday-stock-rank/report.md.

- Weekly minimum-variance cross-asset ETF triplet (2026-12-23): rejected comparison and viewed holdout gates; 937 decisions and 52,472 covariance scores independently checked. Work/minimum-variance-etfs/report.md.

- Weekly Cboe equity put/call contrarian allocation (2026-12-23): verified 755 observations and 728 decisions; rejected comparative, stress and holdout gates. Work/put-call-flow/report.md.
