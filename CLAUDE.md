# TradeBot AI - Agent Handoff

Last reviewed: 2026-06-12

This file is the current agent-facing handoff for the project. Treat `README.md` as the human quickstart and feature overview. Treat this file as the working map for another coding agent.

## Short Answer

- `README.md` is mostly up to date for setup, deployment, feature overview, and common troubleshooting.
- The old `CLAUDE.md` was not up to date as an agent handoff. It contained useful history, but also stale active-runtime details, old process IDs, and outdated statements about testing.
- This file is now the preferred handoff for another agent iterating on the repo.

## Project Summary

TradeBot AI is an authenticated paper-trading workspace built with Express, React, Vite, Tailwind, Drizzle, and SQLite. It connects to Alpaca for stocks, crypto, and options-aware workflows, with risk controls, strategy research, backtesting, paper activation gates, analytics, and a dashboard for a small controlled deployment.

### Operational Notes
- Current strict paper activation gates may block many live signals from becoming trades; that is expected.
- Signal learning should be checked with:
  - `npm.cmd run research:signal-shadow -- --limit 5000`
  - options-only: `npm.cmd run research:signal-shadow -- --statuses filtered --strategies options --limit 50000`
- Before any future restart, prefer `npm.cmd run ops:pre-restart-check`; warnings about BTCUSD dust are expected if the residual remains below the dust threshold.
- Engine maintenance scheduler added May 26, 2026:
  - live `.env` enables `OPS_ENGINE_MAINTENANCE_ENABLED=true`
  - scheduled worker recycles are `09:20,17:00` in `America/Toronto`
  - this restarts engine workers through the app, not the whole web/API process
  - post-restart health checks require at least one stock and one crypto signal in the configured health window
  - if health fails, the scheduler can retry one engine recycle
  - source defaults remain disabled in `.env.example`; enable explicitly per runtime
- Paper execution gate mode:
  - source default is `PAPER_EXECUTION_GATE_MODE=research_strict`
  - live runtime may use `legacy_all` to let all generated strategies behave like the older bot while still requiring Alpaca paper mode
  - `legacy_all` does not enable real-money trading and does not unlock options if the options master lock is disabled

Default stance:

- Paper trading and research first.
- Do not enable or imply real-money trading.
- Do not weaken gates just to increase trade count.
- Protect broker credentials, sessions, `.env`, and SQLite data.
- Prefer explicit validation evidence before changing live execution behavior.

## Current Runtime Model

- Main server entry: `server/index.ts`
- HTTP API plus frontend share one Express process.
- Default port: `5000`
- Default host on Windows: `127.0.0.1`
- Dev server: `npm run dev`
- Production start: `npm run start`
- Storage defaults to SQLite at `data/trading-agent.db`.
- `STORAGE=memory` or `USE_MEM_STORAGE=1` switches to in-memory storage.
- Active users auto-start a dedicated engine worker on server boot unless `TRADEBOT_SKIP_ENGINE_BOOT=1`.
- Engine workers are managed by `server/engine-manager.ts` and run `server/engine-worker.ts`.
- Each active user gets a separate worker process and its own Alpaca credentials and tuning settings.
- This is a single-host, small controlled multi-user setup, not a high-scale SaaS architecture.

Important operational note:

- Do not assume this OneDrive workspace is production. Historical notes referenced `C:\tradebot\trading-bot` as a production path. Verify the actual running path before touching a live process.
- Avoid restarting a live trading process during market hours unless the user explicitly asks or the task is clearly safe.
- Before planned restarts, prefer `npm.cmd run ops:pre-restart-check`.

## High-Level Architecture

Frontend:

- `client/src/App.tsx` defines hash-routed pages.
- Routes:
  - `/` dashboard
  - `/analytics`
  - `/charts`
  - `/research`
  - `/backtest`
  - `/explainability`
