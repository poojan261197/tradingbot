# TradeBot AI — Autonomous Trading Agent

A real-time autonomous trading agent that connects to **Alpaca Paper Trading** and executes trades using multiple strategies. Built with **Express** + **React** + **Vite** + **Tailwind** + **SQLite** (local persistence).

---

## Quick start (new machine)

1. **Install:** Node.js **20+** and `npm`.
2. **Clone** this repo (do not expect a database file — each developer creates their own locally).
3. **Install deps:** `npm install`
4. **Environment:** copy `.env.example` → `.env` and set variables (see [Configuration](#configuration)).
5. **Database schema:** `npm run db:push` (creates `data/trading-agent.db` if needed).
6. **Alpaca keys:** set in `.env` *or* paste in the dashboard **Admin** tab (stored in SQLite).
7. **Run:** `npm run dev` → open **http://127.0.0.1:5000** (or the URL printed in the terminal).

---

## What not to commit

- **`.env`** — secrets (already gitignored).
- **SQLite files** — `*.db`, `*.db-wal`, `*.db-shm`, and everything under `data/` except `data/.gitkeep` (gitignored).  
  The DB can contain **Alpaca API keys** if you saved them via the Admin UI. Each developer runs `npm run db:push` to create a fresh local DB.

---

## Configuration

Copy `.env.example` to `.env` and adjust:

| Variable | Purpose |
|----------|---------|
| `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` | Alpaca **paper** API credentials (optional if you use the **Admin** tab and SQLite). |
| `SQLITE_PATH` | Optional. Defaults to `data/trading-agent.db` under the project root. |
| `STORAGE=memory` | Optional. Use in-memory storage only (no SQLite file); data lost on restart. |
| `PORT` | HTTP port (default `5000`). |
| `HOST` | Bind address. On Windows the default is `127.0.0.1`; set `HOST=0.0.0.0` for LAN access if your OS allows it. |
| `WATCHLIST_STOCKS` | Optional comma-separated stock/ETF watchlist. Defaults to a broader multi-symbol basket in code. |
| `WATCHLIST_CRYPTO` | Optional comma-separated crypto pairs watchlist. Defaults to major USD pairs in code. |
| `OPTIONS_TRADING` | Optional. `true` by default. Set `0` or `false` to disable listed options routing. |
| `OPTIONS_MAX_CONTRACTS` | Optional cap for listed option contracts per trade (default `5`, max `10`). |
| `OPTIONS_MAX_DTE` | Optional max days-to-expiration when scanning option chains (default `60`). |

**Alpaca keys — two options:**

1. **Environment (recommended for servers):** set `APCA_*` in `.env`.
2. **Dashboard:** **Admin** tab → save keys → stored in the local SQLite DB. If both exist, **database values take priority** after the server loads them.

Paper trading keys: Alpaca dashboard → **Paper Trading** → **API Keys**.

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Dev server: Express API + Vite client (hot reload). |
| `npm run build` | Production build. |
| `npm run check` | TypeScript (`tsc`) typecheck. |
| `npm run db:push` | Apply Drizzle schema to SQLite (safe for local dev). |

---

## Features (overview)

- **Alpaca paper trading** — account, positions, orders, market data (stocks, crypto, options data where enabled).
- **Multiple strategies** — momentum, sentiment proxy, mean reversion, options-oriented signals.
- **Expanded watchlists** — larger default baskets for stocks, ETFs, and crypto pairs, configurable from `.env`.
- **Visible options readiness** — dashboard shows whether the options engine is enabled and whether the Alpaca account is approved.
- **Reward / weighting** — strategy weights adjust from trade outcomes.
- **Dashboard** — portfolio, positions, bot trades, market, signals, agent metrics, **Admin** (API keys).

---

## Project structure (high level)

```
trading-agent/
├── client/src/          # React app (dashboard, TanStack Query)
├── server/              # Express API, trading engine, Alpaca client, SQLite storage
├── shared/schema.ts     # Drizzle schema (SQLite tables + Zod types)
├── data/                # Local SQLite file (default); only .gitkeep is tracked
├── drizzle.config.ts    # Drizzle Kit → SQLite
├── .env.example         # Template env (no secrets)
└── README.md
```

---

## API surface (selected)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/dashboard` | Aggregated dashboard payload |
| GET | `/api/trades` | Bot trades |
| GET | `/api/admin/alpaca-credentials` | Status only (masked key hint; no secrets) |
| PUT | `/api/admin/alpaca-credentials` | Save Alpaca key + secret to DB |
| DELETE | `/api/admin/alpaca-credentials` | Remove keys from DB (fall back to env) |
| POST | `/api/engine/start` | Start engine |
| POST | `/api/engine/stop` | Stop engine |

Admin routes are **unauthenticated** — intended for **local / trusted** use only.

---

## Troubleshooting

- **`Alpaca API credentials are not configured`** — Set `APCA_*` in `.env` or save keys in **Admin**, then restart (or save again from Admin to refresh).
- **First run / empty DB** — Run `npm run db:push` before or after first `npm run dev` (Drizzle will create tables).
- **Port in use** — Change `PORT` in `.env`.
- **Windows bind errors** — Keep default `127.0.0.1` or set `HOST` explicitly.

---

## Tech stack

- **Frontend:** React 18, Tailwind, shadcn/ui, Recharts, TanStack Query, Wouter  
- **Backend:** Express 5, TypeScript, Drizzle ORM + **better-sqlite3**  
- **External:** Alpaca Market Data & Trading APIs (paper)

---

## Important notes

- **Paper trading only** for the default Alpaca base URL in code — not live trading unless you change endpoints and keys deliberately.
- **Not financial advice.** Educational / experimental.
- **Security:** `.env` and the SQLite file are gitignored; do not commit them. For shared machines, prefer env vars and file permissions on `.env` / `data/`.

---

## License

Educational use. Not for production trading with real money.
