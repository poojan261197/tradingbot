import type {
  BacktestConfig,
  BacktestResult,
  BacktestRunProgress,
  BacktestTrade,
  HistoricalBar,
} from "./types";
import { fetchDailyHistoricalRange } from "./historical-fetcher";
import { summarizeBacktestTrades } from "./signal-replayer";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;

type RelativeStrengthCandidate = {
  symbol: string;
  score: number;
  rankPercentile: number;
};

type OpenPosition = {
  symbol: string;
  entryTimestamp: string;
  entryPrice: number;
  rawEntryPrice: number;
  quantity: number;
  entryIndex: number;
};

export interface RelativeStrengthConfig {
  lookbackDays: number;
  rankPercentile: number;
  maxFiveDayRunupPct: number;
  marketFilter: "spy_above_20ma" | "spy_above_50ma";
  maxHoldDays: number;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

function dailyReturns(bars: HistoricalBar[]): number[] {
  const returns: number[] = [];
  for (let index = 1; index < bars.length; index++) {
    const prior = bars[index - 1]!.c;
    const current = bars[index]!.c;
    if (prior > 0 && Number.isFinite(prior) && Number.isFinite(current)) {
      returns.push((current - prior) / prior);
    }
  }
  return returns;
}

function simpleReturn(bars: HistoricalBar[], periods: number): number | null {
  if (bars.length < periods + 1) return null;
  const start = bars[bars.length - periods - 1]!.c;
  const end = bars[bars.length - 1]!.c;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0) return null;
  return (end - start) / start;
}

function movingAverage(bars: HistoricalBar[], periods: number): number | null {
  if (bars.length < periods) return null;
  const values = bars.slice(-periods).map((bar) => bar.c).filter((value) => Number.isFinite(value));
  return values.length === periods ? mean(values) : null;
}

export function normalizeRelativeStrengthConfig(config: BacktestConfig): RelativeStrengthConfig {
  return {
    lookbackDays: Math.max(10, Math.floor(config.relativeStrengthLookbackDays ?? 20)),
    rankPercentile: Math.min(0.5, Math.max(0.01, config.relativeStrengthRankPercentile ?? 0.1)),
    maxFiveDayRunupPct: Math.min(0.5, Math.max(0.01, config.relativeStrengthMaxFiveDayRunupPct ?? 0.08)),
    marketFilter: config.relativeStrengthMarketFilter ?? "spy_above_20ma",
    maxHoldDays: Math.max(1, Math.floor(config.relativeStrengthMaxHoldDays ?? 15)),
  };
}

export function buildRelativeStrengthCandidates(params: {
  historiesBySymbol: Map<string, HistoricalBar[]>;
  spyHistory: HistoricalBar[];
  config: RelativeStrengthConfig;
}): RelativeStrengthCandidate[] {
  const spyFiveDayReturn = simpleReturn(params.spyHistory, 5);
  const spyMarketAverage = movingAverage(
    params.spyHistory,
    params.config.marketFilter === "spy_above_50ma" ? 50 : 20,
  );
  const spyClose = params.spyHistory[params.spyHistory.length - 1]?.c;
  if (
    spyFiveDayReturn == null ||
    spyMarketAverage == null ||
    spyClose == null ||
    spyClose <= spyMarketAverage
  ) {
    return [];
  }

  const scored: Array<{ symbol: string; score: number }> = [];
  for (const [symbol, bars] of Array.from(params.historiesBySymbol.entries())) {
    const close = bars[bars.length - 1]?.c;
    const return20 = simpleReturn(bars, params.config.lookbackDays);
    const return5 = simpleReturn(bars, 5);
    const ma50 = movingAverage(bars, 50);
    const volatility = standardDeviation(dailyReturns(bars.slice(-(params.config.lookbackDays + 1))));
    if (
      close == null ||
      return20 == null ||
      return5 == null ||
      ma50 == null ||
      volatility <= 0 ||
      close <= ma50 ||
      return5 > params.config.maxFiveDayRunupPct ||
      return5 - spyFiveDayReturn <= 0
    ) {
      continue;
    }
    scored.push({ symbol, score: return20 / volatility });
  }

  scored.sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
  const selectedCount = Math.max(1, Math.ceil(scored.length * params.config.rankPercentile));
  return scored.slice(0, selectedCount).map((candidate, index) => ({
    ...candidate,
    rankPercentile: scored.length <= 1 ? 1 : 1 - index / (scored.length - 1),
  }));
}

function rankPercentileForSymbol(
  symbol: string,
  historiesBySymbol: Map<string, HistoricalBar[]>,
  config: RelativeStrengthConfig,
): number | null {
  const scores: Array<{ symbol: string; score: number }> = [];
  for (const [candidateSymbol, bars] of Array.from(historiesBySymbol.entries())) {
    const return20 = simpleReturn(bars, config.lookbackDays);
    const volatility = standardDeviation(dailyReturns(bars.slice(-(config.lookbackDays + 1))));
    if (return20 == null || volatility <= 0) continue;
    scores.push({ symbol: candidateSymbol, score: return20 / volatility });
  }
  scores.sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
  const index = scores.findIndex((candidate) => candidate.symbol === symbol);
  if (index < 0) return null;
  return scores.length <= 1 ? 1 : 1 - index / (scores.length - 1);
}

