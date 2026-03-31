# TradeBot AI — Claude Development Notes

## Project Overview
Autonomous trading agent with Alpaca paper trading integration. Built with React + Express + SQLite + TypeScript.

**Goal:** Maximize win rate through multi-layer filtering (sentiment + regime + ML + technicals).

---

## Tech Stack

**Backend:**
- Express 5 with TypeScript
- Drizzle ORM + better-sqlite3
- Alpaca REST/WebSocket APIs
- Lightweight Charts (historical data)

**Frontend:**
- React 18 + TanStack Query + Wouter
- Tailwind + shadcn/ui components
- Recharts for data viz

**Data:**
- SQLite (local persistence)
- Timezone: America/Toronto (EST/EDT)

---

## Project Structure

```
trading-agent/
├── server/
│   ├── index.ts              # Express server + middleware
│   ├── routes.ts             # API routes
│   ├── trading-engine.ts     # Core trading logic (strategies, execution)
│   ├── alpaca-client.ts      # Alpaca API wrapper
│   ├── storage.ts            # Storage factory (SQLite vs memory)
│   ├── db-storage.ts         # SQLite implementation
│   ├── options-picker.ts     # Options contract selection
│   ├── file-logger.ts        # Session logging
│   └── chart-ws.ts           # WebSocket market data
├── client/src/
│   ├── App.tsx               # Router setup
│   ├── pages/dashboard.tsx   # Main dashboard UI
│   └── components/ui/        # shadcn components
├── shared/
│   ├── schema.ts             # Drizzle tables + types
│   ├── toronto-time.ts       # Timezone utilities
│   └── chart-symbols.ts      # Watchlist constants
└── CLAUDE.md                 # This file
```

---

## Development Patterns

### Adding New Strategies
1. Create strategy function in `server/strategies/<strategy-name>.ts`
2. Export `StrategySignal` interface
3. Register in `trading-engine.ts` `STRATEGIES` array
4. Add to `DEFAULT_WEIGHTS` in `db-storage.ts`

### Adding API Routes
1. Add route in `server/routes.ts`
2. Keep auth in mind (routes under `/api/admin/*`)
3. Return consistent error shapes: `{ error: string, message?: string }`

### Database Schema Changes
1. Modify `shared/schema.ts` tables
2. Run `npm run db:push`
3. Update `IStorage` interface in `server/storage-types.ts`
4. Implement in both `db-storage.ts` and `MemStorage` (storage.ts)

### Environment Variables
- Add to `.env.example` with comment explaining purpose
- Default values should be safe for development
- Never commit `.env` (already gitignored)
- Trading universe supports both legacy and current env names:
  `WATCHLIST_STOCKS` / `WATCHLIST_CRYPTO` and `TRADE_WATCHLIST` / `TRADE_CRYPTO_SYMBOLS`
- Options routing supports:
  `OPTIONS_TRADING`, `PREFER_LISTED_OPTIONS`, `OPTIONS_MAX_CONTRACTS`
- Phase 3 / 4 tuning knobs currently in use:
  `KELLY_FRACTION`, `MAX_SECTOR_EXPOSURE`, `ML_PREDICTION_THRESHOLD`
- Weight recommendation tuning knobs:
  `WEIGHT_REDUCE_THRESHOLD`, `WEIGHT_BOOST_THRESHOLD`, `WEIGHT_MIN_SAMPLE`, `WEIGHT_AUTO_SAMPLE`, `WEIGHT_ADJUSTMENT_STEP`
- ML execution/data-collection knobs:
  `ML_EXPLORATION_RATE`, `ML_UNCERTAIN_EXPLORATION_RATE`, `TRADE_MIN_EFFECTIVE_CONFIDENCE`, `MOMENTUM_OVERRIDE_THRESHOLD`, `OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH`

---

## Current Strategy Weights (Adaptive)

The bot uses self-adjusting weights based on trade outcomes:
- `momentum`: 0.25 (RSI, MACD, SMA crossovers)
- `sentiment`: 0.25 (real news sentiment validation + legacy price-action proxy strategy)
- `mean_reversion`: 0.25 (Bollinger Bands, distance from SMA)
- `options`: 0.25 (IV proxy, premium capture)

Weights adjust via `updateStrategyWeights()` after each closed trade.