- UI stack: React 18, Wouter, TanStack Query, Tailwind, shadcn/ui, Recharts, lightweight-charts.
- Auth gate is in `client/src/lib/auth.tsx`.

Backend:

- `server/index.ts` initializes storage, routes, Vite/static serving, recovery jobs, schedulers, and engine boot.
- `server/routes.ts` contains most API routes and request validation.
- `server/trading-engine.ts` contains signal generation, execution, reconciliation, risk checks, and runtime snapshots.
- `server/engine-manager.ts` supervises per-user workers and restarts stale/crashed workers with backoff.
- `server/engine-worker.ts` boots one user's engine.
- `server/alpaca-client.ts` wraps Alpaca REST/data APIs and user credential resolution.
- `server/alpaca-market-stream.ts` handles market data streams.
- `server/db-storage.ts` is the SQLite implementation.
- `server/storage.ts` includes the in-memory implementation and storage factory.
- `server/storage-types.ts` defines the storage interface.
- `shared/schema.ts` is the Drizzle schema and shared type source.

Research and backtesting:

- `server/backtest/` contains replay, walk-forward, historical fetch, readiness, and automation.
- `server/research/` contains data quality, tournaments, sweeps, paper activation, paper validation, execution costs, telemetry, portfolio allocation, live-readiness governance, daily reports, evidence export/diff, cleanup, and safety rules.
- `docs/research-validation-suite.md` is the detailed research workflow reference.

Canadian paper lane:

- `server/canada/` implements a TSX/TSXV paper-only path.
- It uses free daily-bar providers and stores CAD paper trades in SQLite.
- It never routes orders through Alpaca.

ML and signal learning:

- `server/ml/` contains logistic models, signal opportunity learning, shadow evaluation, shadow scheduler/reporting, gate suggestions, and model selection.
- `server/nim/` contains NVIDIA NIM feature helpers.
- `server/ml/python-sidecar/` contains an isolated LightGBM/FastAPI research prototype. It is not wired into live prediction by default.

## Commands

Install:

```powershell
npm install
```

Create or update SQLite schema:

```powershell
npm run db:push
```

Create a login user:

```powershell
npx tsx server/scripts/create-user.ts
```

User scripts:

```powershell
npm run script:create-user
npm run script:list-users
npm run script:deactivate-user -- <username>
npm run script:delete-user -- <username>
```

Run locally:

```powershell
npm run dev
```

Run backtest/research LAN workspace without live engine boot:

```powershell
npm run dev:backtest
```

Validate:

```powershell
npm run check
npm test
npm run build
```

Pre-restart check:

```powershell
npm run ops:pre-restart-check
```

Useful research commands:

```powershell
npm run research:backfill-bars
npm run research:backfill-macro
npm run research:backfill-events
npm run research:tournament
npm run research:sweep
npm run research:recover-sweeps
npm run research:signal-shadow
npm run research:data-quality
npm run research:daily-report
npm run research:execution-costs
npm run research:order-telemetry
npm run research:portfolio-allocation
npm run research:live-readiness
npm run research:evidence-export
npm run research:evidence-diff
npm run research:cleanup
```

## Environment and Secrets

Copy `.env.example` to `.env` for local work.

Do not commit:

- `.env`
- SQLite database files: `*.db`, `*.db-wal`, `*.db-shm`
- local runtime artifacts under `data/`
- logs or temp files that can contain broker/account context

Core env variables:

- `PORT`, default `5000`
- `HOST`, default `127.0.0.1` on Windows
- `SQLITE_PATH`, default `data/trading-agent.db`
- `STORAGE=memory` for volatile storage
- `TRADEBOT_SKIP_ENGINE_BOOT=1` to keep live workers off
- `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` legacy/global fallback
- per-user Alpaca credentials are preferred and stored on user rows
- `FINNHUB_API_KEY`, `HUGGINGFACE_API_KEY`, `ANTHROPIC_API_KEY`, `FRED_API_KEY`, `COINGECKO_API_KEY`, `ALPHA_VANTAGE_API_KEY`, `FMP_API_KEY` enable optional data providers

