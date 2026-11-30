import { torontoDateKeyFromIso } from "@shared/toronto-time";
import type { MlModelRow } from "@shared/schema";
import { storage } from "../storage";
import { fetchHistoricalRange } from "./historical-fetcher";
import {
  buildPriceDataFromHistoricalBars,
  buildStrategySignalForPriceData,
} from "../trading-engine";
import { classifyMarketRegime, type RegimeBar } from "../regime/market-regime";
import { buildFeatureVectorWithNim, type MlFeatureVector } from "../ml/feature-engineering";
import {
  predictSignalProbability,
  predictSignalProbabilityFromModel,
  type MlPrediction,
} from "../ml/predictor";
import {
  applyExecutionCostModelToConfig,
  resolveExecutionCostModel,
} from "../research/execution-cost-model";
import type {
  BacktestConfig,
  BacktestRegimeTrend,
  BacktestRegimeType,
  BacktestRegimeVolatility,
  BacktestResult,
  BacktestRunProgress,
  BacktestStrategy,
  BacktestTrade,
  ExitReasonBacktestSummary,
  HistoricalBar,
  HistoricalDataset,
  HourBacktestSummary,
  MonthlyBacktestSummary,
  RegimeBacktestSummary,
  StrategyBacktestSummary,
  SymbolBacktestSummary,
} from "./types";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;

export interface BacktestRunOptions {
  modelOverride?: MlModelRow | null;
  mlThreshold?: number;
  modelLabel?: string;
  gateMode?: "threshold" | "rank";
  mlRole?: "gate" | "sizer";
  rankPercentile?: number;
  rankWindowDays?: number;
}

type RankScoreWindowEntry = {
  timestamp: string;
  score: number;
};

type OpenPosition = {
  symbol: string;
  assetType: "stock" | "crypto";
  strategy: BacktestStrategy;
  side: "long" | "short";
  quantity: number;
  signalTimestamp: string;
  entryTimestamp: string;
  entryDay: string;
  regime: string;
  rawEntryPrice: number;
  filledEntryPrice: number;
  stopPrice: number;
  takePrice: number;
  mlProbability: number;
  confidenceMultiplier: number;
  mlFeatures: Record<string, number>;
  entryBarCountForDay: number;
};

type PendingEntry = {
  symbol: string;
  assetType: "stock" | "crypto";
  strategy: BacktestStrategy;
  side: "long" | "short";
  signalTimestamp: string;
  signalDay: string;
  regime: string;
  mlProbability: number;
  confidenceMultiplier: number;
  mlFeatures: Record<string, number>;
};

type TimelineEntry = {
  symbol: string;
  assetType: "stock" | "crypto";
  bar: HistoricalBar;
  dataset: HistoricalDataset;
};

type DatasetReplayContext = {
  intradayBarsByDay: Map<string, HistoricalBar[]>;
  intradayIndexByTimestamp: Map<string, number>;
  priorDailyBarsByDay: Map<string, HistoricalBar[]>;
};

type RealismConfig = Required<Pick<
  BacktestConfig,
  | "marketHoursOnly"
  | "avoidOpenCloseMinutes"
  | "minBarDollarVolume"
  | "minAverageDailyDollarVolume"
  | "maxParticipationPct"
  | "volumeSlippageFactor"
>> & {
  stockEntryCutoffHourEt: number | undefined;
  stockEntryCutoffMinuteEt: number;
};

type NormalizedBacktestConfig = Omit<
  BacktestConfig,
  | "marketHoursOnly"
  | "avoidOpenCloseMinutes"
  | "minBarDollarVolume"
  | "minAverageDailyDollarVolume"
  | "maxParticipationPct"
  | "volumeSlippageFactor"
  | "stockEntryCutoffHourEt"
  | "stockEntryCutoffMinuteEt"
> & RealismConfig;
type NormalizedReplayConfig = NormalizedBacktestConfig & {
  minSignalStrength: number;
  excludeHighVolatilityRegimes: boolean;
  excludeBearishRegimes: boolean;
  allowedRegimeTypes: BacktestRegimeType[];
  allowedRegimeTrends: BacktestRegimeTrend[];
  allowedRegimeVolatilities: BacktestRegimeVolatility[];
  useAtrExits: boolean;
  atrLookback: number;
  atrStopMultiplier: number;
  atrTpMultiplier: number;
  atrMinStopPct: number;
  purpose: "production" | "data_collection";
};

const MARKET_OPEN_MINUTES = 9 * 60 + 30;
const MARKET_CLOSE_MINUTES = 16 * 60;
const REPLAY_PROGRESS_INTERVAL = 250;
const REPLAY_YIELD_INTERVAL = 25;
const marketTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const REGIME_TYPES = new Set<BacktestRegimeType>(["trending", "ranging", "uncertain"]);
const REGIME_TRENDS = new Set<BacktestRegimeTrend>(["bullish", "bearish", "sideways"]);
const REGIME_VOLATILITIES = new Set<BacktestRegimeVolatility>(["high", "normal", "low"]);

function isMeanReversionFamily(strategy: BacktestStrategy): boolean {
  return strategy === "mean_reversion" || strategy === "mean_reversion_long";
}

function normalizeAllowedValues<T extends string>(values: T[] | undefined, valid: Set<T>): T[] {
  return Array.from(new Set((values ?? []).filter((value): value is T => valid.has(value))));
}