---

## Key Configurations

| Variable | Default | Purpose |
|----------|---------|---------|
| `MAX_POSITION_SIZE` | 0.05 (5%) | Max % of buying power per trade |
| `STOP_LOSS_PCT` | 0.03 (3%) | Automatic stop loss |
| `TAKE_PROFIT_PCT` | 0.06 (6%) | 2:1 reward/risk target |
| `MAX_OPEN_TRADES` | 5 | Concurrent position limit |
| `EOD_FLATTEN` | enabled | Close positions before market close |
| `OPTIONS_TRADING` | check env | Enable options strategies |

### Active Trading Universe
- Expanded default stock universe includes:
  `AAPL`, `MSFT`, `NVDA`, `AFRM`, `AMZN`, `TSLA`, `GOOGL`, `META`, `NFLX`, `SHOP`, `CRM`, `ORCL`, `ADBE`, `SNOW`, `NOW`, `PANW`, `CRWD`, `MU`, `TSM`, `QCOM`, `AVGO`, `AMAT`, `LRCX`, `KLAC`, `MRVL`, `ANET`, `SPY`, `QQQ`, `IWM`, `DIA`, `XLK`, `XLF`, `XLE`, `XLI`, `XLV`, `XLY`, `XLP`, `SMH`, `SOXL`, `AMD`, `PLTR`, `COIN`, `MSTR`, `HOOD`, `APP`, `JPM`, `BAC`, `GS`, `WMT`, `COST`, `HD`, `LOW`, `UNH`, `LLY`, `ABBV`, `XOM`, `CVX`, `CAT`, `DE`, `GE`, `UBER`
- Expanded default crypto universe includes:
  `BTC/USD`, `ETH/USD`, `SOL/USD`, `LTC/USD`, `BCH/USD`, `DOGE/USD`, `LINK/USD`
- Options routing respects:
  `OPTIONS_TRADING`, `PREFER_LISTED_OPTIONS`, `OPTIONS_MAX_CONTRACTS`
- Dashboard visibility:
  `client/src/pages/dashboard.tsx` Market tab includes an `Active Universe` panel showing the currently loaded stocks, crypto symbols, and options-routing state

---

## Enhancement Roadmap

### User Priority Focus
- Real news and sentiment data integration
- Market regime detection
- Risk management and position sizing
- ML prediction overlay
- Primary success metric: maximize win rate

### Current Limitations
- Technical signals are still mostly threshold-based
- No backtesting framework yet
- Portfolio-level risk controls are limited
- ML overlay is still heuristic rather than a trained model
- Performance analytics are much stronger now, but still need another polish pass for deeper comparison workflows and mobile density

### Phase Status

**Phase 1 - Real Sentiment Data Integration (Complete)**

Implemented:
- `server/sentiment/news-aggregator.ts` - Finnhub company news integration
- `server/sentiment/sentiment-scorer.ts` - keyword-based sentiment scoring from -1 to +1
- `shared/schema.ts` - `news_sentiment` table for sentiment persistence
- `server/trading-engine.ts` - pre-trade sentiment validation/filtering
- `server/routes.ts` - `/api/sentiment`, `/api/sentiment/:symbol`, `/api/sentiment/check`, `/api/sentiment/config`
- `.env.example` - `FINNHUB_API_KEY`

Expected impact:
- Improve win rate by filtering technically valid setups that conflict with real news flow

**Phase 2 - Market Regime Detection (Complete)**

Goal:
- Classify the market as trending, ranging, high volatility, or low volatility so strategy selection and sizing adapt to context

Deliverables:
- `server/regime/market-regime.ts` - ATR-based volatility classifier with ADX trend strength
- `server/trading-engine.ts` - regime-aware strategy weighting
- `server/trading-engine.ts` - regime-based strategy blocking for poor-fit setups
- `server/trading-engine.ts` - reduced position sizes during uncertain or high-volatility conditions
- `client/src/pages/dashboard.tsx` - current regime indicator with color coding
- `.env.example` - `REGIME_LOOKBACK_DAYS`, `VOLATILITY_THRESHOLD`

Expected impact:
- Reduce false mean-reversion trades in strong trends and cut exposure when conditions are unstable