Backtest workspace env from `npm run dev:backtest`:

- `PORT=5001`
- `HOST=0.0.0.0`
- `TRADEBOT_SKIP_ENGINE_BOOT=1`
- `VITE_DEFAULT_ROUTE=/backtest`
- `BACKTEST_AUTO_RUN=1`
- `BACKTEST_AUTO_ONLY_WHEN_CLOSED=1`

## Auth and User Scope

- Username/password login only.
- No public signup flow.
- Session cookie: `tradebot_session`.
- Sessions are stored server-side in SQLite.
- Most `/api/*` routes require auth through `requireAuth`.
- Main auth routes:
  - `POST /api/auth/login`
  - `POST /api/auth/logout`
  - `GET /api/auth/me`
- Broker/admin/runtime routes should be user-scoped.
- When adding storage calls, thread `userId` through both `DbStorage` and `MemStorage`.
- When changing storage interfaces, update `server/storage-types.ts`, `server/db-storage.ts`, and `server/storage.ts`.

## Current Product Areas

Dashboard:

- Core dashboard payloads are split to keep polling lighter:
  - `/api/dashboard/core`
  - `/api/dashboard/positions`
  - `/api/dashboard/signals`
  - `/api/dashboard/ml`
  - `/api/dashboard/analytics`
- `/api/health` is the source of truth for market/open status, engine health, worker metadata, and reconciliation visibility.
- Signals tab differentiates:
  - `executed`
  - `filtered`
  - `execution_blocked`
  - `candidate`
- `candidate` means still eligible, not guaranteed to order.

Trading engine:

- Strategies include momentum, sentiment, mean reversion, options-aware flow, mean-reversion-long, and Rayner RSI pullback in backtest/research paths.
- Runtime controls include market regime, ML probability, effective confidence, expected value, circuit breaker, correlation, sector exposure, symbol cooldowns, daily target relaxations, earnings guard, relative strength, late-day cutoffs, and paper strategy activation gates.
- Options execution has extra anti-churn safeguards:
  - fill-confirmed pending-close lifecycle
  - minimum hold before normal close
  - same-contract daily cap
  - underlying cooldown after close
  - recovery-close grace window
  - options strategy cutoff
- Crypto uses long-only safeguards for Alpaca paper routing and special dust/reconciliation handling.

Research suite:

- Historical bars and events are source-aware and no-lookahead aware.
- Tournaments rank backtest/walk-forward outputs and can only promote to paper candidates.
- Sweeps run bounded parameter grids and feed tournament evidence.
- Paper activation is an execution allowlist for strategies that passed gates.
- Paper validation compares paper behavior to research expectations.
- Execution cost profiles and order telemetry feed stricter research costs.
- Live-readiness reports can say `READY FOR HUMAN REVIEW`, but must never auto-enable live-money trading.
- Evidence export/diff and candidate leaderboard are audit tools.
- Cleanup is dry-run by default and requires explicit confirmation text for destructive cleanup.

Canadian paper lane:

- Native Canadian symbols are handled in a separate paper-only lane.
- Alpaca executable universe remains US stocks/ETFs/ADRs/crypto/options-aware workflows.
- Do not add TSX/TSXV live routing unless a separate broker/data path is intentionally designed.

## API Landmarks

Common app routes:

- `GET /api/health`
- `GET /api/dashboard`
- `GET /api/dashboard/core`
- `GET /api/dashboard/positions`
- `GET /api/dashboard/signals`
- `GET /api/dashboard/ml`
- `GET /api/dashboard/analytics`
- `GET /api/trades`
- `GET /api/signals`
- `GET /api/signals/health`
- `GET /api/reconciliation/history`
- `GET /api/circuit-breaker`
- `GET /api/market-intelligence`
- `GET /api/canada/summary`
- `POST /api/canada/run`

