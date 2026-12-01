import { fetchDailyHistoricalRange } from "./historical-fetcher";
import { summarizeBacktestTrades } from "./signal-replayer";
import type { BacktestConfig, BacktestResult, BacktestRunProgress, BacktestTrade, HistoricalBar } from "./types";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;

export type TrendConfig = {
  adxMin: number;
  pullbackLookbackDays: number;
  maxHoldDays: number;
  riskPerTradePct: number;
  rewardRisk: number;
  exitOnIbs: boolean;
};

type OpenPosition = {
  symbol: string;
  entryTimestamp: string;
  rawEntryPrice: number;
  quantity: number;
  stopPrice: number;
  targetPrice: number;
  entryIndex: number;
};

export interface TrendExitSimulation {
  exitIndex: number;
  rawExitPrice: number;
  exitReason: BacktestTrade["exitReason"];
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const multiplier = 2 / (period + 1);
  let result = mean(values.slice(0, period));
  for (const value of values.slice(period)) result = value * multiplier + result * (1 - multiplier);
  return result;
}

function adx(bars: HistoricalBar[], period = 14): number | null {
  if (bars.length < period * 2 + 1) return null;
  const trueRanges: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let index = 1; index < bars.length; index += 1) {
    const current = bars[index]!;
    const previous = bars[index - 1]!;
    const upMove = current.h - previous.h;
    const downMove = previous.l - current.l;
    trueRanges.push(Math.max(current.h - current.l, Math.abs(current.h - previous.c), Math.abs(current.l - previous.c)));
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }
  const dx: number[] = [];
  for (let index = period - 1; index < trueRanges.length; index += 1) {
    const tr = mean(trueRanges.slice(index - period + 1, index + 1));
    if (tr <= 0) continue;
    const plusDi = 100 * mean(plusDm.slice(index - period + 1, index + 1)) / tr;
    const minusDi = 100 * mean(minusDm.slice(index - period + 1, index + 1)) / tr;
    const denominator = plusDi + minusDi;
    if (denominator > 0) dx.push(100 * Math.abs(plusDi - minusDi) / denominator);
  }
  return dx.length >= period ? mean(dx.slice(-period)) : null;
}

export function normalizeTrendFollowingConfig(config: BacktestConfig): TrendConfig {
  return {
    adxMin: Math.max(10, config.trendAdxMin ?? 25),
    pullbackLookbackDays: Math.max(3, Math.min(30, Math.floor(config.trendPullbackLookbackDays ?? 10))),
    maxHoldDays: Math.max(5, Math.min(90, Math.floor(config.trendMaxHoldDays ?? 30))),
    riskPerTradePct: Math.min(0.02, Math.max(0.001, config.trendRiskPerTradePct ?? 0.01)),
    rewardRisk: Math.max(1, Math.min(5, config.trendRewardRisk ?? 2)),
    exitOnIbs: config.trendExitOnIbs === true,
  };
}

export function isTrendPullbackSignal(params: { bars: HistoricalBar[]; spyBars: HistoricalBar[]; config: TrendConfig }): { stopPrice: number } | null {
  const closes = params.bars.map((bar) => bar.c);
  const spyCloses = params.spyBars.map((bar) => bar.c);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const spyEma200 = ema(spyCloses, 200);
  const latest = params.bars.at(-1);
  const latestSpy = params.spyBars.at(-1);
  const trendAdx = adx(params.bars);
  if (!latest || !latestSpy || ema50 == null || ema200 == null || spyEma200 == null || trendAdx == null) return null;
  if (latest.c <= ema200 || ema50 <= ema200 || latestSpy.c <= spyEma200 || trendAdx < params.config.adxMin) return null;
  const recent = params.bars.slice(-params.config.pullbackLookbackDays);
  const touchedEma = recent.some((bar) => bar.l <= ema50);
  const stopPrice = Math.min(...recent.map((bar) => bar.l));
  if (!touchedEma || latest.c < ema50 || stopPrice <= 0 || stopPrice >= latest.c) return null;
  return { stopPrice };
}

