import { storage } from "../storage";
import { fetchStoredResearchBars } from "./historical-fetcher";
import { summarizeBacktestTrades } from "./signal-replayer";
import type {
  BacktestConfig,
  BacktestResult,
  BacktestRunProgress,
  BacktestTrade,
  HistoricalBar,
} from "./types";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;

type OpeningRangeBreakoutConfig = {
  volumeMultiplier: number;
  maxOpeningRangeWidthPct: number;
  targetMultiple: number;
  riskPerTradePct: number;
  maxPositions: number;
};

type SessionBar = HistoricalBar & { day: string; minutes: number };
const ETF_WITHOUT_EARNINGS = new Set(["SPY", "QQQ", "IWM", "DIA", "MDY", "RSP", "XLK", "XLF", "XLE", "XLV", "XLY", "XLP", "XLI", "XLB", "XLU", "XLRE", "XLC", "SMH", "SOXX", "EFA", "EEM", "TLT", "IEF", "SHY", "HYG", "LQD", "GLD", "SLV", "USO", "DBC"]);

const nyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function sessionInfo(timestamp: string): { day: string; minutes: number } {
  const parts = new Map(nyFormatter.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
  const year = parts.get("year") ?? "1970";
  const month = parts.get("month") ?? "01";
  const day = parts.get("day") ?? "01";
  const hour = Number(parts.get("hour") ?? "0");
  const minute = Number(parts.get("minute") ?? "0");
  return { day: `${year}-${month}-${day}`, minutes: hour * 60 + minute };
}

function addMinutes(timestamp: string, minutes: number): string {
  return new Date(new Date(timestamp).getTime() + minutes * 60_000).toISOString();
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function normalizeBars(bars: HistoricalBar[]): SessionBar[] {
  return bars
    .filter((bar) => Number.isFinite(bar.o) && Number.isFinite(bar.h) && Number.isFinite(bar.l) && Number.isFinite(bar.c))
    .map((bar) => ({ ...bar, ...sessionInfo(bar.t) }))
    .sort((left, right) => left.t.localeCompare(right.t));
}

export function normalizeOpeningRangeBreakoutConfig(config: BacktestConfig): OpeningRangeBreakoutConfig {
  return {
    volumeMultiplier: Math.max(1, config.openingRangeVolumeMultiplier ?? 1.5),
    maxOpeningRangeWidthPct: Math.min(0.1, Math.max(0.001, config.openingRangeMaxWidthPct ?? 0.02)),
    targetMultiple: Math.max(0.5, config.openingRangeTargetMultiple ?? 2),
    riskPerTradePct: Math.min(0.02, Math.max(0.0001, config.openingRangeRiskPerTradePct ?? 0.005)),
    maxPositions: Math.max(1, Math.min(3, config.maxOpenTrades || 3)),
  };
}

function makeTrade(params: {
  symbol: string;
  side: "long" | "short";
  entryTimestamp: string;
  rawEntryPrice: number;
  quantity: number;
  exitTimestamp: string;
  rawExitPrice: number;
  holdBars: number;
  regime: string;
  exitReason: BacktestTrade["exitReason"];
  config: BacktestConfig;
}): BacktestTrade {
  const entryPrice = params.side === "long"
    ? params.rawEntryPrice * (1 + params.config.slippagePct)
    : params.rawEntryPrice * (1 - params.config.slippagePct);
  const exitPrice = params.side === "long"
    ? params.rawExitPrice * (1 - params.config.slippagePct)
    : params.rawExitPrice * (1 + params.config.slippagePct);
  const grossPnL = params.side === "long"
    ? (params.rawExitPrice - params.rawEntryPrice) * params.quantity
    : (params.rawEntryPrice - params.rawExitPrice) * params.quantity;
  const slippage = (Math.abs(entryPrice - params.rawEntryPrice) + Math.abs(exitPrice - params.rawExitPrice)) * params.quantity;
  const commission = params.config.commissionPerTrade;
  const netPnL = round(grossPnL - slippage - commission, 2);
  return {
    symbol: params.symbol,
    assetType: "stock",
    strategy: "opening_range_breakout",
    entryDate: params.entryTimestamp,
    exitDate: params.exitTimestamp,
    entryPrice: round(entryPrice),
    exitPrice: round(exitPrice),
    side: params.side,
    quantity: params.quantity,
    grossPnL: round(grossPnL, 2),
    slippage: round(slippage, 2),
    commission: round(commission, 2),
    netPnL,
    holdBars: Math.max(1, params.holdBars),
    regime: params.regime,
    mlFeatures: {},
    mlProbability: 0,
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason: params.exitReason,
  };
}

function priorVixClose(vixBars: HistoricalBar[], day: string): number | null {
  const prior = vixBars.filter((bar) => bar.t.slice(0, 10) < day).at(-1);
  return prior && Number.isFinite(prior.c) ? prior.c : null;
}

function normalizedSymbols(config: BacktestConfig): string[] {
  return Array.from(new Set(config.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)))
    .filter((symbol) => symbol !== "$VIX");
}

function hasRequiredCoverage(bars: HistoricalBar[], config: BacktestConfig): boolean {
  if (bars.length === 0) return false;
  const start = new Date(`${config.startDate}T00:00:00.000Z`).getTime();
  const end = new Date(`${config.endDate}T23:59:59.999Z`).getTime();
  const permittedBoundaryGapMs = 10 * 24 * 60 * 60 * 1000;
  const first = new Date(bars[0]!.t).getTime();
  const last = new Date(bars[bars.length - 1]!.t).getTime();
  return first <= start + permittedBoundaryGapMs && last >= end - permittedBoundaryGapMs;
}

export function buildOpeningRangeBreakoutTrades(params: {
  config: BacktestConfig;
  intraday30BySymbol: Map<string, HistoricalBar[]>;
  intraday5BySymbol: Map<string, HistoricalBar[]>;
  vixBars: HistoricalBar[];
  earningsDaysBySymbol: Map<string, Set<string>>;
}): BacktestTrade[] {
  const orbConfig = normalizeOpeningRangeBreakoutConfig(params.config);
  const trades: BacktestTrade[] = [];
  const vixBars = [...params.vixBars].sort((left, right) => left.t.localeCompare(right.t));

  for (const symbol of normalizedSymbols(params.config)) {
    const bars30 = normalizeBars(params.intraday30BySymbol.get(symbol) ?? []);
    const bars5 = normalizeBars(params.intraday5BySymbol.get(symbol) ?? []);
    const bars30ByDay = new Map<string, SessionBar[]>();
    const bars5ByDay = new Map<string, SessionBar[]>();
    for (const bar of bars30) {
      if (bar.minutes >= 570 && bar.minutes < 960) {
        const entries = bars30ByDay.get(bar.day) ?? [];
        entries.push(bar);
        bars30ByDay.set(bar.day, entries);
      }
    }
    for (const bar of bars5) {
      if (bar.minutes >= 570 && bar.minutes < 960) {
        const entries = bars5ByDay.get(bar.day) ?? [];
        entries.push(bar);
        bars5ByDay.set(bar.day, entries);
      }
    }

    for (const [day, dayBars] of Array.from(bars30ByDay.entries()).sort(([left], [right]) => left.localeCompare(right))) {
      if (day < params.config.startDate || day > params.config.endDate) continue;
      if (params.earningsDaysBySymbol.get(symbol)?.has(day)) continue;

      const vix = priorVixClose(vixBars, day);
      if (vix == null || vix > 35) continue;
      const openingBar = dayBars.find((bar) => bar.minutes === 570);
      if (!openingBar || openingBar.o <= 0) continue;
      const rangeWidth = openingBar.h - openingBar.l;
      if (rangeWidth <= 0 || rangeWidth / openingBar.o > orbConfig.maxOpeningRangeWidthPct) continue;

      const breakoutBars = dayBars.filter((bar) => bar.minutes >= 600 && bar.minutes <= 930);
      const historicalVolumes = bars30
        .filter((bar) => bar.t < openingBar.t && bar.minutes >= 570 && bar.minutes < 960)
        .map((bar) => bar.v)
        .filter((volume) => volume > 0);
      let entriesToday = 0;
      for (const breakoutBar of breakoutBars) {
        if (entriesToday >= orbConfig.maxPositions) break;
        const priorVolumes = [...historicalVolumes, ...dayBars
          .filter((bar) => bar.t < breakoutBar.t)
          .map((bar) => bar.v)]
          .filter((volume) => volume > 0)
          .slice(-20);
        const averageVolume = mean(priorVolumes);
        if (averageVolume <= 0 || breakoutBar.v < averageVolume * orbConfig.volumeMultiplier) continue;
        const side = breakoutBar.c > openingBar.h ? "long" : breakoutBar.c < openingBar.l ? "short" : null;
        if (!side) continue;

        const entryKnownAt = addMinutes(breakoutBar.t, 30);
        const exitBars = (bars5ByDay.get(day) ?? []).filter((bar) => bar.t >= entryKnownAt);
        const entryBar = exitBars[0];
        if (!entryBar || entryBar.o <= 0) continue;
        const rawEntryPrice = entryBar.o;
        const stopPrice = side === "long" ? openingBar.h : openingBar.l;
        const targetPrice = side === "long"
          ? rawEntryPrice + rangeWidth * orbConfig.targetMultiple
          : rawEntryPrice - rangeWidth * orbConfig.targetMultiple;
        const stopDistance = Math.abs(rawEntryPrice - stopPrice);
        if (stopDistance <= 0 || !Number.isFinite(targetPrice)) continue;
        const riskQuantity = Math.floor((params.config.initialCapital * orbConfig.riskPerTradePct) / stopDistance);
        const notionalQuantity = Math.floor((params.config.initialCapital / orbConfig.maxPositions) / rawEntryPrice);
        const quantity = Math.max(1, Math.min(riskQuantity, notionalQuantity));
        let exitBar = exitBars.at(-1)!;
        let rawExitPrice = exitBar.c;
        let exitReason: BacktestTrade["exitReason"] = "end_of_day";
        for (const exitCandidate of exitBars) {
          if (exitCandidate.minutes >= 945) {
            exitBar = exitCandidate;
            rawExitPrice = exitCandidate.o;
            exitReason = "end_of_day";
            break;
          }
          if (side === "long" && exitCandidate.l <= stopPrice) {
            exitBar = exitCandidate;
            rawExitPrice = exitCandidate.o <= stopPrice ? exitCandidate.o : stopPrice;
            exitReason = "stop_loss";
            break;
          }
          if (side === "short" && exitCandidate.h >= stopPrice) {
            exitBar = exitCandidate;
            rawExitPrice = exitCandidate.o >= stopPrice ? exitCandidate.o : stopPrice;
            exitReason = "stop_loss";
            break;
          }
          if (side === "long" && exitCandidate.h >= targetPrice) {
            exitBar = exitCandidate;
            rawExitPrice = targetPrice;
            exitReason = "take_profit";
            break;
          }
          if (side === "short" && exitCandidate.l <= targetPrice) {
            exitBar = exitCandidate;
            rawExitPrice = targetPrice;
            exitReason = "take_profit";
            break;
          }
        }

        trades.push(makeTrade({
          symbol,
          side,
          entryTimestamp: entryBar.t,
          rawEntryPrice,
          quantity,
          exitTimestamp: exitBar.t,
          rawExitPrice,
          holdBars: Math.round((new Date(exitBar.t).getTime() - new Date(entryKnownAt).getTime()) / 300_000),
          regime: vix < 15 ? "orb_vix_low_half_size" : "orb_vix_normal",
          exitReason,
          config: params.config,
        }));
        entriesToday += 1;
      }
    }
  }
  return trades;
}

export async function runOpeningRangeBreakoutBacktest(
  config: BacktestConfig,
  userId: number,
  progress?: ProgressHandler,
): Promise<BacktestResult> {
  const symbols = normalizedSymbols(config);
  const start = new Date(`${config.startDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 30);
  const startIso = start.toISOString();
  const endIso = `${config.endDate}T23:59:59.999Z`;
  const intraday30BySymbol = new Map<string, HistoricalBar[]>();
  const intraday5BySymbol = new Map<string, HistoricalBar[]>();

  for (let index = 0; index < symbols.length; index += 1) {
    const symbol = symbols[index]!;
    await progress?.({
      phase: "fetching_history",
      currentSymbol: symbol,
      currentDate: null,
      symbolsProcessed: index,
      totalSymbols: symbols.length,
      tradesGenerated: 0,
      progressPct: round((index / Math.max(1, symbols.length)) * 35, 2),
      message: `Loading stored 30-minute and 5-minute history for ${symbol}`,
    });
    const [bars30, bars5] = await Promise.all([
      fetchStoredResearchBars(userId, symbol, "30Min", { startIso, endIso, source: "alpaca" }),
      fetchStoredResearchBars(userId, symbol, "5Min", { startIso, endIso, source: "alpaca" }),
    ]);
    if (!hasRequiredCoverage(bars30, config) || !hasRequiredCoverage(bars5, config)) {
      throw new Error(`Opening Range Breakout requires complete stored 30-minute and 5-minute coverage for ${symbol} across ${config.startDate}..${config.endDate}.`);
    }
    intraday30BySymbol.set(symbol, bars30);
    intraday5BySymbol.set(symbol, bars5);
  }

  const [vixBars, earningsEvents] = await Promise.all([
    fetchStoredResearchBars(userId, "$VIX", "1Day", { startIso, endIso, source: "yahoo" }),
    storage.getResearchEvents(userId, { category: "earnings", startIso, endIso }),
  ]);
  if (vixBars.length === 0) throw new Error("Opening Range Breakout requires stored $VIX daily bars.");
  if (earningsEvents.length === 0 && symbols.some((symbol) => !ETF_WITHOUT_EARNINGS.has(symbol))) {
    throw new Error("Opening Range Breakout requires earnings-calendar events for non-ETF symbols.");
  }
  const earningsDaysBySymbol = new Map<string, Set<string>>();
  for (const event of earningsEvents) {
    const symbol = event.subjectKey.toUpperCase();
    const days = earningsDaysBySymbol.get(symbol) ?? new Set<string>();
    days.add(event.eventTime.slice(0, 10));
    earningsDaysBySymbol.set(symbol, days);
  }

  await progress?.({
    phase: "replaying",
    currentSymbol: null,
    currentDate: `${config.startDate}..${config.endDate}`,
    symbolsProcessed: symbols.length,
    totalSymbols: symbols.length,
    tradesGenerated: 0,
    progressPct: 40,
    message: "Replaying opening-range breakouts without overnight positions",
  });
  const trades = buildOpeningRangeBreakoutTrades({
    config,
    intraday30BySymbol,
    intraday5BySymbol,
    vixBars,
    earningsDaysBySymbol,
  });
  const { summary, equityCurve } = summarizeBacktestTrades(trades, config.initialCapital);
  await progress?.({
    phase: "completed",
    currentSymbol: null,
    currentDate: config.endDate,
    symbolsProcessed: symbols.length,
    totalSymbols: symbols.length,
    tradesGenerated: trades.length,
    progressPct: 100,
    message: `Completed ${trades.length} opening-range breakout trades`,
  });
  return {
    kind: "backtest",
    generatedAt: new Date().toISOString(),
    config,
    trades,
    summary,
    equityCurve,
    notes: [
      "Opening range is the completed 09:30-10:00 America/New_York 30-minute bar; breakout decisions are made only after a subsequent 30-minute bar closes.",
      "A 20-bar trailing 30-minute volume average is calculated from bars known before the breakout close.",
      "The VIX filter uses the prior trading day's $VIX close because daily VIX data cannot represent the same-day open without lookahead.",
      "Earnings-day stocks are excluded; ETF-only runs do not require a corporate earnings calendar. Five-minute bars model stop/target handling and the 15:45 America/New_York hard-flat exit.",
      "No options are used and no positions are held overnight.",
    ],
  };
}
