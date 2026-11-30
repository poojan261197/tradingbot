import { z } from "zod";
import { DEFAULT_CRYPTO_WATCHLIST, DEFAULT_STOCK_WATCHLIST } from "./default-watchlists";
import type { IStorage } from "./storage-types";

function parseBooleanEnv(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  return normalized !== "0" && normalized !== "false" && normalized !== "no";
}

function parseFloatEnv(
  key: string,
  fallback: number,
  bounds?: { min?: number; max?: number },
): number {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  let next = parsed;
  if (bounds?.min != null) next = Math.max(bounds.min, next);
  if (bounds?.max != null) next = Math.min(bounds.max, next);
  return next;
}

function parseIntEnv(
  key: string,
  fallback: number,
  bounds?: { min?: number; max?: number },
): number {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return fallback;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  let next = parsed;
  if (bounds?.min != null) next = Math.max(bounds.min, next);
  if (bounds?.max != null) next = Math.min(bounds.max, next);
  return next;
}

export const userTuningSettingsSchema = z.object({
  tradeWatchlistStocks: z.string(),
  tradeCryptoSymbols: z.string(),
  disabledStrategies: z.array(z.string().min(1)),
  alpacaStockStreamMaxSymbols: z.number().int().min(1).max(500),
  tradeMaxPositionFraction: z.number().min(0.0001).max(1),
  tradeStopLossPct: z.number().min(0.0001).max(0.99),
  tradeTakeProfitPct: z.number().min(0.0001).max(0.99),
  tradeMaxOpenTrades: z.number().int().min(1).max(500),
  tradeBudgetConfidenceMultiplier: z.number().min(0.01).max(100),
  tradeMinSignalStrength: z.number().min(0).max(1),
  tradeMinExpectedValuePct: z.number().min(-0.05).max(0.25),
  tradeEntryProbability: z.number().min(0).max(1),
  tradeMinEffectiveConfidence: z.number().min(0).max(1),
  tradeMinDailyTarget: z.number().int().min(0).max(100),
  tradeTargetEntryProbability: z.number().min(0).max(1),
  tradeTargetMinEffectiveConfidence: z.number().min(0).max(1),
  tradeTargetMlExplorationRate: z.number().min(0).max(0.5),
  tradeTargetMlUncertainExplorationRate: z.number().min(0).max(0.5),
  tradeCorrelationLookback: z.number().int().min(10).max(60),
  tradeMaxOrderFractionOfBuyingPower: z.number().min(0.01).max(1),
  tradeCorrelationReduceAt: z.number().min(0.1).max(0.99),
  tradeMaxCorrelation: z.number().min(0.2).max(0.99),
  tradeAtrStopMultiplier: z.number().min(0.25).max(5),
  tradeTakeProfitRr: z.number().min(0.5).max(5),
  mlPredictionThreshold: z.number().min(0).max(1).default(0.55),
  mlExplorationRate: z.number().min(0).max(0.5),
  mlUncertainExplorationRate: z.number().min(0).max(0.5),
  signalNeutralBand: z.number().min(0.0001).max(0.05),
  signalLabelHorizonMinutes: z.number().int().min(5).max(60),
  signalLabelHorizonMomentumMinutes: z.number().int().min(5).max(60),
  signalLabelHorizonMeanReversionMinutes: z.number().int().min(5).max(60),
  signalLabelHorizonSentimentMinutes: z.number().int().min(5).max(60),
  signalLabelHorizonOptionsMinutes: z.number().int().min(5).max(60),
  signalRetentionDays: z.number().int().min(1).max(3650),
  signalRetentionEnabled: z.boolean(),
  momentumOverrideThreshold: z.number().min(0).max(1),
  momentumTvVetoEnabled: z.boolean(),
  momentumTvVetoThreshold: z.number().min(0).max(1),
  momentumMessyRegimeHourlyCap: z.number().int().min(1).max(60),
  momentumMinMlProbability: z.number().min(0).max(1),
  cryptoMomentumMinMlProbability: z.number().min(0).max(1),
  stockEntryCutoffHour: z.number().int().min(0).max(23),
  stockEntryCutoffMinute: z.number().int().min(0).max(59),
  raynerRsiPullbackEnabled: z.boolean(),
  raynerRsiPullbackSymbols: z.string(),
  raynerRsiPullbackEntryRsi: z.number().min(1).max(99),
  raynerRsiPullbackExitRsi: z.number().min(1).max(99),
  raynerRsiPullbackMaxHoldDays: z.number().int().min(1).max(60),
  raynerRsiPullbackMaxOpen: z.number().int().min(1).max(50),
  raynerRsiPullbackMaxEntriesPerDay: z.number().int().min(1).max(50),
  raynerRsiPullbackEntryWindowMinutes: z.number().int().min(1).max(390),
  raynerRsiPullbackAllowOvernight: z.boolean(),
  raynerRsiPullbackHardStopPct: z.number().min(0.01).max(0.8),
  symbolCooldownMinutes: z.number().int().min(0).max(24 * 60),
  optionsTradingEnabled: z.boolean(),
  preferListedOptions: z.boolean(),
  optionsMaxContracts: z.number().int().min(1).max(10),
  optionsMinDte: z.number().int().min(0).max(30),
  optionsMaxDte: z.number().int().min(1).max(365),
  contractDailyMax: z.number().int().min(1).max(20),
  underlyingCooldownMinutes: z.number().int().min(0).max(24 * 60),
  minHoldBeforeCloseSeconds: z.number().int().min(0).max(600),
  recoveryCloseGraceSeconds: z.number().int().min(0).max(3600),
  recoveryImportAllowSameDaySymbol: z.boolean(),
  optionsCutoffHour: z.number().int().min(0).max(23),
  regimeLookbackDays: z.number().int().min(10).max(50),
  volatilityThreshold: z.number().min(0.005).max(0.2),
  optionsUncertainMinSignalStrength: z.number().min(0.3).max(1),
  blockMeanReversionInUncertain: z.boolean(),
  blockMeanReversionOptionsUncertain: z.boolean(),
  circuitBreakerEnabled: z.boolean(),
  circuitBreakerDailyLossPct: z.number().min(0.001).max(0.25),
  circuitBreakerDailyLossAmount: z.number().min(0).max(1_000_000_000),
  circuitBreakerConsecutiveLossMinDailyLoss: z.number().min(0).max(1_000_000_000),
  circuitBreakerConsecutiveLosses: z.number().int().min(1).max(20),
  circuitBreakerMaxManualResetsPerDay: z.number().int().min(0).max(20),
  circuitBreakerCooldownMinutes: z.number().int().min(1).max(1440),
  breakerResetCooldownMinutes: z.number().int().min(0).max(240),
  startupWarmupSeconds: z.number().int().min(0).max(1800),
  restartEntryBlockMinutes: z.number().int().min(0).max(240),
  kellyFraction: z.number().min(0).max(1),
  maxSectorExposure: z.number().min(0.05).max(1),
});
const partialUserTuningSettingsSchema = userTuningSettingsSchema.partial();