function normalizeConfig(config: BacktestConfig): NormalizedReplayConfig {
  const strategyMlThresholds = Object.fromEntries(
    Object.entries(config.strategyMlThresholds ?? {}).map(([strategy, threshold]) => [
      strategy,
      clamp(Number(threshold), 0, 1),
    ]),
  ) as Partial<Record<BacktestStrategy, number>>;

  return {
    ...config,
    symbols: Array.from(new Set(config.symbols.map((symbol) => symbol.trim()).filter(Boolean))),
    strategies: Array.from(new Set(config.strategies)),
    mlThreshold: config.mlThreshold == null ? undefined : clamp(config.mlThreshold, 0, 1),
    strategyMlThresholds,
    minSignalStrength: clamp(config.minSignalStrength ?? 0.25, 0, 1),
    slippagePct: clamp(config.slippagePct, 0, 0.1),
    commissionPerTrade: Math.max(0, config.commissionPerTrade),
    initialCapital: Math.max(1000, config.initialCapital),
    maxOpenTrades: Math.max(1, Math.floor(config.maxOpenTrades)),
    stopLossPct: clamp(config.stopLossPct, 0.001, 0.5),
    takeProfitPct: clamp(config.takeProfitPct, 0.001, 1),
    marketHoursOnly: config.marketHoursOnly ?? true,
    avoidOpenCloseMinutes: clamp(Math.floor(config.avoidOpenCloseMinutes ?? 5), 0, 120),
    stockEntryCutoffHourEt: Number.isFinite(config.stockEntryCutoffHourEt)
      ? clamp(Math.floor(config.stockEntryCutoffHourEt as number), 0, 23)
      : undefined,
    stockEntryCutoffMinuteEt: clamp(Math.floor(config.stockEntryCutoffMinuteEt ?? 0), 0, 59),
    minBarDollarVolume: Math.max(0, config.minBarDollarVolume ?? 100_000),
    minAverageDailyDollarVolume: Math.max(0, config.minAverageDailyDollarVolume ?? 5_000_000),
    maxParticipationPct: clamp(config.maxParticipationPct ?? 0.02, 0.0001, 1),
    volumeSlippageFactor: clamp(config.volumeSlippageFactor ?? 0.002, 0, 0.1),
    excludeHighVolatilityRegimes: config.excludeHighVolatilityRegimes ?? false,
    excludeBearishRegimes: config.excludeBearishRegimes ?? false,
    allowedRegimeTypes: normalizeAllowedValues(config.allowedRegimeTypes, REGIME_TYPES),
    allowedRegimeTrends: normalizeAllowedValues(config.allowedRegimeTrends, REGIME_TRENDS),
    allowedRegimeVolatilities: normalizeAllowedValues(config.allowedRegimeVolatilities, REGIME_VOLATILITIES),
    useAtrExits: config.useAtrExits ?? false,
    atrLookback: Math.max(5, Math.floor(config.atrLookback ?? 14)),
    atrStopMultiplier: clamp(config.atrStopMultiplier ?? 1.5, 0.5, 5),
    atrTpMultiplier: clamp(config.atrTpMultiplier ?? 3.0, 0.5, 10),
    atrMinStopPct: clamp(config.atrMinStopPct ?? config.stopLossPct, 0.001, 0.5),
    purpose: config.purpose ?? "production",
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function applyEntrySlippage(price: number, side: "long" | "short", slippagePct: number): number {
  return side === "long"
    ? price * (1 + slippagePct)
    : price * (1 - slippagePct);
}

function applyExitSlippage(price: number, side: "long" | "short", slippagePct: number): number {
  return side === "long"
    ? price * (1 - slippagePct)
    : price * (1 + slippagePct);
}

function calculateGrossPnl(
  side: "long" | "short",
  quantity: number,
  entryPrice: number,
  exitPrice: number,
): number {
  const raw = side === "long"
    ? (exitPrice - entryPrice) * quantity
    : (entryPrice - exitPrice) * quantity;
  return round(raw, 2);
}

function calculateSlippageCost(
  side: "long" | "short",
  quantity: number,
  rawEntryPrice: number,
  filledEntryPrice: number,
  rawExitPrice: number,
  filledExitPrice: number,
): number {
  const entryCost = Math.abs(filledEntryPrice - rawEntryPrice) * quantity;
  const exitCost = Math.abs(filledExitPrice - rawExitPrice) * quantity;
  const directionalPenalty = side === "long" ? 1 : 1;
  return round((entryCost + exitCost) * directionalPenalty, 2);
}

function resolveQuantity(entryPrice: number, config: BacktestConfig): number {
  const notionalPerTrade = config.initialCapital / Math.max(1, config.maxOpenTrades);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0;
  return Math.max(1, Math.floor(notionalPerTrade / entryPrice));
}

function getMarketClock(iso: string): { weekday: string; minutes: number } | null {
  const parts = marketTimeFormatter.formatToParts(new Date(iso));
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  if (!weekday || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return {
    weekday,
    minutes: hour * 60 + minute,
  };
}

function isWeekdayMarketDay(weekday: string): boolean {
  return weekday !== "Sat" && weekday !== "Sun";
}

function isRegularMarketBar(assetType: "stock" | "crypto", bar: HistoricalBar, config: NormalizedBacktestConfig): boolean {
  if (assetType === "crypto" || !config.marketHoursOnly) return true;
  const clock = getMarketClock(bar.t);
  if (!clock || !isWeekdayMarketDay(clock.weekday)) return false;
  return clock.minutes >= MARKET_OPEN_MINUTES && clock.minutes <= MARKET_CLOSE_MINUTES;
}

function isEntryEligibleBar(assetType: "stock" | "crypto", bar: HistoricalBar, config: NormalizedBacktestConfig): boolean {
  if (!isRegularMarketBar(assetType, bar, config)) return false;
  if (assetType === "crypto" || !config.marketHoursOnly) return true;
  const clock = getMarketClock(bar.t);
  if (!clock) return false;
  const withinOpenCloseBuffer =
    clock.minutes >= MARKET_OPEN_MINUTES + config.avoidOpenCloseMinutes &&
    clock.minutes <= MARKET_CLOSE_MINUTES - config.avoidOpenCloseMinutes;
  if (!withinOpenCloseBuffer) return false;
  if (config.stockEntryCutoffHourEt == null) return true;
  const cutoffMinutes = config.stockEntryCutoffHourEt * 60 + config.stockEntryCutoffMinuteEt;
  return clock.minutes < cutoffMinutes;
}

function averageDailyDollarVolume(dailyBars: HistoricalBar[], lookback = 20): number {
  const rows = dailyBars.slice(-lookback).filter((bar) => Number.isFinite(bar.v) && Number.isFinite(bar.c));
  if (rows.length === 0) return 0;
  return rows.reduce((sum, bar) => sum + Math.max(0, bar.v * bar.c), 0) / rows.length;
}

function barDollarVolume(bar: HistoricalBar, fallbackPrice?: number): number {
  const price = Number.isFinite(bar.c) && bar.c > 0 ? bar.c : fallbackPrice ?? 0;
  return Math.max(0, (bar.v ?? 0) * price);
}

function orderNotional(quantity: number, price: number): number {
  return Math.max(0, quantity * price);
}

function passesLiquidityChecks(params: {
  bar: HistoricalBar;
  dailyBars: HistoricalBar[];
  quantity: number;
  price: number;
  config: NormalizedBacktestConfig;
}): boolean {
  const barDv = barDollarVolume(params.bar, params.price);
  if (barDv < params.config.minBarDollarVolume) return false;
  const averageDv = averageDailyDollarVolume(params.dailyBars);
  if (averageDv < params.config.minAverageDailyDollarVolume) return false;
  const participation = orderNotional(params.quantity, params.price) / Math.max(1, barDv);
  return participation <= params.config.maxParticipationPct;
}

function resolveExecutionSlippagePct(
  price: number,
  quantity: number,
  bar: HistoricalBar,
  config: NormalizedBacktestConfig,
): number {
  const participation = orderNotional(quantity, price) / Math.max(1, barDollarVolume(bar, price));
  const impactPct = config.volumeSlippageFactor * Math.sqrt(Math.max(0, participation));
  return clamp(config.slippagePct + impactPct, config.slippagePct, 0.25);
}

function buildTimeline(
  datasets: Map<string, HistoricalDataset>,
  startDate: string,
  endDate: string,
  config: NormalizedBacktestConfig,
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const dataset of Array.from(datasets.values())) {
    for (const bar of dataset.intradayBars) {
      const day = torontoDateKeyFromIso(bar.t);
      if (day < startDate || day > endDate) continue;
      if (!isRegularMarketBar(dataset.assetType, bar, config)) continue;
      entries.push({
        symbol: dataset.symbol,
        assetType: dataset.assetType,
        bar,
        dataset,
      });
    }
  }
  entries.sort((left, right) => {
    const timeDiff = new Date(left.bar.t).getTime() - new Date(right.bar.t).getTime();
    if (timeDiff !== 0) return timeDiff;
    return left.symbol.localeCompare(right.symbol);
  });
  return entries;
}

function buildReplayContext(dataset: HistoricalDataset): DatasetReplayContext {
  const intradayBarsByDay = new Map<string, HistoricalBar[]>();
  const intradayIndexByTimestamp = new Map<string, number>();
  for (const bar of dataset.intradayBars) {
    const day = torontoDateKeyFromIso(bar.t);
    const dayBars = intradayBarsByDay.get(day) ?? [];
    intradayIndexByTimestamp.set(bar.t, dayBars.length);
    dayBars.push(bar);
    intradayBarsByDay.set(day, dayBars);
  }

  return {
    intradayBarsByDay,
    intradayIndexByTimestamp,
    priorDailyBarsByDay: new Map(),
  };
}

function buildReplayContexts(datasets: Map<string, HistoricalDataset>): Map<string, DatasetReplayContext> {
  return new Map(
    Array.from(datasets.entries()).map(([symbol, dataset]) => [
      symbol,
      buildReplayContext(dataset),
    ]),
  );
}

function getPriorDailyBars(dataset: HistoricalDataset, context: DatasetReplayContext, currentDay: string): HistoricalBar[] {
  const cached = context.priorDailyBarsByDay.get(currentDay);
  if (cached) return cached;
  const bars = dataset.bars.filter((dailyBar) => torontoDateKeyFromIso(dailyBar.t) < currentDay);
  context.priorDailyBarsByDay.set(currentDay, bars);
  return bars;
}

function getSessionBars(context: DatasetReplayContext, currentDay: string, bar: HistoricalBar): HistoricalBar[] {
  const dayBars = context.intradayBarsByDay.get(currentDay) ?? [];
  const index = context.intradayIndexByTimestamp.get(bar.t);
  if (index == null || index < 0) return [];
  return dayBars.slice(0, index + 1);
}

function buildRegimeLabel(regime: ReturnType<typeof classifyMarketRegime> | null): string {
  if (!regime) return "insufficient_data";
  return `${regime.regime}:${regime.trend}:${regime.volatility}`;
}

function isRegimeAllowed(
  regime: ReturnType<typeof classifyMarketRegime> | null,
  config: NormalizedReplayConfig,
): boolean {
  if (!regime) return true;
  if (config.excludeHighVolatilityRegimes && regime.volatility === "high") return false;
  if (config.excludeBearishRegimes && regime.trend === "bearish") return false;
  if (config.allowedRegimeTypes.length > 0 && !config.allowedRegimeTypes.includes(regime.regime)) return false;
  if (config.allowedRegimeTrends.length > 0 && !config.allowedRegimeTrends.includes(regime.trend)) return false;
  if (config.allowedRegimeVolatilities.length > 0 && !config.allowedRegimeVolatilities.includes(regime.volatility)) return false;
  return true;
}

function resolveMlThreshold(config: NormalizedReplayConfig, strategy: BacktestStrategy, fallback: number): number {
  return clamp(config.strategyMlThresholds?.[strategy] ?? config.mlThreshold ?? fallback, 0, 1);
}

function finalizeTrade(
  position: OpenPosition,
  exitTimestamp: string,
  rawExitPrice: number,
  exitBar: HistoricalBar,
  exitReason: BacktestTrade["exitReason"],
  config: NormalizedBacktestConfig,
  trades: BacktestTrade[],
): BacktestTrade {
  const confidenceMultiplier = clamp(position.confidenceMultiplier ?? 1, 0.5, 1.5);
  const effectiveQuantity = round(position.quantity * confidenceMultiplier, 4);
  const exitSlippagePct = resolveExecutionSlippagePct(rawExitPrice, effectiveQuantity, exitBar, config);
  const filledExitPrice = round(applyExitSlippage(rawExitPrice, position.side, exitSlippagePct), 4);
  const slippage = calculateSlippageCost(
    position.side,
    effectiveQuantity,
    position.rawEntryPrice,
    position.filledEntryPrice,
    rawExitPrice,
    filledExitPrice,
  );
  const grossPnL = calculateGrossPnl(
    position.side,
    effectiveQuantity,
    position.rawEntryPrice,
    rawExitPrice,
  );
  const commission = round(config.commissionPerTrade * confidenceMultiplier, 2);
  const netPnL = round(grossPnL - slippage - commission, 2);
  const trade: BacktestTrade = {
    symbol: position.symbol,
    assetType: position.assetType,
    strategy: position.strategy,
    entryDate: position.entryTimestamp,
    exitDate: exitTimestamp,
    entryPrice: round(position.filledEntryPrice, 4),
    exitPrice: filledExitPrice,
    side: position.side,
    quantity: effectiveQuantity,
    grossPnL,
    slippage,
    commission,
    netPnL,
    holdBars: Math.max(1, countHoldBars(position.entryTimestamp, exitTimestamp)),
    regime: position.regime,
    mlFeatures: position.mlFeatures,
    mlProbability: round(position.mlProbability, 4),
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason,
  };
  trades.push(trade);
  return trade;
}

function countHoldBars(entryTimestamp: string, exitTimestamp: string): number {
  const diffMs = Math.max(0, new Date(exitTimestamp).getTime() - new Date(entryTimestamp).getTime());
  return Math.max(1, Math.round(diffMs / (5 * 60 * 1000)));
}

export function summarizeBacktestTrades(trades: BacktestTrade[], initialCapital: number) {
  const byStrategyGroups = new Map<string, BacktestTrade[]>();
  const byRegimeGroups = new Map<string, BacktestTrade[]>();
  const bySymbolGroups = new Map<string, BacktestTrade[]>();
  const byExitReasonGroups = new Map<string, BacktestTrade[]>();
  const byHourGroups = new Map<number, BacktestTrade[]>();
  const byMonth: Record<string, MonthlyBacktestSummary> = {};
  const equityCurve: Array<{ timestamp: string; equity: number; drawdownPct: number }> = [];
  let runningEquity = initialCapital;
  let highWater = initialCapital;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  const returns: number[] = [];

  const sorted = [...trades].sort(
    (left, right) => new Date(left.exitDate).getTime() - new Date(right.exitDate).getTime(),
  );

  for (const trade of sorted) {
    runningEquity = round(runningEquity + trade.netPnL, 2);
    highWater = Math.max(highWater, runningEquity);
    const drawdown = round(highWater - runningEquity, 2);
    const drawdownPct = highWater > 0 ? round(drawdown / highWater, 4) : 0;
    maxDrawdown = Math.max(maxDrawdown, drawdown);
    maxDrawdownPct = Math.max(maxDrawdownPct, drawdownPct);
    const month = trade.exitDate.slice(0, 7);
    const returnPct = trade.quantity > 0 && trade.entryPrice > 0
      ? trade.netPnL / (trade.quantity * trade.entryPrice)
      : 0;
    returns.push(returnPct);
    equityCurve.push({
      timestamp: trade.exitDate,
      equity: runningEquity,
      drawdownPct,
    });

    appendGroupedTrade(byStrategyGroups, trade.strategy, trade);
    appendGroupedTrade(byRegimeGroups, trade.regime, trade);
    appendGroupedTrade(bySymbolGroups, trade.symbol, trade);
    appendGroupedTrade(byExitReasonGroups, trade.exitReason, trade);

    // entry hour (ET) extracted from entryDate ISO string, mapped as 0-23
    const entryHour = new Date(trade.entryDate).getUTCHours();
    const hourBucket = byHourGroups.get(entryHour) ?? [];
    hourBucket.push(trade);
    byHourGroups.set(entryHour, hourBucket);

    const monthSummary = byMonth[month] ?? {
      month,
      tradeCount: 0,
      totalNetPnL: 0,
      winRate: 0,
      expectancy: 0,
    };
    monthSummary.tradeCount += 1;
    monthSummary.totalNetPnL = round(monthSummary.totalNetPnL + trade.netPnL, 2);
    monthSummary.winRate = round(
      ((monthSummary.winRate * (monthSummary.tradeCount - 1)) + (trade.outcome === "win" ? 1 : 0)) / monthSummary.tradeCount,
      4,
    );
    monthSummary.expectancy = round(monthSummary.totalNetPnL / monthSummary.tradeCount, 4);
    byMonth[month] = monthSummary;
  }

  const wins = sorted.filter((trade) => trade.netPnL > 0);
  const losses = sorted.filter((trade) => trade.netPnL < 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.netPnL, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.netPnL, 0));
  const sharpeRatio = computeSharpeRatio(returns);

  const byStrategy = Object.fromEntries(
    Array.from(byStrategyGroups.entries()).map(([key, value]) => [key, buildGroupSummary(value)]),
  ) as Record<string, StrategyBacktestSummary>;
  const byRegime = Object.fromEntries(
    Array.from(byRegimeGroups.entries()).map(([key, value]) => [key, buildGroupSummary(value)]),
  ) as Record<string, RegimeBacktestSummary>;
  const bySymbol = Object.fromEntries(
    Array.from(bySymbolGroups.entries())
      .sort((a, b) => b[1].reduce((s, t) => s + t.netPnL, 0) - a[1].reduce((s, t) => s + t.netPnL, 0))
      .map(([key, value]) => [key, buildGroupSummary(value)]),
  ) as Record<string, SymbolBacktestSummary>;
  const byExitReason = Object.fromEntries(
    Array.from(byExitReasonGroups.entries()).map(([key, value]) => [key, buildExitReasonSummary(value)]),
  ) as Record<string, ExitReasonBacktestSummary>;
  const byHour = Object.fromEntries(
    Array.from(byHourGroups.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([hour, value]) => [String(hour), buildHourSummary(hour, value)]),
  ) as Record<string, HourBacktestSummary>;

  return {
    summary: {
      totalTrades: sorted.length,
      winRate: sorted.length > 0 ? round(wins.length / sorted.length, 4) : 0,
      totalNetPnL: round(sorted.reduce((sum, trade) => sum + trade.netPnL, 0), 2),
      expectancy: sorted.length > 0 ? round(sorted.reduce((sum, trade) => sum + trade.netPnL, 0) / sorted.length, 4) : 0,
      profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 4) : grossProfit > 0 ? 999 : 0,
      maxDrawdown: round(maxDrawdown, 2),
      maxDrawdownPct: round(maxDrawdownPct, 4),
      sharpeRatio,
      byStrategy,
      byRegime,
      byMonth,
      bySymbol,
      byExitReason,
      byHour,
    },
    equityCurve,
  };
}