function makeTrade(params: {
  position: OpenPosition;
  exitBar: HistoricalBar;
  exitPrice: number;
  exitReason: BacktestTrade["exitReason"];
  config: BacktestConfig;
}): BacktestTrade {
  const exitSlippage = params.config.slippagePct;
  const filledExit = round(params.exitPrice * (1 - exitSlippage));
  const grossPnL = round((params.exitPrice - params.position.rawEntryPrice) * params.position.quantity, 2);
  const slippage = round(
    (params.position.entryPrice - params.position.rawEntryPrice + (params.exitPrice - filledExit)) * params.position.quantity,
    2,
  );
  const commission = round(params.config.commissionPerTrade, 2);
  const netPnL = round(grossPnL - slippage - commission, 2);
  return {
    symbol: params.position.symbol,
    assetType: "stock",
    strategy: "relative_strength_rotation",
    entryDate: params.position.entryTimestamp,
    exitDate: params.exitBar.t,
    entryPrice: params.position.entryPrice,
    exitPrice: filledExit,
    side: "long",
    quantity: params.position.quantity,
    grossPnL,
    slippage,
    commission,
    netPnL,
    holdBars: Math.max(
      1,
      Math.round((new Date(params.exitBar.t).getTime() - new Date(params.position.entryTimestamp).getTime()) / 86_400_000) + 1,
    ),
    regime: "relative_strength_bull",
    mlFeatures: {},
    mlProbability: 0,
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason: params.exitReason,
  };
}

export function simulateRelativeStrengthBracketExit(params: {
  bar: HistoricalBar;
  stopPrice: number;
  takePrice: number;
}): { exitPrice: number; exitReason: BacktestTrade["exitReason"] } | null {
  if (params.bar.o <= params.stopPrice) return { exitPrice: params.bar.o, exitReason: "stop_loss" };
  if (params.bar.o >= params.takePrice) return { exitPrice: params.bar.o, exitReason: "take_profit" };
  // With daily OHLC the path is unknown. Treat a bar touching both levels as a
  // stop first so the replay does not choose the favorable ordering in hindsight.
  if (params.bar.l <= params.stopPrice) return { exitPrice: params.stopPrice, exitReason: "stop_loss" };
  if (params.bar.h >= params.takePrice) return { exitPrice: params.takePrice, exitReason: "take_profit" };
  return null;
}