export type UserTuningSettings = z.infer<typeof userTuningSettingsSchema>;

const DEFAULT_DISABLED_STRATEGIES = ["sentiment", "momentum", "options", "mean_reversion"] as const;

function parseStringListEnv(key: string, fallback: readonly string[]): string[] {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return [...fallback];
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function getDefaultUserTuningSettings(): UserTuningSettings {
  return {
    tradeWatchlistStocks:
      process.env.TRADE_WATCHLIST?.trim() ||
      process.env.WATCHLIST_STOCKS?.trim() ||
      DEFAULT_STOCK_WATCHLIST.join(","),
    tradeCryptoSymbols:
      process.env.TRADE_CRYPTO_SYMBOLS?.trim() ||
      process.env.WATCHLIST_CRYPTO?.trim() ||
      process.env.CRYPTO_SYMBOLS?.trim() ||
      DEFAULT_CRYPTO_WATCHLIST.join(","),
    disabledStrategies: parseStringListEnv("DISABLED_STRATEGIES", DEFAULT_DISABLED_STRATEGIES),
    alpacaStockStreamMaxSymbols: parseIntEnv("ALPACA_STOCK_STREAM_MAX_SYMBOLS", 30, {
      min: 1,
      max: 500,
    }),
    tradeMaxPositionFraction: parseFloatEnv("TRADE_MAX_POSITION_FRACTION", 0.05, {
      min: 0.0001,
      max: 1,
    }),
    tradeStopLossPct: parseFloatEnv("TRADE_STOP_LOSS_PCT", 0.03, { min: 0.0001, max: 0.99 }),
    tradeTakeProfitPct: parseFloatEnv("TRADE_TAKE_PROFIT_PCT", 0.06, { min: 0.0001, max: 0.99 }),
    tradeMaxOpenTrades: parseIntEnv("TRADE_MAX_OPEN_TRADES", 5, { min: 1, max: 500 }),
    tradeBudgetConfidenceMultiplier: parseFloatEnv("TRADE_BUDGET_CONFIDENCE_MULTIPLIER", 2, {
      min: 0.01,
      max: 100,
    }),
    tradeMinSignalStrength: parseFloatEnv("TRADE_MIN_SIGNAL_STRENGTH", 0.35, { min: 0, max: 1 }),
    tradeMinExpectedValuePct: parseFloatEnv("TRADE_MIN_EXPECTED_VALUE_PCT", 0.002, {
      min: -0.05,
      max: 0.25,
    }),
    tradeEntryProbability: parseFloatEnv("TRADE_ENTRY_PROBABILITY", 0.4, { min: 0, max: 1 }),
    tradeMinEffectiveConfidence: parseFloatEnv("TRADE_MIN_EFFECTIVE_CONFIDENCE", 0.08, { min: 0, max: 1 }),
    tradeMinDailyTarget: parseIntEnv("TRADE_MIN_DAILY_TARGET", 10, { min: 0, max: 100 }),
    tradeTargetEntryProbability: parseFloatEnv("TRADE_DAILY_TARGET_ENTRY_PROBABILITY", 0.8, {
      min: 0,
      max: 1,
    }),
    tradeTargetMinEffectiveConfidence: parseFloatEnv("TRADE_DAILY_TARGET_MIN_EFFECTIVE_CONFIDENCE", 0.05, {
      min: 0,
      max: 1,
    }),
    tradeTargetMlExplorationRate: parseFloatEnv("TRADE_DAILY_TARGET_ML_EXPLORATION_RATE", 0.12, {
      min: 0,
      max: 0.5,
    }),
    tradeTargetMlUncertainExplorationRate: parseFloatEnv(
      "TRADE_DAILY_TARGET_ML_UNCERTAIN_EXPLORATION_RATE",
      0.25,
      {
        min: 0,
        max: 0.5,
      },
    ),
    tradeCorrelationLookback: parseIntEnv("TRADE_CORRELATION_LOOKBACK", 20, {
      min: 10,
      max: 60,
    }),
    tradeMaxOrderFractionOfBuyingPower: parseFloatEnv("TRADE_MAX_ORDER_FRACTION_OF_BUYING_POWER", 0.5, {
      min: 0.01,
      max: 1,
    }),
    tradeCorrelationReduceAt: parseFloatEnv("TRADE_CORRELATION_REDUCE_AT", 0.6, { min: 0.1, max: 0.99 }),
    tradeMaxCorrelation: parseFloatEnv("TRADE_MAX_CORRELATION", 0.82, { min: 0.2, max: 0.99 }),
    tradeAtrStopMultiplier: parseFloatEnv("TRADE_ATR_STOP_MULTIPLIER", 1.35, { min: 0.25, max: 5 }),
    tradeTakeProfitRr: parseFloatEnv("TRADE_TAKE_PROFIT_RR", 2, { min: 0.5, max: 5 }),
    mlPredictionThreshold: parseFloatEnv("ML_PREDICTION_THRESHOLD", 0.55, { min: 0, max: 1 }),
    mlExplorationRate: parseFloatEnv("ML_EXPLORATION_RATE", 0.05, { min: 0, max: 0.5 }),
    mlUncertainExplorationRate: parseFloatEnv("ML_UNCERTAIN_EXPLORATION_RATE", 0.15, {
      min: 0,
      max: 0.5,
    }),
    signalNeutralBand: parseFloatEnv(
      "SIGNAL_NEUTRAL_BAND",
      parseFloatEnv("SIGNAL_OUTCOME_NEUTRAL_BAND_PCT", 0.001, { min: 0.0001, max: 0.05 }),
      { min: 0.0001, max: 0.05 },
    ),
    signalLabelHorizonMinutes: parseIntEnv("SIGNAL_LABEL_HORIZON_MINUTES", 15, {
      min: 5,
      max: 60,
    }),
    signalLabelHorizonMomentumMinutes: parseIntEnv("SIGNAL_LABEL_HORIZON_MOMENTUM_MINUTES", 5, {
      min: 5,
      max: 60,
    }),
    signalLabelHorizonMeanReversionMinutes: parseIntEnv("SIGNAL_LABEL_HORIZON_MEAN_REVERSION_MINUTES", 30, {
      min: 5,
      max: 60,
    }),
    signalLabelHorizonSentimentMinutes: parseIntEnv("SIGNAL_LABEL_HORIZON_SENTIMENT_MINUTES", 60, {
      min: 5,
      max: 60,
    }),
    signalLabelHorizonOptionsMinutes: parseIntEnv("SIGNAL_LABEL_HORIZON_OPTIONS_MINUTES", 15, {
      min: 5,
      max: 60,
    }),
    signalRetentionDays: parseIntEnv("SIGNAL_RETENTION_DAYS", 14, {
      min: 1,
      max: 3650,
    }),
    signalRetentionEnabled: parseBooleanEnv("SIGNAL_RETENTION_ENABLED", true),
    momentumOverrideThreshold: parseFloatEnv("MOMENTUM_OVERRIDE_THRESHOLD", 0.8, { min: 0, max: 1 }),
    momentumTvVetoEnabled: parseBooleanEnv("MOMENTUM_TV_VETO_ENABLED", true),
    momentumTvVetoThreshold: parseFloatEnv("MOMENTUM_TV_VETO_THRESHOLD", 0.25, {
      min: 0,
      max: 1,
    }),
    momentumMessyRegimeHourlyCap: parseIntEnv("MOMENTUM_MESSY_REGIME_HOURLY_CAP", 8, {
      min: 1,
      max: 60,
    }),
    momentumMinMlProbability: parseFloatEnv("MOMENTUM_MIN_ML_PROBABILITY", 0.68, {
      min: 0,
      max: 1,
    }),
    cryptoMomentumMinMlProbability: parseFloatEnv("CRYPTO_MOMENTUM_MIN_ML_PROBABILITY", 0.72, {
      min: 0,
      max: 1,
    }),
    stockEntryCutoffHour: parseIntEnv("STOCK_ENTRY_CUTOFF_HOUR", 15, {
      min: 0,
      max: 23,
    }),
    stockEntryCutoffMinute: parseIntEnv("STOCK_ENTRY_CUTOFF_MINUTE", 30, {
      min: 0,
      max: 59,
    }),
    raynerRsiPullbackEnabled: parseBooleanEnv("RAYNER_RSI_PULLBACK_ENABLED", true),
    raynerRsiPullbackSymbols:
      process.env.RAYNER_RSI_PULLBACK_SYMBOLS?.trim() ||
      "SPY,QQQ,IWM,DIA,XLK,XLF,XLE,XLI,XLV,XLY,XLP,SMH,EWC",
    raynerRsiPullbackEntryRsi: parseFloatEnv("RAYNER_RSI_PULLBACK_ENTRY_RSI", 30, {
      min: 1,
      max: 99,
    }),
    raynerRsiPullbackExitRsi: parseFloatEnv("RAYNER_RSI_PULLBACK_EXIT_RSI", 40, {
      min: 1,
      max: 99,
    }),
    raynerRsiPullbackMaxHoldDays: parseIntEnv("RAYNER_RSI_PULLBACK_MAX_HOLD_DAYS", 10, {
      min: 1,
      max: 60,
    }),
    raynerRsiPullbackMaxOpen: parseIntEnv("RAYNER_RSI_PULLBACK_MAX_OPEN", 2, {
      min: 1,
      max: 50,
    }),
    raynerRsiPullbackMaxEntriesPerDay: parseIntEnv("RAYNER_RSI_PULLBACK_MAX_ENTRIES_PER_DAY", 1, {
      min: 1,
      max: 50,
    }),
    raynerRsiPullbackEntryWindowMinutes: parseIntEnv("RAYNER_RSI_PULLBACK_ENTRY_WINDOW_MINUTES", 120, {
      min: 1,
      max: 390,
    }),
    raynerRsiPullbackAllowOvernight: parseBooleanEnv("RAYNER_RSI_PULLBACK_ALLOW_OVERNIGHT", true),
    raynerRsiPullbackHardStopPct: parseFloatEnv("RAYNER_RSI_PULLBACK_HARD_STOP_PCT", 0.12, {
      min: 0.01,
      max: 0.8,
    }),
    symbolCooldownMinutes: parseIntEnv("SYMBOL_COOLDOWN_MINUTES", 30, { min: 0, max: 24 * 60 }),
    optionsTradingEnabled: parseBooleanEnv("OPTIONS_TRADING", false),
    preferListedOptions: parseBooleanEnv("PREFER_LISTED_OPTIONS", true),
    optionsMaxContracts: parseIntEnv("OPTIONS_MAX_CONTRACTS", 5, { min: 1, max: 10 }),
    optionsMinDte: parseIntEnv("OPTIONS_MIN_DTE", 1, { min: 0, max: 30 }),
    optionsMaxDte: parseIntEnv("OPTIONS_MAX_DTE", 60, { min: 1, max: 365 }),
    contractDailyMax: parseIntEnv("CONTRACT_DAILY_MAX", 1, { min: 1, max: 20 }),
    underlyingCooldownMinutes: parseIntEnv("UNDERLYING_COOLDOWN_MINUTES", 30, {
      min: 0,
      max: 24 * 60,
    }),
    minHoldBeforeCloseSeconds: parseIntEnv("MIN_HOLD_BEFORE_CLOSE_SECONDS", 120, {
      min: 0,
      max: 600,
    }),
    recoveryCloseGraceSeconds: parseIntEnv("RECOVERY_CLOSE_GRACE_SECONDS", 600, {
      min: 0,
      max: 3600,
    }),
    recoveryImportAllowSameDaySymbol: parseBooleanEnv("RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL", false),
    optionsCutoffHour: parseIntEnv("OPTIONS_CUTOFF_HOUR", 11, {
      min: 0,
      max: 23,
    }),
    regimeLookbackDays: parseIntEnv("REGIME_LOOKBACK_DAYS", 20, { min: 10, max: 50 }),
    volatilityThreshold: parseFloatEnv("VOLATILITY_THRESHOLD", 0.025, { min: 0.005, max: 0.2 }),
    optionsUncertainMinSignalStrength: parseFloatEnv("OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH", 0.75, {
      min: 0.3,
      max: 1,
    }),
    blockMeanReversionInUncertain: parseBooleanEnv("BLOCK_MEAN_REVERSION_IN_UNCERTAIN", true),
    blockMeanReversionOptionsUncertain: parseBooleanEnv("BLOCK_MEAN_REVERSION_OPTIONS_UNCERTAIN", true),
    circuitBreakerEnabled: parseBooleanEnv("CIRCUIT_BREAKER_ENABLED", true),
    circuitBreakerDailyLossPct: parseFloatEnv("CIRCUIT_BREAKER_DAILY_LOSS_PCT", 0.03, {
      min: 0.001,
      max: 0.25,
    }),
    circuitBreakerDailyLossAmount: parseFloatEnv("CIRCUIT_BREAKER_DAILY_LOSS_AMOUNT", 2000, {
      min: 0,
      max: 1_000_000_000,
    }),
    circuitBreakerConsecutiveLossMinDailyLoss: parseFloatEnv(
      "CIRCUIT_BREAKER_CONSECUTIVE_LOSS_MIN_DAILY_LOSS",
      2000,
      {
        min: 0,
        max: 1_000_000_000,
      },
    ),
    circuitBreakerConsecutiveLosses: parseIntEnv("CIRCUIT_BREAKER_CONSECUTIVE_LOSSES", 3, {
      min: 1,
      max: 20,
    }),
    circuitBreakerMaxManualResetsPerDay: parseIntEnv("CIRCUIT_BREAKER_MAX_MANUAL_RESETS_PER_DAY", 5, {
      min: 0,
      max: 20,
    }),
    circuitBreakerCooldownMinutes: parseIntEnv("CIRCUIT_BREAKER_COOLDOWN_MINUTES", 60, {
      min: 1,
      max: 1440,
    }),
    breakerResetCooldownMinutes: parseIntEnv("BREAKER_RESET_COOLDOWN_MINUTES", 0, {
      min: 0,
      max: 240,
    }),
    startupWarmupSeconds: parseIntEnv("STARTUP_WARMUP_SECONDS", 90, { min: 0, max: 1800 }),
    restartEntryBlockMinutes: parseIntEnv("RESTART_ENTRY_BLOCK_MINUTES", 5, { min: 0, max: 240 }),
    kellyFraction: parseFloatEnv("KELLY_FRACTION", 0.3, { min: 0, max: 1 }),
    maxSectorExposure: parseFloatEnv("MAX_SECTOR_EXPOSURE", 0.25, { min: 0.05, max: 1 }),
  };
}

export function parseStoredUserTuningSettings(settingsJson: string | null | undefined): UserTuningSettings | null {
  if (!settingsJson) return null;
  try {
    const raw = JSON.parse(settingsJson);
    if (
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      !("disabledStrategies" in raw) &&
      Array.isArray((raw as { disabled_strategies?: unknown }).disabled_strategies)
    ) {
      (raw as { disabledStrategies?: unknown }).disabledStrategies =
        (raw as { disabled_strategies: unknown }).disabled_strategies;
    }
    const parsed = partialUserTuningSettingsSchema.parse(raw);
    return userTuningSettingsSchema.parse({
      ...getDefaultUserTuningSettings(),
      ...parsed,
    });
  } catch {
    return null;
  }
}

export function serializeUserTuningSettings(settings: UserTuningSettings): string {
  return JSON.stringify({
    ...settings,
    disabled_strategies: settings.disabledStrategies,
  });
}

export function resolveEffectiveUserTuningSettings(settingsJson: string | null | undefined): UserTuningSettings {
  const base = parseStoredUserTuningSettings(settingsJson) ?? getDefaultUserTuningSettings();
  return {
    ...base,
    breakerResetCooldownMinutes: 0,
    signalRetentionEnabled: true,
  };
}

type TuningStorage = Pick<IStorage, "getUserTuningConfig" | "saveUserTuningConfig">;

export async function ensureTuningKeysExist(
  userId: number,
  storage: TuningStorage,
): Promise<UserTuningSettings> {
  const existing = await storage.getUserTuningConfig(userId);
  const defaults = getDefaultUserTuningSettings();

  let rawSettings: Record<string, unknown> = {};
  let parsedRaw = false;
  if (existing?.settingsJson) {
    try {
      const parsed = JSON.parse(existing.settingsJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        rawSettings = parsed as Record<string, unknown>;
        if (!("disabledStrategies" in rawSettings) && Array.isArray(rawSettings.disabled_strategies)) {
          rawSettings.disabledStrategies = rawSettings.disabled_strategies;
        }
        parsedRaw = true;
      }
    } catch {
      parsedRaw = false;
    }
  }

  const merged = resolveEffectiveUserTuningSettings(existing?.settingsJson);
  const missingKeys = Object.keys(defaults).filter((key) => !(key in rawSettings));
  const needsSave =
    !existing ||
    !parsedRaw ||
    missingKeys.length > 0 ||
    rawSettings.breakerResetCooldownMinutes !== 0 ||
    rawSettings.signalRetentionEnabled !== true;

  if (needsSave) {
    for (const key of missingKeys) {
      console.log(
        `[TUNING] Seeded missing key ${key} = ${String(defaults[key as keyof UserTuningSettings])} for user ${userId}`,
      );
    }
    if (rawSettings.breakerResetCooldownMinutes !== 0) {
      console.log(`[TUNING] Normalized breakerResetCooldownMinutes = 0 for user ${userId}`);
    }
    if (rawSettings.signalRetentionEnabled !== true) {
      console.log(`[TUNING] Enabled signalRetentionEnabled = true for user ${userId}`);
    }
    await storage.saveUserTuningConfig(serializeUserTuningSettings(merged), userId);
  }

  return merged;
}

export function applyUserTuningSettingsToEnv(settings: UserTuningSettings): void {
  process.env.TRADE_WATCHLIST = settings.tradeWatchlistStocks;
  process.env.TRADE_CRYPTO_SYMBOLS = settings.tradeCryptoSymbols;
  process.env.DISABLED_STRATEGIES = settings.disabledStrategies.join(",");
  process.env.ALPACA_STOCK_STREAM_MAX_SYMBOLS = String(settings.alpacaStockStreamMaxSymbols);
  process.env.TRADE_MAX_POSITION_FRACTION = String(settings.tradeMaxPositionFraction);
  process.env.TRADE_STOP_LOSS_PCT = String(settings.tradeStopLossPct);
  process.env.TRADE_TAKE_PROFIT_PCT = String(settings.tradeTakeProfitPct);
  process.env.TRADE_MAX_OPEN_TRADES = String(settings.tradeMaxOpenTrades);
  process.env.TRADE_BUDGET_CONFIDENCE_MULTIPLIER = String(settings.tradeBudgetConfidenceMultiplier);
  process.env.TRADE_MIN_SIGNAL_STRENGTH = String(settings.tradeMinSignalStrength);
  process.env.TRADE_MIN_EXPECTED_VALUE_PCT = String(settings.tradeMinExpectedValuePct);
  process.env.TRADE_ENTRY_PROBABILITY = String(settings.tradeEntryProbability);
  process.env.TRADE_MIN_EFFECTIVE_CONFIDENCE = String(settings.tradeMinEffectiveConfidence);
  process.env.TRADE_MIN_DAILY_TARGET = String(settings.tradeMinDailyTarget);
  process.env.TRADE_DAILY_TARGET_ENTRY_PROBABILITY = String(settings.tradeTargetEntryProbability);
  process.env.TRADE_DAILY_TARGET_MIN_EFFECTIVE_CONFIDENCE = String(settings.tradeTargetMinEffectiveConfidence);
  process.env.TRADE_DAILY_TARGET_ML_EXPLORATION_RATE = String(settings.tradeTargetMlExplorationRate);
  process.env.TRADE_DAILY_TARGET_ML_UNCERTAIN_EXPLORATION_RATE = String(
    settings.tradeTargetMlUncertainExplorationRate,
  );
  process.env.TRADE_CORRELATION_LOOKBACK = String(settings.tradeCorrelationLookback);
  process.env.TRADE_MAX_ORDER_FRACTION_OF_BUYING_POWER = String(settings.tradeMaxOrderFractionOfBuyingPower);
  process.env.TRADE_CORRELATION_REDUCE_AT = String(settings.tradeCorrelationReduceAt);
  process.env.TRADE_MAX_CORRELATION = String(settings.tradeMaxCorrelation);
  process.env.TRADE_ATR_STOP_MULTIPLIER = String(settings.tradeAtrStopMultiplier);
  process.env.TRADE_TAKE_PROFIT_RR = String(settings.tradeTakeProfitRr);
  process.env.ML_PREDICTION_THRESHOLD = String(settings.mlPredictionThreshold);
  process.env.ML_EXPLORATION_RATE = String(settings.mlExplorationRate);
  process.env.ML_UNCERTAIN_EXPLORATION_RATE = String(settings.mlUncertainExplorationRate);
  process.env.SIGNAL_NEUTRAL_BAND = String(settings.signalNeutralBand);
  process.env.SIGNAL_LABEL_HORIZON_MINUTES = String(settings.signalLabelHorizonMinutes);
  process.env.SIGNAL_LABEL_HORIZON_MOMENTUM_MINUTES = String(settings.signalLabelHorizonMomentumMinutes);
  process.env.SIGNAL_LABEL_HORIZON_MEAN_REVERSION_MINUTES = String(settings.signalLabelHorizonMeanReversionMinutes);
  process.env.SIGNAL_LABEL_HORIZON_SENTIMENT_MINUTES = String(settings.signalLabelHorizonSentimentMinutes);
  process.env.SIGNAL_LABEL_HORIZON_OPTIONS_MINUTES = String(settings.signalLabelHorizonOptionsMinutes);
  process.env.SIGNAL_RETENTION_DAYS = String(settings.signalRetentionDays);
  process.env.SIGNAL_RETENTION_ENABLED = settings.signalRetentionEnabled ? "true" : "false";
  process.env.MOMENTUM_OVERRIDE_THRESHOLD = String(settings.momentumOverrideThreshold);
  process.env.MOMENTUM_TV_VETO_ENABLED = settings.momentumTvVetoEnabled ? "true" : "false";
  process.env.MOMENTUM_TV_VETO_THRESHOLD = String(settings.momentumTvVetoThreshold);
  process.env.MOMENTUM_MESSY_REGIME_HOURLY_CAP = String(settings.momentumMessyRegimeHourlyCap);
  process.env.MOMENTUM_MIN_ML_PROBABILITY = String(settings.momentumMinMlProbability);
  process.env.CRYPTO_MOMENTUM_MIN_ML_PROBABILITY = String(settings.cryptoMomentumMinMlProbability);
  process.env.STOCK_ENTRY_CUTOFF_HOUR = String(settings.stockEntryCutoffHour);
  process.env.STOCK_ENTRY_CUTOFF_MINUTE = String(settings.stockEntryCutoffMinute);
  process.env.RAYNER_RSI_PULLBACK_ENABLED = settings.raynerRsiPullbackEnabled ? "true" : "false";
  process.env.RAYNER_RSI_PULLBACK_SYMBOLS = settings.raynerRsiPullbackSymbols;
  process.env.RAYNER_RSI_PULLBACK_ENTRY_RSI = String(settings.raynerRsiPullbackEntryRsi);
  process.env.RAYNER_RSI_PULLBACK_EXIT_RSI = String(settings.raynerRsiPullbackExitRsi);
  process.env.RAYNER_RSI_PULLBACK_MAX_HOLD_DAYS = String(settings.raynerRsiPullbackMaxHoldDays);
  process.env.RAYNER_RSI_PULLBACK_MAX_OPEN = String(settings.raynerRsiPullbackMaxOpen);
  process.env.RAYNER_RSI_PULLBACK_MAX_ENTRIES_PER_DAY = String(settings.raynerRsiPullbackMaxEntriesPerDay);
  process.env.RAYNER_RSI_PULLBACK_ENTRY_WINDOW_MINUTES = String(settings.raynerRsiPullbackEntryWindowMinutes);
  process.env.RAYNER_RSI_PULLBACK_ALLOW_OVERNIGHT = settings.raynerRsiPullbackAllowOvernight ? "true" : "false";
  process.env.RAYNER_RSI_PULLBACK_HARD_STOP_PCT = String(settings.raynerRsiPullbackHardStopPct);
  process.env.SYMBOL_COOLDOWN_MINUTES = String(settings.symbolCooldownMinutes);
  process.env.OPTIONS_TRADING = settings.optionsTradingEnabled ? "true" : "false";
  process.env.PREFER_LISTED_OPTIONS = settings.preferListedOptions ? "true" : "false";
  process.env.OPTIONS_MAX_CONTRACTS = String(settings.optionsMaxContracts);
  process.env.OPTIONS_MIN_DTE = String(settings.optionsMinDte);
  process.env.OPTIONS_MAX_DTE = String(settings.optionsMaxDte);
  process.env.CONTRACT_DAILY_MAX = String(settings.contractDailyMax);
  process.env.UNDERLYING_COOLDOWN_MINUTES = String(settings.underlyingCooldownMinutes);
  process.env.MIN_HOLD_BEFORE_CLOSE_SECONDS = String(settings.minHoldBeforeCloseSeconds);
  process.env.RECOVERY_CLOSE_GRACE_SECONDS = String(settings.recoveryCloseGraceSeconds);
  process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL = settings.recoveryImportAllowSameDaySymbol ? "true" : "false";
  process.env.OPTIONS_CUTOFF_HOUR = String(settings.optionsCutoffHour);
  process.env.REGIME_LOOKBACK_DAYS = String(settings.regimeLookbackDays);
  process.env.VOLATILITY_THRESHOLD = String(settings.volatilityThreshold);
  process.env.OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH = String(settings.optionsUncertainMinSignalStrength);
  process.env.BLOCK_MEAN_REVERSION_IN_UNCERTAIN = settings.blockMeanReversionInUncertain ? "true" : "false";
  process.env.BLOCK_MEAN_REVERSION_OPTIONS_UNCERTAIN = settings.blockMeanReversionOptionsUncertain ? "true" : "false";
  process.env.CIRCUIT_BREAKER_ENABLED = settings.circuitBreakerEnabled ? "true" : "false";
  process.env.CIRCUIT_BREAKER_DAILY_LOSS_PCT = String(settings.circuitBreakerDailyLossPct);
  process.env.CIRCUIT_BREAKER_DAILY_LOSS_AMOUNT = String(settings.circuitBreakerDailyLossAmount);
  process.env.CIRCUIT_BREAKER_CONSECUTIVE_LOSS_MIN_DAILY_LOSS = String(
    settings.circuitBreakerConsecutiveLossMinDailyLoss,
  );
  process.env.CIRCUIT_BREAKER_CONSECUTIVE_LOSSES = String(settings.circuitBreakerConsecutiveLosses);
  process.env.CIRCUIT_BREAKER_MAX_MANUAL_RESETS_PER_DAY = String(
    settings.circuitBreakerMaxManualResetsPerDay,
  );
  process.env.CIRCUIT_BREAKER_COOLDOWN_MINUTES = String(settings.circuitBreakerCooldownMinutes);
  process.env.BREAKER_RESET_COOLDOWN_MINUTES = String(settings.breakerResetCooldownMinutes);
  process.env.STARTUP_WARMUP_SECONDS = String(settings.startupWarmupSeconds);
  process.env.RESTART_ENTRY_BLOCK_MINUTES = String(settings.restartEntryBlockMinutes);
  process.env.KELLY_FRACTION = String(settings.kellyFraction);
  process.env.MAX_SECTOR_EXPOSURE = String(settings.maxSectorExposure);
}
