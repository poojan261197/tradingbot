# Current Market Strategy Research Plan

Generated: 2026-06-13

This document is intentionally pre-implementation. No strategy should be added to live paper execution from these notes alone.

## Market Context To Assume

The next research pass should be designed for the 2024-2025 market structure:

- high-correlation, momentum-driven equities
- AI and technology sector dominance with frequent rotations
- elevated VIX regime with periodic volatility spikes
- high Fed-policy sensitivity, with rate decisions capable of 1-3% index moves
- changed options microstructure, including very high 0DTE SPX options share
- large retail flow visible through tape, dark-pool, and order-flow data where available
- weaker mean reversion during persistent trends
- weaker raw momentum after systematic crowding
- more promising edge in regime transitions than in steady-state trend riding

These assumptions are research priors, not activation evidence.

## Candidate A: Relative Strength Rotation

Status: research candidate only.

Core hypothesis:

Sectors and stocks outperforming their benchmark on a risk-adjusted 20-60 day basis tend to continue outperforming for 10-30 more days before mean-reverting.

This differs from the disabled `momentum` strategy. The signal is relative strength versus a benchmark, with market-regime filtering, not raw absolute momentum.

Entry specification:

- Universe: top 200 liquid US stocks by 30-day average volume.
- Compute 20-day return divided by 20-day volatility.
- Rank the universe daily.
- Enter long top-decile stocks only when:
  - stock is above its 50-day moving average
  - relative strength versus SPY has increased over the last 5 trading days
  - stock has not already run more than 8% in the last 5 trading days
- Max 5 open positions.
- Equal-weight position sizing in backtest.

Exit specification:

- Stop loss: -4% from entry.
- Profit target: +8%.
- Exit when relative strength rank drops below the 50th percentile.
- Time stop: 15 trading days.

Market filter:

- Only trade when SPY is above its 20-day moving average.
- If SPY is below its 20-day moving average, go to cash.

Walk-forward gates:

- 10 folds.
- Minimum 6-month training window.
- 1-month test window.
- Profit factor greater than 1.3.
- More than 55% profitable folds.
- Average trade greater than $0, not just net positive from outliers.

Data prerequisites:

- At least 1 year of daily OHLCV for the top 200 liquid stocks.
- SPY daily bars for benchmark and market filter.
- Liquidity ranking data from research bars, not a static hand-picked list.
- No-lookahead rank construction: daily rank may only use bars available at or before that decision timestamp.

## Candidate B: Opening Range Breakout With Volume Confirmation

Status: research candidate only.

Core hypothesis:

The first 30 minutes of trading establish a range. Breakouts from this range, when confirmed by volume, can have directional intraday follow-through in liquid large caps.

This is fundamentally different from the old overnight/daily-bar bot. It requires intraday bars and strict same-day exits.

Entry specification:

- Universe: top 50 most liquid symbols, including SPY, QQQ, AAPL, MSFT, NVDA, and similarly liquid large caps.
- Calculate the 9:30-10:00 AM ET opening range.
- If price breaks above the range high with volume greater than 150% of the 30-minute average, enter long at breakout candle close.
- If price breaks below the range low with the same volume condition, enter short at breakout candle close.
- One trade per symbol per day.
- Skip if opening range width exceeds 2%.

Exit specification:

- Stop loss: back inside the opening range.
- Profit target: 2x opening range width.
- Hard time stop: close by 3:45 PM ET.
- No overnight holds.

Market filter:

- VIX below 15: reduce size 50% in research model.
- VIX 15-30: normal size.
- VIX above 35: skip the day.
- Skip individual-stock earnings days.

Walk-forward gates:

- 10 folds.
- Minimum 6-month training window.
- 1-month test window.
- Profit factor greater than 1.3.
- Sharpe ratio greater than 0.8 annualized.
- Maximum single-day drawdown below 3% of account.

Data prerequisites:

- 30-minute intraday OHLCV bars for the top 50 liquid symbols.
- VIX open/level data mapped without lookahead.
- Earnings calendar data mapped without lookahead.
- Exchange-session interpretation in America/New_York. Stored provider timestamps may be UTC instants, but opening-range logic must convert timestamps to ET before identifying 9:30-10:00 AM and 3:45 PM.

Backfill command now supported:

```powershell
npm.cmd run research:backfill-bars -- --symbols SPY,QQQ,AAPL,MSFT,NVDA --interval=30min --start 2024-01-01 --end 2025-12-31 --source alpaca
```

Lookback shorthand for the default liquid research universe:

```powershell
npm.cmd run research:backfill-bars -- --interval=30min --lookback=365 --source alpaca
```

Equivalent canonical timeframe:

```powershell
npm.cmd run research:backfill-bars -- --symbols SPY,QQQ,AAPL,MSFT,NVDA --timeframe 30Min --start 2024-01-01 --end 2025-12-31 --source alpaca
```

## Candidate C: Earnings Drift / PEAD

Status: research candidate only.

Core hypothesis:

After a company beats earnings estimates and gaps up more than 3%, the stock tends to continue drifting higher for 3-10 trading days. This is Post-Earnings Announcement Drift, one of the more persistent documented equity anomalies.

This differs from the disabled `sentiment` strategy. The anchor is a measurable fundamental surprise, not unanchored news or social sentiment.

Entry specification:

- Trigger on an earnings event where:
  - stock gaps up more than 3% on earnings day
  - EPS actual exceeds consensus estimate
  - revenue actual exceeds consensus estimate
  - guidance is raised or maintained, not lowered
- Enter at market open plus 30 minutes on the trading day after earnings.
- Skip if the stock is no longer within 1% of the original open gap price.
- Do not enter on the earnings day itself.

Exit specification:

- Stop loss: -5% from entry.
- Profit target: +10%.
- Time stop: 10 trading days.
- Exit immediately if the stock gives back more than 50% of the earnings gap.

Universe filter:

- Market cap greater than $5B.
- Average daily volume greater than 2M shares.
- Stock price greater than $20.

Walk-forward gates:

- Minimum 30 qualifying trades per fold.
- If fewer than 30 qualifying trades appear per fold, extend the test window to 2 months before judging viability.
- Profit factor greater than 1.3.
- Average trade greater than $0.
- No fold should be positive only because of a single outlier earnings move.

Data prerequisites:

- Earnings calendar rows with separate `event_time` and `available_at`.
- EPS estimate and actual.
- Revenue estimate and actual.
- Guidance raised/maintained/lowered classification.
- Market cap, daily dollar volume, and price filters as of the decision date.
- Daily bars for earnings-day gap measurement and post-earnings exit tracking.
- Intraday bars or open-plus-30-minute proxy for entry price; if intraday data is unavailable, the backtest must explicitly mark the approximation.

Current infrastructure note:

The codebase has `research_events` and an event backfill path that can store earnings rows from Finnhub or FMP, including EPS and revenue actual/estimate fields. The active database currently has zero `research_events` rows, and guidance classification is not yet a first-class field. PEAD cannot be tested honestly until the event payload includes guidance quality or an explicit `guidance_unknown` exclusion rule.

## Candidate D: VIX Mean Reversion

Status: research candidate only.

Core hypothesis:

When VIX spikes rapidly by more than 20% over 1-3 trading days and reaches an elevated level, volatility often mean-reverts within 5-10 trading days. A small, risk-capped long-SPY or short-volatility proxy can benefit from volatility compression.

This is not the disabled equity mean-reversion strategy. The mean-reverting asset is volatility, and the equity exposure is a proxy trade taken only during defined volatility shock windows.

Entry specification:

- Monitor VIX daily.
- If VIX rises more than 20% in 3 trading days and VIX is above 25:
  - enter long SPY, or model tiny short-volatility exposure through SVXY as a separate variant
- Require VIX to be above its 20-day moving average.
- Maximum 1 open position at a time.

Exit specification:

- Profit target: VIX returns to its 20-day moving average.
- Stop loss: VIX continues rising another 15% from entry trigger level.
- Time stop: 10 trading days.

Risk management:

- Low-frequency strategy; expected trade count may be only 8-15 trades per year.
- SPY variant should be the primary research version.
- SVXY variant, if researched, must be tiny: 1-2% of account.
- Do not use leveraged volatility products at normal equity strategy size.

Walk-forward gates:

- Minimum 5 folds.
- Because trade count is low, require either:
  - 100% profitable folds, or
  - profit factor greater than 2.0
