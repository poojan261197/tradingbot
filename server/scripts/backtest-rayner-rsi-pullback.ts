/**
 * One-shot backtest for Rayner Teo's RSI pullback strategy:
 * - Tradable proxy: SPY by default
 * - Trend filter: close above SMA(200)
 * - Entry: RSI(10) closes below 30, buy next trading day's open
 * - Exit: RSI(10) closes above 40 or 10 trading days pass, sell next trading day's open
 *
 * Run with:
 *   npx tsx server/scripts/backtest-rayner-rsi-pullback.ts
 */
import "dotenv/config";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { initStorage, storage } from "../storage";
import { fetchHistoricalRange } from "../backtest/historical-fetcher";
import type { HistoricalBar } from "../backtest/types";

type IndicatorBar = HistoricalBar & {
  sma200: number | null;
  rsi10: number | null;
};

type Trade = {
  symbol: string;
  signalDate: string;
  entryDate: string;
  exitSignalDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  returnPct: number;
  holdTradingDays: number;
  exitReason: "rsi_above_40" | "max_hold_10_days" | "end_of_range";
  signalClose: number;
  signalSma200: number;
  signalRsi10: number;
  exitSignalRsi10: number | null;
};

type BacktestSummary = {
  symbol: string;
  startDate: string;
  endDate: string;
  generatedAt: string;
  rules: string[];
  tradeCount: number;
  wins: number;
  losses: number;
  winRate: number;
  totalReturnPct: number;
  cagrPct: number;
  buyAndHoldReturnPct: number;
  averageTradeReturnPct: number;
  averageWinPct: number;
  averageLossPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  exposurePct: number;
  trades: Trade[];
};

const DEFAULT_SYMBOL = "SPY";
const DEFAULT_START_DATE = "2016-05-06";
const DEFAULT_END_DATE = "2026-05-06";
const INITIAL_EQUITY = 100_000;

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() || fallback : fallback;
}

