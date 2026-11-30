import { storage } from "./storage";
import type {
  Trade,
  InsertTrade,
  InsertSignal,
  MlRuntimeConfigRow,
  HistoricalBarCacheRow,
  InsertHistoricalBarCache,
} from "@shared/schema";
import { CHART_PAGE_SYMBOLS } from "@shared/chart-symbols";
import {
  computeTradingViewIndicatorSnapshot,
  type IndicatorBar,
  type TradingViewIndicatorSnapshot,
} from "@shared/indicators/tradingview-hybrid";
import { DISPLAY_TIMEZONE, torontoCalendarYmd, torontoTodayYmd } from "@shared/toronto-time";
import { DEFAULT_CRYPTO_WATCHLIST, DEFAULT_STOCK_WATCHLIST } from "./default-watchlists";
import * as alpaca from "./alpaca-client";
import * as alpacaMarketStream from "./alpaca-market-stream";
import { pickClosestAtmOption } from "./options-picker";
import {
  assessStrategyCompatibility,
  classifyMarketRegime,
  getRegimeAdjustedWeight,
  getRegimePositionSizeMultiplier,
  type MarketRegimeSnapshot,
  type RegimeBar,
} from "./regime/market-regime";
import {
  assessCorrelationRisk,
  computeKellySizing,
  deriveDynamicExitThresholds,
  resolveSectorForSymbol,
  summarizeSectorExposure,
  type DynamicExitThresholds,
} from "./risk/portfolio-risk";
import {
  CircuitBreaker,
  getCircuitBreakerConfig,
} from "./risk/circuit-breaker";
import { buildFeatureVectorWithNim, type MlFeatureVector } from "./ml/feature-engineering";
import {
  predictSignalProbability,
  predictSignalProbabilityFromModel,
  type MlPrediction,
} from "./ml/predictor";
import {
  getLatestSignalOpportunityModelForRuntime,
  labelPendingSignalOutcomes,
  scoreSignalOpportunityFromModel,
  type SignalOpportunityShadowPrediction,
} from "./ml/signal-learning";
import {
  checkSignalWithKronos,
  type KronosSignalCheck,
  type KronosSnapshot,
} from "./ml/kronos-client";
import { getSymbolSentiment, isSentimentAligned } from "./sentiment/sentiment-scorer";
import { isNewsApiConfigured } from "./sentiment/news-aggregator";
import { isEarningsRisk } from "./sentiment/earnings-guard";
import { getRSRankings, type RelativeStrengthRanking } from "./market/relative-strength";
import {
  getMarketIntelligenceSnapshot,
  type MarketIntelligenceSnapshot,
} from "./data/market-intelligence";
import {
  assessConfiguredStrategyGate,
  createGateCounters,
  incrementGateCounter,
  isSymbolExcluded,
  type GateCounters,
} from "./strategy-gates";
import {
  generateEnsemblePrediction,
  getEnsemblePredictionForSignal,
} from "./portfolio/ensemble-predictor";
import {
  processTradeOutcome,
} from "./learning/online-learning";
import {
  updateStrategyHealthMetrics,
} from "./monitoring/strategy-health";
import {
  calculateStrategyAllocations,
} from "./portfolio/strategy-allocator";
import {
  assessPaperStrategyExecution,
  loadPaperExecutionGate,
  type PaperExecutionGateSnapshot,
} from "./research/paper-execution-gate";
import {
  IBS_DAILY_EMERGENCY_STOP_PCT,
  IBS_DAILY_ENTRY_THRESHOLD,
  IBS_DAILY_EXIT_THRESHOLD,
  IBS_DAILY_MAX_HOLD_TRADING_DAYS,
  IBS_DAILY_MAX_OPEN_POSITIONS,
  IBS_DAILY_QUANTITY,
  IBS_DAILY_STRATEGY,
  IBS_DAILY_SYMBOLS,
  assessIbsEntryEligibility,
  attestIbsPaperActivation,
  completedDailyBars,
  computeIbs,
  determineIbsExit,
  isIbsPaperStockOrder,
} from "./strategies/ibs-daily-mean-reversion";

function parseEnvCommaList(key: string, fallback: string[]): string[] {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return [...fallback];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function parseSymbolList(
  rawValues: Array<string | undefined>,
  fallback: string[],
  assetClass: "stock" | "crypto",
): string[] {
  const raw = rawValues.find((value) => value != null && value.trim() !== "");
  const source = raw ? raw.split(",") : fallback;
  const normalized = source
    .map((sym) => sym.trim().toUpperCase())
    .map((sym) => {
      if (assetClass === "crypto") {
        const compact = sym.replace(/\s+/g, "");
        if (!compact.includes("/") && compact.endsWith("USD") && compact.length > 3) {
          return `${compact.slice(0, -3)}/USD`;
        }
        return compact;
      }
      return sym.replace(/[^A-Z.]/g, "");
    })
    .filter((sym) => sym.length > 0);

  return Array.from(new Set(normalized));
}

function parseEnvFloat(
  key: string,
  fallback: number,
  bounds?: { min?: number; max?: number },
): number {
  const raw = process.env[key];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  let v = n;
  if (bounds?.min != null) v = Math.max(bounds.min, v);
  if (bounds?.max != null) v = Math.min(bounds.max, v);
  return v;
}

function parseEnvInt(
  key: string,
  fallback: number,
  bounds?: { min?: number; max?: number },
): number {
  const raw = process.env[key];
  if (raw == null || raw === "") return fallback;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  let v = n;
  if (bounds?.min != null) v = Math.max(bounds.min, v);
  if (bounds?.max != null) v = Math.min(bounds.max, v);
  return v;
}

function parseEnvBool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

// ============================================================
// CONFIGURATION (env — see .env comments for defaults)
// ============================================================
const ALPACA_STOCK_STREAM_MAX_SYMBOLS = parseEnvInt("ALPACA_STOCK_STREAM_MAX_SYMBOLS", 30, {
  min: 1,
  max: 500,
});
const _watchlistParsed = parseSymbolList(
  [process.env.TRADE_WATCHLIST, process.env.WATCHLIST_STOCKS],
  [...DEFAULT_STOCK_WATCHLIST],
  "stock",
);
export const WATCHLIST_STOCKS = _watchlistParsed.length > 0 ? _watchlistParsed : [...DEFAULT_STOCK_WATCHLIST];

/** Alpaca stock stream: trading watchlist + chart page symbols (e.g. PLTR). */
const ALPACA_STOCK_STREAM_SYMBOLS = Array.from(
  new Set<string>([...WATCHLIST_STOCKS, ...CHART_PAGE_SYMBOLS]),
).slice(0, ALPACA_STOCK_STREAM_MAX_SYMBOLS);
const _cryptoParsed = parseSymbolList(
  [process.env.TRADE_CRYPTO_SYMBOLS, process.env.WATCHLIST_CRYPTO, process.env.CRYPTO_SYMBOLS],
  [...DEFAULT_CRYPTO_WATCHLIST],
  "crypto",
);
const CRYPTO_SYMBOLS = _cryptoParsed.length > 0 ? _cryptoParsed : [...DEFAULT_CRYPTO_WATCHLIST];
const MAX_POSITION_SIZE = parseEnvFloat("TRADE_MAX_POSITION_FRACTION", 0.05, {
  min: 0.0001,
  max: 1,
});
const STOP_LOSS_PCT = parseEnvFloat("TRADE_STOP_LOSS_PCT", 0.03, { min: 0.0001, max: 0.99 });
const TAKE_PROFIT_PCT = parseEnvFloat("TRADE_TAKE_PROFIT_PCT", 0.06, { min: 0.0001, max: 0.99 });
const MAX_OPEN_TRADES = parseEnvInt("TRADE_MAX_OPEN_TRADES", 5, { min: 1, max: 500 });
const TRADE_BUDGET_CONFIDENCE_MULTIPLIER = parseEnvFloat(
  "TRADE_BUDGET_CONFIDENCE_MULTIPLIER",
  2,
  { min: 0.01, max: 100 },
);
const TRADE_MIN_EFFECTIVE_CONFIDENCE = parseEnvFloat("TRADE_MIN_EFFECTIVE_CONFIDENCE", 0.08, {
  min: 0,
  max: 1,
});
const ML_EXPLORATION_RATE = parseEnvFloat("ML_EXPLORATION_RATE", 0.05, {
  min: 0,
  max: 0.5,
});
const ML_UNCERTAIN_EXPLORATION_RATE = parseEnvFloat("ML_UNCERTAIN_EXPLORATION_RATE", 0.15, {
  min: 0,
  max: 0.5,
});
const MOMENTUM_OVERRIDE_THRESHOLD = parseEnvFloat("MOMENTUM_OVERRIDE_THRESHOLD", 0.8, {
  min: 0,
  max: 1,
});
const SYMBOL_COOLDOWN_MINUTES = parseEnvInt("SYMBOL_COOLDOWN_MINUTES", 30, {
  min: 0,
  max: 24 * 60,
});
const TRADE_MAX_ORDER_FRACTION_OF_BUYING_POWER = parseEnvFloat(
  "TRADE_MAX_ORDER_FRACTION_OF_BUYING_POWER",
  0.5,
  { min: 0.01, max: 1 },
);
const TRADE_MIN_SIGNAL_STRENGTH = parseEnvFloat("TRADE_MIN_SIGNAL_STRENGTH", 0.35, {
  min: 0,
  max: 1,
});
const TRADE_MIN_EXPECTED_VALUE_PCT = parseEnvFloat("TRADE_MIN_EXPECTED_VALUE_PCT", 0.002, {
  min: -0.05,
  max: 0.25,
});
const TRADE_ENTRY_PROBABILITY = parseEnvFloat("TRADE_ENTRY_PROBABILITY", 0.4, {
  min: 0,
  max: 1,
});
const TRADE_MIN_DAILY_TARGET = parseEnvInt("TRADE_MIN_DAILY_TARGET", 10, {
  min: 0,
  max: 100,
});
const TRADE_DAILY_TARGET_ENTRY_PROBABILITY = parseEnvFloat(
  "TRADE_DAILY_TARGET_ENTRY_PROBABILITY",
  0.8,
  {
    min: 0,
    max: 1,
  },
);
const TRADE_DAILY_TARGET_MIN_EFFECTIVE_CONFIDENCE = parseEnvFloat(
  "TRADE_DAILY_TARGET_MIN_EFFECTIVE_CONFIDENCE",
  0.05,
  {
    min: 0,
    max: 1,
  },
);
const TRADE_DAILY_TARGET_ML_EXPLORATION_RATE = parseEnvFloat(
  "TRADE_DAILY_TARGET_ML_EXPLORATION_RATE",
  0.12,
  {
    min: 0,
    max: 0.5,
  },
);
const TRADE_DAILY_TARGET_ML_UNCERTAIN_EXPLORATION_RATE = parseEnvFloat(
  "TRADE_DAILY_TARGET_ML_UNCERTAIN_EXPLORATION_RATE",
  0.25,
  {
    min: 0,
    max: 0.5,
  },
);
const TRADE_CORRELATION_LOOKBACK = parseEnvInt("TRADE_CORRELATION_LOOKBACK", 20, {
  min: 10,
  max: 60,
});
const TRADE_CORRELATION_REDUCE_AT = parseEnvFloat("TRADE_CORRELATION_REDUCE_AT", 0.6, {
  min: 0.1,
  max: 0.99,
});
const TRADE_MAX_CORRELATION = parseEnvFloat("TRADE_MAX_CORRELATION", 0.82, {
  min: 0.2,
  max: 0.99,
});
const EARNINGS_GUARD_ENABLED =
  process.env.EARNINGS_GUARD_ENABLED !== "0" && process.env.EARNINGS_GUARD_ENABLED !== "false";
const RS_FILTER_ENABLED =
  process.env.RS_FILTER_ENABLED !== "0" && process.env.RS_FILTER_ENABLED !== "false";
const RS_LEADER_THRESHOLD_BONUS = parseEnvFloat("RS_LEADER_THRESHOLD_BONUS", 0.05, {
  min: 0,
  max: 0.5,
});
const RS_LAGGARD_THRESHOLD_PENALTY = parseEnvFloat("RS_LAGGARD_THRESHOLD_PENALTY", 0.1, {
  min: 0,
  max: 0.5,
});
const TRADE_ATR_STOP_MULTIPLIER = parseEnvFloat("TRADE_ATR_STOP_MULTIPLIER", 1.35, {
  min: 0.25,
  max: 5,
});
const TRADE_TAKE_PROFIT_RR = parseEnvFloat("TRADE_TAKE_PROFIT_RR", 2, {
  min: 0.5,
  max: 5,
});
const KELLY_FRACTION = parseEnvFloat("KELLY_FRACTION", 0.3, {
  min: 0,
  max: 1,
});
const MAX_SECTOR_EXPOSURE = parseEnvFloat("MAX_SECTOR_EXPOSURE", 0.25, {
  min: 0.05,
  max: 1,
});
const OPTIONS_MASTER_ENABLED = process.env.OPTIONS_MASTER_ENABLE === "true";
const OPTIONS_TRADING_CONFIG_ENABLED =
  process.env.OPTIONS_TRADING !== "0" && process.env.OPTIONS_TRADING !== "false";
const OPTIONS_TRADING_ENABLED = OPTIONS_MASTER_ENABLED && OPTIONS_TRADING_CONFIG_ENABLED;
const OPTIONS_EXECUTION_SUSPENDED = true;
const OPTIONS_EXECUTION_SUSPENDED_REASON =
  "Options execution suspended — no validated options-native strategy";
const PREFER_LISTED_OPTIONS =
  process.env.PREFER_LISTED_OPTIONS !== "0" && process.env.PREFER_LISTED_OPTIONS !== "false";
export const RAYNER_RSI_PULLBACK_STRATEGY = "rayner_rsi_pullback";
const DEFAULT_DISABLED_STRATEGIES = ["sentiment", "momentum", "options", "mean_reversion"];
const NEGATIVE_EV_TRADE_COUNTS: Record<string, number> = {
  sentiment: 284,
  momentum: 739,
  options: 226,
  mean_reversion: 337,
};
const DISABLED_STRATEGIES = new Set(
  parseEnvCommaList("DISABLED_STRATEGIES", DEFAULT_DISABLED_STRATEGIES)
    .map((strategy) => strategy.trim().toLowerCase())
    .filter(Boolean),
);
const disabledStrategyLastLogMs = new Map<string, number>();
const DISABLED_STRATEGY_LOG_INTERVAL_MS = 60_000;

function getDisabledStrategyTradeCount(strategy: string): number {
  return NEGATIVE_EV_TRADE_COUNTS[strategy.trim().toLowerCase()] ?? 0;
}

function getDisabledStrategyReason(strategy: string): string | null {
  const normalized = strategy.trim().toLowerCase();
  if (!DISABLED_STRATEGIES.has(normalized)) return null;
  return `Strategy ${normalized} disabled — negative EV over ${getDisabledStrategyTradeCount(normalized)} historical trades`;
}

function logDisabledStrategySkip(strategy: string): void {
  const reason = getDisabledStrategyReason(strategy);
  if (!reason) return;
  const now = Date.now();
  const last = disabledStrategyLastLogMs.get(strategy) ?? 0;
  if (now - last < DISABLED_STRATEGY_LOG_INTERVAL_MS) return;
  disabledStrategyLastLogMs.set(strategy, now);
  console.warn(reason);
}

const RAYNER_RSI_PULLBACK_DEFAULT_SYMBOLS = [
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "XLK",
  "XLF",
  "XLE",
  "XLI",
  "XLV",
  "XLY",
  "XLP",
  "SMH",
  "EWC",
];
const RAYNER_RSI_PULLBACK_ENABLED = parseEnvBool("RAYNER_RSI_PULLBACK_ENABLED", true);
const RAYNER_RSI_PULLBACK_SYMBOLS = parseSymbolList(
  [process.env.RAYNER_RSI_PULLBACK_SYMBOLS],
  RAYNER_RSI_PULLBACK_DEFAULT_SYMBOLS,
  "stock",
);
const RAYNER_RSI_PULLBACK_ENTRY_RSI = parseEnvFloat("RAYNER_RSI_PULLBACK_ENTRY_RSI", 30, {
  min: 1,
  max: 99,
});
const RAYNER_RSI_PULLBACK_EXIT_RSI = parseEnvFloat("RAYNER_RSI_PULLBACK_EXIT_RSI", 40, {
  min: 1,
  max: 99,
});
const RAYNER_RSI_PULLBACK_RSI_PERIOD = parseEnvInt("RAYNER_RSI_PULLBACK_RSI_PERIOD", 10, {
  min: 2,
  max: 50,
});
const RAYNER_RSI_PULLBACK_SMA_PERIOD = parseEnvInt("RAYNER_RSI_PULLBACK_SMA_PERIOD", 200, {
  min: 20,
  max: 400,
});
const RAYNER_RSI_PULLBACK_MAX_HOLD_DAYS = parseEnvInt("RAYNER_RSI_PULLBACK_MAX_HOLD_DAYS", 10, {
  min: 1,
  max: 60,
});
const RAYNER_RSI_PULLBACK_MAX_OPEN = parseEnvInt("RAYNER_RSI_PULLBACK_MAX_OPEN", 2, {
  min: 1,
  max: 50,
});
const RAYNER_RSI_PULLBACK_MAX_ENTRIES_PER_DAY = parseEnvInt(
  "RAYNER_RSI_PULLBACK_MAX_ENTRIES_PER_DAY",
  1,
  { min: 1, max: 50 },
);
const RAYNER_RSI_PULLBACK_ENTRY_WINDOW_MINUTES = parseEnvInt(
  "RAYNER_RSI_PULLBACK_ENTRY_WINDOW_MINUTES",
  120,
  { min: 1, max: 390 },
);
const RAYNER_RSI_PULLBACK_DAILY_CACHE_MS = parseEnvInt(
  "RAYNER_RSI_PULLBACK_DAILY_CACHE_MS",
  15 * 60_000,
  { min: 60_000, max: 24 * 60 * 60_000 },
);
const RAYNER_RSI_PULLBACK_LOOKBACK_CALENDAR_DAYS = parseEnvInt(
  "RAYNER_RSI_PULLBACK_LOOKBACK_CALENDAR_DAYS",
  430,
  { min: 260, max: 1500 },
);
const RAYNER_RSI_PULLBACK_HARD_STOP_PCT = parseEnvFloat(
  "RAYNER_RSI_PULLBACK_HARD_STOP_PCT",
  0.12,
  { min: 0.01, max: 0.8 },
);
const RAYNER_RSI_PULLBACK_ALLOW_OVERNIGHT = parseEnvBool(
  "RAYNER_RSI_PULLBACK_ALLOW_OVERNIGHT",
  true,
);
const CONTRACT_DAILY_MAX = parseEnvInt("CONTRACT_DAILY_MAX", 1, {
  min: 1,
  max: 20,
});
const UNDERLYING_COOLDOWN_MINUTES = parseEnvInt("UNDERLYING_COOLDOWN_MINUTES", 30, {
  min: 0,
  max: 24 * 60,
});
const MIN_HOLD_BEFORE_CLOSE_SECONDS = parseEnvInt("MIN_HOLD_BEFORE_CLOSE_SECONDS", 120, {
  min: 0,
  max: 600,
});
const OPTIONS_CUTOFF_HOUR = parseEnvInt("OPTIONS_CUTOFF_HOUR", 11, {
  min: 0,
  max: 23,
});
const TV_INDICATORS_ENABLED =
  process.env.TV_INDICATORS_ENABLED !== "0" && process.env.TV_INDICATORS_ENABLED !== "false";
const TV_QQE_TIMEFRAME = (process.env.TV_QQE_TIMEFRAME || "15Min").trim();
const TV_SSL_TIMEFRAME = (process.env.TV_SSL_TIMEFRAME || "1Hour").trim();
const TV_INDICATOR_BAR_LIMIT = parseEnvInt("TV_INDICATOR_BAR_LIMIT", 160, {
  min: 50,
  max: 500,
});
const TV_INDICATOR_REFRESH_MS = parseEnvInt("TV_INDICATOR_REFRESH_MS", 300_000, {
  min: 60_000,
  max: 3_600_000,
});
const TV_INDICATOR_STOCK_BATCH_SIZE = parseEnvInt("TV_INDICATOR_STOCK_BATCH_SIZE", 40, {
  min: 5,
  max: 500,
});
const ALPACA_STOCK_REST_BATCH_SIZE = parseEnvInt("ALPACA_STOCK_REST_BATCH_SIZE", 50, {
  min: 5,
  max: 500,
});
const MOMENTUM_TV_VETO_ENABLED =
  process.env.MOMENTUM_TV_VETO_ENABLED !== "0" &&
  process.env.MOMENTUM_TV_VETO_ENABLED !== "false";
const MOMENTUM_TV_VETO_THRESHOLD = parseEnvFloat("MOMENTUM_TV_VETO_THRESHOLD", 0.25, {
  min: 0,
  max: 1,
});
const MOMENTUM_MESSY_REGIME_HOURLY_CAP = parseEnvInt("MOMENTUM_MESSY_REGIME_HOURLY_CAP", 8, {
  min: 1,
  max: 60,
});
const MOMENTUM_MIN_ML_PROBABILITY = parseEnvFloat("MOMENTUM_MIN_ML_PROBABILITY", 0.68, {
  min: 0,
  max: 1,
});
const CRYPTO_MOMENTUM_MIN_ML_PROBABILITY = parseEnvFloat("CRYPTO_MOMENTUM_MIN_ML_PROBABILITY", 0.72, {
  min: 0,
  max: 1,
});
const STOCK_ENTRY_CUTOFF_HOUR = parseEnvInt("STOCK_ENTRY_CUTOFF_HOUR", 15, {
  min: 0,
  max: 23,
});
const STOCK_ENTRY_CUTOFF_MINUTE = parseEnvInt("STOCK_ENTRY_CUTOFF_MINUTE", 30, {
  min: 0,
  max: 59,
});
const RECONCILIATION_QTY_TOLERANCE = parseEnvFloat("RECONCILIATION_QTY_TOLERANCE", 0.0001, {
  min: 0,
  max: 1,
});
const CRYPTO_DUST_MAX_QTY = parseEnvFloat("CRYPTO_DUST_MAX_QTY", 0.00000001, {
  min: 0,
  max: 0.01,
});
const CRYPTO_DUST_MAX_MARKET_VALUE_USD = parseEnvFloat("CRYPTO_DUST_MAX_MARKET_VALUE_USD", 0.01, {
  min: 0,
  max: 10,
});
const CRYPTO_DUST_CLOSE_NOTIONAL_USD = parseEnvFloat("CRYPTO_DUST_CLOSE_NOTIONAL_USD", 10, {
  min: 0,
  max: 100,
});
const RECOVERY_CLOSE_GRACE_SECONDS = parseEnvInt("RECOVERY_CLOSE_GRACE_SECONDS", 600, {
  min: 0,
  max: 3600,
});
const RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL =
  process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL === "true" ||
  process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL === "1";
const SIGNAL_RETENTION_DAYS = parseEnvInt("SIGNAL_RETENTION_DAYS", 14, {
  min: 1,
  max: 3650,
});
const SIGNAL_RETENTION_ENABLED =
  process.env.SIGNAL_RETENTION_ENABLED !== "0" &&
  process.env.SIGNAL_RETENTION_ENABLED !== "false";
const MEMORY_WARNING_HEAP_MB = 400;
const MEMORY_CHECK_INTERVAL_MS = 5 * 60_000;
const BLOCK_MEAN_REVERSION_OPTIONS_UNCERTAIN =
  process.env.BLOCK_MEAN_REVERSION_OPTIONS_UNCERTAIN !== "0" &&
  process.env.BLOCK_MEAN_REVERSION_OPTIONS_UNCERTAIN !== "false";
const OPTION_MULTIPLIER = 100; // shares per contract
const MAX_OPTION_CONTRACTS = Math.min(
  10,
  Math.max(1, parseInt(process.env.OPTIONS_MAX_CONTRACTS || "5", 10)),
);

/** Flatten US equity/option bot trades before the close; optional full-account flatten via env. */
const EOD_FLATTEN_ENABLED =
  process.env.EOD_FLATTEN !== "0" && process.env.EOD_FLATTEN !== "false";
const EOD_MINUTES_BEFORE_CLOSE = Math.min(
  120,
  Math.max(1, parseInt(process.env.EOD_FLATTEN_MINUTES_BEFORE_CLOSE || "10", 10)),
);
const STARTUP_WARMUP_SECONDS = parseEnvInt("STARTUP_WARMUP_SECONDS", 90, {
  min: 0,
  max: 1800,
});
const RESTART_ENTRY_BLOCK_MINUTES = parseEnvInt("RESTART_ENTRY_BLOCK_MINUTES", 5, {
  min: 0,
  max: 240,
});
const SIGNAL_OUTCOME_REFRESH_MS = parseEnvInt("SIGNAL_OUTCOME_REFRESH_MS", 120_000, {
  min: 30_000,
  max: 3_600_000,
});
const PENDING_CLOSE_POLL_MS = 10_000;
const REGIME_REFRESH_MINUTES = parseEnvInt("REGIME_REFRESH_MINUTES", 15, {
  min: 5,
  max: 120,
});
const ENGINE_TICK_INTERVAL_MS = parseEnvInt("ENGINE_TICK_INTERVAL_MS", 30_000, {
  min: 10_000,
  max: 5 * 60_000,
});
let activeTradingEngineUserId = 1;

function currentEngineUserId(): number {
  return activeTradingEngineUserId;
}

async function loadCurrentPaperExecutionGate(): Promise<PaperExecutionGateSnapshot> {
  try {
    return await loadPaperExecutionGate(storage, currentEngineUserId());
  } catch (error) {
    return {
      allowed: false,
      reason: `Paper activation gate failed closed: ${error instanceof Error ? error.message : String(error)}`,
      mode: "research_strict",
      activeStrategies: [],
      activeActivations: [],
    };
  }
}

const circuitBreaker = new CircuitBreaker(
  getCircuitBreakerConfig(),
  async (reason) => {
    await flattenAllTrackedPositions(reason);
  },
  () => currentEngineUserId(),
);

// ============================================================
// REAL MARKET DATA (via Alpaca)
// ============================================================
export interface PriceData {
  symbol: string;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  high: number;
  low: number;
  open: number;
  prevClose: number;
  rsi: number;
  macd: number;
  macdSignal: number;
  sma20: number;
  sma50: number;
  bollingerUpper: number;
  bollingerLower: number;
  atr: number;
  bid: number;
  ask: number;
}

// Cache for price data (refresh every cycle)
let cachedStockData: Record<string, PriceData> = {};
let cachedCryptoData: Record<string, PriceData> = {};
/** Last successful REST snapshot fetch (stocks and/or crypto — same throttle bucket for simplicity). */
let lastPriceFetch = 0;
const PRICE_CACHE_TTL = 15000; // REST fallback minimum spacing when WebSocket is unhealthy / incomplete
/** When both stock + crypto streams are healthy with prices, poll REST less often (rate limits). */
const REST_BACKOFF_WHEN_WS_MS = Math.min(
  300_000,
  Math.max(30_000, parseInt(process.env.ALPACA_REST_TTL_STREAMING_MS || "60000", 10)),
);
const WS_HEALTH_MAX_AGE_MS = Math.min(
  300_000,
  Math.max(25_000, parseInt(process.env.ALPACA_WS_HEALTH_MAX_AGE_MS || "90000", 10)),
);

// Historical bar cache for indicators
let historicalBars: Record<string, number[]> = {};
let historicalRegimeBars: Record<string, RegimeBar[]> = {};
let cachedMarketRegimes: Record<string, MarketRegimeSnapshot> = {};
let cachedTradingViewIndicators: Record<string, TradingViewIndicatorSnapshot> = {};
let lastTradingViewIndicatorRefreshAt = 0;
let stockRestSnapshotCursor = 0;
let tvIndicatorStockCursor = 0;
let persistedPrimaryRegimeFallback: MarketRegimeSnapshot | null = null;
let latestMarketIntelligence: MarketIntelligenceSnapshot | null = null;
const lastRegimeDebugAtBySymbol = new Map<string, number>();

// Marks (premium per share) for open option legs — refreshed each engine tick
let cachedOptionMarks: Record<string, number> = {};
const activeTradeSubmissionLocks = new Set<string>();
const raynerDailyBarsCache = new Map<string, { bars: RaynerDailyBar[]; fetchedAtMs: number }>();
const raynerSignalLogKeys = new Set<string>();
const RAYNER_MARKET_SYMBOL = "SPY";

type RaynerDailyBar = {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

type RaynerRsiCandidate = {
  symbol: string;
  signalDate: string;
  rsi: number;
  ownClose: number;
  ownSma: number;
  spyClose: number;
  spySma: number;
  strength: number;
  reason: string;
};

function isRaynerRsiPullbackTrade(trade: Pick<Trade, "strategy">): boolean {
  return trade.strategy === RAYNER_RSI_PULLBACK_STRATEGY;
}

function isIbsDailyTrade(trade: Pick<Trade, "strategy">): boolean {
  return trade.strategy === IBS_DAILY_STRATEGY;
}

function shouldEodFlattenTrade(trade: Pick<Trade, "strategy">): boolean {
  return !(RAYNER_RSI_PULLBACK_ALLOW_OVERNIGHT && (isRaynerRsiPullbackTrade(trade) || isIbsDailyTrade(trade)));
}

async function refreshOpenOptionMarks(): Promise<void> {
  const open = await storage.getOpenTrades(currentEngineUserId());
  const occSyms = open.filter((t) => t.type === "option").map((t) => t.symbol);
  if (occSyms.length === 0) {
    cachedOptionMarks = {};
    return;
  }
  try {
    const snaps = await alpaca.getOptionContractSnapshots(occSyms, currentEngineUserId());
    const next: Record<string, number> = {};
    for (const sym of occSyms) {
      const m = alpaca.optionMidPrice(snaps[sym]);
      if (m != null && m > 0) next[sym] = m;
    }
    cachedOptionMarks = next;
  } catch (e) {
    console.error("[options] contract snapshot refresh failed:", e);
  }
}

function raynerCacheStartIso(now = new Date()): string {
  return new Date(now.getTime() - RAYNER_RSI_PULLBACK_LOOKBACK_CALENDAR_DAYS * 24 * 60 * 60 * 1000)
    .toISOString();
}

function mapRaynerCacheRows(rows: HistoricalBarCacheRow[]): RaynerDailyBar[] {
  return rows.map((row) => ({
    t: row.timestamp,
    o: Number(row.open),
    h: Number(row.high),
    l: Number(row.low),
    c: Number(row.close),
    v: Number(row.volume),
  }));
}

function mapRaynerStockBars(symbol: string, bars: alpaca.StockBar[], fetchedAt: string): InsertHistoricalBarCache[] {
  return bars.map((bar) => ({
    userId: currentEngineUserId(),
    symbol,
    assetType: "stock",
    timeframe: "1Day",
    timestamp: bar.t,
    open: bar.o,
    high: bar.h,
    low: bar.l,
    close: bar.c,
    volume: bar.v ?? 0,
    fetchedAt,
  }));
}

function normalizeRaynerBars(bars: alpaca.StockBar[]): RaynerDailyBar[] {
  return bars
    .map((bar) => ({
      t: bar.t,
      o: bar.o,
      h: bar.h,
      l: bar.l,
      c: bar.c,
      v: bar.v ?? 0,
    }))
    .sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime());
}

function latestRaynerCompletedBars(bars: RaynerDailyBar[]): RaynerDailyBar[] {
  const sorted = [...bars].sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime());
  if (!(cachedMarketClock?.is_open ?? false)) return sorted;
  const today = nyCalendarYmd();
  return sorted.filter((bar) => bar.t.slice(0, 10) < today);
}

