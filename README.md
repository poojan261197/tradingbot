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

### Real-time market data (WebSocket)

The server opens **two** connections (stocks + crypto), which matches Alpaca’s “one session per stream endpoint” rule — do not run a second copy of this app with the same API keys or you may see **406 connection limit exceeded**.

| Variable | Default | Purpose |
|----------|---------|---------|
| `ALPACA_WS_ENABLED` | `1` | Set `0` to disable streaming and use REST snapshots only. |
| `ALPACA_STOCK_STREAM_FEED` | `iex` | Stock stream path segment: `iex`, `sip`, or `delayed_sip` (must match your Alpaca data subscription). |
| `ALPACA_DATA_STREAM_USE_SANDBOX` | unset | Set `true` to use `stream.data.sandbox.alpaca.markets` instead of production stream hosts. |
| `ALPACA_WS_HEALTH_MAX_AGE_MS` | `90000` | If no stock (or crypto) stream data arrives within this window, REST snapshots are used again. |
| `ALPACA_REST_TTL_STREAMING_MS` | `60000` | When both streams are healthy, minimum gap between **REST** snapshot calls (reduces HTTP rate usage). |

Subscriptions are **explicit symbols** only (watchlist stocks + `BTC/USD`) — no `*` wildcards — to avoid **405 symbol limit exceeded**. Options and news use other stream URLs and tiers; they are not wired here.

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
- **Reward / weighting** — strategy weights adjust from trade outcomes.
- **Dashboard** — portfolio, positions, bot trades, market, signals, agent metrics, **Admin** (API keys).

---

## Project structure (high level)

```
trading-agent/
├── client/src/          # React app (dashboard, TanStack Query)
├── server/              # Express API, trading engine, Alpaca REST + WebSocket streams, SQLite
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
