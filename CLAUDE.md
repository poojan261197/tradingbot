# TradeBot AI - Claude Development Notes

## Overview
TradeBot AI is a paper-trading workspace built with React, Express, SQLite, and TypeScript. It supports stocks, crypto, and options-aware workflows on Alpaca, with strategy filtering, risk controls, analytics, and an auth-gated dashboard.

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

Important current limitation:
- the data model and many route-level broker calls are user-scoped
- runtime engine boot now starts from active users
- but the live trading runtime still supports only one active trading engine loop at a time
- if multiple active users exist, boot currently starts the first active user and logs a warning

## Key Files

```text
server/
  index.ts                 Express boot + startup sequencing
  routes.ts                API routes, auth, admin actions
  trading-engine.ts        Signal generation, execution, reconciliation
  engine-manager.ts        Active-user engine bootstrap
  alpaca-client.ts         Alpaca REST helpers and credential resolution
  alpaca-market-stream.ts  Market data streaming
  storage.ts               Storage init + memory implementation
  db-storage.ts            SQLite implementation
  auth/auth.ts             Password hashing, session cookie, requireAuth
  ml/model-training.ts     ML training and feature backfill
client/src/
  App.tsx                  Auth gate + route shell
  pages/login.tsx          Login screen
  pages/dashboard.tsx      Main operator dashboard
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

### Trading Runtime Changes
1. Be careful with broker/DB reconciliation
2. Do not mark trades closed on order acceptance alone
3. Re-check broker state before sync-closing positions
4. Avoid duplicate close submissions and repeated broker-error spam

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
- duplicate-close suppression
- options close-intent handling
- 0DTE option-entry guard
- stock stream symbol cap to avoid Alpaca websocket limit errors

### Known Runtime Limitation
- multi-user isolation is in progress, not complete
- route-level broker access is user-aware
- engine startup is user-aware
- full concurrent multi-engine execution is not implemented yet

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