- Validate max adverse excursion during volatility spikes, not just final P&L.
- Report diversification benefit versus other candidates.

Data prerequisites:

- Daily VIX series with no-lookahead availability.
- SPY daily bars.
- Optional SVXY/UVXY daily bars for proxy variants.
- Market-calendar-aware fold construction, because volatility events cluster around macro dates.
- FOMC/CPI/jobs event context for attribution, not necessarily entry.

Current infrastructure note:

The macro backfill module already references FRED `VIXCLS`, so VIX context can likely be loaded through the macro/event pipeline. The active database currently has no `research_events` rows and no VIX/SVXY/UVXY bars. VIX Mean Reversion cannot be tested until VIX history is present and aligned to decision timestamps.

## Candidate E: Statistical Pairs Trading / Market Neutral

Status: research candidate only.

Core hypothesis:

Two highly correlated stocks in the same sector or business category can temporarily diverge. The spread may mean-revert. A paired long-underperformer and short-outperformer trade can reduce broad market and sector exposure.

This differs from the disabled `mean_reversion` strategy. The mean-reversion target is a hedged spread, not an outright stock price.

Candidate pairs:

- MSFT / GOOGL: large-cap technology
- JPM / BAC: large-cap banks
- XOM / CVX: large-cap energy
- COST / WMT: large-cap retail

Entry specification:

- Use daily bars initially; intraday execution can be modeled later only after daily evidence exists.
- For each pair, calculate 60-day rolling correlation.
- Pair is eligible only when rolling correlation is above 0.7.
- Estimate 60-day hedge ratio beta with regression:
  - `log(stock_a) = alpha + beta * log(stock_b)`
- Calculate spread:
  - `spread = log(stock_a) - beta * log(stock_b)`
- Calculate z-score:
  - `z = (spread - rolling_mean(spread)) / rolling_std(spread)`
- Enter when `z > 2.0`:
  - short the rich/outperforming leg
  - long the cheap/underperforming leg
- Enter opposite direction when `z < -2.0`.
- Size legs beta-neutral in the backtest, not equal-share.

Exit specification:

- Exit when z-score returns to 0.
- Stop loss when absolute z-score reaches 3.5.
- Time stop: 20 trading days.
- Exit both legs together. No orphaned long or short leg should remain.

Walk-forward gates:

- Validate pair stability across folds.
- If correlation falls below 0.6 in any fold, disqualify that pair.
- Combined profit factor across all approved pairs must exceed 1.3.
- Report per-pair P&L, hit rate, max drawdown, and average days held.
- Report spread half-life; pairs with very slow mean reversion should be rejected even if profitable in-sample.

Risk management:

- Maximum one open trade per pair.
- Cap gross exposure and net exposure separately.
- Model short borrow cost, hard-to-borrow rejection, and locate availability before any paper activation.
- Pair-level stop must close both legs.

Why it might work:

- Market-neutral strategies are useful when index direction is uncertain.
- Sector rotations can create temporary within-sector dislocations.
- The return stream may diversify long-only candidates.

Why it might fail:

- Correlation can break permanently after earnings surprises, mergers, regulation, or business-model divergence.
- Spreads can widen before reverting.
- Short-leg handling is operationally harder than long-only paper trading.

Data prerequisites:

- At least 2 years of daily adjusted OHLCV for every pair member.
- Corporate action handling, especially splits and large dividends.
- Borrow/shortability proxy or broker shortability check for paper activation.
- Pair-trade attribution model so both legs share one strategy instance, entry timestamp, exit timestamp, and P&L.

Current infrastructure note:

The current trade records are single-leg rows. Before paper execution, pairs trading needs either a paired-trade parent record or a robust shared `pair_trade_id`/activation attribution in telemetry. Without that, the system could close or evaluate one leg without the other, which would destroy the market-neutral premise.

## Current Data Reality

The active database currently has daily research bars only:

- `1Day`: 18,014 rows across 80 symbols
- `30Min`: 0 rows
- `15Min`: 0 rows
- `5Min`: 0 rows
- `1Min`: 0 rows
- `research_events`: 0 rows
- VIX/SVXY/UVXY research bars: 0 rows

