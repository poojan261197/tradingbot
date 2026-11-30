import {
  computeTradingViewIndicatorSnapshot,
  type TradingViewIndicatorSnapshot,
} from "@shared/indicators/tradingview-hybrid";
import { fetchDailyHistoricalRange, fetchStoredResearchBars } from "./historical-fetcher";
import { summarizeBacktestTrades } from "./signal-replayer";
import type { BacktestConfig, BacktestResult, BacktestRunProgress, BacktestTrade, HistoricalBar } from "./types";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;

type HybridConfig = {
  atrStopMultiple: number;
  maxHoldDays: number;
  riskPerTradePct: number;
  entryOnSignalEdge: boolean;
};

type SessionBar = HistoricalBar & { sessionDay: string; sessionMinutes: number };

const nyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

type OpenPosition = {
  symbol: string;
  entryTimestamp: string;
  rawEntryPrice: number;
  quantity: number;
  stopPrice: number;
  entryIndex: number;
};

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function normalizeQqeSslHybridConfig(config: BacktestConfig): HybridConfig {
  return {
    atrStopMultiple: Math.max(0.5, Math.min(5, config.hybridAtrStopMultiple ?? 2)),
    maxHoldDays: Math.max(1, Math.min(60, Math.floor(config.hybridMaxHoldDays ?? 30))),
    riskPerTradePct: Math.max(0.001, Math.min(0.02, config.hybridRiskPerTradePct ?? 0.01)),
    entryOnSignalEdge: config.hybridEntryOnSignalEdge ?? false,
  };
}

function toIndicatorBars(bars: HistoricalBar[]) {
  return bars.map((bar) => ({ o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v, t: bar.t }));
}

function toSessionBar(bar: HistoricalBar): SessionBar | null {
  const parts = new Map(nyFormatter.formatToParts(new Date(bar.t)).map((part) => [part.type, part.value]));
  const hour = Number(parts.get("hour"));
  const minute = Number(parts.get("minute"));
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return {
    ...bar,
    sessionDay: `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`,
    sessionMinutes: hour * 60 + minute,
  };
}

function regularSessionBars(bars: HistoricalBar[]): SessionBar[] {
  return bars
    .map(toSessionBar)
    .filter((bar): bar is SessionBar => bar != null && bar.sessionMinutes >= 570 && bar.sessionMinutes < 960)
    .sort((left, right) => left.t.localeCompare(right.t));
}

export function shouldEnterQqeSslHybrid(snapshot: TradingViewIndicatorSnapshot): boolean {
  return snapshot.qqe.available &&
    snapshot.ssl.available &&
    snapshot.qqe.upSignal &&
    snapshot.ssl.baselineBias === "bullish" &&
    snapshot.ssl.continuationBias === "bullish" &&
    snapshot.ssl.riskLevel !== "high" &&
    !snapshot.ssl.falseBreakoutWarning;
}

export function shouldExitQqeSslHybrid(snapshot: TradingViewIndicatorSnapshot): boolean {
  return snapshot.qqe.downSignal ||
    snapshot.ssl.exitSignal === "exit_long" ||
    snapshot.ssl.baselineBias === "bearish";
}

function atr(bars: HistoricalBar[], period = 14): number | null {
  if (bars.length < period + 1) return null;
  const values: number[] = [];
  for (let index = bars.length - period; index < bars.length; index += 1) {
    const current = bars[index]!;
    const previous = bars[index - 1]!;
    values.push(Math.max(current.h - current.l, Math.abs(current.h - previous.c), Math.abs(current.l - previous.c)));
  }
  const value = values.reduce((sum, item) => sum + item, 0) / values.length;
  return value > 0 ? value : null;
}