Admin routes:

- `GET|PUT|DELETE /api/admin/alpaca-credentials`
- `GET|PUT|DELETE /api/admin/tuning-config`
- `POST /api/admin/circuit-breaker/trip`
- `POST /api/admin/circuit-breaker/reset`
- `POST /api/admin/ml/backfill`
- `POST /api/admin/ml/train`
- `POST /api/admin/ml/promote`
- `POST /api/admin/ml/backfill-signal-outcomes`
- `POST /api/admin/ml/train-signal-model`
- `GET /api/admin/ml/runtime-config`
- `POST /api/admin/nim/test`
- `GET /api/admin/live-validation/daily?day=YYYY-MM-DD`
- `POST /api/admin/weights/apply`
- `POST /api/admin/weights/dismiss`
- `POST /api/admin/weights/apply-all-eligible`

Analytics and explainability:

- `GET /api/analytics/attribution`
- `GET /api/analytics/performance/summary`
- `GET /api/analytics/performance/daily`
- `GET /api/analytics/performance/winrate`
- `GET /api/analytics/performance/strategies`
- `GET /api/analytics/performance/trades`
- `GET /api/analytics/recommendations`
- `GET /api/analytics/signal-learning/summary`
- `GET /api/analytics/signal-replay`
- `GET /api/analytics/signal-replay/:id`
- `GET /api/explainability/dashboard`
- `GET /api/portfolio/strategy-allocation`
- `POST /api/portfolio/strategy-allocation`
- `GET /api/portfolio/risk-parity`
- `GET /api/portfolio/kelly-sizing`
- `GET /api/portfolio/diversification`
- `POST /api/portfolio/diversification/check`
- `GET /api/monitoring/strategy-health`
- `GET /api/monitoring/portfolio-health`

Backtest and research:

- `POST /api/backtest/run`
- `GET /api/backtest/status`
- `GET /api/backtest/results`
- `POST /api/backtest/walk-forward`
- `GET /api/backtest/walk-forward/results`
- `POST /api/backtest/generate-training-data`
- `GET /api/backtest/history`
- `GET /api/backtest/readiness`
- `GET /api/backtest/auto/status`
- `POST /api/backtest/auto/start`
- `POST /api/backtest/auto/stop`
- `POST /api/research/data/backfill-bars`
- `POST /api/research/data/backfill-macro`
- `POST /api/research/data/backfill-events`
- `POST /api/research/tournament`
- `GET /api/research/tournament/history`
- `POST /api/research/sweeps`
- `GET /api/research/sweeps/history`
- `GET /api/research/sweeps/:id`
- `POST /api/research/sweeps/:id/cancel`
- `POST /api/research/paper-activations`
- `GET /api/research/paper-activations`
- `POST /api/research/paper-activations/:id/pause`
- `POST /api/research/paper-activations/:id/stop`
- `POST /api/research/paper-validation/run`
- `GET /api/research/paper-validation/history`
- `GET /api/research/paper-validation/active`
- `POST /api/research/execution-costs/rebuild`
- `GET /api/research/execution-costs/latest`
- `POST /api/research/order-telemetry/rebuild`
- `GET /api/research/order-telemetry/latest`
- `POST /api/research/portfolio-allocation/run`
- `GET /api/research/portfolio-allocation/latest`
- `POST /api/research/live-readiness/run`
- `GET /api/research/live-readiness/latest`
- `POST /api/research/daily-report/run`
- `GET /api/research/daily-report/latest`
- `POST /api/research/data-quality/run`
- `GET /api/research/data-quality/latest`
- `GET /api/research/evidence-export/latest`
- `GET /api/research/evidence-diff/latest`
- `GET /api/research/candidate-leaderboard`
- `POST /api/research/cleanup/run`
- `GET /api/research/signal-shadow/latest`
- `POST /api/research/signal-shadow/run`
- `GET /api/research/signal-shadow/scheduler`
- `POST /api/research/signal-shadow/scheduler/run`
- `GET /api/research/signal-gate-recommendations/latest`

