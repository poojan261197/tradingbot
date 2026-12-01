import { fetchHistoricalRange } from "./historical-fetcher";
import { summarizeBacktestTrades } from "./signal-replayer";
import type {
  BacktestConfig,
  BacktestResult,
  BacktestTrade,
  HistoricalBar,
  WalkForwardConfig,
  WalkForwardFold,
  WalkForwardReport,
} from "./types";

export type RaynerIndicatorBar = HistoricalBar & {
  sma200: number | null;
  rsi: number | null;
};

export type RaynerConfig = {
  entryRsi: number;
  exitRsi: number;
  maxHoldDays: number;
  slippagePct: number;
  commissionPerTrade: number;
  initialCapital: number;
  maxOpenTrades: number;
};

const STRATEGY = "rayner_rsi_pullback";

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function dateOnly(iso: string): string {
  return iso.slice(0, 10);
}

function addDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return dateOnly(date.toISOString());
}

function minDate(left: string, right: string): string {
  return left <= right ? left : right;
}

function simpleMovingAverage(values: number[], endIndex: number, period: number): number | null {
  if (endIndex + 1 < period) return null;
  let sum = 0;
  for (let index = endIndex - period + 1; index <= endIndex; index += 1) {
    sum += values[index]!;
  }
  return sum / period;
}

function rsiSeries(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  if (values.length <= period) return result;

  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= period; index += 1) {
    const diff = values[index]! - values[index - 1]!;
    gains += Math.max(diff, 0);
    losses += Math.max(-diff, 0);
  }

  let averageGain = gains / period;
  let averageLoss = losses / period;
  result[period] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);

  for (let index = period + 1; index < values.length; index += 1) {
    const diff = values[index]! - values[index - 1]!;
    averageGain = (averageGain * (period - 1) + Math.max(diff, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-diff, 0)) / period;
    result[index] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
  }

  return result;
}

export function buildRaynerIndicatorBars(bars: HistoricalBar[]): RaynerIndicatorBar[] {
  const closes = bars.map((bar) => bar.c);
  const rsi10 = rsiSeries(closes, 10);
  return bars.map((bar, index) => ({
    ...bar,
    sma200: simpleMovingAverage(closes, index, 200),
    rsi: rsi10[index] ?? null,
  }));
}

export function isRaynerEntrySignal(bar: RaynerIndicatorBar, entryRsi: number): boolean {
  return bar.sma200 != null && bar.rsi != null && bar.c > bar.sma200 && bar.rsi < entryRsi;
}

export function raynerExitSignal(
  bar: RaynerIndicatorBar,
  heldTradingDays: number,
  config: Pick<RaynerConfig, "exitRsi" | "maxHoldDays">,
): "rsi_exit" | "max_hold" | null {
  if (bar.rsi != null && bar.rsi > config.exitRsi) return "rsi_exit";
  if (heldTradingDays >= config.maxHoldDays) return "max_hold";
  return null;
}

function normalizeRaynerConfig(config: BacktestConfig): RaynerConfig {
  return {
    entryRsi: Math.min(99, Math.max(1, config.raynerEntryRsi ?? 30)),
    exitRsi: Math.min(99, Math.max(1, config.raynerExitRsi ?? 40)),
    maxHoldDays: Math.max(1, Math.floor(config.raynerMaxHoldDays ?? 10)),
    slippagePct: Math.min(0.1, Math.max(0, config.slippagePct ?? 0.001)),
    commissionPerTrade: Math.max(0, config.commissionPerTrade ?? 0),
    initialCapital: Math.max(1_000, config.initialCapital),
    maxOpenTrades: Math.max(1, Math.floor(config.maxOpenTrades ?? 1)),
  };
}

function makeEntryIso(bar: HistoricalBar): string {
  return `${dateOnly(bar.t)}T14:30:00.000Z`;
}

function applyEntrySlippage(price: number, slippagePct: number): number {
  return price * (1 + slippagePct);
}

function applyExitSlippage(price: number, slippagePct: number): number {
  return price * (1 - slippagePct);
}