**Phase 3 - Risk Management (Complete)**
- Kelly-style position sizing
- Sector exposure caps
- Correlation checks before entries
- ATR-based stop management
- Drawdown circuit breaker with cooldown protection
- Deferred liquidation sweep at market open
- Restart safe mode with startup warm-up and post-reset entry cooldown

Current progress:
- `server/risk/portfolio-risk.ts` - correlation risk assessment + dynamic ATR exit thresholds
- `server/trading-engine.ts` - duplicate exposure filter, correlation-based size haircut/blocking, dynamic stop/take-profit exits, Kelly sizing, sector caps
- `client/src/pages/dashboard.tsx` - portfolio risk snapshot, live position risk bands, and sector-aware position labels
- `server/routes.ts` - dashboard payload includes sector exposure, Kelly sizing, and active universe metadata
- `shared/schema.ts` / `server/storage.ts` / `server/db-storage.ts` - added persisted `circuit_breaker_state` with Toronto day state, cooldown metadata, and blocked-trade counters
- `server/risk/circuit-breaker.ts` - daily loss and consecutive-loss circuit breaker with auto-resume cooldown, persisted manual-reset cooldown, and manual trip/reset controls
- `server/trading-engine.ts` - breaker now initializes from daily equity, blocks new entries while tripped, records outcomes after closes, flattens tracked positions with option-aware limit exits, and enforces restart warm-up / post-reset entry gating before new positions can open
- `server/routes.ts` / `client/src/pages/dashboard.tsx` - always-visible circuit breaker card plus `GET /api/circuit-breaker`, manual trip, and manual reset endpoints
- `.env.example` - `CIRCUIT_BREAKER_COOLDOWN_MINUTES`, `BREAKER_RESET_COOLDOWN_MINUTES`, `STARTUP_WARMUP_SECONDS`, `RESTART_ENTRY_BLOCK_MINUTES`

**Phase 4 - ML Prediction (Active)**
- Feature engineering from technicals, sentiment, and regime
- Simple classifier for directional confidence
- Trade filter based on ML probability threshold