Strategy A can begin data-readiness work after top-200 daily coverage is completed. Strategy B cannot be backtested honestly until 30-minute bars, VIX data, and earnings/event filters are present. Strategy C requires earnings surprise and guidance data. Strategy D requires no-lookahead VIX history and a low-frequency validation harness. Strategy E requires adjusted daily pair histories and paired-leg accounting before any paper execution.

## Activation Boundary

No candidate may be routed to paper trading until it passes:

1. data-quality checks
2. backtest
3. walk-forward validation
4. tournament versus baselines
5. paper activation gate
6. minimum 30 trading days of paper validation

If walk-forward fails, the conclusion remains: the strategy does not work under the required criteria.

## Phase 2: Universal Validation Chain

Every candidate strategy must satisfy this evidence chain before paper activation. These are universal gates; strategy-specific gates above may be stricter.

```ts
interface StrategyValidationChain {
  backtest: {
    totalTrades: number;        // >= 100
    winRate: number;            // > 0.45
    profitFactor: number;       // > 1.2
    maxDrawdown: number;        // < 0.25
    avgTradeRR: number;         // > 0.8
  };
  walkForward: {
    totalFolds: number;             // >= 8
    profitableFolds: number;        // > 50% of folds
    aggregateProfitFactor: number;  // > 1.2
    consistency: number;            // finite non-negative std dev of fold PFs
    degradationRatio: number;       // WF PF / backtest PF, > 0.7
  };
  tournament: {
    rankVsBaseline: string;     // must beat buy-and-hold SPY risk-adjusted
    rankVsRandom: string;       // must beat random entry with same exits
    sharpeRatio: number;        // > 0.5
  };
  paper: {
    paperProfitFactor: number;  // > 1.0
    slippageVsExpected: number; // finite fill-quality delta
    drawdownVsExpected: number; // <= 2.0
  };
}
```

The code contract lives in `server/research/strategy-validation-chain.ts`. Future strategy research should produce this object as part of the evidence bundle. A paper activation should be rejected unless `validateStrategyValidationChain()` passes and the strategy-specific requirements also pass.

## Phase 5: Regime Detection First

The regime detector must be the first research gate before any candidate signal is considered. The original strategies failed in part because they traded in every market environment.

Code contract:

- `server/research/regime-detector.ts`
- output: `MarketRegime`

```ts
interface MarketRegime {
  trend: "bull" | "bear" | "sideways";
  volatility: "low" | "normal" | "elevated" | "crisis";
  breadth: "expanding" | "contracting" | "neutral";
  recommendedStrategies: string[];
  avoidStrategies: string[];
}
```

Regime rules:

- Bull:
  - SPY above 20-day and 50-day moving averages.
  - More stocks near 52-week highs than lows.
  - VIX below 20.
  - Prefer: Relative Strength Rotation, Earnings Drift, Opening Range Breakout.
- Bear:
  - SPY below 20-day and 50-day moving averages.
  - More stocks near 52-week lows than highs.
  - VIX above 25.
  - Prefer: Statistical Pairs Trading, VIX Mean Reversion.
- Sideways/choppy:
  - SPY near or oscillating around the 50-day moving average.
  - VIX between 15 and 25.
  - Breadth neutral or narrow.
  - Prefer: Statistical Pairs Trading, VIX Mean Reversion; reduce risk elsewhere.
- Crisis:
  - VIX above 40, or SPY down more than 10% in 10 trading days.
  - Prefer: nothing.
  - Action: 100% cash for this bot's risk profile.

Until this detector has clean SPY, VIX, and breadth data, any strategy research result should be treated as incomplete.

## Phase 6: Strategy Sizing Framework

Sizing framework code:

- `server/research/strategy-sizing-framework.ts`

Rules:

- Relative Strength Rotation:
  - quarter-Kelly research cap
  - max 5% per position
  - max 25% total exposure
  - scale down in sideways/choppy markets
- Opening Range Breakout:
  - risk 0.5% of account per trade
  - position size = risk budget divided by stop distance
  - max 3 simultaneous ORB positions
- Earnings Drift:
  - risk 1% of account per trade
  - max 2 earnings positions
- VIX Mean Reversion:
  - max 2% account exposure
  - tiny size because volatility tail risk dominates
- Pairs Trading:
  - max 5% account per leg
  - dollar-neutral
  - max 3 simultaneous pairs
- Crisis regime:
  - all candidate strategies size to zero
