# TradeBot AI - Claude Development Notes

## Overview
TradeBot AI is an authenticated paper-trading workspace built with React, Express, SQLite, and TypeScript. It supports stocks, crypto, and options-aware workflows on Alpaca, with per-user sessions, per-user broker credentials, per-user tuning, risk controls, analytics, and a multi-user live runtime designed for a small controlled deployment.

Primary product direction:
- keep the trading workspace fast and operator-friendly
- improve signal quality through sentiment, regime, and ML overlays
- protect the account with circuit breakers, reconciliation, and safer runtime behavior

## Current Architecture

### Backend
- Express 5 + TypeScript
- Drizzle ORM + better-sqlite3
- SQLite persistence
- Alpaca REST + WebSocket integration
- Trading engine in `server/trading-engine.ts`
- Engine bootstrap/orchestration in `server/engine-manager.ts`
- One engine worker process per active user via `server/engine-worker.ts`

### Frontend
- React 18
- TanStack Query
- Wouter
- Tailwind + shadcn/ui
- Recharts for analytics

### Auth and User Model
- Login is username/password only
- Sessions are server-side and stored in SQLite
- Cookie name: `tradebot_session`
- Core auth routes:
  - `POST /api/auth/login`
  - `POST /api/auth/logout`
  - `GET /api/auth/me`
- Most `/api/*` routes are now protected by `requireAuth`
- User management is CLI-driven only; there is no public signup flow
- User Alpaca credentials are stored on the user row and resolved server-side
- Active users auto-start their own engine workers on boot

Important runtime note:
- user data, broker/admin routes, and most trading state are user-scoped
- live trading now runs concurrently through one worker process per active user
- major trading/runtime tuning is loaded per user before that worker boots the engine
- this is meant for a small controlled deployment, not a large horizontally scaled SaaS architecture

## Phase Status

**Signal Quality (Complete)**
- LLM sentiment scoring via Claude Haiku with keyword fallback ✓
- Earnings calendar blocking via Finnhub ✓
- Relative strength pre-filter vs SPY ✓

**Observability (Complete)**
- Reconciliation health indicator on dashboard ✓
- `/api/health` endpoint ✓
- Daily report reconciliation reliability flag ✓

## Key Files

```text
server/
  index.ts                 Express boot + startup sequencing
  routes.ts                API routes, auth, admin actions
  trading-engine.ts        Signal generation, execution, reconciliation
  engine-manager.ts        User engine process manager
  engine-worker.ts         Per-user live trading worker bootstrap
  alpaca-client.ts         Alpaca REST helpers and credential resolution
  alpaca-market-stream.ts  Market data streaming
  storage.ts               Storage init + memory implementation
  db-storage.ts            SQLite implementation
  auth/auth.ts             Password hashing, session cookie, requireAuth
  tuning-config.ts         Per-user tuning schema/defaults/validation
  default-watchlists.ts    Shared default stock/crypto universes
  ml/model-training.ts     ML training and feature backfill
client/src/
  App.tsx                  Auth gate + route shell
  pages/login.tsx          Login screen
  pages/dashboard.tsx      Main operator dashboard + Admin tuning UI
  pages/analytics.tsx      Performance analytics workspace
  lib/auth.tsx             Frontend auth bootstrap/context
shared/
  schema.ts                Drizzle schema and shared types
```

## Development Patterns

### Schema Changes
1. Update `shared/schema.ts`
2. Run `npm run db:push`
3. Update `server/storage-types.ts`
4. Implement changes in both `server/db-storage.ts` and `server/storage.ts`

### Auth-Aware Route Changes
1. Assume protected API routes need `req.userId`
2. Never return secrets to the frontend
3. Keep `/api/auth/*` responses minimal and safe
4. If a route touches user data, storage calls should be scoped by user

### Per-User Tuning Changes
1. Add new tuning fields in `server/tuning-config.ts`
2. Persist them through `shared/schema.ts` and storage interfaces
3. Expose them through `/api/admin/tuning-config`
4. Remember that tuning is applied inside `server/engine-worker.ts` before importing `trading-engine.ts`
5. If a tuning change affects runtime behavior, restart only that user's worker
6. Daily trade floor tuning is also per-user; it can temporarily loosen entry/exploration gates until the Toronto-day target count is reached

### Trading Runtime Changes
1. Be careful with broker/DB reconciliation
2. Do not mark trades closed on order acceptance alone
3. Re-check broker state before sync-closing positions
4. Avoid duplicate close submissions and repeated broker-error spam
5. If you change engine boot behavior, think in terms of per-user workers rather than a single global loop

### Environment Variables
- Add new vars to `.env.example`
- Use safe defaults for dev/paper trading
- Do not commit `.env`
- Prefer documenting whether a variable affects:
  - execution
  - reconciliation
  - market data
  - ML/runtime tuning

## User Management

CLI scripts:
- `npx tsx server/scripts/create-user.ts`
- `npx tsx server/scripts/list-users.ts`
- `npx tsx server/scripts/deactivate-user.ts <username>`