Current progress:
- `server/ml/feature-engineering.ts` - lightweight feature vector builder from price/regime context
- `server/ml/predictor.ts` - heuristic ML confidence overlay and threshold decisioning
- `server/trading-engine.ts` - ML confidence included in live signal selection/filtering and now persisted with signals/trades
- `shared/schema.ts` - `signals` and `trades` store ML probability, confidence, decision, threshold, and model metadata
- `server/ml/model-training.ts` - lightweight historical evaluation scaffold for calibration / win-rate tracking
- `server/routes.ts` - dashboard returns persisted ML telemetry plus `mlSummary`
- `client/src/pages/dashboard.tsx` - signals view shows persisted ML probability and live ML summary stats
- `shared/schema.ts` / `server/trading-engine.ts` - signal logs now persist raw direction/strength separately from filtered or executed status so the dashboard can show what the strategy wanted vs what the bot did
- `shared/schema.ts` / `server/trading-engine.ts` - executed trades now persist the ML feature snapshot used at entry
- `server/ml/model-training.ts` / `client/src/pages/dashboard.tsx` - ML summary now compares winner vs loser feature averages so future model training has a clearer starting point
- `server/ml/model-training.ts` / `client/src/pages/dashboard.tsx` - ML readiness now tracks feature-rich trade progress, ETA to training threshold, and feature quality issues (missing values, low variance, high correlation)
- `shared/schema.ts` / `server/storage.ts` / `server/db-storage.ts` - trained ML models now persist to SQLite with feature names, dropped features, coefficients, intercept, normalization stats, and holdout metrics
- `server/ml/model-training.ts` - added chronological 80/20 calibration reporting plus L2-regularized logistic regression training with z-score normalization and low-variance feature dropping for training only
- `server/routes.ts` / `client/src/pages/dashboard.tsx` - dashboard now exposes `mlTrainingReport`, shows heuristic-vs-logistic holdout metrics, and supports training a persisted `logistic-v1` candidate from the UI
- First trained candidate result on 2026-03-26: `logistic-v1` beat `heuristic-v1` on holdout (`AUC 0.6316 > 0.5395`, `Brier 0.2466 < 0.2762`), so the deployment gate currently passes, but it is not wired into live trade filtering yet
- `shared/schema.ts` / `server/storage.ts` / `server/db-storage.ts` - added `shadow_evaluations` plus `ml_runtime_config` so live-vs-shadow model comparisons are persisted and the active model can be promoted deliberately
- `server/trading-engine.ts` / `server/ml/predictor.ts` - each signal now scores both `heuristic-v1` and `logistic-v1`, logs the comparison in shadow mode, and still only trades using the current live model from runtime config
- `server/ml/shadow-evaluation.ts` / `server/routes.ts` / `client/src/pages/dashboard.tsx` - dashboard now shows agreement rate, disagreement edge, shadow win-rate comparisons, and a gated `Promote To Live` action
- Promotion gate for filter-style logistic models now requires: 20+ resolved disagreements, logistic disagreement edge > 55%, and logistic skip accuracy >= 60%
- `server/index.ts` / `server/routes.ts` - startup flow is now safer: the trading engine only starts after the HTTP server successfully binds to port `5000`, and duplicate `npm run dev` launches now fail fast instead of half-starting Alpaca websockets
- `server/trading-engine.ts` - when `logistic-v1` is live and regime is `uncertain`, scoring falls back to `heuristic-v1` instead of freezing trading
- `server/trading-engine.ts` / `shared/schema.ts` / `client/src/pages/dashboard.tsx` - added `explorationTrade` tracking plus `ML_EXPLORATION_RATE` so a small slice of logistic-skipped trades can still be taken for ongoing training data
- `server/trading-engine.ts` / `server/regime/market-regime.ts` - uncertain-regime handling now also includes a stronger momentum override, a higher uncertain-regime exploration rate, and a strength-aware options pause for major moves
- `server/trading-engine.ts` / `client/src/pages/dashboard.tsx` - signals that pass ML but fail final execution feasibility now persist as `execution_blocked` instead of being mislabeled as ordinary candidates
- `client/src/pages/dashboard.tsx` - dashboard separates `Live Runtime Model` from `ML Calibration Summary` so live filter state is no longer confused with historical baseline metrics
- Current live ML runtime state: `logistic-v1` is the active trading model, `heuristic-v1` runs in shadow mode, and uncertain-regime fallback to heuristic is active whenever regime confidence is insufficient
- Pending: shadow mode promotion decision once 20+ resolved disagreements accumulate
- Pending: rolling retrain scaffold so the next candidate can enter shadow mode automatically

## ML Model History

### logistic-v1
- Trained: 2026-03-26, 134 samples, 5 features
- Holdout: AUC 0.6316, Brier 0.2466
- Status: promoted live on 2026-03-31 with uncertain-regime heuristic bypass
- Known issue: `regimeConfidence` dominates when regime is `uncertain`, collapsing live scores into a tight 38-44% band and freezing trading when the market stays in low-confidence regime conditions
- Live mitigation: if regime is `uncertain`, runtime scoring falls back to `heuristic-v1`; a small `ML_EXPLORATION_RATE` can also allow some skipped trades through for fresh labels

### logistic-v2
- Trained: 2026-03-30, 154 samples, 11 features
- Holdout: AUC 0.5202, Brier 0.3215
- Status: persisted for analysis only, never deployed to live or shadow
- Lesson: 11 features were too wide for a 154-sample dataset. Categorical regime encoding plus strategy features added variance without enough data to support them, and mild uncertain-regime oversampling (6 winners duplicated 2x) did not improve generalization

### logistic-v3 (planned)
- Wait for 30+ resolved shadow disagreements before training
- Planned feature set: `signalStrength`, `momentumBias`, `meanReversionBias`, `regimeIsKnown` (binary), and `strategyType` only if holdout confirms it adds value
- Target: beat `logistic-v1` holdout AUC 0.6316 with fewer features and avoid another uncertain-regime trading freeze

## Analytics Page

- Route: `client/src/pages/analytics.tsx` at `/analytics`
- Current direction: denser research-terminal layout with compact summary tape, tighter chart framing, and a more inspection-oriented trade log
- Keep these backend contracts stable:
  - `/api/analytics/performance/summary`
  - `/api/analytics/performance/daily`
  - `/api/analytics/performance/winrate`
  - `/api/analytics/performance/strategies`
  - `/api/analytics/performance/trades`