function calculateWilderRsiSeries(prices: number[], period: number): Array<number | null> {
  const values: Array<number | null> = Array(prices.length).fill(null);
  if (prices.length < period + 1) return values;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = prices[i] - prices[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  values[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < prices.length; i += 1) {
    const diff = prices[i] - prices[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    values[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return values;
}

function latestWilderRsi(prices: number[], period: number): number | null {
  const series = calculateWilderRsiSeries(prices, period);
  return series[series.length - 1] ?? null;
}

function isRaynerEntryWindowActive(date: Date = new Date()): boolean {
  const sessionOpenMinutes = 9 * 60 + 30;
  const minutesSinceOpen = getTorontoMinutesSinceMidnight(date) - sessionOpenMinutes;
  return minutesSinceOpen >= 0 && minutesSinceOpen <= RAYNER_RSI_PULLBACK_ENTRY_WINDOW_MINUTES;
}

async function loadRaynerDailyBars(symbol: string): Promise<RaynerDailyBar[]> {
  const normalized = symbol.trim().toUpperCase();
  const cached = raynerDailyBarsCache.get(normalized);
  if (cached && Date.now() - cached.fetchedAtMs < RAYNER_RSI_PULLBACK_DAILY_CACHE_MS) {
    return cached.bars;
  }

  const endIso = new Date().toISOString();
  const startIso = raynerCacheStartIso();
  const minBars = RAYNER_RSI_PULLBACK_SMA_PERIOD + RAYNER_RSI_PULLBACK_RSI_PERIOD + 2;
  const cachedRows = await storage.getHistoricalBars(
    currentEngineUserId(),
    normalized,
    "1Day",
    startIso,
    endIso,
  );
  const latestCached = cachedRows[cachedRows.length - 1];
  const latestFetchedAtMs = latestCached ? new Date(latestCached.fetchedAt).getTime() : 0;
  if (
    cachedRows.length >= minBars &&
    Number.isFinite(latestFetchedAtMs) &&
    Date.now() - latestFetchedAtMs < RAYNER_RSI_PULLBACK_DAILY_CACHE_MS
  ) {
    const bars = mapRaynerCacheRows(cachedRows);
    raynerDailyBarsCache.set(normalized, { bars, fetchedAtMs: Date.now() });
    return bars;
  }

  try {
    const fetched = await alpaca.getStockBarsRange(
      [normalized],
      "1Day",
      startIso,
      endIso,
      currentEngineUserId(),
    );
    const stockBars = fetched.get(normalized) ?? [];
    if (stockBars.length > 0) {
      const fetchedAt = new Date().toISOString();
      await storage.upsertHistoricalBars(
        currentEngineUserId(),
        mapRaynerStockBars(normalized, stockBars, fetchedAt),
      );
      const bars = normalizeRaynerBars(stockBars);
      raynerDailyBarsCache.set(normalized, { bars, fetchedAtMs: Date.now() });
      return bars;
    }
  } catch (error) {
    console.warn(
      `[RAYNER RSI] Failed to fetch daily bars for ${normalized}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const bars = mapRaynerCacheRows(cachedRows);
  if (bars.length > 0) {
    raynerDailyBarsCache.set(normalized, { bars, fetchedAtMs: Date.now() });
  }
  return bars;
}

function buildRaynerFallbackPriceData(symbol: string, bars: RaynerDailyBar[]): PriceData | null {
  const completed = latestRaynerCompletedBars(bars);
  const latest = completed[completed.length - 1];
  const previous = completed[completed.length - 2];
  if (!latest || latest.c <= 0) return null;
  const closes = completed.map((bar) => bar.c);
  const prevClose = previous?.c ?? latest.o ?? latest.c;
  const change = latest.c - prevClose;
  const rsi =
    latestWilderRsi(closes, RAYNER_RSI_PULLBACK_RSI_PERIOD) ??
    calculateRSI(closes, RAYNER_RSI_PULLBACK_RSI_PERIOD);
  return {
    symbol,
    price: round2(latest.c),
    change: round2(change),
    changePct: prevClose > 0 ? round2((change / prevClose) * 100) : 0,
    volume: latest.v,
    high: round2(latest.h),
    low: round2(latest.l),
    open: round2(latest.o),
    prevClose: round2(prevClose),
    rsi: round2(rsi),
    macd: round2(calculateMACD(closes).macd),
    macdSignal: round2(calculateMACD(closes).signal),
    sma20: round2(calculateSMA(closes, 20)),
    sma50: round2(calculateSMA(closes, 50)),
    bollingerUpper: round2(calculateBollinger(closes, 20).upper),
    bollingerLower: round2(calculateBollinger(closes, 20).lower),
    atr: round2(calculateATR(closes)),
    bid: 0,
    ask: 0,
  };
}

async function getRaynerExecutionPriceData(symbol: string, bars: RaynerDailyBar[]): Promise<PriceData | null> {
  const cached = cachedStockData[symbol];
  if (cached?.price && cached.price > 0) return cached;

  try {
    const snapshots = await alpaca.getStockSnapshots([symbol], currentEngineUserId());
    const snap = snapshots[symbol];
    const livePrice = snap?.latestTrade?.p || snap?.dailyBar?.c || 0;
    if (livePrice > 0) {
      const fallback = buildRaynerFallbackPriceData(symbol, bars);
      const prevClose = snap?.prevDailyBar?.c || fallback?.prevClose || livePrice;
      const change = livePrice - prevClose;
      return {
        ...(fallback ?? syntheticPriceFromMark(symbol, livePrice)),
        price: round2(livePrice),
        change: round2(change),
        changePct: prevClose > 0 ? round2((change / prevClose) * 100) : 0,
        volume: snap?.dailyBar?.v || fallback?.volume || 0,
        high: snap?.dailyBar?.h || fallback?.high || livePrice,
        low: snap?.dailyBar?.l || fallback?.low || livePrice,
        open: snap?.dailyBar?.o || fallback?.open || livePrice,
        prevClose: round2(prevClose),
        bid: snap?.latestQuote?.bp || 0,
        ask: snap?.latestQuote?.ap || 0,
      };
    }
  } catch (error) {
    console.warn(
      `[RAYNER RSI] Snapshot fetch failed for ${symbol}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  return buildRaynerFallbackPriceData(symbol, bars);
}

function buildRaynerRsiCandidate(
  symbol: string,
  symbolBars: RaynerDailyBar[],
  spyBars: RaynerDailyBar[],
): RaynerRsiCandidate | null {
  const completed = latestRaynerCompletedBars(symbolBars);
  const spyCompleted = latestRaynerCompletedBars(spyBars);
  const minBars = RAYNER_RSI_PULLBACK_SMA_PERIOD + RAYNER_RSI_PULLBACK_RSI_PERIOD + 2;
  if (completed.length < minBars || spyCompleted.length < RAYNER_RSI_PULLBACK_SMA_PERIOD) return null;

  const latest = completed[completed.length - 1]!;
  const signalDate = latest.t.slice(0, 10);
  const latestMs = new Date(latest.t).getTime();
  if (!Number.isFinite(latestMs) || Date.now() - latestMs > 10 * 24 * 60 * 60_000) return null;

  const closes = completed.map((bar) => bar.c);
  const spyCloses = spyCompleted.map((bar) => bar.c);
  const ownClose = closes[closes.length - 1]!;
  const spyClose = spyCloses[spyCloses.length - 1]!;
  const ownSma = calculateSMA(closes, RAYNER_RSI_PULLBACK_SMA_PERIOD);
  const spySma = calculateSMA(spyCloses, RAYNER_RSI_PULLBACK_SMA_PERIOD);
  if (!(spyClose > spySma) || !(ownClose > ownSma)) return null;

  const rsi = latestWilderRsi(closes, RAYNER_RSI_PULLBACK_RSI_PERIOD);
  if (rsi == null || !(rsi < RAYNER_RSI_PULLBACK_ENTRY_RSI)) return null;

  const rsiDepth = clampNumber((RAYNER_RSI_PULLBACK_ENTRY_RSI - rsi) / RAYNER_RSI_PULLBACK_ENTRY_RSI, 0, 1);
  const trendBuffer = clampNumber(Math.min(ownClose / ownSma - 1, spyClose / spySma - 1) / 0.05, 0, 1);
  const strength = clampNumber(0.55 + rsiDepth * 0.2 + trendBuffer * 0.08, 0.55, 0.83);
  const reason =
    `Rayner RSI pullback: ${symbol} RSI(${RAYNER_RSI_PULLBACK_RSI_PERIOD}) ${rsi.toFixed(1)} ` +
    `< ${RAYNER_RSI_PULLBACK_ENTRY_RSI}; ${symbol} close ${ownClose.toFixed(2)} > ` +
    `SMA${RAYNER_RSI_PULLBACK_SMA_PERIOD} ${ownSma.toFixed(2)}; SPY close ${spyClose.toFixed(2)} > ` +
    `SMA${RAYNER_RSI_PULLBACK_SMA_PERIOD} ${spySma.toFixed(2)}. Exit on RSI>${RAYNER_RSI_PULLBACK_EXIT_RSI} ` +
    `or ${RAYNER_RSI_PULLBACK_MAX_HOLD_DAYS} trading days.`;

  return {
    symbol,
    signalDate,
    rsi,
    ownClose,
    ownSma,
    spyClose,
    spySma,
    strength,
    reason,
  };
}

async function persistRaynerSignalOnce(
  candidate: RaynerRsiCandidate,
  status: "candidate" | "filtered" | "execution_blocked",
  reason: string,
): Promise<void> {
  const key = `${candidate.signalDate}:${candidate.symbol}:${status}:${reason.slice(0, 80)}`;
  if (raynerSignalLogKeys.has(key)) return;
  raynerSignalLogKeys.add(key);
  if (raynerSignalLogKeys.size > 5000) {
    const oldest = raynerSignalLogKeys.values().next().value;
    if (oldest) raynerSignalLogKeys.delete(oldest);
  }

  const signal: StrategySignal = {
    symbol: candidate.symbol,
    assetType: "stock",
    referencePrice: candidate.ownClose,
    direction: "bullish",
    strength: candidate.strength,
    strategy: RAYNER_RSI_PULLBACK_STRATEGY,
    reason: candidate.reason,
  };
  await storage.createSignal({
    symbol: candidate.symbol,
    strategy: RAYNER_RSI_PULLBACK_STRATEGY,
    ...buildSignalPersistenceMetadata(signal),
    reason,
    ...buildSignalSnapshotFields(signal, status),
    timestamp: new Date().toISOString(),
  }, currentEngineUserId());
}

async function evaluateAndExecuteRaynerRsiPullbacks(params: {
  openBotCount: number;
  todayTrades: Trade[];
  entryGuardAllowed: boolean;
  paperExecutionGate: PaperExecutionGateSnapshot;
}): Promise<number> {
  if (!RAYNER_RSI_PULLBACK_ENABLED) return params.openBotCount;
  if (!(cachedMarketClock?.is_open ?? false)) return params.openBotCount;

  let openBotCount = params.openBotCount;
  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  const openRaynerTrades = openTrades.filter(isRaynerRsiPullbackTrade);
  const todayRaynerTrades = params.todayTrades.filter(isRaynerRsiPullbackTrade);
  const raynerOpenSymbols = new Set(openRaynerTrades.map((trade) => normalizeBrokerSymbol(trade.symbol)));
  const allOpenSymbols = new Set(openTrades.map((trade) => normalizeBrokerSymbol(trade.symbol)));

  if (openRaynerTrades.length >= RAYNER_RSI_PULLBACK_MAX_OPEN) return openBotCount;
  if (todayRaynerTrades.length >= RAYNER_RSI_PULLBACK_MAX_ENTRIES_PER_DAY) return openBotCount;

  const spyBars = await loadRaynerDailyBars(RAYNER_MARKET_SYMBOL);
  const symbols = Array.from(new Set([RAYNER_MARKET_SYMBOL, ...RAYNER_RSI_PULLBACK_SYMBOLS]))
    .filter((symbol) => !isSymbolExcluded(symbol));
  const candidates: Array<{ candidate: RaynerRsiCandidate; bars: RaynerDailyBar[] }> = [];

  for (const symbol of symbols) {
    const normalized = normalizeBrokerSymbol(symbol);
    if (raynerOpenSymbols.has(normalized) || allOpenSymbols.has(normalized)) continue;
    const bars = symbol === RAYNER_MARKET_SYMBOL ? spyBars : await loadRaynerDailyBars(symbol);
    const candidate = buildRaynerRsiCandidate(symbol, bars, spyBars);
    if (candidate) candidates.push({ candidate, bars });
  }

  candidates.sort((left, right) => left.candidate.rsi - right.candidate.rsi);
  for (const { candidate, bars } of candidates) {
    if (openBotCount >= MAX_OPEN_TRADES) {
      await persistRaynerSignalOnce(
        candidate,
        "execution_blocked",
        `EXECUTION BLOCKED: Max open trade cap ${MAX_OPEN_TRADES} reached. ${candidate.reason}`,
      );
      break;
    }
    if (openRaynerTrades.length >= RAYNER_RSI_PULLBACK_MAX_OPEN) break;
    if (todayRaynerTrades.length >= RAYNER_RSI_PULLBACK_MAX_ENTRIES_PER_DAY) break;
    if (!params.entryGuardAllowed) {
      await persistRaynerSignalOnce(
        candidate,
        "execution_blocked",
        `EXECUTION BLOCKED: Entry guard active. ${candidate.reason}`,
      );
      continue;
    }
    const paperStrategyDecision = assessPaperStrategyExecution(
      params.paperExecutionGate,
      RAYNER_RSI_PULLBACK_STRATEGY,
    );
    if (!paperStrategyDecision.allowed) {
      await persistRaynerSignalOnce(
        candidate,
        "execution_blocked",
        `EXECUTION BLOCKED: ${paperStrategyDecision.reason}. ${candidate.reason}`,
      );
      continue;
    }
    if (!isRaynerEntryWindowActive() || isAfterStockEntryCutoff() || isPreCloseEodWindow()) {
      await persistRaynerSignalOnce(
        candidate,
        "filtered",
        `FILTERED: Rayner daily entry window is closed. ${candidate.reason}`,
      );
      continue;
    }

    const priceData = await getRaynerExecutionPriceData(candidate.symbol, bars);
    if (!priceData || !(priceData.price > 0)) {
      await persistRaynerSignalOnce(
        candidate,
        "execution_blocked",
        `EXECUTION BLOCKED: No executable price available. ${candidate.reason}`,
      );
      continue;
    }

    const signal: StrategySignal = {
      symbol: candidate.symbol,
      assetType: "stock",
      referencePrice: priceData.price,
      direction: "bullish",
      strength: candidate.strength,
      strategy: RAYNER_RSI_PULLBACK_STRATEGY,
      reason: candidate.reason,
      paperActivationId: paperStrategyDecision.activation?.id ?? null,
    };
    const created = await executeTrade(signal, priceData, {
      minEffectiveConfidenceOverride: TRADE_MIN_EFFECTIVE_CONFIDENCE,
      minSignalStrengthOverride: 0.5,
      paperExecutionGate: params.paperExecutionGate,
    });
    if (created) {
      openBotCount += 1;
      openRaynerTrades.push(created);
      todayRaynerTrades.push(created);
    }
  }

  return openBotCount;
}

function ibsAuditPayload(params: {
  symbol: string;
  activationId: number | null;
  bar: Pick<RaynerDailyBar, "t" | "o" | "h" | "l" | "c"> | null;
  ibs: number | null;
  action: "entered" | "exited" | "skipped" | "blocked";
  reason: string;
  completedBarsSinceEntry?: number;
}): Record<string, unknown> {
  return {
    symbol: params.symbol,
    strategy: IBS_DAILY_STRATEGY,
    paperActivationId: params.activationId,
    dailyBarTimestamp: params.bar?.t ?? null,
    finalCloseTimestamp: params.bar?.t ?? null,
    ohlc: params.bar ? { open: params.bar.o, high: params.bar.h, low: params.bar.l, close: params.bar.c } : null,
    ibs: params.ibs,
    thresholds: {
      entry: IBS_DAILY_ENTRY_THRESHOLD,
      exit: IBS_DAILY_EXIT_THRESHOLD,
      emergencyStopPct: IBS_DAILY_EMERGENCY_STOP_PCT,
      maxHoldTradingDays: IBS_DAILY_MAX_HOLD_TRADING_DAYS,
    },
    action: params.action,
    reason: params.reason,
    completedBarsSinceEntry: params.completedBarsSinceEntry ?? null,
  };
}

async function persistIbsDecision(params: {
  symbol: string;
  activationId: number | null;
  bar: Pick<RaynerDailyBar, "t" | "o" | "h" | "l" | "c"> | null;
  ibs: number | null;
  action: "entered" | "exited" | "skipped" | "blocked";
  reason: string;
  completedBarsSinceEntry?: number;
}): Promise<void> {
  const signal: StrategySignal = {
    symbol: params.symbol,
    assetType: "stock",
    referencePrice: params.bar?.c ?? null,
    direction: "bullish",
    strength: 1,
    strategy: IBS_DAILY_STRATEGY,
    reason: params.reason,
    paperActivationId: params.activationId,
    auditMetadata: ibsAuditPayload(params),
  };
  await storage.createSignal({
    symbol: signal.symbol,
    strategy: signal.strategy,
    ...buildSignalPersistenceMetadata(signal),
    reason: `${params.action.toUpperCase()}: ${params.reason}`,
    ...buildSignalSnapshotFields(signal, params.action === "blocked" ? "execution_blocked" : "candidate"),
    timestamp: new Date().toISOString(),
  }, currentEngineUserId());
}

/** Specialized daily runtime evaluator for the separately validated IBS < 0.10 strategy. */
async function evaluateAndExecuteIbsDailyMeanReversion(params: {
  openBotCount: number;
  entryGuardAllowed: boolean;
  paperExecutionGate: PaperExecutionGateSnapshot;
}): Promise<number> {
  if (!(cachedMarketClock?.is_open ?? false)) return params.openBotCount;
  const activation = await storage.getPaperStrategyActivation(currentEngineUserId(), IBS_DAILY_STRATEGY);
  const attestation = attestIbsPaperActivation(activation);
  const gateDecision = assessPaperStrategyExecution(params.paperExecutionGate, IBS_DAILY_STRATEGY);
  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  const openIbsTrades = openTrades.filter(isIbsDailyTrade);
  const exitedSymbols = new Set<string>();

  // Exits always run first so an invalid/paused activation cannot strand a pre-existing paper position.
  for (const trade of openIbsTrades) {
    const symbol = normalizeBrokerSymbol(trade.symbol);
    const rawBars = await loadRaynerDailyBars(symbol);
    const bars = completedDailyBars(rawBars, true, nyCalendarYmd());
    const latest = bars[bars.length - 1] ?? null;
    const ibs = latest ? computeIbs(latest) : null;
    const completedBarsSinceEntry = bars.filter((bar) => new Date(bar.t).getTime() > new Date(trade.timestamp).getTime()).length;
    const mark = getSymbolPrice(trade.symbol)?.price ?? latest?.c ?? trade.entryPrice;
    const exit = determineIbsExit({ entryPrice: trade.entryPrice, mark, ibs, completedBarsSinceEntry });
    if (!exit) continue;
    const reason = exit === "emergency_stop"
      ? `IBS emergency stop: mark ${mark.toFixed(2)} is at least ${(IBS_DAILY_EMERGENCY_STOP_PCT * 100).toFixed(0)}% below entry.`
      : exit === "ibs_exit"
        ? `IBS exit: ${ibs?.toFixed(4)} > ${IBS_DAILY_EXIT_THRESHOLD}.`
        : `IBS time stop: ${completedBarsSinceEntry} completed trading days.`;
    await persistIbsDecision({ symbol, activationId: attestation.activationId, bar: latest, ibs, action: "exited", reason, completedBarsSinceEntry });
    await liquidateBotTrade(trade, reason, cachedAlpacaPositions, mark);
    exitedSymbols.add(symbol);
  }

  if (!gateDecision.allowed || !attestation.allowed) {
    const reason = !gateDecision.allowed ? gateDecision.reason! : attestation.reason!;
    for (const symbol of IBS_DAILY_SYMBOLS) {
      await persistIbsDecision({ symbol, activationId: attestation.activationId, bar: null, ibs: null, action: "blocked", reason });
    }
    return params.openBotCount;
  }
  if (!params.entryGuardAllowed) return params.openBotCount;

  let openBotCount = params.openBotCount;
  const occupiedSymbols = new Set(openTrades.map((trade) => normalizeBrokerSymbol(trade.symbol)));
  for (const symbol of IBS_DAILY_SYMBOLS) {
    const rawBars = await loadRaynerDailyBars(symbol);
    const bars = completedDailyBars(rawBars, true, nyCalendarYmd());
    const latest = bars[bars.length - 1] ?? null;
    const ibs = latest ? computeIbs(latest) : null;
    if (!latest) {
      await persistIbsDecision({ symbol, activationId: attestation.activationId, bar: null, ibs: null, action: "skipped", reason: "No completed daily bar is available." });
      continue;
    }
    if (openBotCount >= MAX_OPEN_TRADES) {
      await persistIbsDecision({ symbol, activationId: attestation.activationId, bar: latest, ibs, action: "skipped", reason: `Global max open trade cap ${MAX_OPEN_TRADES} is reached.` });
      continue;
    }
    const entryEligibility = assessIbsEntryEligibility({
      symbol,
      ibs,
      activationId: attestation.activationId,
      hasOpenPosition: occupiedSymbols.has(symbol),
      openIbsPositions: openIbsTrades.length,
      exitedOnCompletedBar: exitedSymbols.has(symbol),
    });
    if (!entryEligibility.allowed) {
      await persistIbsDecision({ symbol, activationId: attestation.activationId, bar: latest, ibs, action: "skipped", reason: entryEligibility.reason });
      continue;
    }
    const priceData = await getRaynerExecutionPriceData(symbol, rawBars);
    if (!priceData || !(priceData.price > 0)) {
      await persistIbsDecision({ symbol, activationId: attestation.activationId, bar: latest, ibs, action: "blocked", reason: "No executable paper price is available." });
      continue;
    }
    const signal: StrategySignal = {
      symbol,
      assetType: "stock",
      referencePrice: priceData.price,
      direction: "bullish",
      strength: 1,
      strategy: IBS_DAILY_STRATEGY,
      reason: `IBS daily entry: ${ibs!.toFixed(4)} < ${IBS_DAILY_ENTRY_THRESHOLD} on completed bar ${latest.t}.`,
      paperActivationId: attestation.activationId,
      auditMetadata: ibsAuditPayload({ symbol, activationId: attestation.activationId, bar: latest, ibs, action: "entered", reason: "Validated IBS entry condition met." }),
    };
    const created = await executeTrade(signal, priceData, {
      minEffectiveConfidenceOverride: 0,
      minSignalStrengthOverride: 0,
      paperExecutionGate: params.paperExecutionGate,
      fixedQuantity: IBS_DAILY_QUANTITY,
    });
    if (created) {
      openBotCount += 1;
      openIbsTrades.push(created);
      occupiedSymbols.add(symbol);
    }
  }
  return openBotCount;
}

function midFromTick(tick: alpacaMarketStream.StreamTick): number | undefined {
  if (tick.price != null && tick.price > 0) return tick.price;
  const { bid, ask } = tick;
  if (bid != null && ask != null && bid > 0 && ask > 0) return (bid + ask) / 2;
  return undefined;
}

function upsertRegimeBar(
  symbol: string,
  bar: { h: number; l: number; c: number; t?: string | null },
): void {
  if (!Number.isFinite(bar.h) || !Number.isFinite(bar.l) || !Number.isFinite(bar.c)) {
    return;
  }

  const next: RegimeBar = {
    high: bar.h,
    low: bar.l,
    close: bar.c,
    timestamp: bar.t ?? new Date().toISOString(),
  };

  const history = historicalRegimeBars[symbol] ?? [];
  const last = history[history.length - 1];
  const nextKey = next.timestamp?.slice(0, 10);
  const lastKey = last?.timestamp?.slice(0, 10);

  if (last && nextKey && lastKey && lastKey === nextKey) {
    history[history.length - 1] = next;
  } else {
    history.push(next);
    if (history.length > 100) history.shift();
  }

  historicalRegimeBars[symbol] = history;
}

function isInsufficientRegimeSnapshot(
  regime: MarketRegimeSnapshot | null | undefined,
): boolean {
  return !regime || regime.summary === "Insufficient data";
}

function cloneRegimeFallbackForSymbol(
  regime: MarketRegimeSnapshot,
  symbol: string,
): MarketRegimeSnapshot {
  return {
    ...regime,
    symbol,
    updatedAt: new Date().toISOString(),
  };
}

function refreshRegime(symbol: string): void {
  const bars = historicalRegimeBars[symbol];
  if (!bars || bars.length === 0) return;
  cachedMarketRegimes[symbol] = classifyMarketRegime(symbol, bars, new Date().toISOString());
}

function refreshAllRegimes(): void {
  for (const symbol of [...WATCHLIST_STOCKS, ...CRYPTO_SYMBOLS]) {
    refreshRegime(symbol);
  }
}

async function persistPrimaryMarketRegime(): Promise<void> {
  const primaryRegime = getPrimaryMarketRegime();
  if (isInsufficientRegimeSnapshot(primaryRegime)) return;
  const validPrimaryRegime = primaryRegime as MarketRegimeSnapshot;

  // Detect regime transition
  const previousRegime = persistedPrimaryRegimeFallback;
  let regimeChanged = false;
  if (previousRegime) {
    regimeChanged =
      previousRegime.regime !== validPrimaryRegime.regime ||
      previousRegime.volatility !== validPrimaryRegime.volatility ||
      previousRegime.trend !== validPrimaryRegime.trend;
  }

  persistedPrimaryRegimeFallback = validPrimaryRegime;
  try {
    await storage.upsertRegimeState(currentEngineUserId(), validPrimaryRegime);

    // Save regime transition event if regime changed
    if (regimeChanged && previousRegime) {
      void storage.saveRegimeTransitionEvent(currentEngineUserId(), {
        timestamp: new Date().toISOString(),
        fromRegime: previousRegime.regime,
        toRegime: validPrimaryRegime.regime,
        fromVolatility: previousRegime.volatility,
        toVolatility: validPrimaryRegime.volatility,
        fromTrend: previousRegime.trend,
        toTrend: validPrimaryRegime.trend,
        confidence: validPrimaryRegime.confidence ?? 0.5,
        detectionMethod: "intraday_refresh",
        impactJson: JSON.stringify({
          symbol: validPrimaryRegime.symbol,
          adx: validPrimaryRegime.adx,
          atrPct: validPrimaryRegime.atrPercent,
        }),
        rationale: `Regime transition from ${previousRegime.summary} to ${validPrimaryRegime.summary}`,
      }).catch((error) => {
        console.warn(
          `[REGIME] Failed to save regime transition event: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
      console.log(
        `[REGIME] Regime transition detected: ${previousRegime.summary} -> ${validPrimaryRegime.summary}`,
      );
    }
  } catch (error) {
    console.warn(
      `[REGIME] Failed to persist primary regime: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function loadPersistedPrimaryMarketRegimeFallback(): Promise<void> {
  try {
    const saved = await storage.getRegimeState(currentEngineUserId());
    if (!saved) return;
    persistedPrimaryRegimeFallback = saved;
    if (isInsufficientRegimeSnapshot(getPrimaryMarketRegime())) {
      cachedMarketRegimes[saved.symbol] = saved;
    }
    console.log(`[REGIME] Loaded persisted regime fallback: ${saved.symbol} -> ${saved.summary}`);
  } catch (error) {
    console.warn(
      `[REGIME] Failed to load persisted regime fallback: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function maybeLogRegimeDebug(
  symbol: string,
  regime: MarketRegimeSnapshot | null | undefined,
): void {
  if (!isInsufficientRegimeSnapshot(regime)) return;
  const now = Date.now();
  const normalizedSymbol = resolveUnderlyingSymbolKey(symbol);
  const lastLoggedAt = lastRegimeDebugAtBySymbol.get(normalizedSymbol) ?? 0;
  if (now - lastLoggedAt < 60_000) return;
  lastRegimeDebugAtBySymbol.set(normalizedSymbol, now);
  const barsAvailable =
    historicalRegimeBars[normalizedSymbol]?.length ??
    historicalRegimeBars[symbol]?.length ??
    0;
  console.warn(
    `[REGIME DEBUG] ${normalizedSymbol} regime is ${regime?.summary ?? "null"} at ${new Date(now).toISOString()} — bars available: ${barsAvailable}`,
  );
}

function toIndicatorBars(bars: alpaca.StockBar[]): IndicatorBar[] {
  return [...bars]
    .sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime())
    .map((bar) => ({
      o: bar.o,
    h: bar.h,
    l: bar.l,
    c: bar.c,
    v: bar.v,
      t: bar.t,
      }));
}

function parseIndicatorTimeframeMinutes(timeframe: string): number | null {
  const normalized = timeframe.trim();
  const match = normalized.match(/^(\d+)(Min|Hour|Day)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (unit === "min") return amount;
  if (unit === "hour") return amount * 60;
  if (unit === "day") return amount * 60 * 24;
  return null;
}

function computeIndicatorLookbackStartIso(
  timeframe: string,
  limit: number,
  assetClass: "stock" | "crypto",
  now: Date = new Date(),
): string {
  const minutes = parseIndicatorTimeframeMinutes(timeframe);
  let calendarDays = assetClass === "crypto" ? 14 : 45;

  if (minutes != null) {
    if (assetClass === "crypto") {
      calendarDays = Math.max(3, Math.ceil((minutes * limit) / (60 * 24)) + 3);
    } else if (minutes >= 60 * 24) {
      const tradingDays = Math.max(3, limit);
      calendarDays = Math.ceil((tradingDays * 7) / 5) + 5;
    } else {
      const barsPerTradingDay = Math.max(1, Math.floor(390 / minutes));
      const tradingDays = Math.max(3, Math.ceil(limit / barsPerTradingDay));
      calendarDays = Math.ceil((tradingDays * 7) / 5) + 5;
    }
  }

  return new Date(now.getTime() - calendarDays * 24 * 60 * 60 * 1000).toISOString();
}

function trimBarsToLimit(
  barsBySymbol: Map<string, alpaca.StockBar[]>,
  symbols: string[],
  limit: number,
): Record<string, alpaca.StockBar[]> {
  return Object.fromEntries(
    symbols.map((symbol) => {
      const bars = barsBySymbol.get(symbol) ?? [];
      return [symbol, bars.length > limit ? bars.slice(-limit) : bars];
    }),
  );
}

function getTradingViewIndicatorSnapshot(symbol: string): TradingViewIndicatorSnapshot | null {
  return cachedTradingViewIndicators[symbol] ?? null;
}

function buildTradingViewRuntimeNote(
  snapshot: TradingViewIndicatorSnapshot | null | undefined,
): string | null {
  if (!snapshot || (!snapshot.qqe.available && !snapshot.ssl.available)) return null;
  const confluence =
    snapshot.confluenceBias === "neutral"
      ? "TV neutral"
      : `TV ${snapshot.confluenceBias} ${Math.round(Math.abs(snapshot.confluenceScore) * 100)}%`;
  return `${confluence} [${snapshot.summary}]`;
}

function doesTradingViewConfluenceOpposeSignal(
  signal: Pick<StrategySignal, "direction" | "strategy">,
  snapshot: TradingViewIndicatorSnapshot | null | undefined,
  threshold = MOMENTUM_TV_VETO_THRESHOLD,
): boolean {
  if (!snapshot || signal.strategy !== "momentum" || signal.direction === "neutral") return false;
  if (threshold <= 0) return false;
  if (signal.direction === "bullish") {
    return snapshot.confluenceScore <= -threshold;
  }
  if (signal.direction === "bearish") {
    return snapshot.confluenceScore >= threshold;
  }
  return false;
}

function isMessyMomentumRegime(
  marketRegime: MarketRegimeSnapshot | null | undefined,
): boolean {
  const guardLabel = resolveRegimeGuardLabel(marketRegime);
  return (
    guardLabel === "insufficient_data" ||
    guardLabel === "uncertain" ||
    (marketRegime?.regime === "ranging" && marketRegime.volatility === "high")
  );
}

function appendRegimeContext(
  reason: string,
  marketRegime: MarketRegimeSnapshot | null | undefined,
): string {
  if (!marketRegime) return reason;
  return `${reason} [Regime: ${marketRegime.summary}]`;
}

function applyStreamTickToStock(sym: string, tick: alpacaMarketStream.StreamTick): void {
  const mid = midFromTick(tick);
  if (mid == null || mid <= 0) return;

  if (!historicalBars[sym]) historicalBars[sym] = [];
  const histArr = historicalBars[sym];
  const last = histArr[histArr.length - 1];
  if (last == null || Math.abs(mid - last) > 1e-9) {
    histArr.push(mid);
    if (histArr.length > 100) histArr.shift();
  }

  const hist = historicalBars[sym];
  const prev = cachedStockData[sym];
  const prevClose = prev?.prevClose ?? mid;
  const change = mid - prevClose;
  const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;
  const bid = tick.bid != null && tick.bid > 0 ? tick.bid : (prev?.bid ?? 0);
  const ask = tick.ask != null && tick.ask > 0 ? tick.ask : (prev?.ask ?? 0);

  cachedStockData[sym] = {
    symbol: sym,
    price: round2(mid),
    change: round2(change),
    changePct: round2(changePct),
    volume: prev?.volume ?? 0,
    high: Math.max(prev?.high ?? mid, mid),
    low: prev?.low != null ? Math.min(prev.low, mid) : mid,
    open: prev?.open ?? mid,
    prevClose: round2(prevClose),
    rsi: round2(calculateRSI(hist)),
    macd: round2(calculateMACD(hist).macd),
    macdSignal: round2(calculateMACD(hist).signal),
    sma20: round2(calculateSMA(hist, 20)),
    sma50: round2(calculateSMA(hist, 50)),
    bollingerUpper: round2(calculateBollinger(hist, 20).upper),
    bollingerLower: round2(calculateBollinger(hist, 20).lower),
    atr: round2(calculateATR(hist)),
    bid: round2(bid),
    ask: round2(ask),
  };
}

function applyStreamTickToCrypto(sym: string, tick: alpacaMarketStream.StreamTick): void {
  const mid = midFromTick(tick);
  if (mid == null || mid <= 0) return;

  if (!historicalBars[sym]) historicalBars[sym] = [];
  const histArr = historicalBars[sym];
  const last = histArr[histArr.length - 1];
  if (last == null || Math.abs(mid - last) > 1e-9) {
    histArr.push(mid);
    if (histArr.length > 100) histArr.shift();
  }

  const hist = historicalBars[sym];
  const prev = cachedCryptoData[sym];
  const prevClose = prev?.prevClose ?? mid;
  const change = mid - prevClose;
  const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;
  const bid = tick.bid != null && tick.bid > 0 ? tick.bid : (prev?.bid ?? 0);
  const ask = tick.ask != null && tick.ask > 0 ? tick.ask : (prev?.ask ?? 0);

  cachedCryptoData[sym] = {
    symbol: sym,
    price: round2(mid),
    change: round2(change),
    changePct: round2(changePct),
    volume: prev?.volume ?? 0,
    high: Math.max(prev?.high ?? mid, mid),
    low: prev?.low != null ? Math.min(prev.low, mid) : mid,
    open: prev?.open ?? mid,
    prevClose: round2(prevClose),
    rsi: round2(calculateRSI(hist)),
    macd: round2(calculateMACD(hist).macd),
    macdSignal: round2(calculateMACD(hist).signal),
    sma20: round2(calculateSMA(hist, 20)),
    sma50: round2(calculateSMA(hist, 50)),
    bollingerUpper: round2(calculateBollinger(hist, 20).upper),
    bollingerLower: round2(calculateBollinger(hist, 20).lower),
    atr: round2(calculateATR(hist)),
    bid: round2(bid),
    ask: round2(ask),
  };
}

function mergeAlpacaWebSocketTicks(): void {
  for (const [sym, tick] of Object.entries(alpacaMarketStream.getStockTicks())) {
    applyStreamTickToStock(sym, tick);
  }
  for (const [sym, tick] of Object.entries(alpacaMarketStream.getCryptoTicks())) {
    applyStreamTickToCrypto(sym, tick);
  }
}

function syntheticPriceFromMark(symbol: string, mark: number): PriceData {
  return {
    symbol,
    price: mark,
    change: 0,
    changePct: 0,
    volume: 0,
    high: mark,
    low: mark,
    open: mark,
    prevClose: mark,
    rsi: 50,
    macd: 0,
    macdSignal: 0,
    sma20: mark,
    sma50: mark,
    bollingerUpper: mark,
    bollingerLower: mark,
    atr: 0,
    bid: mark,
    ask: mark,
  };
}

async function fetchAndCachePrices(): Promise<void> {
  mergeAlpacaWebSocketTicks();

  const stockWsOk = alpacaMarketStream.isStockStreamHealthy(WS_HEALTH_MAX_AGE_MS);
  const cryptoWsOk = alpacaMarketStream.isCryptoStreamHealthy(WS_HEALTH_MAX_AGE_MS);
  const stocksHavePrices = WATCHLIST_STOCKS.every((s) => (cachedStockData[s]?.price ?? 0) > 0);
  const cryptosHavePrices = CRYPTO_SYMBOLS.every((s) => (cachedCryptoData[s]?.price ?? 0) > 0);

  const needStockRest = !stockWsOk || !stocksHavePrices;
  const needCryptoRest = !cryptoWsOk || !cryptosHavePrices;
  const now = Date.now();
  let refreshStockRest = needStockRest;
  let refreshCryptoRest = needCryptoRest;

  if (!needStockRest && !needCryptoRest) {
    if (now - lastPriceFetch < REST_BACKOFF_WHEN_WS_MS) return;
    // Symbols beyond the Alpaca websocket cap still need periodic snapshots;
    // otherwise expanded watchlists can appear live while tail symbols go stale.
    refreshStockRest = WATCHLIST_STOCKS.length > ALPACA_STOCK_STREAM_SYMBOLS.length;
    refreshCryptoRest = false;
    if (!refreshStockRest) {
      lastPriceFetch = now;
      return;
    }
  } else if (now - lastPriceFetch < PRICE_CACHE_TTL) {
    return;
  }

  lastPriceFetch = now;

  try {
    if (refreshStockRest) {
      const missingStockSymbols = WATCHLIST_STOCKS.filter((s) => (cachedStockData[s]?.price ?? 0) <= 0);
      const batchSource = missingStockSymbols.length > 0 ? missingStockSymbols : WATCHLIST_STOCKS;
      const stockBatch = rotatingSlice(batchSource, stockRestSnapshotCursor, ALPACA_STOCK_REST_BATCH_SIZE);
      stockRestSnapshotCursor = stockBatch.nextCursor;
      const stockSnaps = await alpaca.getStockSnapshots(stockBatch.batch, currentEngineUserId());
      for (const [sym, snap] of Object.entries(stockSnaps)) {
        const price = snap.latestTrade?.p || snap.dailyBar?.c || 0;
        const prevClose = snap.prevDailyBar?.c || snap.dailyBar?.o || price;
        const change = price - prevClose;
        const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

        if (!historicalBars[sym]) historicalBars[sym] = [];
        historicalBars[sym].push(price);
        if (historicalBars[sym].length > 100) historicalBars[sym].shift();

        const hist = historicalBars[sym];
        if (snap.dailyBar) {
          upsertRegimeBar(sym, {
            h: snap.dailyBar.h,
            l: snap.dailyBar.l,
            c: snap.dailyBar.c,
            t: snap.dailyBar.t,
          });
        }
        cachedStockData[sym] = {
          symbol: sym,
          price: round2(price),
          change: round2(change),
          changePct: round2(changePct),
          volume: snap.dailyBar?.v || 0,
          high: snap.dailyBar?.h || price,
          low: snap.dailyBar?.l || price,
          open: snap.dailyBar?.o || price,
          prevClose: round2(prevClose),
          rsi: round2(calculateRSI(hist)),
          macd: round2(calculateMACD(hist).macd),
          macdSignal: round2(calculateMACD(hist).signal),
          sma20: round2(calculateSMA(hist, 20)),
          sma50: round2(calculateSMA(hist, 50)),
          bollingerUpper: round2(calculateBollinger(hist, 20).upper),
          bollingerLower: round2(calculateBollinger(hist, 20).lower),
          atr: round2(calculateATR(hist)),
          bid: snap.latestQuote?.bp || 0,
          ask: snap.latestQuote?.ap || 0,
        };
      }
    }

    if (refreshCryptoRest) {
      const cryptoSnaps = await alpaca.getCryptoSnapshots(CRYPTO_SYMBOLS, currentEngineUserId());
      for (const [sym, snap] of Object.entries(cryptoSnaps)) {
        const price = snap.latestTrade?.p || snap.dailyBar?.c || 0;
        const prevClose = snap.dailyBar?.o || price;
        const change = price - prevClose;
        const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

        if (!historicalBars[sym]) historicalBars[sym] = [];
        historicalBars[sym].push(price);
        if (historicalBars[sym].length > 100) historicalBars[sym].shift();

        const hist = historicalBars[sym];
        if (snap.dailyBar) {
          upsertRegimeBar(sym, {
            h: snap.dailyBar.h,
            l: snap.dailyBar.l,
            c: snap.dailyBar.c,
            t: snap.dailyBar.t,
          });
        }
        cachedCryptoData[sym] = {
          symbol: sym,
          price: round2(price),
          change: round2(change),
          changePct: round2(changePct),
          volume: snap.dailyBar?.v || 0,
          high: snap.dailyBar?.h || price,
          low: snap.dailyBar?.l || price,
          open: snap.dailyBar?.o || price,
          prevClose: round2(prevClose),
          rsi: round2(calculateRSI(hist)),
          macd: round2(calculateMACD(hist).macd),
          macdSignal: round2(calculateMACD(hist).signal),
          sma20: round2(calculateSMA(hist, 20)),
          sma50: round2(calculateSMA(hist, 50)),
          bollingerUpper: round2(calculateBollinger(hist, 20).upper),
          bollingerLower: round2(calculateBollinger(hist, 20).lower),
          atr: round2(calculateATR(hist)),
          bid: snap.latestQuote?.bp || 0,
          ask: snap.latestQuote?.ap || 0,
        };
      }
    }

    refreshAllRegimes();
  } catch (err) {
    console.error("Error fetching prices:", err);
  }
}

// Also seed historical bars at startup
async function seedHistoricalBars(): Promise<void> {
  try {
    // Alpaca's multi-symbol 1Day bars endpoint without an explicit range can return only
    // the latest daily bar per symbol, which leaves the regime classifier permanently stuck
    // in "Insufficient data". Seed daily regime history with an explicit time range instead.
    const regimeSeedCalendarDays = Math.max(60, parseEnvInt("REGIME_LOOKBACK_DAYS", 20, {
      min: 10,
      max: 50,
    }) * 4);
    const endIso = new Date().toISOString();
    const startIso = new Date(Date.now() - regimeSeedCalendarDays * 24 * 60 * 60 * 1000).toISOString();

    const bars = await alpaca.getStockBarsRange(
      WATCHLIST_STOCKS,
      "1Day",
      startIso,
      endIso,
      currentEngineUserId(),
    );
    for (const [sym, barList] of Array.from(bars.entries())) {
      historicalBars[sym] = barList.map((b) => b.c);
      historicalRegimeBars[sym] = barList.map((b) => ({
        high: b.h,
        low: b.l,
        close: b.c,
        timestamp: b.t,
      }));
    }

    const cryptoBars = await alpaca.getCryptoBarsRange(
      CRYPTO_SYMBOLS,
      "1Day",
      startIso,
      endIso,
      currentEngineUserId(),
    );
    for (const [sym, barList] of Array.from(cryptoBars.entries())) {
      historicalBars[sym] = barList.map((b) => b.c);
      historicalRegimeBars[sym] = barList.map((b) => ({
        high: b.h,
        low: b.l,
        close: b.c,
        timestamp: b.t,
      }));
    }
    refreshAllRegimes();

    const stockCounts = WATCHLIST_STOCKS.map((sym) => historicalRegimeBars[sym]?.length ?? 0);
    const cryptoCounts = CRYPTO_SYMBOLS.map((sym) => historicalRegimeBars[sym]?.length ?? 0);
    const stockMin = stockCounts.length > 0 ? Math.min(...stockCounts) : 0;
    const stockMax = stockCounts.length > 0 ? Math.max(...stockCounts) : 0;
    const cryptoMin = cryptoCounts.length > 0 ? Math.min(...cryptoCounts) : 0;
    const cryptoMax = cryptoCounts.length > 0 ? Math.max(...cryptoCounts) : 0;
    const primaryRegime = getPrimaryMarketRegime();
    console.log(
      `[REGIME] Seeded daily bars for ${WATCHLIST_STOCKS.length} stocks and ${CRYPTO_SYMBOLS.length} crypto symbols ` +
        `(stocks min/max=${stockMin}/${stockMax}, crypto min/max=${cryptoMin}/${cryptoMax}).`,
    );
    if (primaryRegime) {
      console.log(
        `[REGIME] Primary regime after seed: ${primaryRegime.symbol} -> ${primaryRegime.summary} ` +
          `(ADX ${primaryRegime.adx}, ATR% ${(primaryRegime.atrPercent * 100).toFixed(2)}%, confidence ${(primaryRegime.confidence * 100).toFixed(0)}%)`,
      );
    }
    await persistPrimaryMarketRegime();
    console.log("Historical bars seeded for indicators");
  } catch (err) {
    console.error("Error seeding historical bars:", err);
  }
}

async function refreshTradingViewIndicatorSnapshots(force = false): Promise<void> {
  if (!TV_INDICATORS_ENABLED) return;
  const now = Date.now();
  if (!force && now - lastTradingViewIndicatorRefreshAt < TV_INDICATOR_REFRESH_MS) {
    return;
  }

  const stockTimeframes = new Set([TV_QQE_TIMEFRAME, TV_SSL_TIMEFRAME]);
  const cryptoTimeframes = new Set([TV_QQE_TIMEFRAME, TV_SSL_TIMEFRAME]);
  const stockBarsByTimeframe = new Map<string, Record<string, alpaca.StockBar[]>>();
  const cryptoBarsByTimeframe = new Map<string, Record<string, alpaca.StockBar[]>>();

  try {
    const endIso = new Date(now).toISOString();
    const stockBatch = rotatingSlice(WATCHLIST_STOCKS, tvIndicatorStockCursor, TV_INDICATOR_STOCK_BATCH_SIZE);
    tvIndicatorStockCursor = stockBatch.nextCursor;
    const stockSymbolsForRefresh = stockBatch.batch;

    for (const timeframe of Array.from(stockTimeframes)) {
      const startIso = computeIndicatorLookbackStartIso(
        timeframe,
        TV_INDICATOR_BAR_LIMIT,
        "stock",
        new Date(now),
      );
      stockBarsByTimeframe.set(
        timeframe,
        trimBarsToLimit(
          await alpaca.getStockBarsRange(
            stockSymbolsForRefresh,
            timeframe,
            startIso,
            endIso,
            currentEngineUserId(),
          ),
          stockSymbolsForRefresh,
          TV_INDICATOR_BAR_LIMIT,
        ),
      );
    }
    for (const timeframe of Array.from(cryptoTimeframes)) {
      const startIso = computeIndicatorLookbackStartIso(
        timeframe,
        TV_INDICATOR_BAR_LIMIT,
        "crypto",
        new Date(now),
      );
      cryptoBarsByTimeframe.set(
        timeframe,
        trimBarsToLimit(
          await alpaca.getCryptoBarsRange(
            CRYPTO_SYMBOLS,
            timeframe,
            startIso,
            endIso,
            currentEngineUserId(),
          ),
          CRYPTO_SYMBOLS,
          TV_INDICATOR_BAR_LIMIT,
        ),
      );
    }

    const nextSnapshots: Record<string, TradingViewIndicatorSnapshot> = { ...cachedTradingViewIndicators };
    for (const symbol of [...stockSymbolsForRefresh, ...CRYPTO_SYMBOLS]) {
      const barsByTimeframe = symbol.includes("/") ? cryptoBarsByTimeframe : stockBarsByTimeframe;
      const qqeBars = toIndicatorBars(barsByTimeframe.get(TV_QQE_TIMEFRAME)?.[symbol] ?? []);
      const sslBars = toIndicatorBars(barsByTimeframe.get(TV_SSL_TIMEFRAME)?.[symbol] ?? []);
      nextSnapshots[symbol] = computeTradingViewIndicatorSnapshot({
        qqeBars,
        sslBars,
        qqeTimeframe: TV_QQE_TIMEFRAME,
        sslTimeframe: TV_SSL_TIMEFRAME,
      });
    }

    cachedTradingViewIndicators = nextSnapshots;
    lastTradingViewIndicatorRefreshAt = now;
    if (force) {
      const availableCount = Object.values(nextSnapshots).filter(
        (snapshot) => snapshot.qqe.available || snapshot.ssl.available,
      ).length;
      console.log(
        `[TV INDICATORS] Seeded/updated ${availableCount}/${WATCHLIST_STOCKS.length + CRYPTO_SYMBOLS.length} symbol snapshots ` +
          `using batched range bars (${stockSymbolsForRefresh.length} stocks + ${CRYPTO_SYMBOLS.length} crypto, ${TV_QQE_TIMEFRAME}/${TV_SSL_TIMEFRAME}, limit=${TV_INDICATOR_BAR_LIMIT}).`,
      );
    }
  } catch (error) {
    console.warn(
      `[TV INDICATORS] Refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function refreshIntradayRegimeBars(): Promise<void> {
  try {
    const endIso = new Date().toISOString();
    const startIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const [stockBars, cryptoBars] = await Promise.all([
      alpaca.getStockBarsRange(WATCHLIST_STOCKS, "1Day", startIso, endIso, currentEngineUserId()),
      alpaca.getCryptoBarsRange(CRYPTO_SYMBOLS, "1Day", startIso, endIso, currentEngineUserId()),
    ]);

    let stockUpdated = 0;
    for (const [sym, barList] of Array.from(stockBars.entries())) {
      for (const bar of barList) {
        upsertRegimeBar(sym, {
          h: bar.h,
          l: bar.l,
          c: bar.c,
          t: bar.t,
        });
      }
      if (barList.length > 0) {
        stockUpdated += 1;
      }
    }

    let cryptoUpdated = 0;
    for (const [sym, barList] of Array.from(cryptoBars.entries())) {
      for (const bar of barList) {
        upsertRegimeBar(sym, {
          h: bar.h,
          l: bar.l,
          c: bar.c,
          t: bar.t,
        });
      }
      if (barList.length > 0) {
        cryptoUpdated += 1;
      }
    }

    refreshAllRegimes();
    await persistPrimaryMarketRegime();
    const primaryRegime = getPrimaryMarketRegime();
    console.log(
      `[REGIME] Intraday refresh complete. Stocks=${stockUpdated}, crypto=${cryptoUpdated}` +
        (primaryRegime ? `, ${primaryRegime.symbol} -> ${primaryRegime.summary}` : ""),
    );
  } catch (error) {
    console.warn(
      `[REGIME] Intraday refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function floorToDecimals(value: number, decimals: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const factor = 10 ** decimals;
  return Math.floor(value * factor) / factor;
}

function normalizeBrokerSymbol(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function resolveUnderlyingSymbolKey(symbol: string): string {
  const trimmed = symbol.trim().toUpperCase();
  const optionMatch = trimmed.match(/^([A-Z]+)\d{6}[CP]\d{8}$/);
  if (optionMatch) return optionMatch[1];
  const prefixedLetters = trimmed.match(/^([A-Z]+)\d/);
  if (prefixedLetters) return prefixedLetters[1];
  return normalizeBrokerSymbol(trimmed);
}

function getTorontoHour(date: Date = new Date()): number {
  const hour = parseInt(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: DISPLAY_TIMEZONE,
      hour: "2-digit",
      hour12: false,
    }).format(date),
    10,
  );
  return Number.isFinite(hour) ? hour : 0;
}

function getTorontoMinutesSinceMidnight(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return 0;
  return hour * 60 + minute;
}

function isAfterStockEntryCutoff(date: Date = new Date()): boolean {
  return getTorontoMinutesSinceMidnight(date) >= STOCK_ENTRY_CUTOFF_HOUR * 60 + STOCK_ENTRY_CUTOFF_MINUTE;
}

function rotatingSlice<T>(items: T[], cursor: number, batchSize: number): { batch: T[]; nextCursor: number } {
  if (items.length === 0) return { batch: [], nextCursor: 0 };
  const size = Math.min(Math.max(1, batchSize), items.length);
  const start = ((cursor % items.length) + items.length) % items.length;
  const batch: T[] = [];
  for (let i = 0; i < size; i += 1) {
    batch.push(items[(start + i) % items.length]);
  }
  return { batch, nextCursor: (start + size) % items.length };
}

function countTradesForStrategyInTorontoHour(
  trades: Trade[],
  strategy: string,
  hour: number,
): number {
  return trades.filter((trade) => {
    if (trade.strategy !== strategy) return false;
    const openedAt = new Date(trade.timestamp);
    return getTorontoHour(openedAt) === hour;
  }).length;
}

function buildTradeSubmissionLockKey(symbol: string): string {
  return `${currentEngineUserId()}:${torontoTodayYmd()}:${normalizeBrokerSymbol(symbol)}`;
}

function findRecentSymbolCooldownTrade(
  closedTrades: Trade[],
  symbol: string,
  nowIso: string,
  cooldownMinutes: number,
): Trade | null {
  if (cooldownMinutes <= 0) return null;
  const nowMs = new Date(nowIso).getTime();
  if (!Number.isFinite(nowMs)) return null;
  const targetKey = resolveUnderlyingSymbolKey(symbol);
  let mostRecent: Trade | null = null;

  for (const trade of closedTrades) {
    if (resolveUnderlyingSymbolKey(trade.symbol) !== targetKey) continue;
    const closedMs = new Date(trade.closedAt ?? trade.timestamp).getTime();
    if (!Number.isFinite(closedMs) || closedMs > nowMs) continue;
    const minutesAgo = (nowMs - closedMs) / 60_000;
    if (minutesAgo > cooldownMinutes) continue;
    if (!mostRecent || closedMs > new Date(mostRecent.closedAt ?? mostRecent.timestamp).getTime()) {
      mostRecent = trade;
    }
  }

  return mostRecent;
}

function findMatchingPosition(
  symbol: string,
  alpacaPositions: alpaca.AlpacaPosition[],
): alpaca.AlpacaPosition | undefined {
  return alpacaPositions.find((p) => {
    if (p.symbol === symbol) return true;
    return normalizeBrokerSymbol(p.symbol) === normalizeBrokerSymbol(symbol);
  });
}

function resolveTradeTypeFromBrokerPosition(position: alpaca.AlpacaPosition): "option" | "crypto" | "stock" {
  if (isOptionAsset(position.symbol, position.asset_class)) return "option";
  if (position.asset_class === "crypto") return "crypto";
  return "stock";
}

function isTrackedTradeCrypto(
  trade: Pick<Trade, "symbol" | "type">,
  brokerAssetClass?: string | null,
): boolean {
  return trade.type === "crypto" || brokerAssetClass === "crypto" || trade.symbol.includes("/");
}

function isCryptoDustPosition(position: alpaca.AlpacaPosition | null | undefined): boolean {
  if (!position || position.asset_class !== "crypto") return false;
  const qty = Math.abs(parseFloat(position.qty));
  if (!(qty > 0)) return true;

  const dustNotionalThreshold = Math.max(
    CRYPTO_DUST_MAX_MARKET_VALUE_USD,
    CRYPTO_DUST_CLOSE_NOTIONAL_USD,
  );

  const marketValue = Math.abs(parseFloat(position.market_value));
  if (Number.isFinite(marketValue) && marketValue > 0) {
    return marketValue <= dustNotionalThreshold;
  }

  const costBasis = Math.abs(parseFloat(position.cost_basis));
  if (Number.isFinite(costBasis) && costBasis > 0) {
    return costBasis <= dustNotionalThreshold;
  }

  const currentPrice = Math.abs(parseFloat(position.current_price));
  const estimatedMarketValue =
    Number.isFinite(currentPrice) && currentPrice > 0 ? qty * currentPrice : 0;

  return qty <= CRYPTO_DUST_MAX_QTY || estimatedMarketValue <= dustNotionalThreshold;
}

function resolveRegimeGuardLabel(
  marketRegime: MarketRegimeSnapshot | null | undefined,
): "trending" | "ranging" | "uncertain" | "insufficient_data" {
  if (!marketRegime) return "insufficient_data";
  if (marketRegime.summary === "Insufficient data") return "insufficient_data";
  return marketRegime.regime;
}

function wouldRouteSignalToListedOptions(signal: StrategySignal): boolean {
  return (
    OPTIONS_TRADING_ENABLED &&
    signal.strategy !== RAYNER_RSI_PULLBACK_STRATEGY &&
    signal.strategy !== IBS_DAILY_STRATEGY &&
    !signal.symbol.includes("/") &&
    WATCHLIST_STOCKS.includes(signal.symbol) &&
    (signal.strategy === "options" || PREFER_LISTED_OPTIONS)
  );
}

function wouldRouteSignalToListedOptionsWithoutMasterLock(signal: StrategySignal): boolean {
  return (
    OPTIONS_TRADING_CONFIG_ENABLED &&
    signal.strategy !== RAYNER_RSI_PULLBACK_STRATEGY &&
    signal.strategy !== IBS_DAILY_STRATEGY &&
    !signal.symbol.includes("/") &&
    WATCHLIST_STOCKS.includes(signal.symbol) &&
    (signal.strategy === "options" || PREFER_LISTED_OPTIONS)
  );
}

function shouldApplyOptionsMasterLock(signal: StrategySignal): boolean {
  return !OPTIONS_MASTER_ENABLED && signal.strategy === "options";
}

async function importRecoveredBrokerPosition(
  position: alpaca.AlpacaPosition,
  priorTrade: Trade | undefined,
): Promise<Trade | null> {
  const quantity = Math.abs(parseFloat(position.qty));
  const entryPrice = parseFloat(position.avg_entry_price);
  if (!(quantity > 0) || !(entryPrice > 0)) {
    console.warn(`[SYNC] Skipping broker position import for ${position.symbol} due to invalid qty/entry`);
    return null;
  }

  const nowIso = new Date().toISOString();
  const tradeSymbol = resolveCanonicalTradeSymbolFromBrokerPosition(position);
  const imported = await storage.createTrade({
    symbol: tradeSymbol,
    side: position.side === "short" ? "sell" : "buy",
    type: resolveTradeTypeFromBrokerPosition(position),
    strategy: priorTrade?.strategy ?? "existing",
    quantity,
    entryPrice,
    exitPrice: null,
    pnl: null,
    status: "open",
    signal: priorTrade
      ? `Recovered broker position from reconciliation. Prior bot history found for ${position.symbol}. ${priorTrade.signal}`
      : `Recovered broker position from reconciliation. No matching open trade row existed locally.`,
    confidence: priorTrade?.confidence ?? 0,
    mlProbability: priorTrade?.mlProbability ?? null,
    mlConfidence: priorTrade?.mlConfidence ?? null,
    mlDecision: priorTrade?.mlDecision ?? null,
    mlThreshold: priorTrade?.mlThreshold ?? null,
    mlModel: priorTrade?.mlModel ?? null,
    mlFeaturesJson: priorTrade?.mlFeaturesJson ?? null,
    explorationTrade: false,
    timestamp: nowIso,
    closedAt: null,
  }, currentEngineUserId());
  console.warn(
    `[SYNC] Imported broker position ${position.symbol} into bot tracking as trade ${imported.id}` +
      (priorTrade ? ` using prior strategy ${priorTrade.strategy}` : " with generic recovered metadata"),
  );
  return imported;
}

// ============================================================
// TECHNICAL INDICATORS
// ============================================================

export function calculateRSI(prices: number[], period = 14): number {
  if (prices.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = prices.length - period; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return 100 - (100 / (1 + avgGain / avgLoss));
}

export function calculateSMA(prices: number[], period: number): number {
  if (prices.length < period) return prices[prices.length - 1] || 0;
  const slice = prices.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

export function calculateMACD(prices: number[]): { macd: number; signal: number } {
  const ema12 = calculateEMA(prices, 12);
  const ema26 = calculateEMA(prices, 26);
  const macd = ema12 - ema26;
  return { macd, signal: macd * 0.8 };
}

function calculateEMA(prices: number[], period: number): number {
  if (prices.length < period) return prices[prices.length - 1] || 0;
  const k = 2 / (period + 1);
  let ema = prices[0];
  for (let i = 1; i < prices.length; i++) {
    ema = prices[i] * k + ema * (1 - k);
  }
  return ema;
}

export function calculateBollinger(prices: number[], period: number): { upper: number; lower: number } {
  const sma = calculateSMA(prices, period);
  const slice = prices.slice(-Math.min(period, prices.length));
  const variance = slice.reduce((sum, p) => sum + Math.pow(p - sma, 2), 0) / slice.length;
  const std = Math.sqrt(variance);
  return { upper: sma + 2 * std, lower: sma - 2 * std };
}

export function calculateATR(prices: number[], period = 14): number {
  if (prices.length < 2) return 0;
  let sum = 0;
  const start = Math.max(1, prices.length - period);
  for (let i = start; i < prices.length; i++) {
    sum += Math.abs(prices[i] - prices[i - 1]);
  }
  return sum / Math.min(period, prices.length - 1);
}

// ============================================================
// STRATEGY ENGINES
// ============================================================

export interface StrategySignal {
  symbol: string;
  baseSymbol?: string;
  assetType?: "stock" | "crypto";
  referencePrice?: number | null;
  direction: "bullish" | "bearish" | "neutral";
  strength: number;
  strategy: string;
  reason: string;
  relativeStrengthTier?: "leader" | "neutral" | "laggard";
  relativeStrengthDelta?: number | null;
  mlPrediction?: MlPrediction | null;
  mlFeatures?: MlFeatureVector | null;
  shadowEvaluationId?: number | null;
  explorationTrade?: boolean;
  regimeOverride?: boolean;
  paperActivationId?: number | null;
  auditMetadata?: Record<string, unknown> | null;
  kronosCheck?: KronosSignalCheck | null;
}

interface ShadowDecisionSnapshot {
  liveModel: string;
  livePrediction: MlPrediction;
  heuristicPrediction: MlPrediction;
  logisticPrediction: MlPrediction | null;
  opportunityPrediction: SignalOpportunityShadowPrediction | null;
  liveDecision: "trade" | "skip";
  heuristicDecision: "trade" | "skip";
  logisticDecision: "trade" | "skip" | "unknown";
  agreedOnDecision: boolean;
  kronos?: KronosSnapshot | null;
  bypassReason?: string;
}

function buildMlTelemetryFields(prediction?: MlPrediction | null) {
  return {
    mlProbability: prediction?.probability ?? null,
    mlConfidence: prediction?.confidence ?? null,
    mlDecision: prediction?.decision ?? null,
    mlThreshold: prediction?.threshold ?? null,
    mlModel: prediction?.model ?? null,
  };
}

function toTradeDecision(prediction: MlPrediction | null | undefined): "trade" | "skip" | "unknown" {
  if (!prediction) return "unknown";
  return prediction.decision === "allow" ? "trade" : "skip";
}

function chooseLiveMlPrediction(
  activeModel: string,
  heuristicPrediction: MlPrediction,
  logisticPrediction: MlPrediction | null,
  marketRegime: MarketRegimeSnapshot | null,
): ShadowDecisionSnapshot {
  const bypassLogisticForUncertainRegime =
    activeModel === "logistic-v1" && marketRegime?.regime === "uncertain";
  const livePrediction =
    activeModel.startsWith("logistic-") &&
    logisticPrediction != null &&
    !bypassLogisticForUncertainRegime
      ? logisticPrediction
      : heuristicPrediction;
  const heuristicDecision = toTradeDecision(heuristicPrediction);
  const logisticDecision = toTradeDecision(logisticPrediction);
  const liveDecision = toTradeDecision(livePrediction);
  return {
    liveModel: livePrediction.model,
    livePrediction,
    heuristicPrediction,
    logisticPrediction,
    opportunityPrediction: null,
    liveDecision: liveDecision === "unknown" ? "skip" : liveDecision,
    heuristicDecision: heuristicDecision === "unknown" ? "skip" : heuristicDecision,
    logisticDecision,
    agreedOnDecision:
      logisticDecision !== "unknown" && heuristicDecision !== "unknown"
        ? heuristicDecision === logisticDecision
        : false,
    bypassReason: bypassLogisticForUncertainRegime
      ? "Uncertain regime fallback to heuristic-v1"
      : undefined,
  };
}

function resolveConfiguredLogisticModelVersion(runtimeConfig: MlRuntimeConfigRow): string | null {
  if (runtimeConfig.liveModel.startsWith("logistic-")) return runtimeConfig.liveModel;
  if (runtimeConfig.shadowModel?.startsWith("logistic-")) return runtimeConfig.shadowModel;
  return null;
}

function serializeMlFeatures(features?: MlFeatureVector | null): string | null {
  if (!features) return null;
  try {
    return JSON.stringify(features);
  } catch {
    return null;
  }
}

function serializeShadowSnapshot(snapshot?: ShadowDecisionSnapshot | null): string | null {
  if (!snapshot) return null;
  try {
    return JSON.stringify({
      liveModel: snapshot.liveModel,
      liveProbability: snapshot.livePrediction.probability,
      liveDecision: snapshot.liveDecision,
      heuristicProbability: snapshot.heuristicPrediction.probability,
      heuristicDecision: snapshot.heuristicDecision,
      logisticProbability: snapshot.logisticPrediction?.probability ?? null,
      logisticDecision:
        snapshot.logisticDecision === "unknown" ? null : snapshot.logisticDecision,
      agreedOnDecision: snapshot.agreedOnDecision,
      opportunityModel: snapshot.opportunityPrediction?.model ?? null,
      opportunityProbability: snapshot.opportunityPrediction?.probability ?? null,
      opportunityConfidence: snapshot.opportunityPrediction?.confidence ?? null,
      opportunityDecision: snapshot.opportunityPrediction?.decision ?? null,
      opportunityThreshold: snapshot.opportunityPrediction?.threshold ?? null,
      opportunitySummary: snapshot.opportunityPrediction?.summary ?? null,
      kronos: snapshot.kronos ?? null,
      bypassReason: snapshot.bypassReason,
    });
  } catch {
    return null;
  }
}

function buildSignalSnapshotFields(
  signal: Pick<StrategySignal, "direction" | "strength" | "mlPrediction">,
  status: "candidate" | "filtered" | "executed" | "execution_blocked",
) {
  const isFiltered = status === "filtered";
  return {
    direction: isFiltered ? ("neutral" as const) : signal.direction,
    strength: isFiltered ? 0 : signal.strength,
    rawDirection: signal.direction,
    rawStrength: signal.strength,
    status,
    ...buildMlTelemetryFields(signal.mlPrediction),
  };
}

function buildSignalPersistenceMetadata(
  signal: Pick<StrategySignal, "symbol" | "baseSymbol" | "assetType" | "referencePrice" | "mlFeatures" | "auditMetadata">,
  shadowSnapshot?: ShadowDecisionSnapshot | null,
) {
  const kronos = shadowSnapshot?.kronos ?? null;
  const featureSnapshot = signal.auditMetadata
    ? { mlFeatures: signal.mlFeatures ?? null, strategyAudit: signal.auditMetadata, kronos }
    : signal.mlFeatures
      ? { ...signal.mlFeatures, kronos }
      : kronos
        ? { kronos }
        : null;
  return {
    baseSymbol: signal.baseSymbol ?? signal.symbol,
    assetType: signal.assetType ?? (signal.symbol.includes("/") ? "crypto" as const : "stock" as const),
    referencePrice: signal.referencePrice ?? null,
    featureSnapshotJson: featureSnapshot ? JSON.stringify(featureSnapshot) : null,
    shadowSnapshotJson: serializeShadowSnapshot(shadowSnapshot),
  };
}

type DailyTradeTargetState = {
  date: string;
  actualTrades: number;
  targetTrades: number;
  entryProbability: number;
  minEffectiveConfidence: number;
  explorationRate: number;
  uncertainExplorationRate: number;
};

let lastDailyTradeTargetLogKey: string | null = null;

function buildDailyTradeTargetState(todayTradeCount: number): DailyTradeTargetState | null {
  if (TRADE_MIN_DAILY_TARGET <= 0 || todayTradeCount >= TRADE_MIN_DAILY_TARGET) return null;
  return {
    date: torontoTodayYmd(),
    actualTrades: todayTradeCount,
    targetTrades: TRADE_MIN_DAILY_TARGET,
    entryProbability: Math.max(TRADE_ENTRY_PROBABILITY, TRADE_DAILY_TARGET_ENTRY_PROBABILITY),
    minEffectiveConfidence: Math.min(
      TRADE_MIN_EFFECTIVE_CONFIDENCE,
      TRADE_DAILY_TARGET_MIN_EFFECTIVE_CONFIDENCE,
    ),
    explorationRate: Math.max(ML_EXPLORATION_RATE, TRADE_DAILY_TARGET_ML_EXPLORATION_RATE),
    uncertainExplorationRate: Math.max(
      ML_UNCERTAIN_EXPLORATION_RATE,
      TRADE_DAILY_TARGET_ML_UNCERTAIN_EXPLORATION_RATE,
    ),
  };
}

function maybeLogDailyTradeTargetState(state: DailyTradeTargetState | null): void {
  if (!state) {
    lastDailyTradeTargetLogKey = null;
    return;
  }
  const key = `${state.date}:${state.actualTrades}`;
  if (key === lastDailyTradeTargetLogKey) return;
  lastDailyTradeTargetLogKey = key;
  console.log(
    `[TRADE TARGET] Active ${state.actualTrades}/${state.targetTrades} trades for ${state.date}; ` +
      `entry probability=${state.entryProbability.toFixed(2)}, ` +
      `effective gate=${(state.minEffectiveConfidence * 100).toFixed(1)}%, ` +
      `exploration=${(state.explorationRate * 100).toFixed(0)}%/` +
      `${(state.uncertainExplorationRate * 100).toFixed(0)}%`,
  );
}

function assessImmediateExecutionFeasibility(params: {
  signal: StrategySignal;
  marketRegime: MarketRegimeSnapshot | null;
  strategyWeights: Record<string, number>;
  recentClosedTrades?: Trade[];
  nowIso?: string;
  minEffectiveConfidenceOverride?: number;
  relativeStrength?: RelativeStrengthRanking | null;
}): { allowed: boolean; reason?: string; effectiveConfidence: number } {
  const strategyWeight = getRegimeAdjustedWeight(
    params.strategyWeights[params.signal.strategy] || 0.25,
    params.signal.strategy,
    params.marketRegime,
  );
  const effectiveConfidence = params.signal.strength * strategyWeight;
  const baseMinEffectiveConfidence =
    params.minEffectiveConfidenceOverride ?? TRADE_MIN_EFFECTIVE_CONFIDENCE;
  const relativeStrengthTier = params.relativeStrength?.tier ?? "neutral";
  const minEffectiveConfidence =
    relativeStrengthTier === "laggard"
      ? baseMinEffectiveConfidence + RS_LAGGARD_THRESHOLD_PENALTY
      : relativeStrengthTier === "leader"
        ? Math.max(0, baseMinEffectiveConfidence - RS_LEADER_THRESHOLD_BONUS)
        : baseMinEffectiveConfidence;
  const cooldownTrade = findRecentSymbolCooldownTrade(
    params.recentClosedTrades ?? [],
    params.signal.symbol,
    params.nowIso ?? new Date().toISOString(),
    SYMBOL_COOLDOWN_MINUTES,
  );
  if (cooldownTrade) {
    const nowMs = new Date(params.nowIso ?? new Date().toISOString()).getTime();
    const minutesAgo = round2(
      (nowMs - new Date(cooldownTrade.closedAt ?? cooldownTrade.timestamp).getTime()) / 60_000,
    );
    return {
      allowed: false,
      reason: `Symbol cooldown active for ${resolveUnderlyingSymbolKey(params.signal.symbol)} (${minutesAgo}m since last close; ${SYMBOL_COOLDOWN_MINUTES}m required)`,
      effectiveConfidence,
    };
  }
  if (effectiveConfidence < minEffectiveConfidence) {
    const rsNote =
      relativeStrengthTier === "neutral"
        ? ""
        : ` [RS ${relativeStrengthTier} ${params.relativeStrength?.vsSpyDelta != null ? `${params.relativeStrength.vsSpyDelta >= 0 ? "+" : ""}${params.relativeStrength.vsSpyDelta.toFixed(2)}% vs SPY` : ""}]`;
    return {
      allowed: false,
      reason: `Effective confidence ${(effectiveConfidence * 100).toFixed(1)}% below ${(minEffectiveConfidence * 100).toFixed(1)}% gate${rsNote}`,
      effectiveConfidence,
    };
  }
  if (params.signal.symbol.includes("/") && params.signal.direction === "bearish") {
    return {
      allowed: false,
      reason: "Bearish crypto not executable on Alpaca paper",
      effectiveConfidence,
    };
  }
  return { allowed: true, effectiveConfidence };
}

export function momentumStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  if (data.rsi < 30) { score += 0.3; reasons.push(`RSI oversold (${data.rsi})`); }
  else if (data.rsi > 70) { score -= 0.3; reasons.push(`RSI overbought (${data.rsi})`); }

  if (data.macd > data.macdSignal) { score += 0.25; reasons.push("MACD bullish crossover"); }
  else { score -= 0.25; reasons.push("MACD bearish"); }

  if (data.sma20 > data.sma50) { score += 0.2; reasons.push("20-SMA > 50-SMA (uptrend)"); }
  else { score -= 0.2; reasons.push("20-SMA < 50-SMA (downtrend)"); }

  if (data.changePct > 0.5) { score += 0.15; reasons.push(`Strong momentum +${data.changePct}%`); }
  else if (data.changePct < -0.5) { score -= 0.15; reasons.push(`Weak momentum ${data.changePct}%`); }

  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return {
    symbol: data.symbol,
    baseSymbol: data.symbol,
    assetType: data.symbol.includes("/") ? "crypto" : "stock",
    referencePrice: data.price,
    direction,
    strength: Math.min(1, Math.abs(score)),
    strategy: "momentum",
    reason: reasons.join("; "),
  };
}

export function meanReversionStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  const bbRange = data.bollingerUpper - data.bollingerLower;
  if (bbRange > 0) {
    const bbPosition = (data.price - data.bollingerLower) / bbRange;
    if (bbPosition < 0.1) { score += 0.4; reasons.push(`Near lower Bollinger (${(bbPosition * 100).toFixed(0)}%)`); }
    else if (bbPosition > 0.9) { score -= 0.4; reasons.push(`Near upper Bollinger (${(bbPosition * 100).toFixed(0)}%)`); }
  }

  const distFromSMA = data.sma20 > 0 ? (data.price - data.sma20) / data.sma20 : 0;
  if (distFromSMA < -0.02) { score += 0.3; reasons.push(`Below SMA20 by ${(distFromSMA * 100).toFixed(1)}%`); }
  else if (distFromSMA > 0.02) { score -= 0.3; reasons.push(`Above SMA20 by ${(distFromSMA * 100).toFixed(1)}%`); }

  if (data.rsi < 25) { score += 0.3; reasons.push(`Extreme RSI oversold (${data.rsi})`); }
  else if (data.rsi > 75) { score -= 0.3; reasons.push(`Extreme RSI overbought (${data.rsi})`); }

  const direction = score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral";
  return {
    symbol: data.symbol,
    baseSymbol: data.symbol,
    assetType: data.symbol.includes("/") ? "crypto" : "stock",
    referencePrice: data.price,
    direction,
    strength: Math.min(1, Math.abs(score)),
    strategy: "mean_reversion",
    reason: reasons.join("; "),
  };
}

export function meanReversionLongStrategy(data: PriceData): StrategySignal {
  const signal = meanReversionStrategy(data);
  if (signal.direction !== "bullish") {
    return {
      ...signal,
      direction: "neutral",
      strength: 0,
      strategy: "mean_reversion_long",
      reason: signal.reason
        ? `${signal.reason}; long-only variant blocks bearish/short mean reversion`
        : "Long-only variant blocks bearish/short mean reversion",
    };
  }
  return {
    ...signal,
    strategy: "mean_reversion_long",
    reason: signal.reason
      ? `${signal.reason}; long-only mean reversion`
      : "Long-only mean reversion",
  };
}

export function sentimentStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  if (data.volume > 50000000) {
    if (data.changePct > 0) { score += 0.3; reasons.push("High volume bullish move"); }
    else { score -= 0.3; reasons.push("High volume selloff"); }
  }

  if (data.changePct > 1.5) { score += 0.35; reasons.push(`Strong positive sentiment +${data.changePct}%`); }
  else if (data.changePct < -1.5) { score -= 0.35; reasons.push(`Negative sentiment ${data.changePct}%`); }

  if (data.price > data.sma20 && data.changePct > 0) { score += 0.2; reasons.push("Bullish trend confirmed"); }
  else if (data.price < data.sma20 && data.changePct < 0) { score -= 0.2; reasons.push("Bearish trend confirmed"); }

  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return {
    symbol: data.symbol,
    baseSymbol: data.symbol,
    assetType: data.symbol.includes("/") ? "crypto" : "stock",
    referencePrice: data.price,
    direction,
    strength: Math.min(1, Math.abs(score)),
    strategy: "sentiment",
    reason: reasons.join("; "),
  };
}

export function optionsStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  const ivProxy = data.price > 0 ? data.atr / data.price : 0;
  if (ivProxy > 0.02) {
    reasons.push(`High IV proxy (ATR/Price: ${(ivProxy * 100).toFixed(2)}%)`);
    if (data.rsi > 60) { score -= 0.3; reasons.push("Sell call premium (high IV + overbought)"); }
    else if (data.rsi < 40) { score += 0.3; reasons.push("Sell put premium (high IV + oversold)"); }
  } else {
    reasons.push(`Low IV proxy (ATR/Price: ${(ivProxy * 100).toFixed(2)}%)`);
    if (data.macd > data.macdSignal) { score += 0.35; reasons.push("Buy calls (low IV + bullish MACD)"); }
    else { score -= 0.35; reasons.push("Buy puts (low IV + bearish MACD)"); }
  }

  const bbWidth = data.price > 0 ? (data.bollingerUpper - data.bollingerLower) / data.price : 0;
  if (bbWidth < 0.03) {
    score += Math.sign(data.changePct) * 0.2;
    reasons.push("Bollinger squeeze (breakout imminent)");
  }

  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return {
    symbol: data.symbol,
    baseSymbol: data.symbol,
    assetType: "stock",
    referencePrice: data.price,
    direction,
    strength: Math.min(1, Math.abs(score)),
    strategy: "options",
    reason: reasons.join("; "),
  };
}

export function buildPriceDataFromHistoricalBars(
  symbol: string,
  dailyBars: alpaca.StockBar[],
  intradayBars: alpaca.StockBar[] = [],
): PriceData | null {
  const combinedBars = [...dailyBars, ...intradayBars].sort(
    (left, right) => new Date(left.t).getTime() - new Date(right.t).getTime(),
  );
  if (combinedBars.length === 0) return null;

  const latestBar = intradayBars[intradayBars.length - 1] ?? dailyBars[dailyBars.length - 1];
  if (!latestBar) return null;

  const previousCloseBar =
    dailyBars.filter((bar) => new Date(bar.t).getTime() < new Date(latestBar.t).getTime()).at(-1) ??
    latestBar;
  const currentSessionBars = intradayBars.length > 0 ? intradayBars : [latestBar];
  const priceHistory = combinedBars.map((bar) => bar.c);
  const macd = calculateMACD(priceHistory);
  const bollinger = calculateBollinger(priceHistory, 20);

  return {
    symbol,
    price: round2(latestBar.c),
    change: round2(latestBar.c - previousCloseBar.c),
    changePct: previousCloseBar.c > 0 ? round2(((latestBar.c - previousCloseBar.c) / previousCloseBar.c) * 100) : 0,
    volume: currentSessionBars.reduce((sum, bar) => sum + (bar.v || 0), 0),
    high: Math.max(...currentSessionBars.map((bar) => bar.h)),
    low: Math.min(...currentSessionBars.map((bar) => bar.l)),
    open: currentSessionBars[0]?.o ?? latestBar.o,
    prevClose: round2(previousCloseBar.c),
    rsi: round2(calculateRSI(priceHistory)),
    macd: round2(macd.macd),
    macdSignal: round2(macd.signal),
    sma20: round2(calculateSMA(priceHistory, 20)),
    sma50: round2(calculateSMA(priceHistory, 50)),
    bollingerUpper: round2(bollinger.upper),
    bollingerLower: round2(bollinger.lower),
    atr: round2(calculateATR(priceHistory)),
    bid: round2(latestBar.c),
    ask: round2(latestBar.c),
  };
}

export function buildStrategySignalForPriceData(
  strategy: string,
  data: PriceData,
): StrategySignal | null {
  switch (strategy) {
    case "momentum":
      return momentumStrategy(data);
    case "mean_reversion":
      return meanReversionStrategy(data);
    case "mean_reversion_long":
      return meanReversionLongStrategy(data);
    case "sentiment":
      return sentimentStrategy(data);
    case "options":
      return optionsStrategy(data);
    default:
      return null;
  }
}

// ============================================================
// REWARD ENGINE (Self-Improving Agent)
// ============================================================

async function calculateReward(trade: Trade): Promise<number> {
  const pnl = trade.pnl || 0;
  const notional =
    trade.type === "option"
      ? trade.entryPrice * OPTION_MULTIPLIER * trade.quantity
      : trade.entryPrice * trade.quantity;
  const pnlPct = notional > 0 ? pnl / notional : 0;

  let reward = 0;
  if (pnl > 0) {
    reward += 1 + Math.min(2, pnlPct * 10);
  } else {
    reward -= 1 + Math.min(2, Math.abs(pnlPct) * 10);
  }

  if (pnl < 0 && Math.abs(pnlPct) < STOP_LOSS_PCT) reward += 0.5;
  if (pnl > 0 && pnlPct >= TAKE_PROFIT_PCT) reward += 1;
  if (trade.confidence > 0.7 && pnl > 0) reward += 0.5;
  if (trade.confidence > 0.7 && pnl < 0) reward -= 1;

  return reward;
}

async function updateStrategyWeights(strategy: string, reward: number) {
  const agentState = await storage.getAgentReward(currentEngineUserId());
  if (!agentState) return;

  const weights = JSON.parse(agentState.strategyWeights);
  const learningRate = 0.05;

  weights[strategy] = Math.max(0.05, Math.min(0.6, weights[strategy] + learningRate * reward));

  const totalWeight = Object.values(weights).reduce((a: number, b: any) => a + Number(b), 0);
  for (const key of Object.keys(weights)) {
    weights[key] = weights[key] / totalWeight;
  }

  await storage.updateAgentReward({
    strategyWeights: JSON.stringify(weights),
    totalReward: agentState.totalReward + reward,
  }, currentEngineUserId());
}

// ============================================================
// TRADE EXECUTION (Real Alpaca Orders)
// ============================================================

async function executeTrade(
  signal: StrategySignal,
  priceData: PriceData,
  params: {
    minEffectiveConfidenceOverride?: number;
    minSignalStrengthOverride?: number;
    paperExecutionGate?: PaperExecutionGateSnapshot;
    fixedQuantity?: number;
  } = {},
) {
  const minSignalStrength = params.minSignalStrengthOverride ?? TRADE_MIN_SIGNAL_STRENGTH;
  if (signal.direction === "neutral" || signal.strength < minSignalStrength) return null;

  const marketRegime = getSymbolMarketRegime(signal.symbol);
  maybeLogRegimeDebug(signal.symbol, marketRegime);
  const mlTelemetry = buildMlTelemetryFields(signal.mlPrediction);
  const isCryptoSignal = signal.symbol.includes("/");
  const disabledStrategyReason = getDisabledStrategyReason(signal.strategy);
  if (disabledStrategyReason) {
    logDisabledStrategySkip(signal.strategy);
    await storage.createSignal({
      symbol: signal.symbol,
      strategy: signal.strategy,
      ...buildSignalPersistenceMetadata(signal),
      reason: appendRegimeContext(
        `EXECUTION BLOCKED: ${disabledStrategyReason}. ${signal.reason}`,
        marketRegime,
      ),
      ...buildSignalSnapshotFields(signal, "execution_blocked"),
      timestamp: new Date().toISOString(),
    }, currentEngineUserId());
    return null;
  }
  if (signal.strategy === "options") {
    console.warn(`[TRADE] ${OPTIONS_EXECUTION_SUSPENDED_REASON}`);
    await storage.createSignal({
      symbol: signal.symbol,
      strategy: signal.strategy,
      ...buildSignalPersistenceMetadata(signal),
      reason: appendRegimeContext(
        `EXECUTION BLOCKED: ${OPTIONS_EXECUTION_SUSPENDED_REASON}. ${signal.reason}`,
        marketRegime,
      ),
      ...buildSignalSnapshotFields(signal, "execution_blocked"),
      timestamp: new Date().toISOString(),
    }, currentEngineUserId());
    return null;
  }
  const entryGuard = await getEntryGuardStatus();
  if (!entryGuard.allowed) {
    await storage.incrementCircuitBreakerBlockedTrades(torontoTodayYmd(), currentEngineUserId());
    await storage.createSignal({
      symbol: signal.symbol,
      strategy: signal.strategy,
      ...buildSignalPersistenceMetadata(signal),
      reason: appendRegimeContext(
        `FILTERED: Entry guard active [${entryGuard.reason}]`,
        marketRegime,
      ),
      ...buildSignalSnapshotFields(signal, "filtered"),
      timestamp: new Date().toISOString(),
    }, currentEngineUserId());
    maybeLogEntryGuard(entryGuard);
    return null;
  }

  const paperExecutionGate = params.paperExecutionGate ?? await loadCurrentPaperExecutionGate();
  const paperStrategyDecision = assessPaperStrategyExecution(paperExecutionGate, signal.strategy);
  if (!paperStrategyDecision.allowed) {
    await storage.createSignal({
      symbol: signal.symbol,
      strategy: signal.strategy,
      ...buildSignalPersistenceMetadata(signal),
      reason: appendRegimeContext(
        `EXECUTION BLOCKED: ${paperStrategyDecision.reason}. ${signal.reason}`,
        marketRegime,
      ),
      ...buildSignalSnapshotFields(signal, "execution_blocked"),
      timestamp: new Date().toISOString(),
    }, currentEngineUserId());
    return null;
  }
  const activePaperActivationId = paperStrategyDecision.activation?.id ?? signal.paperActivationId ?? null;
  if (signal.strategy === IBS_DAILY_STRATEGY) {
    const ibsActivation = await storage.getPaperStrategyActivation(currentEngineUserId(), IBS_DAILY_STRATEGY);
    const ibsAttestation = attestIbsPaperActivation(ibsActivation);
    if (!ibsAttestation.allowed || ibsAttestation.activationId == null || ibsAttestation.activationId !== activePaperActivationId) {
      await storage.createSignal({
        symbol: signal.symbol,
        strategy: signal.strategy,
        ...buildSignalPersistenceMetadata(signal),
        reason: `EXECUTION BLOCKED: ${ibsAttestation.reason ?? "IBS activation ID is missing or mismatched."}. ${signal.reason}`,
        ...buildSignalSnapshotFields(signal, "execution_blocked"),
        timestamp: new Date().toISOString(),
      }, currentEngineUserId());
      return null;
    }
  }

  if (isCryptoSignal) {
    const cryptoGuardReason = getCryptoBalanceGuardReason();
    if (cryptoGuardReason) {
      await storage.createSignal({
        symbol: signal.symbol,
        strategy: signal.strategy,
        ...buildSignalPersistenceMetadata(signal),
        reason: appendRegimeContext(
          `EXECUTION BLOCKED: ${cryptoGuardReason}. ${signal.reason}`,
          marketRegime,
        ),
        ...buildSignalSnapshotFields(signal, "execution_blocked"),
        timestamp: new Date().toISOString(),
      }, currentEngineUserId());
      return null;
    }
  }

  const recentClosedTrades = await storage.getClosedTrades(currentEngineUserId());
  const cooldownTrade = findRecentSymbolCooldownTrade(
    recentClosedTrades,
    signal.symbol,
    new Date().toISOString(),
    SYMBOL_COOLDOWN_MINUTES,
  );
  if (cooldownTrade) {
    await storage.createSignal({
      symbol: signal.symbol,
      strategy: signal.strategy,
      ...buildSignalPersistenceMetadata(signal),
      reason: appendRegimeContext(
        `EXECUTION BLOCKED: Symbol cooldown active for ${resolveUnderlyingSymbolKey(signal.symbol)} after recent close. ${signal.reason}`,
        marketRegime,
      ),
      ...buildSignalSnapshotFields(signal, "execution_blocked"),
      timestamp: new Date().toISOString(),
    }, currentEngineUserId());
    return null;
  }

  // ============================================================
  // SENTIMENT FILTER PHASE 1
  // Validate technical signal against real news sentiment
  // ============================================================
  let sentimentScore = 0;
  let sentimentConfidence = 0;

  if (isNewsApiConfigured() && !signal.symbol.includes("/")) {
    const sentiment = await getSymbolSentiment(signal.symbol, currentEngineUserId());
    sentimentScore = sentiment.score;
    sentimentConfidence = sentiment.confidence;

    // Only filter if we have confident sentiment data
    if (sentimentConfidence > 0.3) {
      const tradeSide = signal.direction === "bullish" ? "buy" : "sell";
      const aligned = isSentimentAligned(sentimentScore, tradeSide, 0.3);

      if (!aligned) {
        console.log(
          `[SENTIMENT FILTER] Skipping ${signal.symbol} ${tradeSide}: sentiment=${sentimentScore.toFixed(2)} conflicts with ${signal.direction} signal`
        );
        await storage.createSignal({
          symbol: signal.symbol,
          strategy: signal.strategy,
          ...buildSignalPersistenceMetadata(signal),
          reason: `FILTERED: ${signal.reason} [Sentiment mismatch: ${sentimentScore.toFixed(2)}]${marketRegime ? ` [Regime: ${marketRegime.summary}]` : ""}`,
          ...buildSignalSnapshotFields(signal, "filtered"),
          timestamp: new Date().toISOString(),
        }, currentEngineUserId());
        return null;
      }
    }
  }

  if (EARNINGS_GUARD_ENABLED && !signal.symbol.includes("/")) {
    const externalKeys = await storage.getExternalApiKeys();
    const finnhubKey = externalKeys?.finnhubApiKey?.trim() || process.env.FINNHUB_API_KEY?.trim() || "";
    if (finnhubKey) {
      const earningsRisk = await isEarningsRisk(signal.symbol, finnhubKey);
      if (earningsRisk.blocked) {
        console.log(`[EARNINGS GUARD] ${signal.symbol} blocked - earnings ${earningsRisk.earningsDate}`);
        await storage.createSignal({
          symbol: signal.symbol,
          strategy: signal.strategy,
          ...buildSignalPersistenceMetadata(signal),
          reason: appendRegimeContext(
            `FILTERED: ${signal.reason} [Earnings risk: ${earningsRisk.earningsDate ?? earningsRisk.reason ?? "upcoming earnings"}]`,
            marketRegime,
          ),
          ...buildSignalSnapshotFields(signal, "filtered"),
          timestamp: new Date().toISOString(),
        }, currentEngineUserId());
        return null;
      }
    }
  }

  const agentState = await storage.getAgentReward(currentEngineUserId());
  if (!agentState) return null;

  const weights = JSON.parse(agentState.strategyWeights);
  const strategyWeight = getRegimeAdjustedWeight(
    weights[signal.strategy] || 0.25,
    signal.strategy,
    marketRegime,
  );
  const effectiveConfidence = signal.strength * strategyWeight;
  const minEffectiveConfidence =
    params.minEffectiveConfidenceOverride ?? TRADE_MIN_EFFECTIVE_CONFIDENCE;
  if (effectiveConfidence < minEffectiveConfidence) {
    await storage.createSignal({
      symbol: signal.symbol,
      strategy: signal.strategy,
      ...buildSignalPersistenceMetadata(signal),
      reason: appendRegimeContext(
        `EXECUTION BLOCKED: Effective confidence ${(effectiveConfidence * 100).toFixed(1)}% below ${(minEffectiveConfidence * 100).toFixed(1)}% execution gate. ${signal.reason}`,
        marketRegime,
      ),
      ...buildSignalSnapshotFields(signal, "execution_blocked"),
      timestamp: new Date().toISOString(),
    }, currentEngineUserId());
    return null;
  }

  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  const duplicateOpenTrade = openTrades.find(
    (trade) => normalizeBrokerSymbol(trade.symbol) === normalizeBrokerSymbol(signal.symbol),
  );
  if (duplicateOpenTrade) {
      await storage.createSignal({
        symbol: signal.symbol,
        strategy: signal.strategy,
        ...buildSignalPersistenceMetadata(signal),
        reason: appendRegimeContext(
          `FILTERED: ${signal.reason} [Duplicate exposure: ${duplicateOpenTrade.symbol} already open]`,
          marketRegime,
      ),
      ...buildSignalSnapshotFields(signal, "filtered"),
      timestamp: new Date().toISOString(),
    }, currentEngineUserId());
    return null;
  }

  try {
    const account = await alpaca.getAccount(currentEngineUserId());
    const buyingPower = parseFloat(account.buying_power);
    const portfolioValue = parseFloat(account.portfolio_value);
    const regimeSizeMultiplier = getRegimePositionSizeMultiplier(marketRegime);
    const openRiskSymbols = openTrades
      .map((trade) => trade.symbol)
      .filter((sym) => sym !== signal.symbol && historicalBars[sym]?.length > TRADE_CORRELATION_LOOKBACK);
    const correlationRisk = assessCorrelationRisk({
      symbol: signal.symbol,
      openSymbols: openRiskSymbols,
      priceHistory: historicalBars,
      maxCorrelation: TRADE_MAX_CORRELATION,
      reduceAt: TRADE_CORRELATION_REDUCE_AT,
      lookback: TRADE_CORRELATION_LOOKBACK,
    });
    if (!correlationRisk.allowed) {
      await storage.createSignal({
        symbol: signal.symbol,
        strategy: signal.strategy,
        ...buildSignalPersistenceMetadata(signal),
        reason: appendRegimeContext(
          `FILTERED: ${signal.reason} [${correlationRisk.reason}]`,
          marketRegime,
        ),
        ...buildSignalSnapshotFields(signal, "filtered"),
        timestamp: new Date().toISOString(),
      }, currentEngineUserId());
      return null;
    }
    const exposurePositions = currentExposurePositions(openTrades);
    const sectorExposures = summarizeSectorExposure({
      positions: exposurePositions,
      portfolioValue,
    });
    const targetSector = resolveSectorForSymbol(signal.symbol);
    const currentSectorExposure = sectorExposures.find((item) => item.sector === targetSector);
    if ((currentSectorExposure?.weight ?? 0) >= MAX_SECTOR_EXPOSURE) {
      await storage.createSignal({
        symbol: signal.symbol,
        strategy: signal.strategy,
        ...buildSignalPersistenceMetadata(signal),
        reason: appendRegimeContext(
          `FILTERED: ${signal.reason} [Sector cap hit: ${targetSector} at ${((currentSectorExposure?.weight ?? 0) * 100).toFixed(1)}%]`,
          marketRegime,
        ),
        ...buildSignalSnapshotFields(signal, "filtered"),
        timestamp: new Date().toISOString(),
      }, currentEngineUserId());
      return null;
    }
    const sectorRoomMultiplier =
      currentSectorExposure == null
        ? 1
        : Math.max(0.25, (MAX_SECTOR_EXPOSURE - currentSectorExposure.weight) / MAX_SECTOR_EXPOSURE);
    const kellySizing = computeKellySizing({
      winRate: agentState.winRate,
      totalTrades: agentState.totalTrades,
      rewardRiskRatio: TRADE_TAKE_PROFIT_RR,
      kellyFraction: KELLY_FRACTION,
      baseMaxPositionPct: MAX_POSITION_SIZE,
    });
    const kellyMultiplier = kellySizing.multiplier;
    const sectorRiskNote =
      sectorRoomMultiplier < 1
        ? ` [Sector ${targetSector} room x${sectorRoomMultiplier.toFixed(2)}]`
        : "";
    const kellyRiskNote =
      kellySizing.enoughHistory
        ? ` [Kelly x${kellyMultiplier.toFixed(2)} @ ${(kellySizing.recommendedMaxPositionPct * 100).toFixed(1)}%]`
        : "";
    const correlationRiskNote =
      correlationRisk.sizeMultiplier < 1 && correlationRisk.reason
        ? ` [${correlationRisk.reason}; size x${correlationRisk.sizeMultiplier.toFixed(2)}]`
        : "";
    const mlSizeMultiplier = clampNumber(signal.mlPrediction?.confidenceMultiplier ?? 1, 0.5, 1.5);
    const mlSizingNote =
      mlSizeMultiplier !== 1
        ? ` [ML size x${mlSizeMultiplier.toFixed(1)}]`
        : "";
    const maxBudget =
      buyingPower *
      MAX_POSITION_SIZE *
      effectiveConfidence *
      TRADE_BUDGET_CONFIDENCE_MULTIPLIER *
      regimeSizeMultiplier *
      correlationRisk.sizeMultiplier *
      sectorRoomMultiplier *
      kellyMultiplier *
      mlSizeMultiplier;

    const side = signal.direction === "bullish" ? "buy" : "sell";
    const isCrypto = signal.symbol.includes("/");
    if (isCrypto && side === "sell") {
      console.log(
        `[TRADE] Skipping bearish crypto entry for ${signal.symbol}; Alpaca crypto paper trading is long-only here`,
      );
      return null;
    }

    if (shouldApplyOptionsMasterLock(signal)) {
      console.warn("[TRADE] Options master lock: set OPTIONS_MASTER_ENABLE=true to enable");
      return null;
    }

    const wouldTryListedOptions =
      OPTIONS_TRADING_ENABLED &&
      signal.strategy !== RAYNER_RSI_PULLBACK_STRATEGY &&
      signal.strategy !== IBS_DAILY_STRATEGY &&
      (signal.strategy === "options" || PREFER_LISTED_OPTIONS) &&
      !isCrypto &&
      WATCHLIST_STOCKS.includes(signal.symbol);
    const tryListedOptions = wouldTryListedOptions && !OPTIONS_EXECUTION_SUSPENDED;
    if (wouldTryListedOptions && OPTIONS_EXECUTION_SUSPENDED) {
      console.warn(`[TRADE] ${OPTIONS_EXECUTION_SUSPENDED_REASON}; using underlying stock route for ${signal.symbol}`);
    }

    let orderSymbol = signal.symbol;
    let quantity = Math.max(1, Math.floor(maxBudget / priceData.price));
    let entryUnitPrice = priceData.price;
    let tradeType: "stock" | "crypto" | "option" = isCrypto ? "crypto" : "stock";
    let orderType: "market" | "limit" = "market";
    let limitPrice: number | undefined = undefined;
    let orderSide: "buy" | "sell" = side as "buy" | "sell";
    let openedListedOption = false;

    if (tryListedOptions) {
      const level = parseInt(String(account.options_approved_level ?? "0"), 10);
      if (level < 1) {
        console.warn(
          `[TRADE] options_approved_level=${level}; using stock for ${signal.symbol} (enable options in Alpaca)`,
        );
      } else {
        const right = signal.direction === "bullish" ? "call" : "put";
        const picked = await pickClosestAtmOption(signal.symbol, priceData.price, right);
        if (!picked) {
          console.warn(`[TRADE] No listed option contract for ${signal.symbol}; skip`);
          return null;
        }
        const costPerContract = picked.premium * OPTION_MULTIPLIER;
        const maxBpFrac = TRADE_MAX_ORDER_FRACTION_OF_BUYING_POWER;
        if (costPerContract <= 0 || costPerContract > buyingPower * maxBpFrac) return null;
        const contracts = Math.max(
          1,
          Math.min(MAX_OPTION_CONTRACTS, Math.floor(maxBudget / costPerContract)),
        );
        if (contracts * costPerContract > buyingPower * maxBpFrac) return null;

        orderSymbol = picked.occSymbol;
        quantity = contracts;
        entryUnitPrice = picked.premium;
        tradeType = "option";
        orderType = "limit";
        // Directional listed options are long-only here: buy calls for bullish signals and buy puts for bearish ones.
        orderSide = "buy";
        limitPrice = round2(picked.premium * 1.12);
        openedListedOption = true;
      }
    }

    if (!openedListedOption) {
      const maxNotional = buyingPower * TRADE_MAX_ORDER_FRACTION_OF_BUYING_POWER;
      if (isCrypto) {
        // Fractional coins — whole-coin Math.max(1, floor(...)) made min order ~1 BTC (always rejected).
        let q = Math.min(maxBudget / priceData.price, maxNotional / priceData.price);
        q = Math.floor(q * 100_000) / 100_000;
        if (q <= 0 || q * priceData.price < 1) return null;
        if (q * priceData.price > maxNotional) return null;
        quantity = q;
      } else {
        quantity = Math.max(1, Math.floor(maxBudget / priceData.price));
        if (quantity * priceData.price > maxNotional) return null;
      }
      entryUnitPrice = priceData.price;
      tradeType = isCrypto ? "crypto" : "stock";
      orderType = "market";
      limitPrice = undefined;
    }

    if (params.fixedQuantity != null) {
      if (
        signal.strategy !== IBS_DAILY_STRATEGY ||
        !isIbsPaperStockOrder({
          symbol: signal.symbol,
          quantity: params.fixedQuantity,
          side: orderSide,
          assetType: tradeType,
          paperMode: true,
        })
      ) {
        throw new Error("Fixed quantity execution is reserved for the immutable IBS paper stock strategy.");
      }
      quantity = params.fixedQuantity;
    } else if (activePaperActivationId != null && tradeType === "stock" && quantity > 1) {
      console.log(
        `[TRADE] Paper activation #${activePaperActivationId} using conservative initial sizing: reducing ${orderSymbol} from ${quantity} shares to 1 share`,
      );
      quantity = 1;
    }

    const baseUnderlying = resolveUnderlyingSymbolKey(orderSymbol);
    const todayContractTrades = await storage.getTodayTradeCountBySymbol(
      currentEngineUserId(),
      orderSymbol,
      torontoTodayYmd(),
    );
    if (todayContractTrades >= CONTRACT_DAILY_MAX) {
      await storage.createSignal(
        {
          symbol: orderSymbol,
          strategy: signal.strategy,
          ...buildSignalPersistenceMetadata(
            {
              symbol: orderSymbol,
              baseSymbol: signal.baseSymbol ?? signal.symbol,
              assetType: signal.assetType ?? (signal.symbol.includes("/") ? "crypto" : "stock"),
              referencePrice: entryUnitPrice,
              mlFeatures: signal.mlFeatures,
            },
            null,
          ),
          reason: appendRegimeContext(
            `FILTERED: Contract daily cap: ${orderSymbol} already traded ${todayContractTrades}x today. ${signal.reason}`,
            marketRegime,
          ),
          ...buildSignalSnapshotFields(signal, "filtered"),
          timestamp: new Date().toISOString(),
        },
        currentEngineUserId(),
      );
      return null;
    }

    if (UNDERLYING_COOLDOWN_MINUTES > 0) {
      const lastUnderlyingClose = await storage.getLastCloseTimeForUnderlying(
        currentEngineUserId(),
        baseUnderlying,
      );
      if (lastUnderlyingClose) {
        const minutesSinceClose = (Date.now() - lastUnderlyingClose.getTime()) / 60_000;
        if (minutesSinceClose >= 0 && minutesSinceClose < UNDERLYING_COOLDOWN_MINUTES) {
          await storage.createSignal(
            {
              symbol: orderSymbol,
              strategy: signal.strategy,
              ...buildSignalPersistenceMetadata(
                {
                  symbol: orderSymbol,
                  baseSymbol: signal.baseSymbol ?? signal.symbol,
                  assetType: signal.assetType ?? (signal.symbol.includes("/") ? "crypto" : "stock"),
                  referencePrice: entryUnitPrice,
                  mlFeatures: signal.mlFeatures,
                },
                null,
              ),
              reason: appendRegimeContext(
                `FILTERED: Underlying cooldown: ${baseUnderlying} last closed ${minutesSinceClose.toFixed(0)}m ago. ${signal.reason}`,
                marketRegime,
              ),
              ...buildSignalSnapshotFields(signal, "filtered"),
              timestamp: new Date().toISOString(),
            },
            currentEngineUserId(),
          );
          return null;
        }
      }
    }

    const tradeLockKey = buildTradeSubmissionLockKey(orderSymbol);
    if (activeTradeSubmissionLocks.has(tradeLockKey)) {
      await storage.createSignal({
        symbol: orderSymbol,
        strategy: signal.strategy,
        ...buildSignalPersistenceMetadata(
          {
            symbol: orderSymbol,
            baseSymbol: signal.baseSymbol ?? signal.symbol,
            assetType: signal.assetType ?? (signal.symbol.includes("/") ? "crypto" : "stock"),
            referencePrice: entryUnitPrice,
            mlFeatures: signal.mlFeatures,
          },
          null,
        ),
        reason: appendRegimeContext(
          `EXECUTION BLOCKED: Trade submission already in progress for ${orderSymbol}. ${signal.reason}`,
          marketRegime,
        ),
        ...buildSignalSnapshotFields(signal, "execution_blocked"),
        timestamp: new Date().toISOString(),
      }, currentEngineUserId());
      return null;
    }

    activeTradeSubmissionLocks.add(tradeLockKey);

    try {
      console.log(
        `[TRADE] Submitting ${orderSide} ${quantity} ${orderSymbol} @ ~$${entryUnitPrice} (${signal.strategy}, conf=${effectiveConfidence.toFixed(2)}, mlSize=${mlSizeMultiplier.toFixed(1)}, type=${tradeType})`,
      );

      await alpaca.cancelOppositeSideOpenOrders(orderSymbol, orderSide, currentEngineUserId());

      const order = await alpaca.submitOrder({
        symbol: orderSymbol,
        qty: quantity,
        side: orderSide,
        type: orderType,
        time_in_force: isCrypto ? "gtc" : "day",
        limit_price: limitPrice,
      }, currentEngineUserId());

      const filledQty = parseFloat(order.filled_qty);
      if (!Number.isNaN(filledQty) && filledQty > 0) {
        quantity = filledQty;
      }

      const filledAvgPrice = parseFloat(order.filled_avg_price ?? "");
      if (!Number.isNaN(filledAvgPrice) && filledAvgPrice > 0) {
        entryUnitPrice = filledAvgPrice;
      }

      const tradeFeatures =
        signal.mlFeatures == null
          ? null
          : {
              ...signal.mlFeatures,
              explorationTrade: signal.explorationTrade ? 1 : 0,
              ml_confidence_multiplier: mlSizeMultiplier,
              ml_role_sizer: mlSizeMultiplier !== 1 ? 1 : 0,
            };

      const trade: InsertTrade = {
        symbol: orderSymbol,
        side: orderSide,
        type: tradeType,
        strategy: signal.strategy,
        quantity,
        entryPrice: entryUnitPrice,
        exitPrice: null,
        pnl: null,
        status: "open",
        signal: `${signal.reason}${correlationRiskNote}${sectorRiskNote}${kellyRiskNote}${mlSizingNote}`,
        confidence: effectiveConfidence,
        ...mlTelemetry,
        mlFeaturesJson: serializeMlFeatures(tradeFeatures),
        explorationTrade: signal.explorationTrade ?? false,
        timestamp: new Date().toISOString(),
        closedAt: null,
        pendingCloseOrderId: null,
        pendingCloseSince: null,
      };

      const atomicCreate = await storage.createTradeIfBelowDailySymbolCap(
        trade,
        currentEngineUserId(),
        torontoTodayYmd(),
        CONTRACT_DAILY_MAX,
      );
      const created =
        atomicCreate.trade ??
        await storage.createTrade(
          {
            ...trade,
            signal: `${trade.signal} [Atomic cap fallback after submit]`,
          },
          currentEngineUserId(),
        );
      if (atomicCreate.trade == null) {
        console.warn(
          `[TRADE] ${orderSymbol} order ${order.id} was accepted after the daily cap window closed; inserted tracking row to avoid orphaning the broker position`,
        );
      }
      void storage.upsertPaperOrderTelemetry(currentEngineUserId(), {
        brokerOrderId: order.id,
        clientOrderId: order.client_order_id ?? null,
        signalTimestamp: created.timestamp,
        submittedAt: order.submitted_at ?? order.created_at ?? created.timestamp,
        acceptedAt: order.accepted_at ?? null,
        filledAt: order.filled_at ?? null,
        canceledAt: order.canceled_at ?? null,
        rejectedAt: order.failed_at ?? null,
        symbol: orderSymbol,
        side: orderSide,
        requestedQty: quantity,
        filledQty: Number.parseFloat(order.filled_qty ?? "") || 0,
        requestedPrice: limitPrice ?? priceData.price,
        notionalPrice: priceData.price,
        avgFillPrice: Number.parseFloat(order.filled_avg_price ?? "") || null,
        orderType,
        timeInForce: isCrypto ? "gtc" : "day",
        status: order.status,
        rejectionReason: order.reject_reason ?? null,
        cancelReason: order.cancel_reason ?? null,
        relatedTradeId: created.id,
        strategy: created.strategy,
        configJson: JSON.stringify({ tradeType, effectiveConfidence, mlSizeMultiplier }),
        activationId: activePaperActivationId,
        macroRegime: marketRegime?.regime ?? "unknown",
        eventContextJson: null,
        rawBrokerPayloadJson: JSON.stringify(order),
        createdAt: order.created_at ?? created.timestamp,
        updatedAt: new Date().toISOString(),
      }).catch((error) => {
        console.warn(
          `[telemetry] failed to attach order ${order.id} to trade ${created.id}:`,
          error instanceof Error ? error.message : String(error),
        );
      });
      if (signal.shadowEvaluationId != null) {
        await storage.updateShadowEvaluation(signal.shadowEvaluationId, {
          tradeId: created.id,
        }, currentEngineUserId());
      }

      // Save trade rationale for explainability
      // This is fire-and-forget and won't block trade execution
      void storage.saveTradeRationale(currentEngineUserId(), {
        tradeId: created.id,
        symbol: created.symbol,
        strategy: created.strategy,
        direction: created.side,
        timestamp: created.timestamp,
        regime: marketRegime?.regime ?? "unknown",
        signalStrength: effectiveConfidence,
        mlProbability: signal.mlPrediction?.probability ?? 0.5,
        ensembleDecision: "allow",
        strategyWeight,
        modelContributionsJson: JSON.stringify({
          heuristic: signal.mlPrediction?.probability ?? 0.5,
          logistic: signal.mlPrediction?.probability ?? 0.5,
        }),
        riskFactorsJson: JSON.stringify({
          effectiveConfidence,
          regimeSizeMultiplier,
          correlationRiskMultiplier: correlationRisk.sizeMultiplier,
          sectorRoomMultiplier,
          kellyMultiplier,
          mlSizeMultiplier,
          sentimentScore,
          sentimentConfidence,
        }),
        rationale: `Entry: ${signal.reason}${correlationRiskNote}${sectorRiskNote}${kellyRiskNote}${mlSizingNote}`,
        confidence: created.confidence,
      }).catch((error) => {
        console.warn(
          `[RATIONALE] Failed to save trade rationale for ${created.symbol}:`,
          error instanceof Error ? error.message : String(error),
        );
      });

      try {
        await storage.createSignal({
          symbol: signal.symbol,
          strategy: signal.strategy,
          ...buildSignalPersistenceMetadata(signal),
          reason: `EXECUTED: ${signal.reason}${correlationRiskNote}${sectorRiskNote}${kellyRiskNote}${mlSizingNote} (Order ID: ${order.id}; ${orderSymbol})${marketRegime ? ` [Regime: ${marketRegime.summary}]` : ""}`,
          ...buildSignalSnapshotFields(signal, "executed"),
          timestamp: new Date().toISOString(),
        }, currentEngineUserId());
      } catch (e) {
        console.error("[signals] createSignal (executed) failed:", e);
      }

      return created;
    } finally {
      activeTradeSubmissionLocks.delete(tradeLockKey);
    }
  } catch (err) {
    if (
      isCryptoSignal &&
      err instanceof Error &&
      /insufficient balance for USD/i.test(err.message)
    ) {
      activateCryptoBalanceGuard("Alpaca reported no spendable USD balance for crypto orders");
      try {
        await storage.createSignal({
          symbol: signal.symbol,
          strategy: signal.strategy,
          ...buildSignalPersistenceMetadata(signal),
          reason: appendRegimeContext(
            `EXECUTION BLOCKED: Alpaca reported no spendable USD balance for crypto orders. ${signal.reason}`,
            marketRegime,
          ),
          ...buildSignalSnapshotFields(signal, "execution_blocked"),
          timestamp: new Date().toISOString(),
        }, currentEngineUserId());
      } catch (signalError) {
        console.error("[signals] createSignal (crypto balance blocked) failed:", signalError);
      }
    }
    console.error(`[TRADE ERROR] Failed to execute ${signal.symbol}:`, err);
    return null;
  }
}

function resolveMarkForTrade(
  trade: Trade,
  alpacaPositions: alpaca.AlpacaPosition[],
): number | null {
  const pd = getSymbolPrice(trade.symbol);
  if (pd?.price && pd.price > 0) return pd.price;
  const pos = findMatchingPosition(trade.symbol, alpacaPositions);
  if (pos) {
    const cp = parseFloat(pos.current_price);
    if (!Number.isNaN(cp) && cp > 0) return cp;
  }
  return null;
}

function roundOrderPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  // Alpaca options orders expect limit prices rounded to cents.
  return round2(price);
}

type BrokerFillReconciliation = {
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  matchedEntryQty: number;
  matchedExitQty: number;
  exitFilledAt: string | null;
};

function computeTradePnlFromPrices(
  trade: Trade,
  entryPrice: number,
  exitPrice: number,
  quantity: number,
): number {
  const pnlPerUnit = trade.side === "buy" ? exitPrice - entryPrice : entryPrice - exitPrice;
  return trade.type === "option"
    ? pnlPerUnit * OPTION_MULTIPLIER * quantity
    : pnlPerUnit * quantity;
}

function weightedAverageFillPrice(
  fills: alpaca.AlpacaActivityFill[],
  targetQty: number,
  direction: "forward" | "backward",
): { price: number; qty: number; lastFillTime: string | null } | null {
  const ordered = direction === "forward" ? fills : [...fills].reverse();
  let remainingQty = targetQty;
  let matchedQty = 0;
  let totalCost = 0;
  let lastFillTime: string | null = null;

  for (const fill of ordered) {
    const fillQty = Math.abs(parseFloat(fill.qty) || 0);
    const fillPrice = parseFloat(fill.price);
    if (!(fillQty > 0) || !(fillPrice > 0)) continue;
    const usedQty = Math.min(remainingQty, fillQty);
    matchedQty += usedQty;
    totalCost += usedQty * fillPrice;
    remainingQty -= usedQty;
    lastFillTime = fill.transaction_time ?? lastFillTime;
    if (remainingQty <= 0.000001) break;
  }

  if (!(matchedQty > 0) || !(totalCost > 0)) return null;
  return {
    price: totalCost / matchedQty,
    qty: matchedQty,
    lastFillTime,
  };
}

async function reconcileTradeWithBrokerFills(
  trade: Trade,
  closedAtIso: string,
): Promise<BrokerFillReconciliation | null> {
  const openedAtMs = new Date(trade.timestamp).getTime();
  const closedAtMs = new Date(closedAtIso).getTime();
  if (!Number.isFinite(openedAtMs) || !Number.isFinite(closedAtMs)) return null;

  const after = new Date(Math.max(0, openedAtMs - 2 * 60_000)).toISOString();
  const until = new Date(closedAtMs + 2 * 60_000).toISOString();
  const fills = await alpaca.getAllFillActivities({
    after,
    until,
    direction: "asc",
    pageSize: 100,
    maxPages: 5,
  }, currentEngineUserId());
  const normalizedSymbol = normalizeBrokerSymbol(trade.symbol);
  const symbolFills = fills.filter(
    (fill) => normalizeBrokerSymbol(fill.symbol) === normalizedSymbol,
  );
  if (symbolFills.length === 0) return null;

  const entrySide = trade.side === "buy" ? "buy" : "sell";
  const exitSide = entrySide === "buy" ? "sell" : "buy";
  const entryCutoffMs = Math.min(closedAtMs, openedAtMs + 10 * 60_000);
  const quantity = Math.abs(Number(trade.quantity) || 0);
  if (!(quantity > 0)) return null;

  const entryFills = symbolFills.filter((fill) => {
    const fillTime = new Date(fill.transaction_time).getTime();
    return (
      fill.side === entrySide &&
      Number.isFinite(fillTime) &&
      fillTime >= openedAtMs - 30_000 &&
      fillTime <= entryCutoffMs
    );
  });
  const exitFills = symbolFills.filter((fill) => {
    const fillTime = new Date(fill.transaction_time).getTime();
    return (
      fill.side === exitSide &&
      Number.isFinite(fillTime) &&
      fillTime >= openedAtMs &&
      fillTime <= closedAtMs + 120_000
    );
  });

  const entryMatch = weightedAverageFillPrice(entryFills, quantity, "forward");
  const exitMatch = weightedAverageFillPrice(exitFills, quantity, "backward");
  if (!exitMatch) return null;

  const entryPrice = entryMatch?.price ?? trade.entryPrice;
  const exitPrice = exitMatch.price;
  return {
    entryPrice: round2(entryPrice),
    exitPrice: round2(exitPrice),
    pnl: round2(computeTradePnlFromPrices(trade, entryPrice, exitPrice, quantity)),
    matchedEntryQty: round2(entryMatch?.qty ?? 0),
    matchedExitQty: round2(exitMatch.qty),
    exitFilledAt: exitMatch.lastFillTime,
  };
}

async function finalizeClosedTrade(
  trade: Trade,
  params: {
    fallbackExitPrice: number;
    closedAtIso: string;
    logContext: string;
  },
): Promise<boolean> {
  let entryPrice = trade.entryPrice;
  let exitPrice = params.fallbackExitPrice;
  let totalPnl = round2(computeTradePnlFromPrices(trade, entryPrice, exitPrice, trade.quantity));

  try {
    const reconciled = await reconcileTradeWithBrokerFills(trade, params.closedAtIso);
    if (reconciled) {
      entryPrice = reconciled.entryPrice;
      exitPrice = reconciled.exitPrice;
      totalPnl = reconciled.pnl;
      console.log(
        `[CLOSE] Reconciled ${trade.symbol} from broker fills (${params.logContext}) entry=${entryPrice} exit=${exitPrice} pnl=${totalPnl}`,
      );
    }
  } catch (error) {
    console.warn(`[CLOSE] Fill reconciliation failed for ${trade.symbol} (${params.logContext}):`, error);
  }

  await storage.confirmTradeClosed(trade.id, exitPrice, params.closedAtIso, currentEngineUserId());
  await storage.updateTrade(
    trade.id,
    {
      entryPrice,
      pnl: totalPnl,
    },
    currentEngineUserId(),
  );
  const resolvedShadowRows = await storage.resolveShadowEvaluationsForTrade(trade.id, {
    outcome: totalPnl > 0 ? "win" : "loss",
    pnl: totalPnl,
    resolvedAt: params.closedAtIso,
  }, currentEngineUserId());
  if (resolvedShadowRows > 0) {
    console.log(
      `[SHADOW] Resolved ${resolvedShadowRows} shadow row(s) for trade ${trade.id}: ${totalPnl > 0 ? "win" : "loss"}`,
    );
  } else {
    console.warn(`[SHADOW] No shadow row found for trade ${trade.id} - skipping resolution`);
  }
  try {
    const account = await alpaca.getAccount(currentEngineUserId());
    await circuitBreaker.recordTradeOutcome({
      profitLoss: totalPnl,
      isWin: totalPnl > 0,
      currentEquity: parseFloat(account.equity),
      explorationTrade: trade.explorationTrade ?? false,
    });
  } catch (error) {
    console.error("[CIRCUIT BREAKER] Failed to record trade outcome:", error);
  }

  const reward = await calculateReward({
    ...trade,
    entryPrice,
    pnl: totalPnl,
    exitPrice,
  } as Trade);
  await updateStrategyWeights(trade.strategy, reward);

  const agentState = await storage.getAgentReward(currentEngineUserId());
  if (agentState) {
    const isWin = totalPnl > 0;
    await storage.updateAgentReward({
      wins: agentState.wins + (isWin ? 1 : 0),
      losses: agentState.losses + (isWin ? 0 : 1),
      totalTrades: agentState.totalTrades + 1,
      winRate:
        (agentState.totalTrades + 1) > 0
          ? (agentState.wins + (isWin ? 1 : 0)) / (agentState.totalTrades + 1)
          : 0,
    }, currentEngineUserId());
  }

  // Process trade outcome for online learning
  // This is fire-and-forget and won't block trade closing
  const closedTradeForLearning: Trade = {
    ...trade,
    entryPrice,
    exitPrice,
    pnl: totalPnl,
    status: "closed",
    closedAt: params.closedAtIso,
  };
  void processTradeOutcome(
    currentEngineUserId(),
    closedTradeForLearning,
    getPrimaryMarketRegime(),
  ).catch((error) => {
    console.warn(
      `[ONLINE LEARNING] Failed to process trade outcome for ${trade.symbol}:`,
      error instanceof Error ? error.message : String(error),
    );
  });

  return true;
}

async function submitOptionCloseOrder(params: {
  symbol: string;
  qty: number;
  side: "buy" | "sell";
  fallbackMark?: number | null;
  reason: string;
}): Promise<alpaca.AlpacaOrder> {
  const snapshots = await alpaca.getOptionContractSnapshots([params.symbol], currentEngineUserId());
  const snapshot = snapshots[params.symbol];
  const bid = snapshot?.latestQuote?.bp ?? 0;
  const ask = snapshot?.latestQuote?.ap ?? 0;
  const mid = alpaca.optionMidPrice(snapshot) ?? params.fallbackMark ?? 0;
  const referencePrice = params.side === "buy"
    ? (ask > 0 ? ask : mid)
    : (bid > 0 ? bid : mid);
  const bufferedPrice = params.side === "buy"
    ? referencePrice * 1.02
    : referencePrice * 0.98;
  const limitPrice = roundOrderPrice(Math.max(bufferedPrice, 0.01));
  if (!(limitPrice > 0)) {
    throw new Error(`No usable option quote available to close ${params.symbol}`);
  }

  const order = await alpaca.submitOrder({
    symbol: params.symbol,
    qty: params.qty,
    side: params.side,
    type: "limit",
    limit_price: limitPrice,
    time_in_force: "day",
    position_intent: params.side === "buy" ? "buy_to_close" : "sell_to_close",
  }, currentEngineUserId());
  console.log(
    `[CLOSE] Submitted option limit ${params.side} ${params.qty} ${params.symbol} @ ${limitPrice} (${params.reason})`,
  );
  return order;
}

async function markTradeClosedBySyncCorrection(
  trade: Trade,
  reason: string,
): Promise<boolean> {
  const closedAt = new Date().toISOString();
  await storage.confirmTradeClosed(trade.id, trade.entryPrice, closedAt, currentEngineUserId());
  await storage.updateTrade(
    trade.id,
    {
      pnl: trade.pnl ?? 0,
    },
    currentEngineUserId(),
  );
  const resolvedShadowRows = await storage.resolveShadowEvaluationsForTrade(trade.id, {
    outcome: "loss",
    pnl: 0,
    resolvedAt: closedAt,
  }, currentEngineUserId());
  console.warn(
    `[SYNC] ${trade.symbol} was open in DB but absent at broker — marked closed by sync correction (${reason}); resolved shadow rows=${resolvedShadowRows}`,
  );

  // Process trade outcome for online learning
  // This is fire-and-forget and won't block sync correction
  const closedTradeForLearning: Trade = {
    ...trade,
    exitPrice: trade.entryPrice,
    pnl: trade.pnl ?? 0,
    status: "closed",
    closedAt,
  };
  void processTradeOutcome(
    currentEngineUserId(),
    closedTradeForLearning,
    getPrimaryMarketRegime(),
  ).catch((error) => {
    console.warn(
      `[ONLINE LEARNING] Failed to process trade outcome for ${trade.symbol}:`,
      error instanceof Error ? error.message : String(error),
    );
  });

  return true;
}

async function markTradeClosedWithBrokerFillReconciliation(
  trade: Trade,
  reason: string,
): Promise<boolean> {
  const closedAt = new Date().toISOString();
  await finalizeClosedTrade(trade, {
    fallbackExitPrice: trade.entryPrice,
    closedAtIso: closedAt,
    logContext: `sync correction: ${reason}`,
  });
  console.warn(
    `[SYNC] ${trade.symbol} was open in DB but absent at broker - reconciled by sync correction (${reason})`,
  );
  return true;
}

async function liquidateBotTrade(
  trade: Trade,
  reason: string,
  alpacaPositions: alpaca.AlpacaPosition[],
  markOverride?: number | null,
): Promise<boolean> {
  try {
    let mark =
      markOverride != null && markOverride > 0
        ? markOverride
        : resolveMarkForTrade(trade, alpacaPositions);
    if (mark == null || mark <= 0) {
      mark = trade.entryPrice;
      console.warn(`[CLOSE] ${trade.symbol} — no mark, using entry for P&L (${reason})`);
    }

    let matchedPosition = findMatchingPosition(trade.symbol, alpacaPositions);
    if (!matchedPosition) {
      await syncAlpacaState();
      matchedPosition = findMatchingPosition(trade.symbol, cachedAlpacaPositions);
      if (!matchedPosition) {
        if (trade.pendingCloseOrderId) {
          console.log(
            `[CLOSE] ${trade.symbol} broker position absent while pending close ${trade.pendingCloseOrderId} is in flight; awaiting fill confirmation`,
          );
          return false;
        }
        return await markTradeClosedWithBrokerFillReconciliation(
          trade,
          `${reason}; broker position absent after live resync`,
        );
      }
    }
    if (trade.type === "option" || isOptionAsset(trade.symbol, matchedPosition.asset_class)) {
      await syncAlpacaState();
      matchedPosition = findMatchingPosition(trade.symbol, cachedAlpacaPositions);
      if (!matchedPosition) {
        if (trade.pendingCloseOrderId) {
          console.log(
            `[CLOSE] ${trade.symbol} broker option position absent while pending close ${trade.pendingCloseOrderId} is in flight; awaiting fill confirmation`,
          );
          return false;
        }
        return await markTradeClosedWithBrokerFillReconciliation(
          trade,
          `${reason}; broker position absent on live close confirmation`,
        );
      }
    }
    const isCrypto = isTrackedTradeCrypto(trade, matchedPosition?.asset_class);
    const side =
      isCrypto
        ? "sell"
        : matchedPosition?.side === "long"
          ? "sell"
          : matchedPosition?.side === "short"
            ? "buy"
            : trade.side === "buy"
              ? "sell"
              : "buy";
    const brokerQty = matchedPosition ? Math.abs(parseFloat(matchedPosition.qty)) : NaN;
    let closeQty =
      !Number.isNaN(brokerQty) && brokerQty > 0
        ? Math.min(trade.quantity, brokerQty)
        : trade.quantity;
    if (isCrypto) {
      closeQty = floorToDecimals(!Number.isNaN(brokerQty) && brokerQty > 0 ? brokerQty : closeQty, 8);
    }

    if (isCrypto && isCryptoDustPosition(matchedPosition)) {
      return await markTradeClosedWithBrokerFillReconciliation(
        trade,
        `${reason}; crypto dust residual below tradable threshold`,
      );
    }

    if (!(closeQty > 0)) {
      console.warn(`[CLOSE] ${trade.symbol} has no broker quantity available for close; waiting for next sync (${reason})`);
      return false;
    }

    if (matchedPosition && closeQty !== trade.quantity) {
      console.log(
        `[CLOSE] Adjusted ${trade.symbol} exit size from ${trade.quantity} to ${closeQty} based on live broker position`,
      );
    }

    const closeOrderSymbol = isCrypto ? resolveCanonicalCryptoSymbol(trade.symbol) : trade.symbol;
    const closeOrderDisplay =
      closeOrderSymbol === trade.symbol ? trade.symbol : `${trade.symbol} as ${closeOrderSymbol}`;

    console.log(`[CLOSE] ${side} ${closeQty} ${closeOrderDisplay} - ${reason}`);

    await alpaca.cancelOppositeSideOpenOrders(closeOrderSymbol, side as "buy" | "sell", currentEngineUserId());
    const sameSideOpenOrders = await alpaca.getOpenOrdersForSymbol(closeOrderSymbol, 100, currentEngineUserId());
    const existingCloseOrder = sameSideOpenOrders.find((order) => order.side === side);
    if (existingCloseOrder) {
      await storage.setPendingCloseOrder(trade.id, existingCloseOrder.id, currentEngineUserId());
      console.log(
        `[CLOSE] Existing ${side} close order ${existingCloseOrder.id} already open for ${trade.symbol}; waiting for fill`,
      );
      return false;
    }

    let closeOrder: alpaca.AlpacaOrder;
    if (trade.type === "option" || isOptionAsset(trade.symbol, matchedPosition?.asset_class)) {
      closeOrder = await submitOptionCloseOrder({
        symbol: trade.symbol,
        qty: closeQty,
        side: side as "buy" | "sell",
        fallbackMark: mark,
        reason,
      });
    } else {
      closeOrder = await alpaca.submitOrder({
        symbol: closeOrderSymbol,
        qty: closeQty,
        side: side as "buy" | "sell",
        type: "market",
        time_in_force: isCrypto ? "gtc" : "day",
      }, currentEngineUserId());
    }

    await storage.setPendingCloseOrder(trade.id, closeOrder.id, currentEngineUserId());
    void storage.upsertPaperOrderTelemetry(currentEngineUserId(), {
      brokerOrderId: closeOrder.id,
      clientOrderId: closeOrder.client_order_id ?? null,
      signalTimestamp: trade.timestamp,
      submittedAt: closeOrder.submitted_at ?? closeOrder.created_at ?? new Date().toISOString(),
      acceptedAt: closeOrder.accepted_at ?? null,
      filledAt: closeOrder.filled_at ?? null,
      canceledAt: closeOrder.canceled_at ?? null,
      rejectedAt: closeOrder.failed_at ?? null,
      symbol: closeOrder.symbol,
      side: closeOrder.side,
      requestedQty: closeQty,
      filledQty: Number.parseFloat(closeOrder.filled_qty ?? "") || 0,
      requestedPrice: mark,
      notionalPrice: mark,
      avgFillPrice: Number.parseFloat(closeOrder.filled_avg_price ?? "") || null,
      orderType: closeOrder.type,
      timeInForce: closeOrder.time_in_force,
      status: closeOrder.status,
      rejectionReason: closeOrder.reject_reason ?? null,
      cancelReason: closeOrder.cancel_reason ?? null,
      relatedTradeId: trade.id,
      strategy: trade.strategy,
      configJson: JSON.stringify({ reason, close: true }),
      activationId: null,
      macroRegime: getSymbolMarketRegime(trade.symbol)?.regime ?? "unknown",
      eventContextJson: null,
      rawBrokerPayloadJson: JSON.stringify(closeOrder),
      createdAt: closeOrder.created_at ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }).catch((error) => {
      console.warn(
        `[telemetry] failed to attach close order ${closeOrder.id} to trade ${trade.id}:`,
        error instanceof Error ? error.message : String(error),
      );
    });
    console.log(
      `[CLOSE] Close order ${closeOrder.id} submitted for ${trade.symbol}; waiting for fill confirmation (${reason})`,
    );
    return false;

    const pnlPerUnit =
      trade.side === "buy"
        ? mark! - trade.entryPrice
        : trade.entryPrice - mark!;
    const totalPnl =
      trade.type === "option"
        ? pnlPerUnit * OPTION_MULTIPLIER * closeQty
        : pnlPerUnit * closeQty;

    await storage.updateTrade(trade.id, {
      quantity: closeQty,
      exitPrice: mark!,
      pnl: round2(totalPnl),
      status: "closed",
      closedAt: new Date().toISOString(),
    }, currentEngineUserId());
    const resolvedShadowRows = await storage.resolveShadowEvaluationsForTrade(trade.id, {
      outcome: totalPnl > 0 ? "win" : "loss",
      pnl: round2(totalPnl),
      resolvedAt: new Date().toISOString(),
    }, currentEngineUserId());
    if (resolvedShadowRows > 0) {
      console.log(
        `[SHADOW] Resolved ${resolvedShadowRows} shadow row(s) for trade ${trade.id}: ${totalPnl > 0 ? "win" : "loss"}`,
      );
    } else {
      console.warn(`[SHADOW] No shadow row found for trade ${trade.id} — skipping resolution`);
    }
    try {
      const account = await alpaca.getAccount(currentEngineUserId());
      await circuitBreaker.recordTradeOutcome({
        profitLoss: round2(totalPnl),
        isWin: totalPnl > 0,
        currentEquity: parseFloat(account.equity),
        explorationTrade: trade.explorationTrade ?? false,
      });
    } catch (error) {
      console.error("[CIRCUIT BREAKER] Failed to record trade outcome:", error);
    }

    const reward = await calculateReward({
      ...trade,
      pnl: totalPnl,
      exitPrice: mark!,
    } as Trade);
    await updateStrategyWeights(trade.strategy, reward);

    const agentState = await storage.getAgentReward(currentEngineUserId());
    if (agentState) {
      const isWin = totalPnl > 0;
      await storage.updateAgentReward({
        wins: agentState!.wins + (isWin ? 1 : 0),
        losses: agentState!.losses + (isWin ? 0 : 1),
        totalTrades: agentState!.totalTrades + 1,
        winRate:
          (agentState!.totalTrades + 1) > 0
            ? (agentState!.wins + (isWin ? 1 : 0)) / (agentState!.totalTrades + 1)
            : 0,
      }, currentEngineUserId());
    }

    // Process trade outcome for online learning
    // This is fire-and-forget and won't block trade closing
    const closedTradeForLearning: Trade = {
      ...trade,
      quantity: closeQty,
      exitPrice: mark!,
      pnl: round2(totalPnl),
      status: "closed",
      closedAt: new Date().toISOString(),
    };
    void processTradeOutcome(
      currentEngineUserId(),
      closedTradeForLearning,
      getPrimaryMarketRegime(),
    ).catch((error) => {
      console.warn(
        `[ONLINE LEARNING] Failed to process trade outcome for ${trade.symbol}:`,
        error instanceof Error ? error.message : String(error),
      );
    });

    return true;
  } catch (err) {
    console.error(`[CLOSE ERROR] ${trade.symbol}:`, err);
    return false;
  }
}

async function checkPendingCloseOrders(): Promise<void> {
  const pendingTrades = await storage.getTradesWithPendingClose(currentEngineUserId());
  if (pendingTrades.length === 0) return;

  for (const trade of pendingTrades) {
    const orderId = trade.pendingCloseOrderId?.trim();
    if (!orderId) continue;

    try {
      const order = await alpaca.getOrder(orderId, currentEngineUserId());
      const status = order.status?.toLowerCase?.() ?? "";

      if (status === "filled") {
        const fillPrice = parseFloat(order.filled_avg_price ?? "");
        const fillTime = order.filled_at ?? new Date().toISOString();
        await finalizeClosedTrade(trade, {
          fallbackExitPrice: Number.isFinite(fillPrice) && fillPrice > 0 ? fillPrice : trade.entryPrice,
          closedAtIso: fillTime,
          logContext: `pending close order ${orderId}`,
        });
        console.log(
          `[CLOSE CONFIRMED] ${trade.symbol} filled at ${Number.isFinite(fillPrice) && fillPrice > 0 ? fillPrice : trade.entryPrice}`,
        );
        continue;
      }

      if (status === "canceled" || status === "expired" || status === "rejected") {
        await storage.clearPendingCloseOrder(trade.id, currentEngineUserId());
        console.warn(`[CLOSE CANCELED] ${trade.symbol} close order ${status} - re-queuing`);
      }
    } catch (err) {
      console.warn(`[CLOSE MONITOR] Failed to inspect pending close for ${trade.symbol}:`, err);
    }
  }
}

async function flattenEndOfDayBotTrades(): Promise<void> {
  const positions = cachedAlpacaPositions;
  for (let i = 0; i < 50; i++) {
    const open = await storage.getOpenTrades(currentEngineUserId());
    const trade = open.find((t) => !isTrackedTradeCrypto(t) && shouldEodFlattenTrade(t));
    if (!trade) break;
    const ok = await liquidateBotTrade(trade, "End of day flatten", positions);
    if (!ok) break;
  }
}

function isOptionAsset(symbol: string, assetClass?: string | null): boolean {
  if (assetClass === "option") return true;
  return /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol.toUpperCase());
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function cancelRestingOrdersForSymbols(symbols: string[]): Promise<void> {
  const uniqueSymbols = Array.from(new Set(symbols.map((symbol) => symbol.trim()).filter(Boolean)));
  if (uniqueSymbols.length === 0) return;
  let openOrders: alpaca.AlpacaOrder[] = [];
  try {
    openOrders = await alpaca.getOrders("open", 500, currentEngineUserId());
  } catch (error) {
    console.warn("[FLATTEN] Could not load open orders before flatten:", error);
    return;
  }

  const targetSymbols = new Set(uniqueSymbols);
  for (const order of openOrders) {
    if (!targetSymbols.has(order.symbol)) continue;
    try {
      await alpaca.cancelOrder(order.id, currentEngineUserId());
      console.log(`[FLATTEN] Cancelled resting order ${order.id} for ${order.symbol}`);
    } catch (error) {
      console.warn(`[FLATTEN] Could not cancel order ${order.id} for ${order.symbol}:`, error);
    }
  }

  await sleep(500);
}

async function flattenAllAlpacaPositions(
  reason = "Manual flatten",
  options: { skipSymbols?: Set<string> } = {},
): Promise<void> {
  const positions = [...cachedAlpacaPositions];
  for (const pos of positions) {
    if (pos.asset_class === "crypto") continue;
    if (options.skipSymbols?.has(normalizeBrokerSymbol(pos.symbol))) continue;
    const rawQty = parseFloat(pos.qty);
    const qty = Math.abs(rawQty);
    if (qty <= 0) continue;
    const side = pos.side === "long" ? "sell" : "buy";
    try {
      await alpaca.cancelOppositeSideOpenOrders(pos.symbol, side as "buy" | "sell", currentEngineUserId());
      if (isOptionAsset(pos.symbol, pos.asset_class)) {
        await submitOptionCloseOrder({
          symbol: pos.symbol,
          qty,
          side: side as "buy" | "sell",
          fallbackMark: parseFloat(pos.current_price),
          reason,
        });
      } else {
        await alpaca.submitOrder({
          symbol: pos.symbol,
          qty,
          side: side as "buy" | "sell",
          type: "market",
          time_in_force: pos.asset_class === "crypto" ? "gtc" : "day",
        }, currentEngineUserId());
      }
      console.log(`[FLATTEN] Submitted broker flatten ${side} ${qty} ${pos.symbol} (${reason})`);
    } catch (e) {
      console.error(`[FLATTEN] Broker flatten failed ${pos.symbol}:`, e);
    }
  }
}

export async function flattenAllTrackedPositions(reason: string): Promise<void> {
  const marketIsOpen = cachedMarketClock?.is_open ?? false;
  const positions = [...cachedAlpacaPositions];
  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  const trackedSymbols = [
    ...openTrades.map((trade) => trade.symbol),
    ...positions.map((pos) => pos.symbol),
  ];
  await cancelRestingOrdersForSymbols(trackedSymbols);

  for (const trade of openTrades) {
    if (trade.type === "option" && !marketIsOpen) {
      await storage.markDeferredLiquidation(trade.symbol, reason, currentEngineUserId());
      console.log(`[FLATTEN] Option ${trade.symbol} deferred to market open (${reason})`);
      continue;
    }
    await liquidateBotTrade(trade, reason, positions);
  }

  await syncAlpacaState();
  const remainingBrokerSymbols = new Set((await storage.getOpenTrades(currentEngineUserId())).map((trade) => trade.symbol));
  const residualPositions = cachedAlpacaPositions.filter((pos) => !remainingBrokerSymbols.has(pos.symbol));
  if (residualPositions.length === 0) return;

  const snapshot = [...cachedAlpacaPositions];
  for (const pos of residualPositions) {
    const rawQty = parseFloat(pos.qty);
    const qty = Math.abs(rawQty);
    if (qty <= 0) continue;
    if (isOptionAsset(pos.symbol, pos.asset_class) && !marketIsOpen) {
      await storage.markDeferredLiquidation(pos.symbol, reason, currentEngineUserId());
      console.log(`[FLATTEN] Option ${pos.symbol} deferred to market open (${reason})`);
      continue;
    }
    const side = pos.side === "long" ? "sell" : "buy";
    try {
      await alpaca.cancelOppositeSideOpenOrders(pos.symbol, side as "buy" | "sell", currentEngineUserId());
      if (isOptionAsset(pos.symbol, pos.asset_class)) {
        await submitOptionCloseOrder({
          symbol: pos.symbol,
          qty,
          side: side as "buy" | "sell",
          fallbackMark: parseFloat(pos.current_price),
          reason,
        });
      } else {
        await alpaca.submitOrder({
          symbol: pos.symbol,
          qty,
          side: side as "buy" | "sell",
          type: "market",
          time_in_force: pos.asset_class === "crypto" ? "gtc" : "day",
        }, currentEngineUserId());
      }
      console.log(`[CIRCUIT BREAKER] Flattened residual broker position ${side} ${qty} ${pos.symbol}`);
    } catch (error) {
      console.error(`[CIRCUIT BREAKER] Failed to flatten residual ${pos.symbol}:`, error);
    }
  }
  await syncAlpacaState();
}

async function liquidateDeferredPositions(): Promise<void> {
  if (!(cachedMarketClock?.is_open ?? false)) return;
  const deferred = await storage.getDeferredLiquidations(currentEngineUserId());
  if (deferred.length === 0) return;

  console.log(`[FLATTEN] Processing ${deferred.length} deferred liquidations at market open`);
  await cancelRestingOrdersForSymbols(deferred.map((item) => item.symbol));

  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  let refreshedPositions = [...cachedAlpacaPositions];

  for (const item of deferred) {
    const openTrade = openTrades.find((trade) => trade.symbol === item.symbol);
    if (openTrade) {
      const closed = await liquidateBotTrade(
        openTrade,
        `Deferred liquidation (${item.reason})`,
        refreshedPositions,
      );
      if (closed) {
        await storage.clearDeferredLiquidation(item.symbol, currentEngineUserId());
      }
      continue;
    }

    const matchedPosition = refreshedPositions.find((pos) => pos.symbol === item.symbol);
    if (!matchedPosition) {
      await storage.clearDeferredLiquidation(item.symbol, currentEngineUserId());
      continue;
    }

    const qty = Math.abs(parseFloat(matchedPosition.qty));
    if (!(qty > 0)) {
      await storage.clearDeferredLiquidation(item.symbol, currentEngineUserId());
      continue;
    }

    const side = matchedPosition.side === "long" ? "sell" : "buy";
    try {
      if (isOptionAsset(matchedPosition.symbol, matchedPosition.asset_class)) {
        await submitOptionCloseOrder({
          symbol: matchedPosition.symbol,
          qty,
          side: side as "buy" | "sell",
          fallbackMark: parseFloat(matchedPosition.current_price),
          reason: `Deferred liquidation (${item.reason})`,
        });
      } else {
        await alpaca.submitOrder({
          symbol: matchedPosition.symbol,
          qty,
          side: side as "buy" | "sell",
          type: "market",
          time_in_force: matchedPosition.asset_class === "crypto" ? "gtc" : "day",
        }, currentEngineUserId());
      }
      console.log(`[FLATTEN] Submitted deferred liquidation ${side} ${qty} ${matchedPosition.symbol}`);
      await storage.clearDeferredLiquidation(item.symbol, currentEngineUserId());
    } catch (error) {
      console.error(`[FLATTEN] Deferred liquidation failed ${matchedPosition.symbol}:`, error);
    }
  }

  await syncAlpacaState();
}

function isPreCloseEodWindow(): boolean {
  if (!EOD_FLATTEN_ENABLED) return false;
  const c = cachedMarketClock;
  if (!c?.is_open || !c.next_close) return false;
  const nextClose = new Date(c.next_close).getTime();
  return Date.now() >= nextClose - EOD_MINUTES_BEFORE_CLOSE * 60_000;
}

let lastFullAlpacaFlattenNyYmd: string | null = null;

function nyCalendarYmd(): string {
  return torontoCalendarYmd(new Date());
}

async function endOfDayPass(): Promise<void> {
  if (!EOD_FLATTEN_ENABLED) return;
  const clock = cachedMarketClock;
  if (!clock) return;

  const nextCloseMs = clock.next_close ? new Date(clock.next_close).getTime() : 0;
  const inPreCloseWindow =
    clock.is_open &&
    nextCloseMs > 0 &&
    Date.now() >= nextCloseMs - EOD_MINUTES_BEFORE_CLOSE * 60_000;

  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  const equityBotOpens = openTrades.filter(
    (t) => !isTrackedTradeCrypto(t) && shouldEodFlattenTrade(t),
  );
  const raynerOvernightSymbols = new Set(
    openTrades
      .filter((trade) => !shouldEodFlattenTrade(trade))
      .map((trade) => normalizeBrokerSymbol(trade.symbol)),
  );
  const postCloseCleanup = !clock.is_open && equityBotOpens.length > 0;

  if (!inPreCloseWindow && !postCloseCleanup) {
    if (clock.is_open) lastFullAlpacaFlattenNyYmd = null;
    return;
  }

  if (equityBotOpens.length > 0) {
    console.log(
      `[EOD] Flattening bot US stock/option trades (${inPreCloseWindow ? `within ${EOD_MINUTES_BEFORE_CLOSE}m of close` : "post-close cleanup"}), open=${equityBotOpens.length}`,
    );
    await flattenEndOfDayBotTrades();
  }

  if (process.env.EOD_FLATTEN_ALL_ALPACA === "true" && inPreCloseWindow) {
    const ymd = nyCalendarYmd();
    if (ymd !== lastFullAlpacaFlattenNyYmd) {
      lastFullAlpacaFlattenNyYmd = ymd;
      const externalSymbols = new Set(
        (await storage.getActiveExternalBrokerPositions(currentEngineUserId()))
          .map((position) => normalizeBrokerSymbol(position.symbol)),
      );
      console.log("[EOD] EOD_FLATTEN_ALL_ALPACA=true — one-shot flatten of non-crypto Alpaca positions");
      await flattenAllAlpacaPositions("End of day broker flatten", {
        skipSymbols: new Set([...Array.from(raynerOvernightSymbols), ...Array.from(externalSymbols)]),
      });
    }
  }
}

async function maybeCloseRaynerRsiTrade(
  trade: Trade,
  positions: alpaca.AlpacaPosition[],
): Promise<void> {
  if (!(cachedMarketClock?.is_open ?? false)) return;

  const bars = await loadRaynerDailyBars(resolveUnderlyingSymbolKey(trade.symbol));
  const completed = latestRaynerCompletedBars(bars);
  const closes = completed.map((bar) => bar.c);
  if (closes.length < RAYNER_RSI_PULLBACK_RSI_PERIOD + 1) return;

  const latest = completed[completed.length - 1];
  const latestClose = latest?.c ?? 0;
  if (!(latestClose > 0)) return;

  const currentRsi = latestWilderRsi(closes, RAYNER_RSI_PULLBACK_RSI_PERIOD);
  const openedAtMs = new Date(trade.timestamp).getTime();
  const completedBarsSinceEntry = completed.filter((bar) => {
    const barMs = new Date(bar.t).getTime();
    return Number.isFinite(barMs) && Number.isFinite(openedAtMs) && barMs > openedAtMs;
  }).length;
  const mark = getSymbolPrice(trade.symbol)?.price ?? latestClose;
  const pnlPerUnit = trade.side === "buy" ? mark - trade.entryPrice : trade.entryPrice - mark;
  const pnlPct = trade.entryPrice > 0 ? pnlPerUnit / trade.entryPrice : 0;

  let reason: string | null = null;
  if (currentRsi != null && currentRsi > RAYNER_RSI_PULLBACK_EXIT_RSI) {
    reason = `Rayner RSI exit: RSI(${RAYNER_RSI_PULLBACK_RSI_PERIOD}) ${currentRsi.toFixed(1)} > ${RAYNER_RSI_PULLBACK_EXIT_RSI}`;
  } else if (completedBarsSinceEntry >= RAYNER_RSI_PULLBACK_MAX_HOLD_DAYS) {
    reason = `Rayner max hold exit: ${completedBarsSinceEntry} completed trading days`;
  } else if (pnlPct <= -RAYNER_RSI_PULLBACK_HARD_STOP_PCT) {
    reason = `Rayner hard stop: ${(pnlPct * 100).toFixed(2)}% <= -${(RAYNER_RSI_PULLBACK_HARD_STOP_PCT * 100).toFixed(2)}%`;
  }

  if (!reason) return;
  const holdSeconds = (Date.now() - new Date(trade.timestamp).getTime()) / 1000;
  if (holdSeconds < MIN_HOLD_BEFORE_CLOSE_SECONDS) return;
  await liquidateBotTrade(trade, reason, positions, mark);
}

async function checkAndCloseTrades() {
  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  const positions = cachedAlpacaPositions;

  for (const trade of openTrades) {
    if (isRaynerRsiPullbackTrade(trade)) {
      await maybeCloseRaynerRsiTrade(trade, positions);
      continue;
    }
    if (isIbsDailyTrade(trade)) continue;

    const priceData = getSymbolPrice(trade.symbol);
    if (!priceData) continue;

    const pnlPerUnit = trade.side === "buy"
      ? priceData.price - trade.entryPrice
      : trade.entryPrice - priceData.price;
    const pnlPct = trade.entryPrice > 0 ? pnlPerUnit / trade.entryPrice : 0;
    const dynamicThresholds = deriveDynamicExitThresholds({
      price: priceData.price,
      atr: priceData.atr,
      baseStopLossPct: STOP_LOSS_PCT,
      baseTakeProfitPct: TAKE_PROFIT_PCT,
      atrStopMultiplier: TRADE_ATR_STOP_MULTIPLIER,
      rewardRiskRatio: TRADE_TAKE_PROFIT_RR,
    });

    let shouldClose = false;
    let reason = "";

    if (pnlPct <= -dynamicThresholds.stopLossPct) {
      shouldClose = true;
      reason = `Dynamic stop loss triggered (${(dynamicThresholds.stopLossPct * 100).toFixed(2)}%)`;
    }
    if (pnlPct >= dynamicThresholds.takeProfitPct) {
      shouldClose = true;
      reason = `Dynamic take profit hit (${(dynamicThresholds.takeProfitPct * 100).toFixed(2)}%)`;
    }

    const tradeAge = (Date.now() - new Date(trade.timestamp).getTime()) / 1000;
    if (tradeAge > 1800) { shouldClose = true; reason = "Time-based exit (30min)"; }

    if (shouldClose) {
      const holdSeconds = (Date.now() - new Date(trade.timestamp).getTime()) / 1000;
      if (holdSeconds < MIN_HOLD_BEFORE_CLOSE_SECONDS) {
        continue;
      }
      await liquidateBotTrade(trade, reason, positions, priceData.price);
    }
  }
}

// ============================================================
// SYNC ALPACA POSITIONS → DASHBOARD
// ============================================================

let cachedAlpacaPositions: alpaca.AlpacaPosition[] = [];
let cachedAlpacaAccount: alpaca.AlpacaAccount | null = null;
let cachedMarketClock: alpaca.MarketClock | null = null;
let startupWarmupUntilMs = 0;
let restartEntryBlockUntilMs = 0;
let startupWarmupLogTimer: ReturnType<typeof setTimeout> | null = null;
let cryptoBalanceBlockedUntilMs = 0;
let cryptoBalanceBlockReason = "";
let startupSyncStatus = {
  positionsSynced: false,
  ordersSynced: false,
  breakerReconciled: false,
  staleTradesClosed: 0,
  untrackedBrokerPositions: 0,
  openOrderCount: 0,
};
let lastEntryGuardLog = "";
let lastEntryGuardLoggedAtMs = 0;

interface EntryGuardSnapshot {
  allowed: boolean;
  status: "active" | "warming_up" | "cooldown" | "tripped";
  reason: string;
  resumeTime: string | null;
  remainingSeconds: number;
  startupSync: typeof startupSyncStatus;
}

type ReconciliationDivergence = {
  symbol: string;
  brokerQty: number;
  dbQty: number;
};

type ReconciliationSummary = {
  brokerPositionCount: number;
  dbPositionCount: number;
  divergenceDetails: ReconciliationDivergence[];
  resolvedCount: number;
};

function resetStartupSafeMode(): void {
  const now = Date.now();
  startupWarmupUntilMs = now + STARTUP_WARMUP_SECONDS * 1000;
  restartEntryBlockUntilMs = now + RESTART_ENTRY_BLOCK_MINUTES * 60_000;
  startupSyncStatus = {
    positionsSynced: false,
    ordersSynced: false,
    breakerReconciled: false,
    staleTradesClosed: 0,
    untrackedBrokerPositions: 0,
    openOrderCount: 0,
  };
  lastEntryGuardLog = "";
  lastEntryGuardLoggedAtMs = 0;
  if (startupWarmupLogTimer) {
    clearTimeout(startupWarmupLogTimer);
    startupWarmupLogTimer = null;
  }
  if (STARTUP_WARMUP_SECONDS > 0) {
    startupWarmupLogTimer = setTimeout(() => {
      console.log("[STARTUP] Warm-up complete. New entries now permitted.");
      startupWarmupLogTimer = null;
    }, STARTUP_WARMUP_SECONDS * 1000);
  } else {
    console.log("[STARTUP] Warm-up complete. New entries now permitted.");
  }
}

function getStartupEntryResumeTimeMs(): number {
  return Math.max(startupWarmupUntilMs, restartEntryBlockUntilMs);
}

function getStartupEntryGuard(): EntryGuardSnapshot | null {
  const resumeMs = getStartupEntryResumeTimeMs();
  const remainingMs = resumeMs - Date.now();
  if (remainingMs <= 0) return null;
  return {
    allowed: false,
    status: "warming_up",
    reason: `Startup safe mode active. New entries blocked for ${Math.max(1, Math.ceil(remainingMs / 1000))} more seconds.`,
    resumeTime: new Date(resumeMs).toISOString(),
    remainingSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    startupSync: { ...startupSyncStatus },
  };
}

function maybeLogEntryGuard(snapshot: EntryGuardSnapshot): void {
  const now = Date.now();
  const key = `${snapshot.status}|${snapshot.reason}|${snapshot.resumeTime ?? ""}`;
  if (key === lastEntryGuardLog && now - lastEntryGuardLoggedAtMs < 60_000) return;
  const prefix = snapshot.status === "cooldown" ? "[SIGNAL BLOCKED]" : "[ENTRY GUARD]";
  console.log(`${prefix} ${snapshot.reason}`);
  lastEntryGuardLog = key;
  lastEntryGuardLoggedAtMs = now;
}

function getCryptoBalanceGuardReason(): string | null {
  if (cryptoBalanceBlockedUntilMs <= Date.now()) return null;
  const remainingMinutes = Math.max(1, Math.ceil((cryptoBalanceBlockedUntilMs - Date.now()) / 60_000));
  return `${cryptoBalanceBlockReason || "Crypto buying temporarily blocked"} (${remainingMinutes}m remaining)`;
}

function activateCryptoBalanceGuard(reason: string, minutes = 15): void {
  cryptoBalanceBlockedUntilMs = Date.now() + minutes * 60_000;
  cryptoBalanceBlockReason = reason;
  console.warn(`[CRYPTO GUARD] ${reason}. Blocking new crypto entries for ${minutes}m.`);
}

export async function syncAlpacaState() {
  try {
    [cachedAlpacaPositions, cachedAlpacaAccount, cachedMarketClock] = await Promise.all([
      alpaca.getPositions(currentEngineUserId()),
      alpaca.getAccount(currentEngineUserId()),
      alpaca.getMarketClock(currentEngineUserId()),
    ]);
  } catch (err) {
    console.error("Error syncing Alpaca state:", err);
  }
}

async function syncPositionsFromBroker(): Promise<void> {
  const brokerPositions = [...cachedAlpacaPositions];
  const openTrades = await storage.getOpenTrades(currentEngineUserId());
  const externalSymbols = new Set(
    (await storage.getActiveExternalBrokerPositions(currentEngineUserId()))
      .map((position) => normalizeBrokerSymbol(position.symbol)),
  );
  const nowIso = new Date().toISOString();
  let staleTradesClosed = 0;
  let untrackedBrokerPositions = 0;

  for (const trade of openTrades) {
    const atBroker = brokerPositions.some(
      (position) =>
        !isCryptoDustPosition(position) &&
        normalizeBrokerSymbol(position.symbol) === normalizeBrokerSymbol(trade.symbol),
    );
    if (atBroker) continue;
    if (trade.pendingCloseOrderId) {
      console.log(
        `[SYNC] ${trade.symbol} absent at broker during startup sync but close order ${trade.pendingCloseOrderId} is pending - waiting for fill confirmation`,
      );
      continue;
    }
    await markTradeClosedWithBrokerFillReconciliation(
      trade,
      "startup sync; broker position absent",
    );
    staleTradesClosed += 1;
    console.log(`[SYNC] DB trade ${trade.symbol} was not open at broker - reconciled by startup sync`);
    continue;
    await storage.updateTrade(trade.id, {
      status: "closed",
      exitPrice: trade.entryPrice,
      pnl: trade.pnl ?? 0,
      closedAt: nowIso,
    }, currentEngineUserId());
    staleTradesClosed += 1;
    console.log(`[SYNC] DB trade ${trade.symbol} was not open at broker — marked closed by startup sync`);
  }

  for (const position of brokerPositions) {
    if (externalSymbols.has(normalizeBrokerSymbol(position.symbol))) {
      console.log(`[SYNC EXTERNAL] ${position.symbol} is acknowledged unmanaged external exposure; bot will not import or manage it.`);
      continue;
    }
    if (isCryptoDustPosition(position)) {
      console.log(`[SYNC SKIP] ${position.symbol} - ignoring crypto dust residual at broker during startup sync`);
      continue;
    }
    const tracked = openTrades.some(
      (trade) => normalizeBrokerSymbol(trade.symbol) === normalizeBrokerSymbol(position.symbol),
    );
    if (tracked) continue;
    untrackedBrokerPositions += 1;
    console.log(`[SYNC] Found broker position not tracked by this bot: ${position.symbol}`);
  }

  startupSyncStatus = {
    ...startupSyncStatus,
    positionsSynced: true,
    staleTradesClosed,
    untrackedBrokerPositions,
  };
  console.log(
    `[SYNC] Position reconciliation complete. Broker positions=${brokerPositions.length}, tracked trades=${openTrades.length}, stale trades closed=${staleTradesClosed}, untracked broker positions=${untrackedBrokerPositions}`,
  );
}

async function syncPositionsFromBrokerSafely(options?: { verboseSummary?: boolean }): Promise<void> {
  const userId = currentEngineUserId();
  const brokerPositions = [...cachedAlpacaPositions];
  const verboseSummary = options?.verboseSummary ?? true;
  const checkedAt = new Date().toISOString();
  const externalSymbols = new Set(
    (await storage.getActiveExternalBrokerPositions(userId))
      .map((position) => normalizeBrokerSymbol(position.symbol)),
  );

  const roundQty = (value: number): number => Math.round(value * 10000) / 10000;

  const buildReconciliationSummary = async (): Promise<ReconciliationSummary> => {
    const dbPositions = await storage.getOpenTrades(userId);
    const brokerBySymbol = new Map<string, { symbol: string; qty: number }>();
    for (const position of brokerPositions) {
      if (externalSymbols.has(normalizeBrokerSymbol(position.symbol))) continue;
      if (isCryptoDustPosition(position)) continue;
      brokerBySymbol.set(normalizeBrokerSymbol(position.symbol), {
        symbol: position.symbol,
        qty: Math.abs(parseFloat(position.qty) || 0),
      });
    }

    const dbBySymbol = new Map<string, { symbol: string; qty: number }>();
    let effectiveDbPositionCount = 0;
    for (const trade of dbPositions) {
      const normalized = normalizeBrokerSymbol(trade.symbol);
      if (trade.pendingCloseOrderId && !brokerBySymbol.has(normalized)) {
        continue;
      }
      effectiveDbPositionCount += 1;
      const current = dbBySymbol.get(normalized);
      dbBySymbol.set(normalized, {
        symbol: trade.symbol,
        qty: (current?.qty ?? 0) + Math.abs(Number(trade.quantity) || 0),
      });
    }

    const divergenceDetails: ReconciliationDivergence[] = [];
      const symbols = new Set([...Array.from(brokerBySymbol.keys()), ...Array.from(dbBySymbol.keys())]);
      for (const symbol of Array.from(symbols)) {
        const brokerQty = brokerBySymbol.get(symbol)?.qty ?? 0;
        const dbQty = dbBySymbol.get(symbol)?.qty ?? 0;
        if (Math.abs(brokerQty - dbQty) <= RECONCILIATION_QTY_TOLERANCE) continue;
        divergenceDetails.push({
          symbol: brokerBySymbol.get(symbol)?.symbol ?? dbBySymbol.get(symbol)?.symbol ?? symbol,
          brokerQty: roundQty(brokerQty),
          dbQty: roundQty(dbQty),
        });
    }

    return {
      brokerPositionCount: brokerBySymbol.size,
      dbPositionCount: effectiveDbPositionCount,
      divergenceDetails,
      resolvedCount: 0,
    };
  };

  try {
    const openTrades = await storage.getOpenTrades(userId);
    const tradeHistory = await storage.getTrades(userId);
    const todayTrades = await storage.getTradesForTorontoDay(torontoTodayYmd(), userId);
    const nowIso = new Date().toISOString();
    let staleTradesClosed = 0;
    let untrackedBrokerPositions = 0;
    let importedBrokerPositions = 0;
    const trackedSymbols = new Set(
      openTrades.map((trade) => normalizeBrokerSymbol(trade.symbol)),
    );

    for (const trade of openTrades) {
      const matchingPosition = brokerPositions.find(
        (position) => normalizeBrokerSymbol(position.symbol) === normalizeBrokerSymbol(trade.symbol),
      );
      if (isTrackedTradeCrypto(trade, matchingPosition?.asset_class) && isCryptoDustPosition(matchingPosition)) {
        await markTradeClosedWithBrokerFillReconciliation(
          trade,
          "continuous sync; crypto dust residual below tradable threshold",
        );
        staleTradesClosed += 1;
        console.warn(`[SYNC] Closed dust-sized crypto trade ${trade.symbol} during reconciliation`);
        continue;
      }
      const atBroker = !!matchingPosition;
      if (atBroker) continue;
      if (trade.pendingCloseOrderId) {
        console.log(
          `[SYNC] ${trade.symbol} absent at broker but close order ${trade.pendingCloseOrderId} is pending - waiting for fill confirmation`,
        );
        continue;
      }
      await markTradeClosedWithBrokerFillReconciliation(
        trade,
        "continuous sync; broker position absent",
      );
      staleTradesClosed += 1;
      console.warn(`[SYNC] DB trade ${trade.symbol} was not open at broker - reconciled by sync correction`);
      continue;
    }

    for (const position of brokerPositions) {
      if (externalSymbols.has(normalizeBrokerSymbol(position.symbol))) {
        console.log(`[SYNC EXTERNAL] ${position.symbol} is acknowledged unmanaged external exposure; skipping recovery import.`);
        continue;
      }
      if (isCryptoDustPosition(position)) {
        console.log(`[SYNC SKIP] ${position.symbol} - ignoring crypto dust residual at broker`);
        continue;
      }
      const normalizedSymbol = normalizeBrokerSymbol(position.symbol);
      const underlying = resolveUnderlyingSymbolKey(position.symbol);
      const tracked = trackedSymbols.has(normalizedSymbol);
      if (tracked) continue;
      const sameDayTrade = todayTrades.find(
        (trade) => resolveUnderlyingSymbolKey(trade.symbol) === underlying,
      );
      if (sameDayTrade && !RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL) {
        console.log(
          `[SYNC SKIP] ${position.symbol} - same-day ${underlying} bot history exists (trade ${sameDayTrade.id}); recovery import disabled`,
        );
        continue;
      }
      const recentClose =
        (await storage.getLastCloseTimeForSymbol(userId, position.symbol)) ??
        (await storage.getLastCloseTimeForUnderlying(userId, underlying));
      if (recentClose) {
        const secondsSinceClose = (Date.now() - recentClose.getTime()) / 1000;
        if (secondsSinceClose < RECOVERY_CLOSE_GRACE_SECONDS) {
          console.log(
            `[SYNC SKIP] ${position.symbol} - closed locally ${secondsSinceClose.toFixed(0)}s ago, within ${RECOVERY_CLOSE_GRACE_SECONDS}s grace window`,
          );
          continue;
        }
      }
      const pendingCloseTrade =
        (await storage.getTradeWithPendingCloseBySymbol(userId, position.symbol)) ??
        (await storage.getTradeWithPendingCloseByUnderlying(userId, underlying));
      if (pendingCloseTrade) {
        console.log(
          `[SYNC SKIP] ${position.symbol} - pending close order exists on ${pendingCloseTrade.symbol}`,
        );
        continue;
      }
      untrackedBrokerPositions += 1;
      console.log(
        `[SYNC IMPORT] ${position.symbol} - not in DB, importing as recovered position (last close: ${recentClose?.toISOString() ?? "never"})`,
      );
      const priorTrade = tradeHistory.find(
        (trade) => normalizeBrokerSymbol(trade.symbol) === normalizedSymbol,
      );
      const imported = await importRecoveredBrokerPosition(position, priorTrade);
      if (imported) {
        importedBrokerPositions += 1;
        trackedSymbols.add(normalizedSymbol);
      }
    }

    startupSyncStatus = {
      ...startupSyncStatus,
      positionsSynced: true,
      staleTradesClosed,
      untrackedBrokerPositions,
    };
    if (verboseSummary || staleTradesClosed > 0 || untrackedBrokerPositions > 0) {
      console.log(
        `[SYNC] Position reconciliation complete. Broker positions=${brokerPositions.length}, tracked trades=${openTrades.length}, stale trades closed=${staleTradesClosed}, untracked broker positions=${untrackedBrokerPositions}, imported broker positions=${importedBrokerPositions}`,
      );
    }

    const summary = await buildReconciliationSummary();
    summary.resolvedCount = staleTradesClosed + importedBrokerPositions;
    await storage.upsertReconciliationStatus(userId, {
      userId,
      checkedAt,
      brokerPositionCount: summary.brokerPositionCount,
      dbPositionCount: summary.dbPositionCount,
      divergenceCount: summary.divergenceDetails.length,
      divergenceDetails: summary.divergenceDetails.length > 0 ? JSON.stringify(summary.divergenceDetails) : null,
      status: summary.divergenceDetails.length > 0 ? "diverged" : "clean",
      resolvedCount: summary.resolvedCount,
      errorMessage: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await storage.upsertReconciliationStatus(userId, {
      userId,
      checkedAt,
      brokerPositionCount: brokerPositions.length,
      dbPositionCount: 0,
      divergenceCount: 0,
      divergenceDetails: null,
      status: "error",
      resolvedCount: 0,
      errorMessage: message,
    });
    throw error;
  }
}

async function syncOpenOrdersFromBroker(): Promise<void> {
  const openOrders = await alpaca.getOrders("open", 500, currentEngineUserId());
  startupSyncStatus = {
    ...startupSyncStatus,
    ordersSynced: true,
    openOrderCount: openOrders.length,
  };
  console.log(`[SYNC] Open order reconciliation complete. Open broker orders=${openOrders.length}`);
}

async function reconcileCircuitBreakerState(): Promise<void> {
  const status = await circuitBreaker.getStatus();
  startupSyncStatus = {
    ...startupSyncStatus,
    breakerReconciled: true,
  };
  console.log(
    `[SYNC] Circuit breaker reconciled. Status=${status.status}, broker positions=${cachedAlpacaPositions.length}, tracked trades=${(await storage.getOpenTrades(currentEngineUserId())).length}`,
  );
}

export async function getEntryGuardStatus(): Promise<EntryGuardSnapshot> {
  const startupGuard = getStartupEntryGuard();
  if (startupGuard) return startupGuard;

  const circuitCheck = await circuitBreaker.checkBeforeTrade();
  if (!circuitCheck.allowed) {
    return {
      allowed: false,
      status: circuitCheck.status === "active" ? "tripped" : circuitCheck.status,
      reason: circuitCheck.reason ?? "Trading paused",
      resumeTime: circuitCheck.resumeTime ?? null,
      remainingSeconds: circuitCheck.resumeTime
        ? Math.max(0, Math.ceil((new Date(circuitCheck.resumeTime).getTime() - Date.now()) / 1000))
        : 0,
      startupSync: { ...startupSyncStatus },
    };
  }

  return {
    allowed: true,
    status: "active",
    reason: "Trading allowed",
    resumeTime: null,
    remainingSeconds: 0,
    startupSync: { ...startupSyncStatus },
  };
}

export function getAlpacaPositions() { return cachedAlpacaPositions; }
export function getAlpacaAccount() { return cachedAlpacaAccount; }
export function getAlpacaClock() { return cachedMarketClock; }
export function getActiveTradingEngineUserId(): number | null {
  return tradingInterval ? currentEngineUserId() : null;
}
export async function getCircuitBreakerStatus() { return circuitBreaker.getStatus(); }
export async function tripCircuitBreakerManually(reason: string) { await circuitBreaker.tripManually(reason); }
export async function resetCircuitBreakerManually() { await circuitBreaker.resetManually(); }

// ============================================================
// MAIN TRADING LOOP
// ============================================================

let tradingInterval: ReturnType<typeof setInterval> | null = null;
let pendingCloseInterval: ReturnType<typeof setInterval> | null = null;
let tradingTickRunning = false;
let lastSkippedTradingTickLogAt = 0;
let lastSignalOutcomeRefreshAt = 0;
let lastRegimeRefreshAt = 0;
let lastMarketIntelligenceRefreshAt = 0;
let lastMemoryCheckAt = 0;
let lastSignalPruneDay: string | null = null;

async function refreshMarketIntelligenceIfDue(force = false): Promise<void> {
  const now = Date.now();
  const intervalMs = cachedMarketClock?.is_open ? 15 * 60_000 : 60 * 60_000;
  if (!force && latestMarketIntelligence && now - lastMarketIntelligenceRefreshAt < intervalMs) return;
  try {
    latestMarketIntelligence = await getMarketIntelligenceSnapshot(currentEngineUserId(), {
      forceRefresh: force,
    });
    lastMarketIntelligenceRefreshAt = now;
    console.log(
      `[MARKET INTEL] Macro=${latestMarketIntelligence.macro.summary}; Crypto=${latestMarketIntelligence.crypto.summary}`,
    );
  } catch (error) {
    console.warn(
      `[MARKET INTEL] Refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function maybeLogMemoryUsage(): void {
  const now = Date.now();
  if (now - lastMemoryCheckAt < MEMORY_CHECK_INTERVAL_MS) return;
  lastMemoryCheckAt = now;
  const used = process.memoryUsage();
  const heapUsedMb = used.heapUsed / 1024 / 1024;
  if (heapUsedMb > MEMORY_WARNING_HEAP_MB) {
    console.warn(
      `[MEMORY WARNING] Heap usage ${heapUsedMb.toFixed(0)}MB - potential OOM risk`,
    );
  }
}

async function pruneOldSignalsWithCheckpoint(reason: "startup" | "eod"): Promise<void> {
  const expiredExternalRows = await storage.pruneExpiredExternalDataCache(new Date().toISOString());
  if (expiredExternalRows > 0) {
    console.log(`[PRUNE] Deleted ${expiredExternalRows} expired external-data cache rows`);
  }
  if (!SIGNAL_RETENTION_ENABLED) return;
  console.log(`[PRUNE] Running ${reason} signal prune...`);
  const deleted = await storage.pruneOldSignals(currentEngineUserId(), SIGNAL_RETENTION_DAYS);
  console.log(
    `[PRUNE] Deleted ${deleted} signals older than ${SIGNAL_RETENTION_DAYS} days for user ${currentEngineUserId()}`,
  );
  await storage.checkpointWal();
  console.log("[PRUNE] WAL checkpoint complete");
}

async function maybePruneOldSignals(): Promise<void> {
  if (!SIGNAL_RETENTION_ENABLED) return;
  if (cachedMarketClock?.is_open) return;
  const today = torontoTodayYmd();
  if (lastSignalPruneDay === today) return;
  lastSignalPruneDay = today;
  await pruneOldSignalsWithCheckpoint("eod");
}

/**
 * CircuitBreaker resolves userId via activeTradingEngineUserId (default 1). If user 1 was deleted
 * and the engine has not started yet, dashboard upserts hit FOREIGN KEY errors. Call while idle
 * to use the lowest existing users.id.
 */
export async function alignCircuitBreakerTenantIfEngineIdle(): Promise<void> {
  if (tradingInterval != null) return;
  const rows = await storage.getAllUsers();
  if (rows.length === 0) return;
  activeTradingEngineUserId = Math.min(...rows.map((u) => u.id));
}

export function restartAlpacaMarketDataStreams(): void {
  alpacaMarketStream.restartMarketDataStreams({
    stocks: [...ALPACA_STOCK_STREAM_SYMBOLS],
    crypto: [...CRYPTO_SYMBOLS],
  });
}

export async function startTradingEngine(userId = 1) {
  if (tradingInterval && currentEngineUserId() === userId) return;
  if (tradingInterval && currentEngineUserId() !== userId) {
    console.warn(`[ENGINE] Switching active trading engine from user ${currentEngineUserId()} to user ${userId}`);
    stopTradingEngine();
  }
  activeTradingEngineUserId = userId;

  resetStartupSafeMode();
  console.log(
    `[STARTUP] Safe mode active. New entries blocked for ${Math.max(STARTUP_WARMUP_SECONDS, RESTART_ENTRY_BLOCK_MINUTES * 60)}s.`,
  );

  console.log("Trading engine starting — seeding data...");
  await alpaca.refreshAlpacaCredentials(currentEngineUserId());
  alpacaMarketStream.startMarketDataStreams({
    stocks: ALPACA_STOCK_STREAM_SYMBOLS,
    crypto: CRYPTO_SYMBOLS,
  });
  await seedHistoricalBars();
  if (isInsufficientRegimeSnapshot(getPrimaryMarketRegime())) {
    await loadPersistedPrimaryMarketRegimeFallback();
  }
  await refreshTradingViewIndicatorSnapshots(true);
  await fetchAndCachePrices();
  await refreshMarketIntelligenceIfDue(true);
  await syncAlpacaState();
  await syncPositionsFromBrokerSafely({ verboseSummary: true });
  await checkPendingCloseOrders().catch((error) => {
    console.warn(`[CLOSE MONITOR] Startup check failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  await labelPendingSignalOutcomes(currentEngineUserId()).catch((error) => {
    console.warn(`[SIGNAL OUTCOMES] Startup labeling failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  lastSignalOutcomeRefreshAt = Date.now();
  lastRegimeRefreshAt = Date.now();
  await syncOpenOrdersFromBroker();
  console.log("Trading engine started (Alpaca live mode)");

  // Record initial equity
  if (cachedAlpacaAccount) {
    const equity = parseFloat(cachedAlpacaAccount.equity);
    await storage.updatePortfolio({
      cash: parseFloat(cachedAlpacaAccount.cash),
      totalValue: parseFloat(cachedAlpacaAccount.portfolio_value),
    }, currentEngineUserId());
    await storage.addEquityPoint({
      timestamp: new Date().toISOString(),
      value: parseFloat(cachedAlpacaAccount.portfolio_value),
    }, currentEngineUserId());
    if (cachedMarketClock?.is_open) {
      await circuitBreaker.initializeDay(equity);
      await liquidateDeferredPositions();
    }
  }
  await reconcileCircuitBreakerState();
  await pruneOldSignalsWithCheckpoint("startup").catch((error) => {
    console.warn(`[PRUNE] Startup signal prune failed: ${error instanceof Error ? error.message : String(error)}`);
  });

  tradingInterval = setInterval(async () => {
    if (tradingTickRunning) {
      const now = Date.now();
      if (now - lastSkippedTradingTickLogAt >= 60_000) {
        lastSkippedTradingTickLogAt = now;
        console.warn("[ENGINE] Previous trading tick still running; skipping overlapping tick");
      }
      return;
    }
    tradingTickRunning = true;
    try {
      // Refresh prices and account state
      await fetchAndCachePrices();
      await refreshTradingViewIndicatorSnapshots();
      await refreshOpenOptionMarks();
      await refreshMarketIntelligenceIfDue();
      await syncAlpacaState();
      await syncPositionsFromBrokerSafely({ verboseSummary: false });
      maybeLogMemoryUsage();
      await maybePruneOldSignals();
      if (Date.now() - lastSignalOutcomeRefreshAt >= SIGNAL_OUTCOME_REFRESH_MS) {
        await labelPendingSignalOutcomes(currentEngineUserId()).catch((error) => {
          console.warn(`[SIGNAL OUTCOMES] Label refresh failed: ${error instanceof Error ? error.message : String(error)}`);
        });
        lastSignalOutcomeRefreshAt = Date.now();
      }
      if (Date.now() - lastRegimeRefreshAt >= REGIME_REFRESH_MINUTES * 60_000) {
        await refreshIntradayRegimeBars();
        lastRegimeRefreshAt = Date.now();
      }

      // Update portfolio from real account
      if (cachedAlpacaAccount) {
        const equity = parseFloat(cachedAlpacaAccount.equity);
        const lastEquity = parseFloat(cachedAlpacaAccount.last_equity);
        await storage.updatePortfolio({
          cash: parseFloat(cachedAlpacaAccount.cash),
          totalValue: equity,
          dailyPnl: round2(equity - lastEquity),
          totalPnl: round2(equity - lastEquity),
        }, currentEngineUserId());
        await storage.addEquityPoint({
          timestamp: new Date().toISOString(),
          value: equity,
        }, currentEngineUserId());
        if (cachedMarketClock?.is_open) {
          await circuitBreaker.initializeDay(equity);
          await liquidateDeferredPositions();
        }
      }

      // US session: flatten bot equity/options before the close (+ post-close cleanup if anything left)
      await endOfDayPass();

      // Check exits for bot-opened trades
      await checkAndCloseTrades();

      // US stocks only while equity session is open; crypto (BTC) is evaluated every tick (24/7).
      const isOpen = cachedMarketClock?.is_open ?? false;
      let openBotCount = (await storage.getOpenTrades(currentEngineUserId())).length;
      const entryGuard = await getEntryGuardStatus();
      if (!entryGuard.allowed) {
        maybeLogEntryGuard(entryGuard);
      }
      const paperExecutionGate = await loadCurrentPaperExecutionGate();
      if (!paperExecutionGate.allowed) {
        console.warn(`[PAPER GATE] ${paperExecutionGate.reason}`);
      }
      const runtimeConfig = await storage.getMlRuntimeConfig(currentEngineUserId());
      const mlGateEnabled = runtimeConfig.mlRole === "gate";
      const mlSizerEnabled = runtimeConfig.mlRole === "sizer";
      const configuredLogisticModelVersion = resolveConfiguredLogisticModelVersion(runtimeConfig);
      const latestMlModel = configuredLogisticModelVersion
        ? await storage.getMlModel(configuredLogisticModelVersion, currentEngineUserId())
        : undefined;
      const liveNimSignalFeaturesEnabled =
        (process.env.NIM_LIVE_SIGNAL_FEATURES ?? "false").trim().toLowerCase() === "true";
      const shouldSkipLiveNimFeatures =
        !liveNimSignalFeaturesEnabled &&
        !runtimeConfig.liveModel.toLowerCase().startsWith("logistic");
      const agentState = await storage.getAgentReward(currentEngineUserId());
      const strategyWeights = agentState ? JSON.parse(agentState.strategyWeights) : {};
      const recentClosedTrades = await storage.getClosedTrades(currentEngineUserId());
      const todayTrades = await storage.getTradesForTorontoDay(
        torontoTodayYmd(),
        currentEngineUserId(),
      );
      const currentTorontoHour = getTorontoHour();
      let momentumTradesThisHour = countTradesForStrategyInTorontoHour(
        todayTrades,
        "momentum",
        currentTorontoHour,
      );
      const dailyTradeTargetState = buildDailyTradeTargetState(todayTrades.length);
      maybeLogDailyTradeTargetState(dailyTradeTargetState);
      const opportunityModel = await getLatestSignalOpportunityModelForRuntime(currentEngineUserId());

      openBotCount = await evaluateAndExecuteRaynerRsiPullbacks({
        openBotCount,
        todayTrades,
        entryGuardAllowed: entryGuard.allowed,
        paperExecutionGate,
      });
      openBotCount = await evaluateAndExecuteIbsDailyMeanReversion({
        openBotCount,
        entryGuardAllowed: entryGuard.allowed,
        paperExecutionGate,
      });

      const symbols: string[] = [
        ...(isOpen ? WATCHLIST_STOCKS : []),
        ...CRYPTO_SYMBOLS,
      ];
      const rsRankings =
        RS_FILTER_ENABLED && isOpen
          ? await getRSRankings(WATCHLIST_STOCKS, currentEngineUserId()).catch((error) => {
            console.warn(`[RS] Failed to refresh relative-strength rankings: ${error instanceof Error ? error.message : String(error)}`);
            return new Map<string, RelativeStrengthRanking>();
          })
          : new Map<string, RelativeStrengthRanking>();

      const tickGateCounters: GateCounters = createGateCounters();

      for (const symbol of symbols) {
        const priceData = symbol.includes("/")
          ? cachedCryptoData[symbol]
          : cachedStockData[symbol];
        if (!priceData || priceData.price === 0) continue;

        // Symbol exclusion gate — fast path before any signal generation
        if (isSymbolExcluded(symbol)) {
          incrementGateCounter(tickGateCounters, "rejected_excluded_symbol");
          continue;
        }

        // No new US stock/option entries late in the session; persist filtered rows
        // instead of going silent so the dashboard explains why entries stopped.
        const stockEntryCutoffActive = !symbol.includes("/") &&
          (isAfterStockEntryCutoff() || isPreCloseEodWindow());

        const strategySignalFactories: Array<[string, () => StrategySignal]> = [
          ["momentum", () => momentumStrategy(priceData)],
          ["mean_reversion", () => meanReversionStrategy(priceData)],
          ["sentiment", () => sentimentStrategy(priceData)],
        ];
        if (!symbol.includes("/")) {
          strategySignalFactories.push(["options", () => optionsStrategy(priceData)]);
        }
        const strategySignals: StrategySignal[] = [];
        for (const [strategyName, buildSignal] of strategySignalFactories) {
          if (getDisabledStrategyReason(strategyName)) {
            logDisabledStrategySkip(strategyName);
            continue;
          }
          strategySignals.push(buildSignal());
        }
        const marketRegime = getSymbolMarketRegime(symbol);
        maybeLogRegimeDebug(symbol, marketRegime);
        const relativeStrength = !symbol.includes("/") ? rsRankings.get(symbol) ?? null : null;
        const tradingViewIndicators = getTradingViewIndicatorSnapshot(symbol);
        const evaluatedSignals = await Promise.all(strategySignals.map(async (sig) => {
          const runtimeNotes: string[] = [];
          if (relativeStrength && relativeStrength.tier !== "neutral") {
            runtimeNotes.push(
              `RS ${relativeStrength.tier} ${relativeStrength.vsSpyDelta >= 0 ? "+" : ""}${relativeStrength.vsSpyDelta.toFixed(2)}% vs SPY`,
            );
          }
          const currentRegime = resolveRegimeGuardLabel(marketRegime);
          const isUncertainRegime =
            currentRegime === "uncertain" || currentRegime === "insufficient_data";
          if (sig.strategy === "options") {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [${OPTIONS_EXECUTION_SUSPENDED_REASON}]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "execution_blocked" as const,
              direction: blockedSignal.direction,
              strength: blockedSignal.strength,
              mlProbability: null,
              reason: appendRegimeContext(
                `EXECUTION BLOCKED: ${OPTIONS_EXECUTION_SUSPENDED_REASON}. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          if (stockEntryCutoffActive) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [Stock entry cutoff after ${String(STOCK_ENTRY_CUTOFF_HOUR).padStart(2, "0")}:${String(STOCK_ENTRY_CUTOFF_MINUTE).padStart(2, "0")} ET]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: null,
              reason: appendRegimeContext(
                `FILTERED: Late-day stock entry cutoff. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          if (shouldApplyOptionsMasterLock(sig)) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [Options master lock: set OPTIONS_MASTER_ENABLE=true to enable]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: null,
              reason: appendRegimeContext(
                `FILTERED: Options master lock: set OPTIONS_MASTER_ENABLE=true to enable. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          const paperStrategyDecision = assessPaperStrategyExecution(paperExecutionGate, sig.strategy);
          if (!paperStrategyDecision.allowed) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [Paper activation gate: ${paperStrategyDecision.reason}]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "execution_blocked" as const,
              direction: blockedSignal.direction,
              strength: blockedSignal.strength,
              mlProbability: null,
              reason: appendRegimeContext(
                `EXECUTION BLOCKED: ${paperStrategyDecision.reason}. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          if (
            BLOCK_MEAN_REVERSION_OPTIONS_UNCERTAIN &&
            sig.strategy === "mean_reversion" &&
            wouldRouteSignalToListedOptions(sig) &&
            isUncertainRegime
          ) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [Mean reversion options blocked in ${currentRegime} regime]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: null,
              reason: appendRegimeContext(
                `FILTERED: Mean reversion options blocked: regime=${currentRegime}. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          // Strategy gate: symbol exclusion, strict momentum, regime confidence, uncertain+high-vol
          const strategyGateAssessment = assessConfiguredStrategyGate({
            symbol,
            strategy: sig.strategy,
            direction: sig.direction as "bullish" | "bearish" | "neutral",
            price: {
              rsi: priceData.rsi,
              changePct: priceData.changePct,
              volume: priceData.volume,
            },
            regime: marketRegime,
          });
          incrementGateCounter(tickGateCounters, strategyGateAssessment.code);
          if (!strategyGateAssessment.allowed) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [${strategyGateAssessment.reason}]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: null,
              reason: appendRegimeContext(
                `FILTERED: ${strategyGateAssessment.reason}. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }

          if (sig.strategy === "options" && getTorontoHour() >= OPTIONS_CUTOFF_HOUR) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [Options cutoff: past ${OPTIONS_CUTOFF_HOUR}:00 ET]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: null,
              reason: appendRegimeContext(
                `FILTERED: Options cutoff: past ${OPTIONS_CUTOFF_HOUR}:00 ET. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          const momentumOverrideActive =
            sig.strategy === "momentum" &&
            marketRegime?.regime === "uncertain" &&
            sig.strength >= MOMENTUM_OVERRIDE_THRESHOLD;
          if (momentumOverrideActive) {
            runtimeNotes.push(
              `Strong momentum override (${Math.round(MOMENTUM_OVERRIDE_THRESHOLD * 100)}%+)`,
            );
          }
          const tradingViewRuntimeNote = buildTradingViewRuntimeNote(tradingViewIndicators);
          if (tradingViewRuntimeNote) {
            runtimeNotes.push(tradingViewRuntimeNote);
          }
          if (
            MOMENTUM_TV_VETO_ENABLED &&
            doesTradingViewConfluenceOpposeSignal(sig, tradingViewIndicators)
          ) {
            const vetoConfluenceScore = tradingViewIndicators?.confluenceScore ?? 0;
            const vetoConfluenceBias = tradingViewIndicators?.confluenceBias ?? "neutral";
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [Momentum veto: TV confluence ${vetoConfluenceScore.toFixed(2)} opposes ${sig.direction} signal]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: null,
              reason: appendRegimeContext(
                `FILTERED: Momentum veto from TradingView confluence (${Math.round(Math.abs(vetoConfluenceScore) * 100)}% ${vetoConfluenceBias}). ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          if (
            sig.strategy === "momentum" &&
            MOMENTUM_MESSY_REGIME_HOURLY_CAP > 0 &&
            isMessyMomentumRegime(marketRegime) &&
            momentumTradesThisHour >= MOMENTUM_MESSY_REGIME_HOURLY_CAP
          ) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [Momentum hourly cap reached: ${momentumTradesThisHour}/${MOMENTUM_MESSY_REGIME_HOURLY_CAP} in messy regime]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: null,
              reason: appendRegimeContext(
                `FILTERED: Momentum hourly cap reached (${momentumTradesThisHour}/${MOMENTUM_MESSY_REGIME_HOURLY_CAP}) in ${marketRegime?.summary ?? "messy regime"}. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot: null,
            };
          }
          const mlFeatures = await buildFeatureVectorWithNim({
            signal: sig,
            price: priceData,
            marketRegime,
            tradingViewIndicators,
            macroRegime: latestMarketIntelligence?.macro ?? null,
            cryptoRegime: latestMarketIntelligence?.crypto ?? null,
            asOfDate: new Date().toISOString(),
            spyChange5dPct: getSpyFiveDayChangePct(),
            vixLevel: null,
            fedStance: latestMarketIntelligence?.macro?.summary ?? null,
            skipLiveNim: shouldSkipLiveNimFeatures,
          });
          const heuristicPrediction = predictSignalProbability(mlFeatures);
          const logisticPrediction = latestMlModel
            ? predictSignalProbabilityFromModel(mlFeatures, latestMlModel)
            : null;
          let shadowSnapshot = chooseLiveMlPrediction(
            runtimeConfig.liveModel,
            heuristicPrediction,
            logisticPrediction,
            marketRegime,
          );
          let livePrediction = shadowSnapshot.livePrediction;
          let explorationTrade = false;
          const explorationRate =
            marketRegime?.regime === "uncertain"
              ? dailyTradeTargetState?.uncertainExplorationRate ?? ML_UNCERTAIN_EXPLORATION_RATE
              : dailyTradeTargetState?.explorationRate ?? ML_EXPLORATION_RATE;
          if (
            mlGateEnabled &&
            runtimeConfig.liveModel === "logistic-v1" &&
            shadowSnapshot.logisticDecision === "skip" &&
            shadowSnapshot.heuristicDecision === "trade" &&
            explorationRate > 0 &&
            Math.random() < explorationRate
          ) {
            explorationTrade = true;
            livePrediction = heuristicPrediction;
            shadowSnapshot = {
              ...shadowSnapshot,
              liveModel: heuristicPrediction.model,
              livePrediction,
              liveDecision: "trade",
              agreedOnDecision: false,
              bypassReason: `Exploration override (${Math.round(explorationRate * 100)}%)`,
            };
          }
          if (shadowSnapshot.bypassReason) {
            runtimeNotes.push(shadowSnapshot.bypassReason);
          }
          const opportunityPrediction = scoreSignalOpportunityFromModel(mlFeatures, opportunityModel);
          if (opportunityPrediction) {
            shadowSnapshot = {
              ...shadowSnapshot,
              opportunityPrediction,
            };
          }
          if (mlSizerEnabled && logisticPrediction) {
            const confidenceMultiplier = clampNumber(
              logisticPrediction.confidenceMultiplier ?? 1,
              0.5,
              1.5,
            );
            livePrediction = {
              ...livePrediction,
              confidenceMultiplier,
              summary: `${livePrediction.summary}; logistic sizing x${confidenceMultiplier.toFixed(1)}`,
            };
            shadowSnapshot = {
              ...shadowSnapshot,
              livePrediction,
            };
            runtimeNotes.push(`ML sizer x${confidenceMultiplier.toFixed(1)} from ${logisticPrediction.model}`);
          }
          const kronosCheck = await checkSignalWithKronos({
            userId: currentEngineUserId(),
            symbol: sig.symbol,
            baseSymbol: sig.baseSymbol,
            assetType: sig.assetType ?? (sig.symbol.includes("/") ? "crypto" : "stock"),
            strategy: sig.strategy,
            direction: sig.direction,
            referencePrice: sig.referencePrice ?? priceData.price,
          });
          shadowSnapshot = {
            ...shadowSnapshot,
            kronos: kronosCheck.snapshot,
          };
          if (kronosCheck.snapshot.status !== "disabled") {
            runtimeNotes.push(`Kronos ${kronosCheck.snapshot.status}: ${kronosCheck.snapshot.gateAction}`);
          }
          const estimatedExpectedValuePct =
            livePrediction.probability * TAKE_PROFIT_PCT -
            (1 - livePrediction.probability) * STOP_LOSS_PCT;
          if (mlGateEnabled && estimatedExpectedValuePct < TRADE_MIN_EXPECTED_VALUE_PCT) {
            const blockedSignal: StrategySignal = {
              ...sig,
              reason: `${sig.reason} [EV ${(estimatedExpectedValuePct * 100).toFixed(2)}% below ${(TRADE_MIN_EXPECTED_VALUE_PCT * 100).toFixed(2)}% floor]`,
              relativeStrengthTier: relativeStrength?.tier ?? "neutral",
              relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            };
            return {
              signal: blockedSignal,
              allowed: false,
              status: "filtered" as const,
              direction: "neutral" as const,
              strength: 0,
              mlProbability: livePrediction.probability,
              reason: appendRegimeContext(
                `FILTERED: Expected value below floor. ${blockedSignal.reason}`,
                marketRegime,
              ),
              shadowSnapshot,
            };
          }
          if (mlGateEnabled && sig.strategy === "momentum") {
            const momentumProbabilityFloor = sig.symbol.includes("/")
              ? CRYPTO_MOMENTUM_MIN_ML_PROBABILITY
              : MOMENTUM_MIN_ML_PROBABILITY;
            if (livePrediction.probability < momentumProbabilityFloor) {
              const blockedSignal: StrategySignal = {
                ...sig,
                reason: `${sig.reason} [Momentum ML ${(livePrediction.probability * 100).toFixed(0)}% below ${(momentumProbabilityFloor * 100).toFixed(0)}% floor]`,
                relativeStrengthTier: relativeStrength?.tier ?? "neutral",
                relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
              };
              return {
                signal: blockedSignal,
                allowed: false,
                status: "filtered" as const,
                direction: "neutral" as const,
                strength: 0,
                mlProbability: livePrediction.probability,
                reason: appendRegimeContext(
                  `FILTERED: Momentum ML probability below floor. ${blockedSignal.reason}`,
                  marketRegime,
                ),
                shadowSnapshot,
              };
            }
          }
          const signalWithMl: StrategySignal = {
            ...sig,
            reason: `${sig.reason} [ML ${runtimeConfig.mlRole} ${(livePrediction.probability * 100).toFixed(0)}%]${
              runtimeNotes.length > 0 ? ` [${runtimeNotes.join(" | ")}]` : ""
            }`,
            mlPrediction: livePrediction,
            mlFeatures,
            explorationTrade,
            regimeOverride: momentumOverrideActive,
            relativeStrengthTier: relativeStrength?.tier ?? "neutral",
            relativeStrengthDelta: relativeStrength?.vsSpyDelta ?? null,
            paperActivationId: paperStrategyDecision.activation?.id ?? null,
            kronosCheck,
          };
          if (!kronosCheck.allowed) {
            const status = kronosCheck.snapshot.gateAction === "block" ? "filtered" as const : "execution_blocked" as const;
            const prefix = status === "filtered" ? "FILTERED" : "EXECUTION BLOCKED";
            return {
              signal: signalWithMl,
              allowed: false,
              status,
              direction: status === "filtered" ? ("neutral" as const) : signalWithMl.direction,
              strength: status === "filtered" ? 0 : signalWithMl.strength,
              mlProbability: livePrediction.probability,
              reason: appendRegimeContext(
                `${prefix}: ${kronosCheck.snapshot.reason}. ${signalWithMl.reason}`,
                marketRegime,
              ),
              shadowSnapshot,
            };
          }
          const compatibility = momentumOverrideActive
            ? { allowed: true, reason: null }
            : assessStrategyCompatibility(sig.strategy, marketRegime, sig.strength);
          const mlAllowsTrade = !mlGateEnabled || livePrediction.decision === "allow";
          if (compatibility.allowed && mlAllowsTrade) {
            const executionFeasibility = assessImmediateExecutionFeasibility({
              signal: signalWithMl,
              marketRegime,
              strategyWeights,
              recentClosedTrades,
              nowIso: new Date().toISOString(),
              minEffectiveConfidenceOverride: dailyTradeTargetState?.minEffectiveConfidence,
              relativeStrength,
            });
            if (!executionFeasibility.allowed) {
              return {
                signal: signalWithMl,
                allowed: false,
                status: "execution_blocked" as const,
                direction: signalWithMl.direction,
                strength: signalWithMl.strength,
                mlProbability: livePrediction.probability,
                reason: appendRegimeContext(
                  `EXECUTION BLOCKED: ${executionFeasibility.reason}. ${signalWithMl.reason}`,
                  marketRegime,
                ),
                shadowSnapshot,
              };
            }
            return {
              signal: signalWithMl,
              allowed: true,
              status: "candidate" as const,
              direction: signalWithMl.direction,
              strength: signalWithMl.strength,
              mlProbability: livePrediction.probability,
              reason: appendRegimeContext(signalWithMl.reason, marketRegime),
              shadowSnapshot,
            };
          }

          const blockReason = !compatibility.allowed
            ? compatibility.reason
            : livePrediction.summary;
          return {
            signal: signalWithMl,
            allowed: false,
            status: "filtered" as const,
            direction: "neutral" as const,
            strength: 0,
            mlProbability: livePrediction.probability,
            reason: appendRegimeContext(
              `FILTERED: ${blockReason}. ${signalWithMl.reason}`,
              marketRegime,
            ),
            shadowSnapshot,
          };
        }));

        const signalsToPersist = !entryGuard.allowed
          ? evaluatedSignals.map((evaluated) => {
            if (evaluated.status !== "candidate") {
              return evaluated;
            }
            return {
              ...evaluated,
              allowed: false,
              status: "execution_blocked" as const,
              reason: appendRegimeContext(
                `EXECUTION BLOCKED: Entry guard active [${entryGuard.reason}]. ${evaluated.reason}`,
                marketRegime,
              ),
            };
          })
          : evaluatedSignals;

        // Always persist signals (do not skip when max open trades — that hid all signals)
        for (const evaluated of signalsToPersist) {
          try {
            const entryTime = new Date().toISOString();
            if (evaluated.shadowSnapshot) {
              const shadowEvaluation = await storage.createShadowEvaluation({
                tradeId: null,
                symbol: evaluated.signal.symbol,
                strategy: evaluated.signal.strategy,
                direction: evaluated.signal.direction,
                strength: evaluated.signal.strength,
                liveModel: evaluated.shadowSnapshot.liveModel,
                liveProbability: evaluated.shadowSnapshot.livePrediction.probability,
                liveDecision: evaluated.shadowSnapshot.liveDecision,
                heuristicProbability: evaluated.shadowSnapshot.heuristicPrediction.probability,
                heuristicDecision: evaluated.shadowSnapshot.heuristicDecision,
                logisticProbability: evaluated.shadowSnapshot.logisticPrediction?.probability ?? null,
                logisticDecision:
                  evaluated.shadowSnapshot.logisticDecision === "unknown"
                    ? null
                    : evaluated.shadowSnapshot.logisticDecision,
                agreedOnDecision: evaluated.shadowSnapshot.agreedOnDecision ? 1 : 0,
                outcome: null,
                pnl: null,
                entryTime,
                resolvedAt: null,
              }, currentEngineUserId());
              evaluated.signal.shadowEvaluationId = shadowEvaluation.id;
            }

            // Generate ensemble prediction for learning/explainability
            // This is fire-and-forget and won't block signal persistence
            if (evaluated.signal.mlFeatures && evaluated.signal.direction !== "neutral") {
              void generateEnsemblePrediction(
                currentEngineUserId(),
                evaluated.signal.symbol,
                evaluated.signal.strategy,
                evaluated.signal.direction,
                evaluated.signal.mlFeatures,
              ).catch((error) => {
                console.warn(
                  `[ENSEMBLE] Failed to generate ensemble prediction for ${evaluated.signal.symbol}:`,
                  error instanceof Error ? error.message : String(error),
                );
              });
            }

            await storage.createSignal({
              symbol: evaluated.signal.symbol,
              strategy: evaluated.signal.strategy,
              ...buildSignalPersistenceMetadata(evaluated.signal, evaluated.shadowSnapshot),
              reason: evaluated.reason,
              ...buildSignalSnapshotFields(evaluated.signal, evaluated.status),
              timestamp: entryTime,
            }, currentEngineUserId());
          } catch (e) {
            console.error("[signals] createSignal failed:", e);
          }
        }

        // Pick best signal weighted by strategy weights
        let bestSignal: StrategySignal | null = null;
        let bestScore = 0;

        for (const evaluated of evaluatedSignals) {
          if (!evaluated.allowed) continue;
          const sig = evaluated.signal;
          const weight = getRegimeAdjustedWeight(
            strategyWeights[sig.strategy] || 0.25,
            sig.strategy,
            marketRegime,
          );
          const kronosRankMultiplier = sig.kronosCheck?.rankMultiplier ?? 1;
          const score = sig.strength * weight * (0.5 + (evaluated.mlProbability ?? 0.5) * 0.5) * kronosRankMultiplier;
          if (sig.direction !== "neutral" && score > bestScore) {
            bestScore = score;
            bestSignal = sig;
          }
        }

        // Execute if strong enough; the throttle can temporarily relax until the daily trade floor is met.
        if (
          entryGuard.allowed &&
          openBotCount < MAX_OPEN_TRADES &&
          bestSignal &&
          bestSignal.strength > TRADE_MIN_SIGNAL_STRENGTH &&
          bestSignal.direction !== "neutral"
        ) {
          const entryProbability = dailyTradeTargetState?.entryProbability ?? TRADE_ENTRY_PROBABILITY;
          if (Math.random() < entryProbability) {
            const created = await executeTrade(bestSignal, priceData, {
              minEffectiveConfidenceOverride: dailyTradeTargetState?.minEffectiveConfidence,
              minSignalStrengthOverride: TRADE_MIN_SIGNAL_STRENGTH,
              paperExecutionGate,
            });
            if (created) {
              openBotCount += 1;
              if (
                bestSignal.strategy === "momentum" &&
                getTorontoHour(new Date(created.timestamp)) === currentTorontoHour &&
                isMessyMomentumRegime(marketRegime)
              ) {
                momentumTradesThisHour += 1;
              }
            }
          }
        }
      }
    } catch (error) {
      console.error("Trading engine error:", error);
    } finally {
      tradingTickRunning = false;
    }
  }, ENGINE_TICK_INTERVAL_MS);

  pendingCloseInterval = setInterval(() => {
    void checkPendingCloseOrders().catch((error) => {
      console.warn(`[CLOSE MONITOR] Poll failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, PENDING_CLOSE_POLL_MS);
}

export function stopTradingEngine() {
  if (tradingInterval) {
    clearInterval(tradingInterval);
    tradingInterval = null;
    tradingTickRunning = false;
    console.log("Trading engine stopped");
  }
  if (pendingCloseInterval) {
    clearInterval(pendingCloseInterval);
    pendingCloseInterval = null;
  }
  alpacaMarketStream.stopMarketDataStreams();
}

// ============================================================
// PUBLIC API
// ============================================================

export interface EngineRuntimeSnapshot {
  userId: number | null;
  updatedAt: string;
  marketData: { stocks: PriceData[]; crypto: PriceData[] };
  primaryMarketRegime: MarketRegimeSnapshot | null;
  marketIntelligence: MarketIntelligenceSnapshot | null;
  watchlistConfig: ReturnType<typeof getWatchlistConfig>;
  historicalPriceSeries: Record<string, number[]>;
  dynamicExitSnapshots: Record<string, DynamicExitThresholds | null>;
  entryGuard: EntryGuardSnapshot;
  paperExecutionGate: PaperExecutionGateSnapshot;
  circuitBreaker: Awaited<ReturnType<typeof getCircuitBreakerStatus>>;
  wsStatus: ReturnType<typeof alpacaMarketStream.getMarketDataStreamHealth>;
}

export function getMarketData(): { stocks: PriceData[]; crypto: PriceData[] } {
  return {
    stocks: WATCHLIST_STOCKS.map(s => cachedStockData[s]).filter(Boolean),
    crypto: CRYPTO_SYMBOLS.map(s => cachedCryptoData[s]).filter(Boolean),
  };
}

export function getSymbolMarketRegime(symbol: string): MarketRegimeSnapshot | null {
  const normalizedSymbol = symbol.trim().toUpperCase();
  const underlyingSymbol = resolveUnderlyingSymbolKey(normalizedSymbol);
  const cached =
    cachedMarketRegimes[normalizedSymbol] ??
    cachedMarketRegimes[underlyingSymbol];
  if (cached) return cached;

  const bars =
    historicalRegimeBars[normalizedSymbol] ??
    historicalRegimeBars[underlyingSymbol];
  if (!bars || bars.length === 0) {
    if (!persistedPrimaryRegimeFallback) return null;
    const fallback = cloneRegimeFallbackForSymbol(persistedPrimaryRegimeFallback, normalizedSymbol);
    cachedMarketRegimes[normalizedSymbol] = fallback;
    return fallback;
  }

  const computed = classifyMarketRegime(normalizedSymbol, bars, new Date().toISOString());
  if (isInsufficientRegimeSnapshot(computed) && persistedPrimaryRegimeFallback) {
    const fallback = cloneRegimeFallbackForSymbol(persistedPrimaryRegimeFallback, normalizedSymbol);
    cachedMarketRegimes[normalizedSymbol] = fallback;
    return fallback;
  }
  cachedMarketRegimes[normalizedSymbol] = computed;
  return computed;
}

export function getPrimaryMarketRegime(): MarketRegimeSnapshot | null {
  return (
    getSymbolMarketRegime("SPY") ??
    getSymbolMarketRegime(WATCHLIST_STOCKS[0] ?? "") ??
    null
  );
}

export function getHistoricalPriceSeries(symbol: string): number[] {
  return historicalBars[symbol] ? [...historicalBars[symbol]!] : [];
}

function getSpyFiveDayChangePct(): number | null {
  const prices = historicalBars.SPY ?? historicalBars.SPYUSD ?? [];
  if (prices.length < 2) return null;
  const lookbackIndex = Math.max(0, prices.length - 6);
  const start = prices[lookbackIndex];
  const end = prices[prices.length - 1];
  if (!Number.isFinite(start) || !Number.isFinite(end) || !start || start <= 0) return null;
  return round2(((end - start) / start) * 100);
}

export function getDynamicExitSnapshot(symbol: string): DynamicExitThresholds | null {
  const priceData = getSymbolPrice(symbol);
  if (!priceData) return null;
  return deriveDynamicExitThresholds({
    price: priceData.price,
    atr: priceData.atr,
    baseStopLossPct: STOP_LOSS_PCT,
    baseTakeProfitPct: TAKE_PROFIT_PCT,
    atrStopMultiplier: TRADE_ATR_STOP_MULTIPLIER,
    rewardRiskRatio: TRADE_TAKE_PROFIT_RR,
  });
}

export function getWatchlistConfig() {
  return {
    stocks: [...WATCHLIST_STOCKS],
    crypto: [...CRYPTO_SYMBOLS],
    optionsEnabled: OPTIONS_TRADING_ENABLED && !OPTIONS_EXECUTION_SUSPENDED,
    optionsExecutionSuspended: OPTIONS_EXECUTION_SUSPENDED,
    optionsExecutionSuspendedReason: OPTIONS_EXECUTION_SUSPENDED_REASON,
    preferListedOptions: PREFER_LISTED_OPTIONS,
    maxOptionContracts: MAX_OPTION_CONTRACTS,
    disabledStrategies: Array.from(DISABLED_STRATEGIES),
    raynerRsiPullback: {
      enabled: RAYNER_RSI_PULLBACK_ENABLED,
      symbols: [...RAYNER_RSI_PULLBACK_SYMBOLS],
      entryRsi: RAYNER_RSI_PULLBACK_ENTRY_RSI,
      exitRsi: RAYNER_RSI_PULLBACK_EXIT_RSI,
      smaPeriod: RAYNER_RSI_PULLBACK_SMA_PERIOD,
      maxHoldDays: RAYNER_RSI_PULLBACK_MAX_HOLD_DAYS,
      maxOpen: RAYNER_RSI_PULLBACK_MAX_OPEN,
      allowOvernight: RAYNER_RSI_PULLBACK_ALLOW_OVERNIGHT,
    },
    symbolSource:
      process.env.TRADE_WATCHLIST?.trim() || process.env.WATCHLIST_STOCKS?.trim()
        ? "environment"
        : "defaults",
    cryptoSource:
      process.env.TRADE_CRYPTO_SYMBOLS?.trim() ||
      process.env.WATCHLIST_CRYPTO?.trim() ||
      process.env.CRYPTO_SYMBOLS?.trim()
        ? "environment"
        : "defaults",
  };
}

export async function getEngineRuntimeSnapshot(): Promise<EngineRuntimeSnapshot> {
  const symbols = Array.from(new Set([
    ...WATCHLIST_STOCKS,
    ...CRYPTO_SYMBOLS,
    ...Object.keys(cachedOptionMarks),
    ...Object.keys(historicalBars),
  ]));
  const historicalPriceSeries = Object.fromEntries(
    symbols.map((symbol) => [symbol, getHistoricalPriceSeries(symbol)]),
  );
  const dynamicExitSnapshots = Object.fromEntries(
    symbols.map((symbol) => [symbol, getDynamicExitSnapshot(symbol)]),
  );

  return {
    userId: getActiveTradingEngineUserId(),
    updatedAt: new Date().toISOString(),
    marketData: getMarketData(),
    primaryMarketRegime: getPrimaryMarketRegime(),
    marketIntelligence: latestMarketIntelligence,
    watchlistConfig: getWatchlistConfig(),
    historicalPriceSeries,
    dynamicExitSnapshots,
    entryGuard: await getEntryGuardStatus(),
    paperExecutionGate: await loadCurrentPaperExecutionGate(),
    circuitBreaker: await getCircuitBreakerStatus(),
    wsStatus: alpacaMarketStream.getMarketDataStreamHealth(),
  };
}

function currentExposurePositions(openTrades: Trade[]): Array<{ symbol: string; marketValue: number }> {
  const exposures = new Map<string, { symbol: string; marketValue: number }>();

  for (const pos of cachedAlpacaPositions) {
    const marketValue = Math.abs(parseFloat(pos.market_value));
    if (!Number.isFinite(marketValue) || marketValue <= 0) continue;
    exposures.set(normalizeBrokerSymbol(pos.symbol), {
      symbol: pos.symbol,
      marketValue,
    });
  }

  for (const trade of openTrades) {
    const key = normalizeBrokerSymbol(trade.symbol);
    if (exposures.has(key)) continue;
    const priceData = getSymbolPrice(trade.symbol);
    if (!priceData) continue;
    const marketValue =
      trade.type === "option"
        ? Math.abs(trade.quantity * priceData.price * OPTION_MULTIPLIER)
        : Math.abs(trade.quantity * priceData.price);
    if (!Number.isFinite(marketValue) || marketValue <= 0) continue;
    exposures.set(key, {
      symbol: trade.symbol,
      marketValue,
    });
  }

  return Array.from(exposures.values());
}

function resolveCanonicalCryptoSymbol(symbol: string): string {
  const normalized = normalizeBrokerSymbol(symbol);
  return CRYPTO_SYMBOLS.find((cryptoSymbol) => normalizeBrokerSymbol(cryptoSymbol) === normalized) ?? symbol;
}

function resolveCanonicalTradeSymbolFromBrokerPosition(position: alpaca.AlpacaPosition): string {
  if (position.asset_class !== "crypto") return position.symbol;
  return resolveCanonicalCryptoSymbol(position.symbol);
}

function findCachedPriceByNormalizedSymbol(
  symbol: string,
  cache: Record<string, PriceData>,
): PriceData | null {
  const normalized = normalizeBrokerSymbol(symbol);
  if (!normalized) return null;

  for (const [cachedSymbol, priceData] of Object.entries(cache)) {
    if (normalizeBrokerSymbol(cachedSymbol) === normalized) return priceData;
  }

  return null;
}

export function getSymbolPrice(symbol: string): PriceData | null {
  const stockOrCrypto = cachedStockData[symbol] || cachedCryptoData[symbol];
  if (stockOrCrypto) return stockOrCrypto;

  const normalizedCrypto = findCachedPriceByNormalizedSymbol(symbol, cachedCryptoData);
  if (normalizedCrypto) return normalizedCrypto;

  const normalizedStock = findCachedPriceByNormalizedSymbol(symbol, cachedStockData);
  if (normalizedStock) return normalizedStock;

  const mark = cachedOptionMarks[symbol];
  if (mark != null && mark > 0) return syntheticPriceFromMark(symbol, mark);
  return null;
}