Notes:
- `create-user.ts` supports interactive prompts or positional args
- first user creation is required before anyone can log in
- user rows store Alpaca key/secret
- active users currently auto-start their live engine workers on server boot
- there is still some legacy Alpaca credential compatibility code in runtime paths, so keep that in mind before removing old credential storage behavior

## Current Trading/Runtime Notes

### Reconciliation and Recovery
- startup sync now detects untracked broker positions
- recovered broker positions can be reattached to bot tracking instead of always showing as external
- stale dashboard positions should be cleaned when broker state confirms the position is gone
- after-hours option flattening is still sensitive to Alpaca market-hours rules

### Runtime Safety Additions
- startup warm-up before new entries
- restart entry block window
- circuit breaker persistence
- per-user tuning bootstrap before engine startup
- per-user daily trade floor with temporary entry/exploration relaxation until the user reaches the day's target count
- duplicate-close suppression
- options close-intent handling
- 0DTE option-entry guard
- stock stream symbol cap to avoid Alpaca websocket limit errors

### Current Runtime Characteristics
- concurrent live trading now runs through one worker process per active user
- major trading knobs are per-user and saved through the Admin tuning UI
- the Admin tuning surface includes a daily trade floor so a user can target a minimum daily trade count without permanently loosening the whole engine
- tuning is still env-backed at the worker-process boundary, so some infra-style settings remain process/global rather than user-specific
- this runtime is appropriate for a small controlled deployment on a single host, not for large-scale or HA multi-tenant operations

## Recent Additions (April 6, 2026)

### Reconciliation Visibility
- `reconciliation_log` table persists every sync pass result per user
- `GET /api/health` returns per-user engine status + last reconciliation summary
- `GET /api/reconciliation/history` returns recent sync history
- Dashboard top-nav shows a live sync pill (CLEAN / DIVERGED / ERROR / UNKNOWN)
  with a popover showing broker vs DB position counts and diverged symbols
- Daily report now includes `reconciliationSummary` with a P&L reliability warning
  if divergence was detected during the session

### LLM Sentiment Scoring
- `server/sentiment/sentiment-scorer.ts` now prefers Claude (claude-haiku) over
  keyword scoring
- Falls back to keyword scorer silently if API key missing, rate limit hit, or
  Claude call fails - never blocks trade evaluation
- New fields persisted to `news_sentiment`: direction, reasoning, catalysts,
  timeHorizon, modelUsed
- Dashboard shows direction label, reasoning, and model badge on sentiment rows
- Rate limit: `CLAUDE_SENTIMENT_RPM=30` (configurable)
- Per-symbol cache: skips Claude call if same symbol scored within 10 minutes
  with same article count

### Earnings Guard
- `server/sentiment/earnings-guard.ts` blocks entries within N hours of earnings
- Uses Finnhub earnings calendar endpoint, cached 6 hours per symbol
- Controlled by `EARNINGS_GUARD_ENABLED` and `EARNINGS_GUARD_HOURS`
- Logged as: `[EARNINGS GUARD] {symbol} blocked - earnings {date}`

### Relative Strength Pre-filter
- `server/market/relative-strength.ts` ranks watchlist symbols vs SPY intraday
- Refreshes every 5 minutes during market hours
- Leaders (top 20%): confidence threshold lowered by `RS_LEADER_THRESHOLD_BONUS`
- Laggards (bottom 20%): confidence threshold raised by `RS_LAGGARD_THRESHOLD_PENALTY`
- Signal rows show LEADER / NEUTRAL / LAGGARD badge in dashboard

### New .env.example keys added
- `ANTHROPIC_API_KEY`
- `CLAUDE_SENTIMENT_RPM`
- `EARNINGS_GUARD_ENABLED`
- `EARNINGS_GUARD_HOURS`
- `RS_FILTER_ENABLED`
- `RS_LEADER_THRESHOLD_BONUS`
- `RS_LAGGARD_THRESHOLD_PENALTY`

## Analytics Page
- Route: `/analytics`
- Uses:
  - `/api/analytics/performance/summary`
  - `/api/analytics/performance/daily`
  - `/api/analytics/performance/winrate`
  - `/api/analytics/performance/strategies`
  - `/api/analytics/performance/trades`
- Current direction:
  - denser terminal-style layout
  - compact summary strip
  - more inspection-oriented trade log
  - recovered/external/bot-tracked source labeling on positions
  - daily-report style review tooling layered on top of per-user analytics data

## Testing Commands

```bash
npm run check
npm run build
npm run db:push
npm run dev
```

There is no dedicated automated test suite yet, so `check` and `build` are the main validation commands.

## Coding Guidelines
1. Never log passwords, Alpaca secrets, or session tokens.
2. Keep route responses safe for authenticated users only.
3. Update both storage implementations when interfaces change.
4. Preserve Toronto-time semantics for day-based analytics and reporting.
5. Keep trading-engine changes cautious around broker reconciliation and close lifecycle logic.
6. Prefer additive runtime safeguards over silent behavior changes.