## Database and Migrations

- Schema source: `shared/schema.ts`
- Drizzle config: `drizzle.config.ts`
- Migrations are under `migrations/`.
- Use `npm run db:push` for local schema sync.
- SQLite runtime defaults to `data/trading-agent.db`.
- WAL/busy-timeout logic exists for longer backtest/research writes.
- Some old migrations are not fully idempotent because SQLite has limited `ALTER TABLE IF NOT EXISTS` support. Check current DB shape before manually replaying migration SQL.

When adding tables:

- Add schema and types in `shared/schema.ts`.
- Add storage interface methods in `server/storage-types.ts`.
- Implement both `DbStorage` and `MemStorage`.
- Add indexes for heavy dashboard/research query paths.
- Add or update migration SQL when fresh deploys need it.

## Testing State

There is an automated Vitest suite. The old claim that there is no dedicated test suite is stale.

Run before handing off code changes:

```powershell
npm run check
npm test
```

Run `npm run build` when frontend or bundling behavior changes.

Focused tests cover many research and safety surfaces, including:

- data provider fallback and dedupe
- no-lookahead guards
- walk-forward split validation
- tournament and sweep gates
- paper activation and paper execution allowlist
- paper validation and drift checks
- execution-cost and telemetry summaries
- portfolio allocation and live-readiness governance
- daily research reports, evidence export/diff, cleanup
- signal shadow learning and gate recommendations
- trade-entry blocks such as buying power, expected value, market closed, options disabled, crypto long-only, late-day cutoff, max open trades, duplicate/cooldown, sector, and correlation

## Coding Guidelines for the Next Agent

1. Preserve paper/research safety boundaries.
2. Do not add a live-money enablement shortcut.
3. Keep all user-owned data scoped by `userId`.
4. Never log passwords, Alpaca secrets, API keys, or session tokens.
5. Update both SQLite and memory storage when changing the storage contract.
6. Use Toronto-time helpers for day-based analytics and reports.
7. Keep broker reconciliation and close lifecycle changes cautious and heavily validated.
8. Prefer additive safeguards and explicit status/reason fields over silent behavior changes.
9. If a change affects live execution, add or update tests around the exact gate/edge case.
10. If a change affects the frontend, verify routes and key states locally.

## Documentation Status

Recommended docs to read before major work:

- `README.md` for setup, deployment, env overview, features, and troubleshooting.
- `docs/research-validation-suite.md` for the research-to-paper evidence chain.
- `docs/controlled-restart-runbook.md` for safe restart behavior.
- `docs/oracle-free-tier-deployment.md` for Oracle deployment.

Known documentation caveats:

- README is broad and mostly current, but it is not exhaustive for all research endpoints.
- This file intentionally removed old dated active-work logs and runtime PID notes because they were stale.
- If the next agent needs historical context, use git history rather than trusting old process notes.

## Safe Next-Agent Starting Checklist

1. Run `git status --short`.
2. Read `README.md`, this file, and the relevant docs for the task.
3. Inspect `package.json` scripts before running commands.
4. If touching runtime code, inspect `server/routes.ts`, `server/trading-engine.ts`, `server/engine-manager.ts`, and related tests.
5. If touching storage, update `shared/schema.ts`, `server/storage-types.ts`, `server/db-storage.ts`, and `server/storage.ts` together.
6. If touching research logic, check `docs/research-validation-suite.md` and the focused tests under `server/research/`.
7. Validate with `npm run check` and `npm test`; add `npm run build` for frontend/bundle changes.
8. Do not restart live runtime during market hours without explicit user approval.

## Current Recommendation

For sharing with another agent, provide this `CLAUDE.md` plus `README.md`. The README gives the onboarding and setup picture; this file gives the safety rules, architecture map, and where to start changing code.