/** Wilder ATR over the last `lookback` daily bars. Returns null if insufficient data. */
function computeAtr(dailyBars: HistoricalBar[], lookback: number): number | null {
  if (dailyBars.length < 2) return null;
  const window = dailyBars.slice(-Math.min(lookback + 1, dailyBars.length));
  const trValues: number[] = [];
  for (let i = 1; i < window.length; i++) {
    const cur = window[i]!;
    const prev = window[i - 1]!;
    trValues.push(Math.max(cur.h - cur.l, Math.abs(cur.h - prev.c), Math.abs(cur.l - prev.c)));
  }
  if (trValues.length === 0) return null;
  const atr = trValues.reduce((sum, v) => sum + v, 0) / trValues.length;
  return atr > 0 ? atr : null;
}

function resolveExitPrices(
  rawEntryPrice: number,
  side: "long" | "short",
  dailyBars: HistoricalBar[],
  config: NormalizedReplayConfig,
): { stopPrice: number; takePrice: number } {
  if (config.useAtrExits) {
    const atr = computeAtr(dailyBars, config.atrLookback);
    if (atr != null && atr > 0) {
      const stopDist = Math.max(atr * config.atrStopMultiplier, rawEntryPrice * config.atrMinStopPct);
      const takeDist = atr * config.atrTpMultiplier;
      return {
        stopPrice: side === "long"
          ? round(rawEntryPrice - stopDist, 4)
          : round(rawEntryPrice + stopDist, 4),
        takePrice: side === "long"
          ? round(rawEntryPrice + takeDist, 4)
          : round(rawEntryPrice - takeDist, 4),
      };
    }
  }
  return {
    stopPrice: side === "long"
      ? round(rawEntryPrice * (1 - config.stopLossPct), 4)
      : round(rawEntryPrice * (1 + config.stopLossPct), 4),
    takePrice: side === "long"
      ? round(rawEntryPrice * (1 + config.takeProfitPct), 4)
      : round(rawEntryPrice * (1 - config.takeProfitPct), 4),
  };
}