export function runRaynerTradesForBars(params: {
  symbol: string;
  bars: RaynerIndicatorBar[];
  startDate: string;
  endDate: string;
  config: RaynerConfig;
}): BacktestTrade[] {
  const trades: BacktestTrade[] = [];
  let index = 0;

  while (index < params.bars.length - 1) {
    const signalBar = params.bars[index]!;
    const signalDay = dateOnly(signalBar.t);
    const isEntry =
      signalDay >= params.startDate &&
      signalDay <= params.endDate &&
      isRaynerEntrySignal(signalBar, params.config.entryRsi);

    if (!isEntry) {
      index += 1;
      continue;
    }

    const entryIndex = index + 1;
    const entryBar = params.bars[entryIndex]!;
    if (dateOnly(entryBar.t) > params.endDate) break;

    let exitIndex = entryIndex;
    let exitReason: BacktestTrade["exitReason"] = "end_of_range";
    for (let offset = 0; offset < params.config.maxHoldDays && entryIndex + offset < params.bars.length; offset += 1) {
      const evaluationIndex = entryIndex + offset;
      const evaluationBar = params.bars[evaluationIndex]!;
      const nextIndex = Math.min(evaluationIndex + 1, params.bars.length - 1);
      const scheduledExit = raynerExitSignal(evaluationBar, offset + 1, params.config);
      if (scheduledExit === "rsi_exit") {
        exitIndex = nextIndex;
        exitReason = "take_profit";
        break;
      }
      if (scheduledExit === "max_hold") {
        exitIndex = nextIndex;
        exitReason = "end_of_range";
        break;
      }
      if (dateOnly(evaluationBar.t) >= params.endDate) {
        exitIndex = evaluationIndex;
        exitReason = "end_of_range";
        break;
      }
    }

    const exitBar = params.bars[exitIndex]!;
    const rawEntry = entryBar.o;
    const rawExit = exitIndex === entryIndex ? exitBar.c : exitBar.o;
    const entryPrice = round(applyEntrySlippage(rawEntry, params.config.slippagePct), 4);
    const exitPrice = round(applyExitSlippage(rawExit, params.config.slippagePct), 4);
    const notionalPerTrade = params.config.initialCapital / params.config.maxOpenTrades;
    const quantity = round(notionalPerTrade / entryPrice, 4);
    const grossPnL = round((exitPrice - entryPrice) * quantity, 2);
    const slippage = round(Math.abs(entryPrice - rawEntry) * quantity + Math.abs(rawExit - exitPrice) * quantity, 2);
    const commission = round(params.config.commissionPerTrade, 2);
    const netPnL = round(grossPnL - commission, 2);

    trades.push({
      symbol: params.symbol,
      assetType: "stock",
      strategy: STRATEGY,
      entryDate: makeEntryIso(entryBar),
      exitDate: makeEntryIso(exitBar),
      entryPrice,
      exitPrice,
      side: "long",
      quantity,
      grossPnL,
      slippage,
      commission,
      netPnL,
      holdBars: Math.max(1, exitIndex - entryIndex + 1),
      regime: "rayner:rsi_pullback:daily",
      mlFeatures: {
        signalRsi: round(signalBar.rsi ?? 0, 4),
        signalSma200DistancePct: signalBar.sma200 ? round(((signalBar.c - signalBar.sma200) / signalBar.sma200) * 100, 4) : 0,
      },
      mlProbability: 0.5,
      outcome: netPnL >= 0 ? "win" : "loss",
      exitReason,
    });

    index = Math.max(exitIndex, entryIndex) + 1;
  }

  return trades.filter((trade) => trade.entryDate.slice(0, 10) <= params.endDate && trade.exitDate.slice(0, 10) >= params.startDate);
}

async function loadDailyBars(symbol: string, userId: number, startDate: string, endDate: string): Promise<HistoricalBar[]> {
  const warmupStart = addDays(startDate, -320);
  const dataset = await fetchHistoricalRange(symbol, userId, {
    dailyStartIso: `${warmupStart}T00:00:00.000Z`,
    intradayStartIso: `${endDate}T00:00:00.000Z`,
    endIso: `${endDate}T23:59:59.999Z`,
    intradayTimeframe: "5Min",
  });
  return dataset.bars
    .filter((bar) => dateOnly(bar.t) <= endDate)
    .sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime());
}

export async function runRaynerRsiPullbackBacktest(config: BacktestConfig, userId: number): Promise<BacktestResult> {
  const raynerConfig = normalizeRaynerConfig(config);
  const trades: BacktestTrade[] = [];
  for (const symbol of Array.from(new Set(config.symbols.map((item) => item.trim().toUpperCase()).filter(Boolean)))) {
    const bars = await loadDailyBars(symbol, userId, config.startDate, config.endDate);
    if (bars.length < 220) continue;
    trades.push(...runRaynerTradesForBars({
      symbol,
      bars: buildRaynerIndicatorBars(bars),
      startDate: config.startDate,
      endDate: config.endDate,
      config: raynerConfig,
    }));
  }

  const sortedTrades = trades.sort((left, right) => left.exitDate.localeCompare(right.exitDate));
  const { summary, equityCurve } = summarizeBacktestTrades(sortedTrades, config.initialCapital);
  return {
    kind: "backtest",
    generatedAt: new Date().toISOString(),
    config: {
      ...config,
      strategies: [STRATEGY],
      raynerEntryRsi: raynerConfig.entryRsi,
      raynerExitRsi: raynerConfig.exitRsi,
      raynerMaxHoldDays: raynerConfig.maxHoldDays,
    },
    trades: sortedTrades,
    summary,
    equityCurve,
    notes: [
      "Rayner RSI pullback uses daily bars only: close above SMA200, RSI(10) below entry threshold, next-day open entry, next-day open exit after RSI exit or max hold.",
      "This research adapter is long-only and does not place orders.",
    ],
  };
}