function dateOnly(iso: string): string {
  return iso.slice(0, 10);
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function addUtcDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return dateOnly(date.toISOString());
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

function addIndicators(bars: HistoricalBar[]): IndicatorBar[] {
  const closes = bars.map((bar) => bar.c);
  const rsi10 = rsiSeries(closes, 10);
  return bars.map((bar, index) => ({
    ...bar,
    sma200: simpleMovingAverage(closes, index, 200),
    rsi10: rsi10[index] ?? null,
  }));
}

function isEntrySignal(bar: IndicatorBar, startDate: string, endDate: string): boolean {
  const day = dateOnly(bar.t);
  return (
    day >= startDate &&
    day <= endDate &&
    bar.sma200 != null &&
    bar.rsi10 != null &&
    bar.c > bar.sma200 &&
    bar.rsi10 < 30
  );
}

function runStrategy(params: {
  symbol: string;
  bars: IndicatorBar[];
  startDate: string;
  endDate: string;
}): Trade[] {
  const trades: Trade[] = [];
  let index = 0;
  while (index < params.bars.length - 1) {
    const signalBar = params.bars[index]!;
    if (!isEntrySignal(signalBar, params.startDate, params.endDate)) {
      index += 1;
      continue;
    }

    const entryIndex = index + 1;
    const entryBar = params.bars[entryIndex]!;
    if (dateOnly(entryBar.t) > params.endDate) break;

    let exitIndex: number | null = null;
    let exitSignalIndex: number | null = null;
    let exitReason: Trade["exitReason"] = "end_of_range";

    for (let holdOffset = 0; holdOffset < 10 && entryIndex + holdOffset < params.bars.length; holdOffset += 1) {
      const evaluationIndex = entryIndex + holdOffset;
      const evaluationBar = params.bars[evaluationIndex]!;
      const exitCandidateIndex = evaluationIndex + 1;
      const evaluationDate = dateOnly(evaluationBar.t);

      if (evaluationBar.rsi10 != null && evaluationBar.rsi10 > 40) {
        exitSignalIndex = evaluationIndex;
        exitIndex = exitCandidateIndex < params.bars.length ? exitCandidateIndex : evaluationIndex;
        exitReason = "rsi_above_40";
        break;
      }

      if (holdOffset === 9) {
        exitSignalIndex = evaluationIndex;
        exitIndex = exitCandidateIndex < params.bars.length ? exitCandidateIndex : evaluationIndex;
        exitReason = "max_hold_10_days";
        break;
      }

      if (evaluationDate >= params.endDate) {
        exitSignalIndex = evaluationIndex;
        exitIndex = evaluationIndex;
        exitReason = "end_of_range";
        break;
      }
    }

    if (exitIndex == null) {
      exitIndex = params.bars.length - 1;
      exitSignalIndex = exitIndex;
      exitReason = "end_of_range";
    }

    const exitBar = params.bars[exitIndex]!;
    const exitSignalBar = params.bars[exitSignalIndex ?? exitIndex]!;
    const exitPrice = exitIndex === exitSignalIndex ? exitBar.c : exitBar.o;
    const entryPrice = entryBar.o;
    trades.push({
      symbol: params.symbol,
      signalDate: dateOnly(signalBar.t),
      entryDate: dateOnly(entryBar.t),
      exitSignalDate: dateOnly(exitSignalBar.t),
      exitDate: dateOnly(exitBar.t),
      entryPrice: round(entryPrice, 4),
      exitPrice: round(exitPrice, 4),
      returnPct: round(((exitPrice - entryPrice) / entryPrice) * 100, 4),
      holdTradingDays: Math.max(1, (exitSignalIndex ?? exitIndex) - entryIndex + 1),
      exitReason,
      signalClose: round(signalBar.c, 4),
      signalSma200: round(signalBar.sma200 ?? 0, 4),
      signalRsi10: round(signalBar.rsi10 ?? 0, 4),
      exitSignalRsi10: exitSignalBar.rsi10 == null ? null : round(exitSignalBar.rsi10, 4),
    });

    index = Math.max(exitIndex, entryIndex) + 1;
  }

  return trades.filter((trade) => trade.entryDate <= params.endDate && trade.exitDate >= params.startDate);
}

function summarize(params: {
  symbol: string;
  startDate: string;
  endDate: string;
  bars: IndicatorBar[];
  trades: Trade[];
}): BacktestSummary {
  let equity = INITIAL_EQUITY;
  let peak = INITIAL_EQUITY;
  let maxDrawdownPct = 0;
  let exposedDays = 0;
  let grossProfitPct = 0;
  let grossLossPct = 0;

  for (const trade of params.trades) {
    equity *= 1 + trade.returnPct / 100;
    peak = Math.max(peak, equity);
    maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - equity) / peak) * 100);
    exposedDays += trade.holdTradingDays;
    if (trade.returnPct >= 0) {
      grossProfitPct += trade.returnPct;
    } else {
      grossLossPct += Math.abs(trade.returnPct);
    }
  }

  const inRangeBars = params.bars.filter((bar) => dateOnly(bar.t) >= params.startDate && dateOnly(bar.t) <= params.endDate);
  const firstBar = inRangeBars[0];
  const lastBar = inRangeBars[inRangeBars.length - 1];
  const wins = params.trades.filter((trade) => trade.returnPct >= 0);
  const losses = params.trades.filter((trade) => trade.returnPct < 0);
  const years = (new Date(`${params.endDate}T00:00:00.000Z`).getTime() - new Date(`${params.startDate}T00:00:00.000Z`).getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  const totalReturnPct = ((equity - INITIAL_EQUITY) / INITIAL_EQUITY) * 100;

  return {
    symbol: params.symbol,
    startDate: params.startDate,
    endDate: params.endDate,
    generatedAt: new Date().toISOString(),
    rules: [
      "Trend filter: daily close above SMA(200).",
      "Entry: RSI(10) closes below 30; buy next trading day's open.",
      "Exit: RSI(10) closes above 40 or 10 trading days pass; sell next trading day's open.",
      "Position sizing: 100% of equity per trade, no leverage, no commission, no slippage.",
    ],
    tradeCount: params.trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: params.trades.length > 0 ? round((wins.length / params.trades.length) * 100, 2) : 0,
    totalReturnPct: round(totalReturnPct, 2),
    cagrPct: years > 0 ? round((Math.pow(equity / INITIAL_EQUITY, 1 / years) - 1) * 100, 2) : 0,
    buyAndHoldReturnPct: firstBar && lastBar ? round(((lastBar.c - firstBar.o) / firstBar.o) * 100, 2) : 0,
    averageTradeReturnPct: params.trades.length > 0
      ? round(params.trades.reduce((sum, trade) => sum + trade.returnPct, 0) / params.trades.length, 4)
      : 0,
    averageWinPct: wins.length > 0
      ? round(wins.reduce((sum, trade) => sum + trade.returnPct, 0) / wins.length, 4)
      : 0,
    averageLossPct: losses.length > 0
      ? round(losses.reduce((sum, trade) => sum + trade.returnPct, 0) / losses.length, 4)
      : 0,
    profitFactor: grossLossPct > 0 ? round(grossProfitPct / grossLossPct, 4) : grossProfitPct > 0 ? Infinity : 0,
    maxDrawdownPct: round(maxDrawdownPct, 2),
    exposurePct: inRangeBars.length > 0 ? round((exposedDays / inRangeBars.length) * 100, 2) : 0,
    trades: params.trades,
  };
}