function appendGroupedTrade(
  groups: Map<string, BacktestTrade[]>,
  key: string,
  trade: BacktestTrade,
): void {
  const existing = groups.get(key) ?? [];
  existing.push(trade);
  groups.set(key, existing);
}

function buildGroupSummary(trades: BacktestTrade[]): StrategyBacktestSummary {
  const grossProfit = trades.filter((trade) => trade.netPnL > 0).reduce((sum, trade) => sum + trade.netPnL, 0);
  const grossLoss = Math.abs(trades.filter((trade) => trade.netPnL < 0).reduce((sum, trade) => sum + trade.netPnL, 0));
  const totalNetPnL = trades.reduce((sum, trade) => sum + trade.netPnL, 0);
  return {
    tradeCount: trades.length,
    winRate: trades.length > 0 ? round(trades.filter((trade) => trade.outcome === "win").length / trades.length, 4) : 0,
    totalNetPnL: round(totalNetPnL, 2),
    expectancy: trades.length > 0 ? round(totalNetPnL / trades.length, 4) : 0,
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 4) : grossProfit > 0 ? 999 : 0,
  };
}

function buildExitReasonSummary(trades: BacktestTrade[]): ExitReasonBacktestSummary {
  const totalNetPnL = trades.reduce((sum, trade) => sum + trade.netPnL, 0);
  const avgHoldBars = trades.length > 0
    ? round(trades.reduce((sum, trade) => sum + trade.holdBars, 0) / trades.length, 1)
    : 0;
  return {
    tradeCount: trades.length,
    totalNetPnL: round(totalNetPnL, 2),
    winRate: trades.length > 0 ? round(trades.filter((trade) => trade.outcome === "win").length / trades.length, 4) : 0,
    expectancy: trades.length > 0 ? round(totalNetPnL / trades.length, 4) : 0,
    avgHoldBars,
  };
}