function buildFoldWindows(config: WalkForwardConfig) {
  const windows: Array<{ foldNumber: number; trainStart: string; trainEnd: string; testStart: string; testEnd: string }> = [];
  let cursor = config.totalStartDate;
  let foldNumber = 1;
  while (cursor < config.totalEndDate) {
    const trainStart = cursor;
    const trainEnd = minDate(addDays(trainStart, config.trainWindowDays - 1), config.totalEndDate);
    const testStart = addDays(trainEnd, 1);
    if (testStart > config.totalEndDate) break;
    const testEnd = minDate(addDays(testStart, config.testWindowDays - 1), config.totalEndDate);
    windows.push({ foldNumber, trainStart, trainEnd, testStart, testEnd });
    foldNumber += 1;
    cursor = addDays(cursor, config.stepDays);
  }
  return windows;
}

export async function runRaynerRsiPullbackWalkForward(
  backtestConfig: BacktestConfig,
  walkForwardConfig: WalkForwardConfig,
  userId: number,
): Promise<WalkForwardReport> {
  const folds: WalkForwardFold[] = [];
  for (const window of buildFoldWindows(walkForwardConfig)) {
    const trainResult = await runRaynerRsiPullbackBacktest(
      { ...backtestConfig, startDate: window.trainStart, endDate: window.trainEnd },
      userId,
    );
    const testResult = await runRaynerRsiPullbackBacktest(
      { ...backtestConfig, startDate: window.testStart, endDate: window.testEnd },
      userId,
    );
    folds.push({
      ...window,
      trainTrades: trainResult.trades,
      testTrades: testResult.trades,
      testResult,
      modelTrainedOn: trainResult.trades.length,
      foldModel: {
        status: "not_ready",
        sampleSize: trainResult.trades.length,
        trainSampleCount: trainResult.trades.length,
        holdoutSampleCount: 0,
        holdoutAuc: null,
        holdoutBrier: null,
        deploymentReady: false,
        note: "Rule-based Rayner RSI strategy; no fold-local ML model is trained.",
      },
    });
  }

  const allTestTrades = folds.flatMap((fold) => fold.testTrades).sort((left, right) => left.exitDate.localeCompare(right.exitDate));
  const { summary, equityCurve } = summarizeBacktestTrades(allTestTrades, backtestConfig.initialCapital);
  const aggregateTestResult: BacktestResult = {
    kind: "backtest",
    generatedAt: new Date().toISOString(),
    config: {
      ...backtestConfig,
      strategies: [STRATEGY],
      startDate: walkForwardConfig.totalStartDate,
      endDate: walkForwardConfig.totalEndDate,
    },
    trades: allTestTrades,
    summary,
    equityCurve,
    notes: ["Aggregate Rayner RSI walk-forward result combines only out-of-sample fold trades."],
  };
  const foldPnLs = folds.map((fold) => fold.testResult.summary.totalNetPnL);
  const foldExpectancies = folds.map((fold) => fold.testResult.summary.expectancy);
  const positiveFolds = foldPnLs.filter((value) => value > 0).length;

  return {
    kind: "walk_forward",
    generatedAt: new Date().toISOString(),
    config: aggregateTestResult.config,
    walkForwardConfig,
    folds,
    aggregateTestResult,
    consistency: {
      positiveFolds,
      totalFolds: folds.length,
      avgTestExpectancy: foldExpectancies.length
        ? round(foldExpectancies.reduce((sum, value) => sum + value, 0) / foldExpectancies.length, 4)
        : 0,
      worstFoldPnL: foldPnLs.length ? Math.min(...foldPnLs) : 0,
      bestFoldPnL: foldPnLs.length ? Math.max(...foldPnLs) : 0,
      stdDevExpectancy: 0,
    },
    notes: ["Rayner RSI pullback walk-forward validation is rule-based and research-only."],
  };
}