function makeTrade(params: { position: OpenPosition; exitBar: HistoricalBar; rawExitPrice: number; exitReason: BacktestTrade["exitReason"]; config: BacktestConfig }): BacktestTrade {
  const entryPrice = params.position.rawEntryPrice * (1 + params.config.slippagePct);
  const exitPrice = params.rawExitPrice * (1 - params.config.slippagePct);
  const grossPnL = (params.rawExitPrice - params.position.rawEntryPrice) * params.position.quantity;
  const slippage = (Math.abs(entryPrice - params.position.rawEntryPrice) + Math.abs(exitPrice - params.rawExitPrice)) * params.position.quantity;
  const commission = params.config.commissionPerTrade;
  const netPnL = round(grossPnL - slippage - commission, 2);
  return {
    symbol: params.position.symbol,
    assetType: "stock",
    strategy: "trend_following_pullback",
    entryDate: params.position.entryTimestamp,
    exitDate: params.exitBar.t,
    entryPrice: round(entryPrice),
    exitPrice: round(exitPrice),
    side: "long",
    quantity: params.position.quantity,
    grossPnL: round(grossPnL, 2),
    slippage: round(slippage, 2),
    commission: round(commission, 2),
    netPnL,
    holdBars: Math.max(1, Math.round((new Date(params.exitBar.t).getTime() - new Date(params.position.entryTimestamp).getTime()) / 86_400_000)),
    regime: "trend_following_bull",
    mlFeatures: {},
    mlProbability: 0,
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason: params.exitReason,
  };
}

function ibs(bar: HistoricalBar): number {
  const range = bar.h - bar.l;
  return range > 0 ? (bar.c - bar.l) / range : 0.5;
}

export function simulateTrendPullbackExit(params: {
  bars: HistoricalBar[];
  entryIndex: number;
  stopPrice: number;
  targetPrice: number;
  config: TrendConfig;
}): TrendExitSimulation {
  let exitAtNextOpen = false;
  for (let index = params.entryIndex; index < params.bars.length; index += 1) {
    const bar = params.bars[index]!;
    if (index > params.entryIndex && (exitAtNextOpen || index - params.entryIndex >= params.config.maxHoldDays)) {
      return { exitIndex: index, rawExitPrice: bar.o, exitReason: "end_of_day" };
    }
    if (bar.o <= params.stopPrice) return { exitIndex: index, rawExitPrice: bar.o, exitReason: "stop_loss" };
    if (bar.o >= params.targetPrice) return { exitIndex: index, rawExitPrice: bar.o, exitReason: "take_profit" };
    // Daily OHLC cannot reveal whether the stop or target traded first. Assume the
    // adverse stop was first so the replay never benefits from unknowable ordering.
    if (bar.l <= params.stopPrice) return { exitIndex: index, rawExitPrice: params.stopPrice, exitReason: "stop_loss" };
    if (bar.h >= params.targetPrice) return { exitIndex: index, rawExitPrice: params.targetPrice, exitReason: "take_profit" };
    exitAtNextOpen = params.config.exitOnIbs && ibs(bar) > 0.8;
  }
  const last = params.bars.at(-1)!;
  return { exitIndex: params.bars.length - 1, rawExitPrice: last.c, exitReason: "end_of_range" };
}