export async function runRelativeStrengthRotationBacktest(
  config: BacktestConfig,
  userId: number,
  progress?: ProgressHandler,
): Promise<BacktestResult> {
  const rsConfig = normalizeRelativeStrengthConfig(config);
  const symbols = Array.from(new Set(config.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)))
    .filter((symbol) => symbol !== "SPY");
  const dailyStart = new Date(`${config.startDate}T00:00:00.000Z`);
  dailyStart.setUTCDate(dailyStart.getUTCDate() - 90);
  const end = new Date(`${config.endDate}T23:59:59.999Z`);
  const datasets = new Map<string, HistoricalBar[]>();

  for (let index = 0; index < [...symbols, "SPY"].length; index++) {
    const symbol = [...symbols, "SPY"][index]!;
    await progress?.({
      phase: "fetching_history",
      currentSymbol: symbol,
      currentDate: null,
      symbolsProcessed: index,
      totalSymbols: symbols.length + 1,
      tradesGenerated: 0,
      progressPct: round((index / Math.max(1, symbols.length + 1)) * 30, 2),
      message: `Loading daily history for ${symbol}`,
    });
    const bars = await fetchDailyHistoricalRange(symbol, userId, {
      startIso: dailyStart.toISOString(),
      endIso: end.toISOString(),
    });
    datasets.set(symbol, bars.sort((left, right) => left.t.localeCompare(right.t)));
  }

  const spyBars = datasets.get("SPY") ?? [];
  const dates = Array.from(new Set(
    symbols.flatMap((symbol) => (datasets.get(symbol) ?? []).map((bar) => bar.t.slice(0, 10))),
  )).filter((date) => date >= config.startDate && date <= config.endDate).sort();
  const openPositions = new Map<string, OpenPosition>();
  const trades: BacktestTrade[] = [];

  for (let dayIndex = 0; dayIndex < dates.length; dayIndex++) {
    const day = dates[dayIndex]!;
    const histories = new Map<string, HistoricalBar[]>();
    const barsForDay = new Map<string, HistoricalBar>();
    for (const symbol of symbols) {
      const bars = datasets.get(symbol) ?? [];
      const currentBar = bars.find((bar) => bar.t.slice(0, 10) === day);
      if (currentBar) barsForDay.set(symbol, currentBar);
      histories.set(symbol, bars.filter((bar) => bar.t.slice(0, 10) < day));
    }
    const spyHistory = spyBars.filter((bar) => bar.t.slice(0, 10) < day);
    const exitedAtOpen = new Set<string>();

    // Rank and time exits are determined from prior completed bars. Gap exits are
    // observable at the open. Only these exits may free capital for today's open.
    for (const [symbol, position] of Array.from(openPositions.entries())) {
      const bar = barsForDay.get(symbol);
      if (!bar) continue;
      const stopPrice = position.rawEntryPrice * (1 - config.stopLossPct);
      const takePrice = position.rawEntryPrice * (1 + config.takeProfitPct);
      const rank = rankPercentileForSymbol(symbol, histories, rsConfig);
      const gapExit = bar.o <= stopPrice
        ? { exitPrice: bar.o, exitReason: "stop_loss" as const }
        : bar.o >= takePrice
          ? { exitPrice: bar.o, exitReason: "take_profit" as const }
          : null;
      const shouldExitForRank = rank != null && rank < 0.5;
      const shouldExitForTime = dayIndex - position.entryIndex >= rsConfig.maxHoldDays;
      if (gapExit || shouldExitForRank || shouldExitForTime) {
        trades.push(makeTrade({
          position,
          exitBar: bar,
          exitPrice: gapExit?.exitPrice ?? bar.o,
          exitReason: gapExit?.exitReason ?? "end_of_day",
          config,
        }));
        openPositions.delete(symbol);
        exitedAtOpen.add(symbol);
      }
    }

    const candidates = buildRelativeStrengthCandidates({ historiesBySymbol: histories, spyHistory, config: rsConfig });
    const availableSlots = Math.max(0, config.maxOpenTrades - openPositions.size);
    const entryCandidates = candidates
      .filter((candidate) => !openPositions.has(candidate.symbol) && !exitedAtOpen.has(candidate.symbol))
      .slice(0, availableSlots);
    for (const candidate of entryCandidates) {
      const bar = barsForDay.get(candidate.symbol);
      if (!bar || !Number.isFinite(bar.o) || bar.o <= 0) continue;
      const notional = config.initialCapital / Math.max(1, config.maxOpenTrades);
      const quantity = Math.max(1, Math.floor(notional / bar.o));
      openPositions.set(candidate.symbol, {
        symbol: candidate.symbol,
        entryTimestamp: bar.t,
        rawEntryPrice: bar.o,
        entryPrice: round(bar.o * (1 + config.slippagePct)),
        quantity,
        entryIndex: dayIndex,
      });
    }

    // Evaluate the completed intraday range after open-time exits and entries.
    // An intraday exit never creates a slot retroactively at the same open.
    for (const [symbol, position] of Array.from(openPositions.entries())) {
      const bar = barsForDay.get(symbol);
      if (!bar) continue;
      const bracketExit = simulateRelativeStrengthBracketExit({
        bar,
        stopPrice: position.rawEntryPrice * (1 - config.stopLossPct),
        takePrice: position.rawEntryPrice * (1 + config.takeProfitPct),
      });
      if (!bracketExit) continue;
      trades.push(makeTrade({ position, exitBar: bar, ...bracketExit, config }));
      openPositions.delete(symbol);
    }

    if (dayIndex % 10 === 0) {
      await progress?.({
        phase: "replaying",
        currentSymbol: null,
        currentDate: day,
        symbolsProcessed: symbols.length,
        totalSymbols: symbols.length,
        tradesGenerated: trades.length,
        progressPct: round(30 + (dayIndex / Math.max(1, dates.length)) * 60, 2),
        message: `Replaying ${day} (${trades.length} trades)`,
      });
    }
  }

  for (const position of Array.from(openPositions.values())) {
    const lastBar = (datasets.get(position.symbol) ?? []).filter((bar) => bar.t.slice(0, 10) <= config.endDate).at(-1);
    if (lastBar) trades.push(makeTrade({ position, exitBar: lastBar, exitPrice: lastBar.c, exitReason: "end_of_range", config }));
  }

  const { summary, equityCurve } = summarizeBacktestTrades(trades, config.initialCapital);
  await progress?.({
    phase: "completed",
    currentSymbol: null,
    currentDate: config.endDate,
    symbolsProcessed: symbols.length,
    totalSymbols: symbols.length,
    tradesGenerated: trades.length,
    progressPct: 100,
    message: `Completed ${trades.length} relative strength rotation trades`,
  });
  return {
    kind: "backtest",
    generatedAt: new Date().toISOString(),
    config,
    trades,
    summary,
    equityCurve,
    notes: [
      "Relative Strength Rotation uses only daily bars available before each entry day; entries occur at the next day open.",
      `Market filter: SPY above its ${rsConfig.marketFilter === "spy_above_50ma" ? 50 : 20}-day moving average.`,
      `Selection: top ${(rsConfig.rankPercentile * 100).toFixed(0)}% by ${rsConfig.lookbackDays}-day return divided by volatility, above 50-day MA, positive 5-day relative return versus SPY, and no more than ${(rsConfig.maxFiveDayRunupPct * 100).toFixed(0)}% five-day run-up.`,
      `Exits: ${Math.round(config.stopLossPct * 100)}% stop, ${Math.round(config.takeProfitPct * 100)}% target, rank below 50th percentile, or ${rsConfig.maxHoldDays} trading days.`,
    ],
  };
}