- Trade log UI depends on the current nested payloads, not flattened placeholders:
  - `featureSnapshot`
  - `circuitBreaker`
  - `shadowEvaluation`
  - `signalStrength`
  - `signalDirection`

**Phase 4.5 - Attribution & Weight Tuning (Complete)**
- `server/analytics/strategy-attribution.ts` - strategy × regime attribution report built from closed trades and reconstructed entry regimes
- `server/routes.ts` / `client/src/pages/dashboard.tsx` - Agent Brain now includes a strategy × regime grid, bucket-level P&L / expectancy, and plain-English attribution insights
- `server/analytics/weight-recommender.ts` - recommendation engine for the active regime with projected normalized weights
- `server/routes.ts` / `client/src/pages/dashboard.tsx` - Apply, Dismiss, and Apply All Eligible actions for recommendations
- `shared/schema.ts` / `server/storage.ts` / `server/db-storage.ts` - `weight_recommendation_log` persists the audit trail for every apply, dismiss, and auto-apply action

## Weight Recommendation Engine (Complete)

Located in `server/analytics/weight-recommender.ts`.

### How it works
- Reads strategy × regime attribution buckets from closed trade history
- Compares win rate per bucket against thresholds (reduce < 45%, boost > 65%)
- Generates recommendations only for the current active regime
- Returns empty if regime is `unknown` (intentional — no tuning on unknown regime)

### Confidence tiers
- `high` (n >= 15): auto-apply eligible, shown with Apply All Eligible button
- `medium` (n >= 5): surfaced as suggestions, manual apply only
- `low` (n < 5): not surfaced

### Weight normalization
After any single weight change, remaining weights are redistributed proportionally so all weights sum to 1.0. Floor: 0.05, ceiling: 0.50. Normalization result must sum to 0.99–1.01 or the apply endpoint rejects with 400.

### Action log
Every apply/dismiss is persisted in `weight_recommendation_log` with strategy, regime, previous weight, new weight, confidence, and sample size. This is the audit trail for all weight changes.

### Current data density (as of initial build)
Only momentum buckets currently meet n >= 5 threshold (3 buckets across the 90-day view). Auto-apply will remain sparse until other strategies accumulate 15+ trades per regime. Expect meaningful multi-strategy recommendations only after materially more live trading data.

### Tuning knobs
See `.env.example` — `WEIGHT_REDUCE_THRESHOLD`, `WEIGHT_BOOST_THRESHOLD`, `WEIGHT_MIN_SAMPLE`, `WEIGHT_AUTO_SAMPLE`, `WEIGHT_ADJUSTMENT_STEP`

**Phase 5 - Optimization & Polish**
- Backtesting framework
- Dynamic exits and partial profits
- Deeper analytics and reporting

## Signal Semantics

- `candidate`: passed ML/regime and remains eligible for execution
- `execution_blocked`: passed ML/regime but failed a final execution feasibility check
  Typical reasons: bearish crypto on Alpaca paper (long-only) or effective confidence below `TRADE_MIN_EFFECTIVE_CONFIDENCE`
- `filtered`: blocked before execution feasibility by ML, regime compatibility, sentiment, circuit breaker, or other pre-trade guards
- `executed`: real order submitted

This distinction matters when debugging "why no trades?" because a high candidate count no longer hides non-executable setups.

---

## Toronto Timezone Notes

All timestamps stored in UTC (ISO strings), displayed in Toronto time:
- Use `formatTorontoLogTimestamp()` for log timestamps
- Use `torontoTodayYmd()` for "today" calculations
- Use `torontoDateKeyFromIso()` to group by Toronto calendar day

---

## Testing Commands

```bash
# Type checking
npm run check

# Dev server
npm run dev

# DB migrations
npm run db:push

# Build
npm run build
```

---

## Claude Coding Guidelines

1. **Never commit sensitive data** - API keys go in `.env` (gitignored)
2. **Always update both storage implementations** - SQLite + in-memory
3. **Keep imports absolute** - use `@/components`, `@shared/schema`, etc.
4. **Log with timestamps** - use existing `log()` function
5. **Fail gracefully** - wrapped API calls, fallbacks for missing data
6. **Type safety first** - strict TypeScript, no `any` unless necessary