function makeTrade(params: {
  position: OpenPosition;
  exitBar: HistoricalBar;
  rawExitPrice: number;
  exitReason: BacktestTrade["exitReason"];
  config: BacktestConfig;
}): BacktestTrade {
  const entryPrice = params.position.rawEntryPrice * (1 + params.config.slippagePct);
  const exitPrice = params.rawExitPrice * (1 - params.config.slippagePct);
  const grossPnL = (params.rawExitPrice - params.position.rawEntryPrice) * params.position.quantity;
  const slippage = (Math.abs(entryPrice - params.position.rawEntryPrice) + Math.abs(exitPrice - params.rawExitPrice)) * params.position.quantity;
  const commission = params.config.commissionPerTrade;
  const netPnL = round(grossPnL - slippage - commission, 2);
  return {
    symbol: params.position.symbol,
    assetType: "stock",
    strategy: "qqe_ssl_hybrid",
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
    regime: "qqe_ssl_hybrid_bull",
    mlFeatures: {},
    mlProbability: 0,
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason: params.exitReason,
  };
}

export async function runQqeSslHybridBacktest(config: BacktestConfig, userId: number, progress?: ProgressHandler): Promise<BacktestResult> {
  if (config.hybridTimeframe && config.hybridTimeframe !== "1Day") {
    return runQqeSslHybridIntradayBacktest(config, userId, progress);
  }
  const hybridConfig = normalizeQqeSslHybridConfig(config);
  const symbols = Array.from(new Set(config.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)));
  const start = new Date(`${config.startDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 160);
  const startIso = start.toISOString();
  const endIso = `${config.endDate}T23:59:59.999Z`;
  const histories = new Map<string, HistoricalBar[]>();
  for (let index = 0; index < symbols.length; index += 1) {
    const symbol = symbols[index]!;
    await progress?.({ phase: "fetching_history", currentSymbol: symbol, currentDate: null, symbolsProcessed: index, totalSymbols: symbols.length, tradesGenerated: 0, progressPct: round(index / Math.max(1, symbols.length) * 30, 2), message: `Loading daily history for ${symbol}` });
    histories.set(symbol, await fetchDailyHistoricalRange(symbol, userId, { startIso, endIso }));
  }
  const dates = Array.from(new Set(symbols.flatMap((symbol) => (histories.get(symbol) ?? []).map((bar) => bar.t.slice(0, 10))))).filter((day) => day >= config.startDate && day <= config.endDate).sort();
  const positions = new Map<string, OpenPosition>();
  const priorEntryConditions = new Map<string, boolean>();
  const trades: BacktestTrade[] = [];

  for (let dayIndex = 0; dayIndex < dates.length; dayIndex += 1) {
    const day = dates[dayIndex]!;
    for (const [symbol, position] of Array.from(positions.entries())) {
      const bar = (histories.get(symbol) ?? []).find((item) => item.t.slice(0, 10) === day);
      if (!bar) continue;
      const history = (histories.get(symbol) ?? []).filter((item) => item.t.slice(0, 10) < day);
      const snapshot = computeTradingViewIndicatorSnapshot({ qqeBars: toIndicatorBars(history), sslBars: toIndicatorBars(history), qqeTimeframe: "1Day", sslTimeframe: "1Day" });
      if (bar.l <= position.stopPrice) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: position.stopPrice, exitReason: "stop_loss", config }));
        positions.delete(symbol);
      } else if (shouldExitQqeSslHybrid(snapshot)) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: bar.o, exitReason: "end_of_day", config }));
        positions.delete(symbol);
      } else if (dayIndex - position.entryIndex >= hybridConfig.maxHoldDays) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: bar.o, exitReason: "end_of_day", config }));
        positions.delete(symbol);
      }
    }

    for (const symbol of symbols) {
      if (positions.size >= config.maxOpenTrades || positions.has(symbol)) continue;
      const bar = (histories.get(symbol) ?? []).find((item) => item.t.slice(0, 10) === day);
      if (!bar || bar.o <= 0) continue;
      const history = (histories.get(symbol) ?? []).filter((item) => item.t.slice(0, 10) < day);
      const snapshot = computeTradingViewIndicatorSnapshot({ qqeBars: toIndicatorBars(history), sslBars: toIndicatorBars(history), qqeTimeframe: "1Day", sslTimeframe: "1Day" });
      const currentAtr = atr(history);
      const entryCondition = shouldEnterQqeSslHybrid(snapshot);
      const isNewEntrySignal = !hybridConfig.entryOnSignalEdge || !priorEntryConditions.get(symbol);
      priorEntryConditions.set(symbol, entryCondition);
      if (!entryCondition || !isNewEntrySignal || currentAtr == null) continue;
      const stopPrice = bar.o - currentAtr * hybridConfig.atrStopMultiple;
      const riskPerShare = bar.o - stopPrice;
      if (riskPerShare <= 0) continue;
      const riskQuantity = Math.floor(config.initialCapital * hybridConfig.riskPerTradePct / riskPerShare);
      const notionalQuantity = Math.floor(config.initialCapital / Math.max(1, config.maxOpenTrades) / bar.o);
      const quantity = Math.max(1, Math.min(riskQuantity, notionalQuantity));
      positions.set(symbol, { symbol, entryTimestamp: bar.t, rawEntryPrice: bar.o, quantity, stopPrice, entryIndex: dayIndex });
    }
    if (dayIndex % 10 === 0) await progress?.({ phase: "replaying", currentSymbol: null, currentDate: day, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: round(30 + dayIndex / Math.max(1, dates.length) * 60, 2), message: `Replaying QQE/SSL hybrid signals on ${day}` });
  }
  for (const position of Array.from(positions.values())) {
    const lastBar = (histories.get(position.symbol) ?? []).filter((bar) => bar.t.slice(0, 10) <= config.endDate).at(-1);
    if (lastBar) trades.push(makeTrade({ position, exitBar: lastBar, rawExitPrice: lastBar.c, exitReason: "end_of_range", config }));
  }
  const { summary, equityCurve } = summarizeBacktestTrades(trades, config.initialCapital);
  await progress?.({ phase: "completed", currentSymbol: null, currentDate: config.endDate, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: 100, message: `Completed ${trades.length} QQE/SSL hybrid trades` });
  return {
    kind: "backtest", generatedAt: new Date().toISOString(), config, trades, summary, equityCurve,
    notes: [
      "QQE MOD and SSL Hybrid are calculated with the existing TradingView-compatible defaults on completed daily bars; orders execute at the next daily open.",
      "Long entry requires QQE up highlight plus bullish SSL baseline and continuation, no high-risk flag, and no SSL false-breakout warning.",
      "SSL exit-long, QQE down highlight, bearish SSL baseline, 2-ATR protective stop, or 30-day time stop closes the position.",
      "The supplied SSL arrows are exit crosses, not entry arrows. Stop and sizing are explicit research safeguards because the Pine indicators do not define them.",
    ],
  };
}

async function runQqeSslHybridIntradayBacktest(config: BacktestConfig, userId: number, progress?: ProgressHandler): Promise<BacktestResult> {
  const timeframe = config.hybridTimeframe!;
  const hybridConfig = normalizeQqeSslHybridConfig(config);
  const symbols = Array.from(new Set(config.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)));
  const warmupStart = new Date(`${config.startDate}T00:00:00.000Z`);
  warmupStart.setUTCDate(warmupStart.getUTCDate() - 30);
  const startIso = warmupStart.toISOString();
  const endIso = `${config.endDate}T23:59:59.999Z`;
  const histories = new Map<string, SessionBar[]>();
  for (let index = 0; index < symbols.length; index += 1) {
    const symbol = symbols[index]!;
    await progress?.({ phase: "fetching_history", currentSymbol: symbol, currentDate: null, symbolsProcessed: index, totalSymbols: symbols.length, tradesGenerated: 0, progressPct: round(index / Math.max(1, symbols.length) * 30, 2), message: `Loading stored ${timeframe} history for ${symbol}` });
    const bars = regularSessionBars(await fetchStoredResearchBars(userId, symbol, timeframe, { startIso, endIso, source: "alpaca" }));
    if (bars.length < 151) throw new Error(`QQE/SSL ${timeframe} research requires at least 151 regular-session bars for ${symbol}.`);
    histories.set(symbol, bars);
  }

  const timeline = Array.from(histories.entries())
    .flatMap(([symbol, bars]) => bars.map((bar, index) => ({ symbol, bar, index, bars })))
    .filter((entry) => entry.bar.sessionDay >= config.startDate && entry.bar.sessionDay <= config.endDate)
    .sort((left, right) => left.bar.t.localeCompare(right.bar.t) || left.symbol.localeCompare(right.symbol));
  const positions = new Map<string, OpenPosition>();
  const priorEntryConditions = new Map<string, boolean>();
  const trades: BacktestTrade[] = [];
  const indicatorWarmupBars = 150;

  for (let timelineIndex = 0; timelineIndex < timeline.length; timelineIndex += 1) {
    const current = timeline[timelineIndex]!;
    const { symbol, bar, index, bars } = current;
    const history = bars.slice(Math.max(0, index - indicatorWarmupBars), index);
    const snapshot = history.length >= indicatorWarmupBars
      ? computeTradingViewIndicatorSnapshot({ qqeBars: toIndicatorBars(history), sslBars: toIndicatorBars(history), qqeTimeframe: timeframe, sslTimeframe: timeframe })
      : null;
    const entryCondition = snapshot != null && shouldEnterQqeSslHybrid(snapshot);
    const isNewEntrySignal = !hybridConfig.entryOnSignalEdge || !priorEntryConditions.get(symbol);
    const position = positions.get(symbol);
    const isLastSessionBar = index === bars.length - 1 || bars[index + 1]!.sessionDay !== bar.sessionDay;

    if (position) {
      if (bar.l <= position.stopPrice) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: position.stopPrice, exitReason: "stop_loss", config }));
        positions.delete(symbol);
      } else if (snapshot && shouldExitQqeSslHybrid(snapshot)) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: bar.o, exitReason: "end_of_day", config }));
        positions.delete(symbol);
      } else if (isLastSessionBar) {
        trades.push(makeTrade({ position, exitBar: bar, rawExitPrice: bar.c, exitReason: "end_of_day", config }));
        positions.delete(symbol);
      }
    }

    if (!isLastSessionBar && !positions.has(symbol) && positions.size < config.maxOpenTrades && snapshot) {
      const currentAtr = atr(history);
      if (entryCondition && isNewEntrySignal && currentAtr != null) {
        const stopPrice = bar.o - currentAtr * hybridConfig.atrStopMultiple;
        const riskPerShare = bar.o - stopPrice;
        if (riskPerShare > 0) {
          const riskQuantity = Math.floor(config.initialCapital * hybridConfig.riskPerTradePct / riskPerShare);
          const notionalQuantity = Math.floor(config.initialCapital / Math.max(1, config.maxOpenTrades) / bar.o);
          const quantity = Math.max(1, Math.min(riskQuantity, notionalQuantity));
          const created: OpenPosition = { symbol, entryTimestamp: bar.t, rawEntryPrice: bar.o, quantity, stopPrice, entryIndex: index };
          if (bar.l <= stopPrice) {
            trades.push(makeTrade({ position: created, exitBar: bar, rawExitPrice: stopPrice, exitReason: "stop_loss", config }));
          } else {
            positions.set(symbol, created);
          }
        }
      }
    }
    priorEntryConditions.set(symbol, entryCondition);

    if (timelineIndex % 500 === 0) await progress?.({ phase: "replaying", currentSymbol: symbol, currentDate: bar.t, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: round(30 + timelineIndex / Math.max(1, timeline.length) * 60, 2), message: `Replaying ${timeframe} QQE/SSL signals (${trades.length} trades)` });
  }
  const { summary, equityCurve } = summarizeBacktestTrades(trades, config.initialCapital);
  await progress?.({ phase: "completed", currentSymbol: null, currentDate: config.endDate, symbolsProcessed: symbols.length, totalSymbols: symbols.length, tradesGenerated: trades.length, progressPct: 100, message: `Completed ${trades.length} ${timeframe} QQE/SSL trades` });
  return {
    kind: "backtest", generatedAt: new Date().toISOString(), config, trades, summary, equityCurve,
    notes: [
      `QQE MOD and SSL Hybrid use ${timeframe} regular-session bars with a ${indicatorWarmupBars}-bar indicator warm-up; all signals are from preceding completed bars and entries use the next bar open.`,
      `${hybridConfig.entryOnSignalEdge ? "Only the first bar of a new QQE/SSL confluence may enter; persistent highlights cannot re-enter." : "Persistent QQE/SSL highlights may re-enter after an exit."} The same 2-ATR stop, 1% risk cap, and no-overnight rule are used as the daily test.`,
      "Intraday positions are closed at the final regular-session bar; no short or options trades are modeled.",
    ],
  };
}
