import { fetchDailyHistoricalRange } from "./historical-fetcher";
import { summarizeBacktestTrades } from "./signal-replayer";
import type { BacktestConfig, BacktestResult, BacktestRunProgress, BacktestStrategy, BacktestTrade, HistoricalBar } from "./types";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;
export type MeanReversionStrategy = Extract<BacktestStrategy, "ibs_mean_reversion" | "rsi2_mean_reversion" | "cumulative_rsi2_mean_reversion" | "connors_3day_low" | "month_turn_spy">;

type MeanReversionConfig = {
  emergencyStopPct: number;
  maxHoldDays: number;
  riskPerTradePct: number;
};

type OpenPosition = {
  symbol: string;
  entryTimestamp: string;
  rawEntryPrice: number;
  quantity: number;
  entryIndex: number;
};

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function sma(bars: HistoricalBar[], period: number): number | null {
  if (bars.length < period) return null;
  return bars.slice(-period).reduce((sum, bar) => sum + bar.c, 0) / period;
}

function rsi(bars: HistoricalBar[], period: number): number | null {
  if (bars.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = bars[index]!.c - bars[index - 1]!.c;
    gains += Math.max(0, change);
    losses += Math.max(0, -change);
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  for (let index = period + 1; index < bars.length; index += 1) {
    const change = bars[index]!.c - bars[index - 1]!.c;
    averageGain = (averageGain * (period - 1) + Math.max(0, change)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(0, -change)) / period;
  }
  if (averageLoss === 0) return 100;
  return 100 - 100 / (1 + averageGain / averageLoss);
}

function ibs(bar: HistoricalBar): number | null {
  const range = bar.h - bar.l;
  return range > 0 ? (bar.c - bar.l) / range : null;
}

function normalizeConfig(config: BacktestConfig): MeanReversionConfig {
  return {
    emergencyStopPct: Math.max(0.1, Math.min(0.2, config.meanReversionEmergencyStopPct ?? 0.15)),
    maxHoldDays: Math.max(5, Math.min(40, Math.floor(config.meanReversionMaxHoldDays ?? 20))),
    riskPerTradePct: Math.max(0.001, Math.min(0.02, config.meanReversionRiskPerTradePct ?? 0.01)),
  };
}

export function isDailyEtfMeanReversionEntrySignal(strategy: MeanReversionStrategy, bars: HistoricalBar[], monthTurnEntry: boolean, ibsEntryThreshold = 0.2): boolean {
  const latest = bars.at(-1);
  if (!latest) return false;
  if (strategy === "month_turn_spy") return monthTurnEntry;
  if (strategy === "ibs_mean_reversion") return (ibs(latest) ?? 1) < ibsEntryThreshold;
  const rsi2 = rsi(bars, 2);
  const ma200 = sma(bars, 200);
  const ma5 = sma(bars, 5);
  if (rsi2 == null || ma200 == null || ma5 == null || latest.c <= ma200) return false;
  if (strategy === "rsi2_mean_reversion") return rsi2 < 5;
  if (strategy === "cumulative_rsi2_mean_reversion") {
    if (bars.length < 4) return false;
    const priorRsi = rsi(bars.slice(0, -1), 2);
    return priorRsi != null && rsi2 + priorRsi < 10;
  }
  if (strategy === "connors_3day_low") {
    if (bars.length < 4 || latest.c >= ma5) return false;
    const a = bars.at(-4)!;
    const b = bars.at(-3)!;
    const c = bars.at(-2)!;
    return b.h < a.h && b.l < a.l && c.h < b.h && c.l < b.l && latest.h < c.h && latest.l < c.l;
  }
  return false;
}

export function isDailyEtfMeanReversionExitSignal(strategy: MeanReversionStrategy, bars: HistoricalBar[], monthTurnExit: boolean, ibsExitThreshold = 0.8): boolean {
  const latest = bars.at(-1);
  if (!latest) return false;
  if (strategy === "month_turn_spy") return monthTurnExit;
  if (strategy === "ibs_mean_reversion") return (ibs(latest) ?? 0) > ibsExitThreshold;
  const rsi2 = rsi(bars, 2);
  const ma5 = sma(bars, 5);
  if (strategy === "connors_3day_low") return ma5 != null && latest.c > ma5;
  return (rsi2 != null && rsi2 > 65) || (ma5 != null && latest.c > ma5);
}

function makeTrade(params: { position: OpenPosition; exitBar: HistoricalBar; rawExitPrice: number; exitReason: BacktestTrade["exitReason"]; config: BacktestConfig; strategy: MeanReversionStrategy }): BacktestTrade {
  const entryPrice = params.position.rawEntryPrice * (1 + params.config.slippagePct);
  const exitPrice = params.rawExitPrice * (1 - params.config.slippagePct);
  const grossPnL = (params.rawExitPrice - params.position.rawEntryPrice) * params.position.quantity;
  const slippage = (Math.abs(entryPrice - params.position.rawEntryPrice) + Math.abs(exitPrice - params.rawExitPrice)) * params.position.quantity;
  const commission = params.config.commissionPerTrade;
  const netPnL = round(grossPnL - slippage - commission, 2);
  return {
    symbol: params.position.symbol,
    assetType: "stock",
    strategy: params.strategy,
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
    regime: "daily_etf_mean_reversion",
    mlFeatures: {},
    mlProbability: 0,
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason: params.exitReason,
  };
}

function monthPositions(dates: string[]): Map<string, { entry: boolean; exit: boolean }> {
  const result = new Map<string, { entry: boolean; exit: boolean }>();
  const byMonth = new Map<string, string[]>();
  for (const day of dates) {
    const month = day.slice(0, 7);
    const rows = byMonth.get(month) ?? [];
    rows.push(day);
    byMonth.set(month, rows);
  }
  for (const rows of Array.from(byMonth.values())) {
    if (rows.length >= 2) result.set(rows[rows.length - 2]!, { entry: true, exit: false });
    if (rows.length >= 4) result.set(rows[3]!, { entry: false, exit: true });
  }
  return result;
}

function buildDailyNavCurve(params: {
  trades: BacktestTrade[];
  dates: string[];
  histories: Map<string, HistoricalBar[]>;
  config: BacktestConfig;
}): Array<{ timestamp: string; equity: number }> {
  const byDay = new Map<string, number>();
  byDay.set(params.config.startDate, params.config.initialCapital);
  for (const day of params.dates) {
    let pnl = 0;
    for (const trade of params.trades) {
      const entryDay = trade.entryDate.slice(0, 10);
      const exitDay = trade.exitDate.slice(0, 10);
      if (exitDay <= day) {
        pnl += trade.netPnL;
      } else if (entryDay <= day) {
        const mark = (params.histories.get(trade.symbol) ?? []).filter((bar) => bar.t.slice(0, 10) <= day).at(-1);
        if (mark) {
          const conservativeExitMark = mark.c * (1 - params.config.slippagePct);
          pnl += (conservativeExitMark - trade.entryPrice) * trade.quantity - trade.commission;
        }
      }
    }
    byDay.set(day, round(params.config.initialCapital + pnl, 2));
  }
  byDay.set(params.config.endDate, round(params.config.initialCapital + params.trades.reduce((sum, trade) => sum + trade.netPnL, 0), 2));
  return Array.from(byDay.entries()).sort(([left], [right]) => left.localeCompare(right))
    .map(([day, equity]) => ({ timestamp: `${day}T23:59:59.999Z`, equity }));
}

export async function runDailyEtfMeanReversionBacktest(config: BacktestConfig, userId: number, progress?: ProgressHandler): Promise<BacktestResult> {
  const strategy = config.strategies[0] as MeanReversionStrategy;
  const meanConfig = normalizeConfig(config);
  const symbols = (strategy === "month_turn_spy" ? ["SPY"] : config.symbols)
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean);
  const start = new Date(`${config.startDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 300);
  const startIso = start.toISOString();
  const endIso = `${config.endDate}T23:59:59.999Z`;
  const histories = new Map<string, HistoricalBar[]>();
  for (let index = 0; index < symbols.length; index += 1) {
    const symbol = symbols[index]!;
    await progress?.({ phase: "fetching_history", currentSymbol: symbol, currentDate: null, symbolsProcessed: index, totalSymbols: symbols.length, tradesGenerated: 0, progressPct: round(index / Math.max(1, symbols.length) * 30, 2), message: `Loading daily ETF history for ${symbol}` });
    histories.set(symbol, await fetchDailyHistoricalRange(symbol, userId, { startIso, endIso }));
  }
  const dates = Array.from(new Set(symbols.flatMap((symbol) => (histories.get(symbol) ?? []).map((bar) => bar.t.slice(0, 10))))).filter((day) => day >= config.startDate && day <= config.endDate).sort();
  const monthTurns = monthPositions(dates);
  const positions = new Map<string, OpenPosition>();
  const trades: BacktestTrade[] = [];

  for (let dayIndex = 0; dayIndex < dates.length; dayIndex += 1) {
    const day = dates[dayIndex]!;
    const priorDay = dayIndex > 0 ? dates[dayIndex - 1]! : null;
    const priorMonthTurn = priorDay ? monthTurns.get(priorDay) ?? { entry: false, exit: false } : { entry: false, exit: false };
    const exitedToday = new Set<string>();

    // Completed-close signals are only executable at the next session's open.
    for (const [symbol, position] of Array.from(positions.entries())) {
      const bar = (histories.get(symbol) ?? []).find((item) => item.t.slice(0, 10) === day);
      if (!bar) continue;
      const priorHistory = priorDay
        ? (histories.get(symbol) ?? []).filter((item) => item.t.slice(0, 10) <= priorDay)
        : [];
      const scheduledExit = priorDay && (
        isDailyEtfMeanReversionExitSignal(strategy, priorHistory, priorMonthTurn.exit, config.ibsExitThreshold ?? 0.8) ||
        dayIndex - position.entryIndex >= meanConfig.maxHoldDays
      );
      if (scheduledExit) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: bar.o, exitReason: "end_of_day", config, strategy }));
        positions.delete(symbol);
        exitedToday.add(symbol);
      }
    }

    // Likewise, an entry discovered from the prior completed bar fills no earlier than today's open.
    for (const symbol of symbols) {
      if (!priorDay || positions.size >= config.maxOpenTrades || positions.has(symbol) || exitedToday.has(symbol)) continue;
      const bar = (histories.get(symbol) ?? []).find((item) => item.t.slice(0, 10) === day);
      if (!bar || bar.o <= 0) continue;
      const priorHistory = (histories.get(symbol) ?? []).filter((item) => item.t.slice(0, 10) <= priorDay);
      if (!isDailyEtfMeanReversionEntrySignal(strategy, priorHistory, priorMonthTurn.entry, config.ibsEntryThreshold ?? 0.2)) continue;
      const emergencyRisk = bar.o * meanConfig.emergencyStopPct;
      const riskQuantity = Math.floor(config.initialCapital * meanConfig.riskPerTradePct / emergencyRisk);
      const notionalQuantity = Math.floor(config.initialCapital / Math.max(1, config.maxOpenTrades) / bar.o);
      const quantity = Math.max(1, Math.min(riskQuantity, notionalQuantity));
      positions.set(symbol, { symbol, entryTimestamp: bar.t, rawEntryPrice: bar.o, quantity, entryIndex: dayIndex });
    }

    // Stops are evaluated after the open actions. Adverse gaps fill at the open, not at an unreachable stop level.
    for (const [symbol, position] of Array.from(positions.entries())) {
      const bar = (histories.get(symbol) ?? []).find((item) => item.t.slice(0, 10) === day);
      if (!bar) continue;
      const emergencyStop = position.rawEntryPrice * (1 - meanConfig.emergencyStopPct);
      const stopFill = bar.o <= emergencyStop ? bar.o : bar.l <= emergencyStop ? emergencyStop : null;
      if (stopFill != null) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: stopFill, exitReason: "stop_loss", config, strategy }));
        positions.delete(symbol);
        exitedToday.add(symbol);
      }
    }
    if (dayIndex % 10 === 0) await progress?.({ phase: "replaying", currentSymbol: null, currentDate: day, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: round(30 + dayIndex / Math.max(1, dates.length) * 60, 2), message: `Replaying ${strategy} on ${day}` });
  }
  for (const position of Array.from(positions.values())) {
    const last = (histories.get(position.symbol) ?? []).filter((bar) => bar.t.slice(0, 10) <= config.endDate).at(-1);
    if (last) trades.push(makeTrade({ position, exitBar: last, rawExitPrice: last.c, exitReason: "end_of_range", config, strategy }));
  }
  const { summary, equityCurve } = summarizeBacktestTrades(trades, config.initialCapital);
  const strategyEquityCurves = { [strategy]: buildDailyNavCurve({ trades, dates, histories, config }) };
  await progress?.({ phase: "completed", currentSymbol: null, currentDate: config.endDate, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: 100, message: `Completed ${trades.length} ${strategy} trades` });
  return {
    kind: "backtest", generatedAt: new Date().toISOString(), config, trades, summary, equityCurve, strategyEquityCurves,
    notes: [
      "Signals use the completed daily close and fill no earlier than the next tradable session open with configured slippage.",
      "Emergency stops fill at the next open when price gaps through the stop; otherwise they fill at the stop after an intraday crossing.",
      `A ${(meanConfig.emergencyStopPct * 100).toFixed(0)}% emergency floor and ${meanConfig.maxHoldDays}-trading-day time stop are research safeguards; neither is presented as a source-strategy parameter.`,
      strategy === "ibs_mean_reversion" ? `IBS thresholds: entry < ${(config.ibsEntryThreshold ?? 0.2).toFixed(2)}, exit > ${(config.ibsExitThreshold ?? 0.8).toFixed(2)}.` : "",
      "Daily research replay requires a continuous, adjustment-provenanced source; the historical fetcher rejects incomplete legacy series.",
    ],
  };
}