export async function runTrendFollowingPullbackBacktest(config: BacktestConfig, userId: number, progress?: ProgressHandler): Promise<BacktestResult> {
  const trendConfig = normalizeTrendFollowingConfig(config);
  const symbols = Array.from(new Set(config.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))).filter((symbol) => symbol !== "SPY");
  const start = new Date(`${config.startDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 300);
  const startIso = start.toISOString();
  const endIso = `${config.endDate}T23:59:59.999Z`;
  const histories = new Map<string, HistoricalBar[]>();
  for (let index = 0; index < symbols.length + 1; index += 1) {
    const symbol = [...symbols, "SPY"][index]!;
    await progress?.({ phase: "fetching_history", currentSymbol: symbol, currentDate: null, symbolsProcessed: index, totalSymbols: symbols.length + 1, tradesGenerated: 0, progressPct: round(index / Math.max(1, symbols.length + 1) * 30, 2), message: `Loading daily history for ${symbol}` });
    histories.set(symbol, await fetchDailyHistoricalRange(symbol, userId, { startIso, endIso }));
  }
  const spyBars = histories.get("SPY") ?? [];
  const dates = Array.from(new Set(symbols.flatMap((symbol) => (histories.get(symbol) ?? []).map((bar) => bar.t.slice(0, 10))))).filter((day) => day >= config.startDate && day <= config.endDate).sort();
  const positions = new Map<string, OpenPosition>();
  const trades: BacktestTrade[] = [];

  for (let dayIndex = 0; dayIndex < dates.length; dayIndex += 1) {
    const day = dates[dayIndex]!;
    const barsForDay = new Map<string, HistoricalBar>();
    for (const symbol of symbols) {
      const bar = (histories.get(symbol) ?? []).find((item) => item.t.slice(0, 10) === day);
      if (bar) barsForDay.set(symbol, bar);
    }
    const exitedAtOpen = new Set<string>();

    // Only information known before the session can free a slot at today's open.
    // IBS is observed on the prior completed bar; the time stop is calendar-known.
    for (const [symbol, position] of Array.from(positions.entries())) {
      const bar = barsForDay.get(symbol);
      if (!bar) continue;
      const symbolBars = histories.get(symbol) ?? [];
      const priorBar = symbolBars.filter((item) => item.t.slice(0, 10) < day).at(-1);
      const shouldExitForIbs = trendConfig.exitOnIbs && priorBar != null && ibs(priorBar) > 0.8;
      const shouldExitForTime = dayIndex - position.entryIndex >= trendConfig.maxHoldDays;
      const gapStop = bar.o <= position.stopPrice;
      const gapTarget = bar.o >= position.targetPrice;
      if (shouldExitForIbs || shouldExitForTime || gapStop || gapTarget) {
        const exitReason: BacktestTrade["exitReason"] = gapStop
          ? "stop_loss"
          : gapTarget
            ? "take_profit"
            : "end_of_day";
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: bar.o, exitReason, config }));
        positions.delete(symbol);
        exitedAtOpen.add(symbol);
      }
    }

    const spyHistory = spyBars.filter((bar) => bar.t.slice(0, 10) < day);
    for (const symbol of symbols) {
      if (positions.size >= config.maxOpenTrades || positions.has(symbol) || exitedAtOpen.has(symbol)) continue;
      const bar = barsForDay.get(symbol);
      if (!bar || bar.o <= 0) continue;
      const history = (histories.get(symbol) ?? []).filter((item) => item.t.slice(0, 10) < day);
      const signal = isTrendPullbackSignal({ bars: history, spyBars: spyHistory, config: trendConfig });
      if (!signal) continue;
      const riskPerShare = bar.o - signal.stopPrice;
      if (riskPerShare <= 0) continue;
      const riskQuantity = Math.floor((config.initialCapital * trendConfig.riskPerTradePct) / riskPerShare);
      const notionalQuantity = Math.floor((config.initialCapital / Math.max(1, config.maxOpenTrades)) / bar.o);
      const quantity = Math.max(1, Math.min(riskQuantity, notionalQuantity));
      positions.set(symbol, { symbol, entryTimestamp: bar.t, rawEntryPrice: bar.o, quantity, stopPrice: signal.stopPrice, targetPrice: bar.o + riskPerShare * trendConfig.rewardRisk, entryIndex: dayIndex });
    }

    // Intraday ranges are evaluated only after all open-time allocation decisions.
    // New positions participate because their bracket becomes active after entry.
    for (const [symbol, position] of Array.from(positions.entries())) {
      const bar = barsForDay.get(symbol);
      if (!bar) continue;
      let rawExitPrice: number | null = null;
      let exitReason: BacktestTrade["exitReason"] | null = null;
      if (bar.l <= position.stopPrice) {
        rawExitPrice = position.stopPrice;
        exitReason = "stop_loss";
      } else if (bar.h >= position.targetPrice) {
        rawExitPrice = position.targetPrice;
        exitReason = "take_profit";
      }
      if (rawExitPrice != null && exitReason) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice, exitReason, config }));
        positions.delete(symbol);
      }
    }
    if (dayIndex % 10 === 0) await progress?.({ phase: "replaying", currentSymbol: null, currentDate: day, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: round(30 + dayIndex / Math.max(1, dates.length) * 60, 2), message: `Replaying trend pullbacks on ${day}` });
  }
  for (const position of Array.from(positions.values())) {
    const lastBar = (histories.get(position.symbol) ?? []).filter((bar) => bar.t.slice(0, 10) <= config.endDate).at(-1);
    if (lastBar) trades.push(makeTrade({ position, exitBar: lastBar, rawExitPrice: lastBar.c, exitReason: "end_of_range", config }));
  }
  const { summary, equityCurve } = summarizeBacktestTrades(trades, config.initialCapital);
  await progress?.({ phase: "completed", currentSymbol: null, currentDate: config.endDate, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: 100, message: `Completed ${trades.length} trend-following pullback trades` });
  return { kind: "backtest", generatedAt: new Date().toISOString(), config, trades, summary, equityCurve, notes: ["Rules are evaluated on completed daily bars and executed at the following daily open.", `Entry requires 50/200 EMA alignment, ADX >= ${trendConfig.adxMin}, a completed 50 EMA pullback, and SPY above its 200 EMA.`, `Risk is capped at ${(trendConfig.riskPerTradePct * 100).toFixed(1)}% of initial capital with a ${trendConfig.rewardRisk}:1 target, recent-swing stop, and ${trendConfig.maxHoldDays}-day time stop.`, trendConfig.exitOnIbs ? "IBS > 0.80 closes open positions before the fixed target or time stop." : ""] };
}