function buildHourSummary(hour: number, trades: BacktestTrade[]): HourBacktestSummary {
  const totalNetPnL = trades.reduce((sum, trade) => sum + trade.netPnL, 0);
  return {
    hour,
    tradeCount: trades.length,
    totalNetPnL: round(totalNetPnL, 2),
    winRate: trades.length > 0 ? round(trades.filter((trade) => trade.outcome === "win").length / trades.length, 4) : 0,
    expectancy: trades.length > 0 ? round(totalNetPnL / trades.length, 4) : 0,
  };
}

function computeSharpeRatio(returns: number[]): number {
  if (returns.length < 2) return 0;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / (returns.length - 1);
  const stdDev = Math.sqrt(Math.max(variance, 0));
  if (stdDev === 0) return 0;
  return round((mean / stdDev) * Math.sqrt(returns.length), 4);
}

function computeSpyFiveDayChangePct(
  datasets: Map<string, HistoricalDataset>,
  beforeIso: string,
): number | null {
  const spy = datasets.get("SPY");
  if (!spy) return null;
  const beforeMs = new Date(beforeIso).getTime();
  const priorBars = spy.bars
    .filter((dailyBar) => new Date(dailyBar.t).getTime() <= beforeMs)
    .slice(-6);
  if (priorBars.length < 2) return null;
  const first = priorBars[0]!;
  const last = priorBars[priorBars.length - 1]!;
  if (!Number.isFinite(first.c) || !Number.isFinite(last.c) || first.c <= 0) return null;
  return round(((last.c - first.c) / first.c) * 100, 4);
}

function maybeResolveMlPrediction(
  latestModel: MlModelRow | null | undefined,
  features: MlFeatureVector,
): MlPrediction {
  return latestModel
    ? predictSignalProbabilityFromModel(features, latestModel) ?? predictSignalProbability(features)
    : predictSignalProbability(features);
}

function evaluateRankGate(
  scoreWindow: RankScoreWindowEntry[],
  timestamp: string,
  score: number,
  minPercentile: number,
  windowDays: number,
): { passed: boolean; percentile: number; windowSize: number } {
  const nowMs = new Date(timestamp).getTime();
  const cutoffMs = nowMs - Math.max(1, windowDays) * 24 * 60 * 60 * 1000;
  const recent = scoreWindow.filter((entry) => new Date(entry.timestamp).getTime() >= cutoffMs);
  const observed = [...recent.map((entry) => entry.score), score].filter(Number.isFinite);
  const percentile = observed.length > 0
    ? observed.filter((value) => value <= score).length / observed.length
    : 1;
  scoreWindow.splice(0, scoreWindow.length, ...recent, { timestamp, score });
  return {
    passed: percentile >= minPercentile,
    percentile: round(percentile, 4),
    windowSize: observed.length,
  };
}