async function main(): Promise<void> {
  const symbol = parseArg("symbol", DEFAULT_SYMBOL).toUpperCase();
  const startDate = parseArg("start", DEFAULT_START_DATE);
  const endDate = parseArg("end", DEFAULT_END_DATE);
  const userId = Number.parseInt(parseArg("user", "1"), 10);
  const warmupStartDate = addUtcDays(startDate, -320);
  const startIso = `${warmupStartDate}T00:00:00.000Z`;
  const intradayStartIso = `${endDate}T00:00:00.000Z`;
  const endIso = `${endDate}T23:59:59.999Z`;

  await initStorage();
  console.log(`[rayner-rsi] Fetching ${symbol} daily bars ${warmupStartDate}..${endDate}`);

  const dataset = await fetchHistoricalRange(symbol, userId, {
    dailyStartIso: startIso,
    intradayStartIso,
    endIso,
    intradayTimeframe: "5Min",
  });
  const dailyBars = dataset.bars
    .filter((bar) => dateOnly(bar.t) <= endDate)
    .sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime());

  if (dailyBars.length < 220) {
    throw new Error(`Only ${dailyBars.length} daily bars loaded for ${symbol}; need at least 220.`);
  }

  const bars = addIndicators(dailyBars);
  const trades = runStrategy({ symbol, bars, startDate, endDate });
  const summary = summarize({ symbol, startDate, endDate, bars, trades });
  const resultPath = path.join(
    process.cwd(),
    "data",
    `rayner-rsi-pullback-${symbol.toLowerCase()}-${startDate}-to-${endDate}.json`,
  );

  await writeFile(resultPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  const now = new Date().toISOString();
  const run = await storage.createBacktestRun({
    kind: "backtest",
    status: "completed",
    configJson: JSON.stringify({
      strategy: "rayner-rsi-pullback",
      symbol,
      startDate,
      endDate,
      source: "https://www.youtube.com/watch?v=W8ENIXvcGlQ",
    }),
    resultJson: JSON.stringify(summary),
    summaryJson: JSON.stringify({
      totalTrades: summary.tradeCount,
      winRate: summary.winRate / 100,
      totalNetPnL: round(INITIAL_EQUITY * (summary.totalReturnPct / 100), 2),
      expectancy: summary.averageTradeReturnPct,
      profitFactor: summary.profitFactor,
      maxDrawdownPct: summary.maxDrawdownPct / 100,
      sharpeRatio: 0,
      byStrategy: {
        "rayner-rsi-pullback": {
          tradeCount: summary.tradeCount,
          winRate: summary.winRate / 100,
          totalNetPnL: round(INITIAL_EQUITY * (summary.totalReturnPct / 100), 2),
          expectancy: summary.averageTradeReturnPct,
          profitFactor: summary.profitFactor,
        },
      },
    }),
    progressJson: JSON.stringify({
      phase: "completed",
      progressPct: 100,
      message: `Rayner RSI pullback backtest complete with ${summary.tradeCount} trades`,
    }),
    errorMessage: null,
    createdAt: now,
    startedAt: now,
    completedAt: now,
    trainingGeneratedAt: null,
  }, userId);

  console.log(`[rayner-rsi] Saved JSON: ${resultPath}`);
  console.log(`[rayner-rsi] Saved backtest_runs id: ${run.id}`);
  console.log(JSON.stringify({
    symbol: summary.symbol,
    range: `${summary.startDate}..${summary.endDate}`,
    tradeCount: summary.tradeCount,
    winRate: `${summary.winRate}%`,
    totalReturn: `${summary.totalReturnPct}%`,
    cagr: `${summary.cagrPct}%`,
    buyAndHoldReturn: `${summary.buyAndHoldReturnPct}%`,
    averageTradeReturn: `${summary.averageTradeReturnPct}%`,
    profitFactor: summary.profitFactor,
    maxDrawdown: `${summary.maxDrawdownPct}%`,
    exposure: `${summary.exposurePct}%`,
  }, null, 2));
}

main().catch((error) => {
  console.error("[rayner-rsi] Fatal:", error);
  process.exit(1);
});