export async function runBacktest(
  config: BacktestConfig,
  userId: number,
  progress?: ProgressHandler,
  options?: BacktestRunOptions,
): Promise<BacktestResult> {
  if (
    config.strategies.length === 1 &&
    config.strategies[0] === "relative_strength_rotation"
  ) {
    const { runRelativeStrengthRotationBacktest } = await import("./relative-strength-rotation");
    return runRelativeStrengthRotationBacktest(config, userId, progress);
  }
  if (
    config.strategies.length === 1 &&
    config.strategies[0] === "opening_range_breakout"
  ) {
    const { runOpeningRangeBreakoutBacktest } = await import("./opening-range-breakout");
    return runOpeningRangeBreakoutBacktest(config, userId, progress);
  }
  if (
    config.strategies.length === 1 &&
    config.strategies[0] === "vix_mean_reversion"
  ) {
    const { runVixMeanReversionBacktest } = await import("./vix-mean-reversion");
    return runVixMeanReversionBacktest(config, userId, progress);
  }
  if (
    config.strategies.length === 1 &&
    config.strategies[0] === "trend_following_pullback"
  ) {
    const { runTrendFollowingPullbackBacktest } = await import("./trend-following-pullback");
    return runTrendFollowingPullbackBacktest(config, userId, progress);
  }
  if (
    config.strategies.length === 1 &&
    config.strategies[0] === "qqe_ssl_hybrid"
  ) {
    const { runQqeSslHybridBacktest } = await import("./qqe-ssl-hybrid");
    return runQqeSslHybridBacktest(config, userId, progress);
  }
  if (
    config.strategies.length === 1 &&
    ["ibs_mean_reversion", "rsi2_mean_reversion", "cumulative_rsi2_mean_reversion", "connors_3day_low", "month_turn_spy"].includes(config.strategies[0])
  ) {
    const { runDailyEtfMeanReversionBacktest } = await import("./daily-etf-mean-reversion");
    return runDailyEtfMeanReversionBacktest(config, userId, progress);
  }
  const executionCostModel = await resolveExecutionCostModel(storage, userId, {
    asOfIso: new Date().toISOString(),
  });
  const normalized = normalizeConfig(applyExecutionCostModelToConfig(config, executionCostModel));
  const dailyStart = new Date(`${normalized.startDate}T00:00:00.000Z`);
  dailyStart.setUTCDate(dailyStart.getUTCDate() - 120);
  const intradayStart = new Date(`${normalized.startDate}T00:00:00.000Z`);
  intradayStart.setUTCDate(intradayStart.getUTCDate() - 3);
  const end = new Date(`${normalized.endDate}T23:59:59.999Z`);

  const latestModel =
    options && "modelOverride" in options
      ? options.modelOverride
      : await storage.getLatestMlModel(userId);
  const usingModelOverride = !!(options && "modelOverride" in options && options.modelOverride);
  // In data_collection mode, drop ML threshold to 0.45 to generate more training examples
  const defaultMlThreshold = normalized.purpose === "data_collection" ? 0.45 : 0.55;
  const baseMlThreshold = clamp(options?.mlThreshold ?? normalized.mlThreshold ?? defaultMlThreshold, 0, 1);
  const gateMode = usingModelOverride && options?.gateMode === "rank" ? "rank" : "threshold";
  const mlRole = usingModelOverride && options?.mlRole === "sizer" ? "sizer" : "gate";
  const rankPercentile = clamp(options?.rankPercentile ?? 0.7, 0.01, 0.99);
  const rankWindowDays = Math.max(1, options?.rankWindowDays ?? 7);
  const rankScoreWindow: RankScoreWindowEntry[] = [];
  const datasets = new Map<string, HistoricalDataset>();
  for (let index = 0; index < normalized.symbols.length; index++) {
    const symbol = normalized.symbols[index]!;
    await progress?.({
      phase: "fetching_history",
      currentSymbol: symbol,
      currentDate: null,
      symbolsProcessed: index,
      totalSymbols: normalized.symbols.length,
      tradesGenerated: 0,
      progressPct: normalized.symbols.length > 0 ? round((index / normalized.symbols.length) * 30, 2) : 0,
      message: `Loading cached history for ${symbol}`,
    });
    const dataset = await fetchHistoricalRange(symbol, userId, {
      dailyStartIso: dailyStart.toISOString(),
      intradayStartIso: intradayStart.toISOString(),
      endIso: end.toISOString(),
      intradayTimeframe: "5Min",
    });
    datasets.set(symbol, dataset);
  }

  const replayContexts = buildReplayContexts(datasets);
  const timeline = buildTimeline(datasets, normalized.startDate, normalized.endDate, normalized);
  const openPositions = new Map<string, OpenPosition>();
  const pendingEntries = new Map<string, PendingEntry>();
  const lastBarBySymbol = new Map<string, HistoricalBar>();
  const trades: BacktestTrade[] = [];
  const notes = [
    "Replayer uses cached Alpaca 5-minute bars for execution windows and daily bars for regime context.",
    "Signals are filled on the next available bar, so entry and exit checks never happen on the same bar that produced the signal.",
    "Stock symbols are filtered to regular market hours with configurable open/close buffers; crypto symbols remain 24/7.",
    "Liquidity checks use bar dollar volume, average daily dollar volume, max participation rate, and volume-aware slippage.",
    "Options strategy reuses the underlying symbol signal path and is treated as an underlying-price proxy in this first backtest version.",
    "Synthetic training examples remain isolated from live trade analytics in dedicated backtest tables.",
    `Entry ML threshold: ${baseMlThreshold.toFixed(2)}${Object.keys(normalized.strategyMlThresholds ?? {}).length > 0 ? " with strategy overrides" : ""}.`,
    mlRole === "sizer"
      ? "ML sizer active for replay model: heuristic-v1 keeps entry gating, and logistic-v2 only scales accepted trade size."
      : gateMode === "rank"
        ? `Rank gate active for replay model: pass percentile >= ${rankPercentile.toFixed(2)} over a ${rankWindowDays}-day fold-local score window.`
        : "Threshold gate active for replay model.",
    `Minimum signal strength: ${normalized.minSignalStrength.toFixed(2)}.`,
    normalized.excludeHighVolatilityRegimes ? "High-volatility regimes are excluded from new entries." : "High-volatility regimes are allowed.",
    normalized.excludeBearishRegimes ? "Bearish-trend regimes are excluded from new entries." : "Bearish-trend regimes are allowed.",
    normalized.allowedRegimeTypes.length > 0 ? `Allowed regime types: ${normalized.allowedRegimeTypes.join(", ")}.` : "All regime types are allowed.",
    normalized.allowedRegimeTrends.length > 0 ? `Allowed regime trends: ${normalized.allowedRegimeTrends.join(", ")}.` : "All regime trends are allowed.",
    normalized.allowedRegimeVolatilities.length > 0 ? `Allowed regime volatilities: ${normalized.allowedRegimeVolatilities.join(", ")}.` : "All regime volatilities are allowed.",
    executionCostModel.fallbackReason
      ? `Execution cost model: ${executionCostModel.requestedMode} requested, using static fallback at ${executionCostModel.slippageBps.toFixed(2)} bps because ${executionCostModel.fallbackReason}`
      : `Execution cost model: ${executionCostModel.mode} at ${executionCostModel.slippageBps.toFixed(2)} bps${executionCostModel.profileId ? ` from profile #${executionCostModel.profileId}` : ""}.`,
    options?.modelLabel ? `Replay model: ${options.modelLabel}.` : "Replay model: latest configured ML model when available.",
  ];

  for (let index = 0; index < timeline.length; index++) {
    const entry = timeline[index]!;
    const { symbol, assetType, bar, dataset } = entry;
    const currentDay = torontoDateKeyFromIso(bar.t);
    const previousBar = lastBarBySymbol.get(symbol);
    const existing = openPositions.get(symbol);
    let positionClosedThisBar = false;

    if (existing && previousBar && torontoDateKeyFromIso(previousBar.t) !== currentDay) {
      finalizeTrade(existing, previousBar.t, previousBar.c, previousBar, "end_of_day", normalized, trades);
      openPositions.delete(symbol);
      positionClosedThisBar = true;
    }

    const active = openPositions.get(symbol);
    if (active && new Date(bar.t).getTime() > new Date(active.entryTimestamp).getTime()) {
      const stopHit = active.side === "long"
        ? bar.l <= active.stopPrice
        : bar.h >= active.stopPrice;
      const takeHit = active.side === "long"
        ? bar.h >= active.takePrice
        : bar.l <= active.takePrice;

      if (stopHit || takeHit) {
        const rawExitPrice = stopHit
          ? active.stopPrice
          : active.takePrice;
        finalizeTrade(
          active,
          bar.t,
          rawExitPrice,
          bar,
          stopHit ? "stop_loss" : "take_profit",
          normalized,
          trades,
        );
        openPositions.delete(symbol);
        positionClosedThisBar = true;
      }
    }

    const replayContext = replayContexts.get(symbol) ?? buildReplayContext(dataset);
    const priorDailyBars = getPriorDailyBars(dataset, replayContext, currentDay);
    const sessionBars = getSessionBars(replayContext, currentDay, bar);
    const pending = pendingEntries.get(symbol);
    if (pending) {
      const pendingIsNextBar = new Date(bar.t).getTime() > new Date(pending.signalTimestamp).getTime();
      if (!pendingIsNextBar || pending.signalDay !== currentDay) {
        pendingEntries.delete(symbol);
      } else {
        pendingEntries.delete(symbol);
        if (
          !openPositions.has(symbol) &&
          !positionClosedThisBar &&
          openPositions.size < normalized.maxOpenTrades &&
          isEntryEligibleBar(assetType, bar, normalized)
        ) {
          const rawEntryPrice = bar.o > 0 ? bar.o : bar.c;
          const quantity = resolveQuantity(rawEntryPrice, normalized);
          if (
            quantity > 0 &&
            passesLiquidityChecks({
              bar,
              dailyBars: priorDailyBars,
              quantity,
              price: rawEntryPrice,
              config: normalized,
            })
          ) {
            const entrySlippagePct = resolveExecutionSlippagePct(rawEntryPrice, quantity, bar, normalized);
            const filledEntryPrice = round(
              applyEntrySlippage(rawEntryPrice, pending.side, entrySlippagePct),
              4,
            );
            openPositions.set(symbol, {
              symbol,
              assetType,
              strategy: pending.strategy,
              side: pending.side,
              quantity,
              signalTimestamp: pending.signalTimestamp,
              entryTimestamp: bar.t,
              entryDay: currentDay,
              regime: pending.regime,
              rawEntryPrice,
              filledEntryPrice,
              ...resolveExitPrices(rawEntryPrice, pending.side, priorDailyBars, normalized),
              mlProbability: pending.mlProbability,
              confidenceMultiplier: pending.confidenceMultiplier,
              mlFeatures: pending.mlFeatures,
              entryBarCountForDay: sessionBars.length,
            });
          }
        }
      }
    }

    if (
      !openPositions.has(symbol) &&
      !pendingEntries.has(symbol) &&
      !positionClosedThisBar &&
      openPositions.size < normalized.maxOpenTrades
    ) {
      if (isEntryEligibleBar(assetType, bar, normalized) && priorDailyBars.length >= 20 && sessionBars.length >= 3) {
        const priceData = buildPriceDataFromHistoricalBars(
          symbol,
          priorDailyBars.slice(-90),
          sessionBars,
        );
        if (priceData) {
          const regimeBars: RegimeBar[] = priorDailyBars.slice(-90).map((dailyBar) => ({
            high: dailyBar.h,
            low: dailyBar.l,
            close: dailyBar.c,
            timestamp: dailyBar.t,
          }));
          const marketRegime = regimeBars.length >= 20
            ? classifyMarketRegime(symbol, regimeBars, bar.t)
            : null;

          if (!isRegimeAllowed(marketRegime, normalized)) {
            continue;
          }

          for (const strategy of normalized.strategies) {
            // Gate mean reversion to ranging regime when meanReversionOnlyRanging is enabled
            if (
              normalized.meanReversionOnlyRanging &&
              isMeanReversionFamily(strategy) &&
              marketRegime != null &&
              marketRegime.regime !== "ranging"
            ) {
              continue;
            }

            const signal = buildStrategySignalForPriceData(strategy, priceData);
            if (!signal || signal.direction === "neutral" || signal.strength < normalized.minSignalStrength) {
              continue;
            }

            const side = signal.direction === "bullish" ? "long" : "short";
            const features = await buildFeatureVectorWithNim({
              signal: {
                symbol,
                strategy,
                direction: signal.direction,
                strength: signal.strength,
              },
              price: {
                price: priceData.price,
                changePct: priceData.changePct,
                volume: priceData.volume,
                rsi: priceData.rsi,
                macd: priceData.macd,
                macdSignal: priceData.macdSignal,
                sma20: priceData.sma20,
                sma50: priceData.sma50,
                atr: priceData.atr,
                bollingerUpper: priceData.bollingerUpper,
                bollingerLower: priceData.bollingerLower,
              },
              marketRegime,
              explorationTrade: false,
              asOfDate: bar.t,
              spyChange5dPct: computeSpyFiveDayChangePct(datasets, bar.t),
              vixLevel: null,
              fedStance: "historical backtest context; exact Fed stance unavailable",
              historicalMode: true,
              replayDate: bar.t,
              userId,
            });
            const heuristicPrediction = predictSignalProbability(features);
            const logisticPrediction = latestModel
              ? predictSignalProbabilityFromModel(features, latestModel)
              : null;
            const mlPrediction = mlRole === "sizer"
              ? logisticPrediction ?? heuristicPrediction
              : latestModel
                ? logisticPrediction ?? heuristicPrediction
                : heuristicPrediction;
            const confidenceMultiplier = mlRole === "sizer"
              ? clamp(logisticPrediction?.confidenceMultiplier ?? 1, 0.5, 1.5)
              : 1;
            if (mlRole === "sizer") {
              const heuristicThreshold = resolveMlThreshold(normalized, strategy, baseMlThreshold);
              if (heuristicPrediction.probability < heuristicThreshold) continue;
              mlPrediction.gateMode = "threshold";
              mlPrediction.threshold = heuristicThreshold;
              mlPrediction.decision = "allow";
              mlPrediction.summary = `Heuristic gate passed (${round(heuristicPrediction.probability * 100, 1)}%); ML sizer x${confidenceMultiplier.toFixed(1)} (${round(mlPrediction.probability * 100, 1)}%)`;
            } else if (gateMode === "rank") {
              const rankGate = evaluateRankGate(
                rankScoreWindow,
                bar.t,
                mlPrediction.probability,
                rankPercentile,
                rankWindowDays,
              );
              mlPrediction.gateMode = "rank";
              mlPrediction.percentile = rankGate.percentile;
              mlPrediction.threshold = rankPercentile;
              mlPrediction.decision = rankGate.passed ? "allow" : "block";
              mlPrediction.summary = rankGate.passed
                ? `Rank gate supports trade (${round(rankGate.percentile * 100, 1)}th percentile, n=${rankGate.windowSize})`
                : `Rank gate would skip (${round(rankGate.percentile * 100, 1)}th percentile, n=${rankGate.windowSize})`;
              if (!rankGate.passed) continue;
            } else {
              const mlThreshold = usingModelOverride && options?.mlThreshold == null
                ? clamp(mlPrediction.threshold, 0, 1)
                : resolveMlThreshold(normalized, strategy, baseMlThreshold);
              mlPrediction.gateMode = "threshold";
              if (mlPrediction.probability < mlThreshold) continue;
            }

            const quantity = resolveQuantity(priceData.price, normalized);
            if (quantity < 1) continue;
            if (
              !passesLiquidityChecks({
                bar,
                dailyBars: priorDailyBars,
                quantity,
                price: priceData.price,
                config: normalized,
              })
            ) {
              continue;
            }

            const mlFeatures = Object.fromEntries(
              Object.entries(features).filter(([, value]) => typeof value === "number"),
            ) as Record<string, number>;
            mlFeatures.nim_available = features.nim_available ? 1 : 0;
            mlFeatures.ml_confidence_multiplier = confidenceMultiplier;
            mlFeatures.ml_role_sizer = mlRole === "sizer" ? 1 : 0;
            mlFeatures.ml_heuristic_probability = heuristicPrediction.probability;
            mlFeatures.ml_sizer_probability = logisticPrediction?.probability ?? mlPrediction.probability;

            pendingEntries.set(symbol, {
              symbol,
              assetType,
              strategy,
              side,
              signalTimestamp: bar.t,
              signalDay: currentDay,
              regime: buildRegimeLabel(marketRegime),
              mlProbability: mlPrediction.probability,
              confidenceMultiplier,
              mlFeatures,
            });
            break;
          }
        }
      }
    }

    lastBarBySymbol.set(symbol, bar);

    const shouldReportProgress = index === timeline.length - 1 || index % REPLAY_PROGRESS_INTERVAL === 0;
    if (shouldReportProgress) {
      const nextProgress: BacktestRunProgress = {
        phase: "replaying",
        currentSymbol: symbol,
        currentDate: currentDay,
        symbolsProcessed: datasets.size,
        totalSymbols: datasets.size,
        tradesGenerated: trades.length,
        progressPct: timeline.length > 0 ? round(30 + (index / timeline.length) * 60, 2) : 90,
        message: `Replaying ${currentDay} (${trades.length} trades)`,
      };
      if (progress) {
        await progress(nextProgress);
      } else {
        await yieldToEventLoop();
      }
    } else if (index % REPLAY_YIELD_INTERVAL === 0) {
      await yieldToEventLoop();
    }
  }

  for (const [symbol, position] of Array.from(openPositions.entries())) {
    const lastBar = lastBarBySymbol.get(symbol);
    if (!lastBar) continue;
    finalizeTrade(position, lastBar.t, lastBar.c, lastBar, "end_of_range", normalized, trades);
    openPositions.delete(symbol);
  }

  const { summary, equityCurve } = summarizeBacktestTrades(trades, normalized.initialCapital);
  await progress?.({
    phase: "completed",
    currentSymbol: null,
    currentDate: normalized.endDate,
    symbolsProcessed: datasets.size,
    totalSymbols: datasets.size,
    tradesGenerated: trades.length,
    progressPct: 100,
    message: `Backtest complete with ${trades.length} trades`,
  });

  return {
    kind: "backtest",
    generatedAt: new Date().toISOString(),
    config: normalized,
    trades,
    summary,
    equityCurve,
    notes,
  };
}
