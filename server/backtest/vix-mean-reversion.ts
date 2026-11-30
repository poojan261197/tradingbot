import { fetchDailyHistoricalRange, fetchStoredResearchBars } from "./historical-fetcher";
import { summarizeBacktestTrades } from "./signal-replayer";
import type { BacktestConfig, BacktestResult, BacktestRunProgress, BacktestTrade, HistoricalBar } from "./types";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;

type VixConfig = {
  rise3dPctMin: number;
  vixLevelMin: number;
  stopRisePct: number;
  maxHoldDays: number;
  maxAccountPct: number;
};

type OpenPosition = {
  entryTimestamp: string;
  rawEntryPrice: number;
  quantity: number;
  triggerVix: number;
  entryIndex: number;
};

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function normalizeVixConfig(config: BacktestConfig): VixConfig {
  return {
    rise3dPctMin: Math.max(0.05, config.vixRise3dPctMin ?? 0.2),
    vixLevelMin: Math.max(10, config.vixLevelMin ?? 25),
    stopRisePct: Math.min(0.5, Math.max(0.01, config.vixStopRisePct ?? 0.15)),
    maxHoldDays: Math.max(1, Math.min(30, Math.floor(config.vixMaxHoldDays ?? 10))),
    maxAccountPct: Math.min(0.02, Math.max(0.001, config.vixMaxAccountPct ?? 0.02)),
  };
}

function makeTrade(params: {
  position: OpenPosition;
  exitBar: HistoricalBar;
  exitReason: BacktestTrade["exitReason"];
  config: BacktestConfig;
}): BacktestTrade {
  const rawExitPrice = params.exitBar.o;
  const entryPrice = params.position.rawEntryPrice * (1 + params.config.slippagePct);
  const exitPrice = rawExitPrice * (1 - params.config.slippagePct);
  const grossPnL = (rawExitPrice - params.position.rawEntryPrice) * params.position.quantity;
  const slippage = (Math.abs(entryPrice - params.position.rawEntryPrice) + Math.abs(exitPrice - rawExitPrice)) * params.position.quantity;
  const commission = params.config.commissionPerTrade;
  const netPnL = round(grossPnL - slippage - commission, 2);
  return {
    symbol: "SPY",
    assetType: "stock",
    strategy: "vix_mean_reversion",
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
    regime: "vix_spike_mean_reversion",
    mlFeatures: {},
    mlProbability: 0,
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason: params.exitReason,
  };
}

export function buildVixMeanReversionTrades(params: {
  config: BacktestConfig;
  spyBars: HistoricalBar[];
  vixBars: HistoricalBar[];
}): BacktestTrade[] {
  const vixConfig = normalizeVixConfig(params.config);
  const spyByDay = new Map(params.spyBars.map((bar) => [bar.t.slice(0, 10), bar]));
  const vixByDay = new Map(params.vixBars.map((bar) => [bar.t.slice(0, 10), bar]));
  const days = Array.from(spyByDay.keys()).filter((day) => day >= params.config.startDate && day <= params.config.endDate).sort();
  const vixTimeline = [...params.vixBars].sort((left, right) => left.t.localeCompare(right.t));
  const trades: BacktestTrade[] = [];
  let position: OpenPosition | null = null;

  for (let dayIndex = 0; dayIndex < days.length; dayIndex += 1) {
    const day = days[dayIndex]!;
    const spyBar = spyByDay.get(day);
    if (!spyBar || spyBar.o <= 0) continue;
    const vixHistory = vixTimeline.filter((bar) => bar.t.slice(0, 10) < day);
    const latestVix = vixHistory.at(-1);
    let exitedToday = false;

    if (position && latestVix) {
      const vixAverage = vixHistory.length >= 20 ? mean(vixHistory.slice(-20).map((bar) => bar.c)) : null;
      const heldDays = dayIndex - position.entryIndex;
      if (latestVix.c >= position.triggerVix * (1 + vixConfig.stopRisePct)) {
        trades.push(makeTrade({ position, exitBar: spyBar, exitReason: "stop_loss", config: params.config }));
        position = null;
        exitedToday = true;
      } else if (vixAverage != null && latestVix.c <= vixAverage) {
        trades.push(makeTrade({ position, exitBar: spyBar, exitReason: "take_profit", config: params.config }));
        position = null;
        exitedToday = true;
      } else if (heldDays >= vixConfig.maxHoldDays) {
        trades.push(makeTrade({ position, exitBar: spyBar, exitReason: "end_of_day", config: params.config }));
        position = null;
        exitedToday = true;
      }
    }
    if (position || exitedToday || vixHistory.length < 21) continue;

    const triggerVix = vixHistory.at(-1)!;
    const priorThreeDays = vixHistory.at(-4);
    const vixAverage = mean(vixHistory.slice(-20).map((bar) => bar.c));
    if (!priorThreeDays || priorThreeDays.c <= 0 || triggerVix.c <= 0) continue;
    const rise3d = (triggerVix.c - priorThreeDays.c) / priorThreeDays.c;
    if (rise3d < vixConfig.rise3dPctMin || triggerVix.c < vixConfig.vixLevelMin || triggerVix.c <= vixAverage) continue;

    const notional = params.config.initialCapital * vixConfig.maxAccountPct;
    const quantity = Math.max(1, Math.floor(notional / spyBar.o));
    position = {
      entryTimestamp: spyBar.t,
      rawEntryPrice: spyBar.o,
      quantity,
      triggerVix: triggerVix.c,
      entryIndex: dayIndex,
    };
  }

  if (position) {
    const lastDay = days.at(-1);
    const lastBar = lastDay ? spyByDay.get(lastDay) : null;
    if (lastBar) trades.push(makeTrade({ position, exitBar: { ...lastBar, o: lastBar.c }, exitReason: "end_of_range", config: params.config }));
  }
  return trades;
}

export async function runVixMeanReversionBacktest(
  config: BacktestConfig,
  userId: number,
  progress?: ProgressHandler,
): Promise<BacktestResult> {
  const start = new Date(`${config.startDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 45);
  const startIso = start.toISOString();
  const endIso = `${config.endDate}T23:59:59.999Z`;
  await progress?.({ phase: "fetching_history", currentSymbol: "SPY", currentDate: null, symbolsProcessed: 0, totalSymbols: 2, tradesGenerated: 0, progressPct: 0, message: "Loading SPY and $VIX daily history" });
  const [spyBars, vixBars] = await Promise.all([
    fetchDailyHistoricalRange("SPY", userId, { startIso, endIso }),
    fetchStoredResearchBars(userId, "$VIX", "1Day", { startIso, endIso, source: "yahoo" }),
  ]);
  if (spyBars.length < 21 || vixBars.length < 21) {
    throw new Error("VIX Mean Reversion requires at least 21 stored daily SPY and $VIX bars.");
  }
  await progress?.({ phase: "replaying", currentSymbol: null, currentDate: `${config.startDate}..${config.endDate}`, symbolsProcessed: 2, totalSymbols: 2, tradesGenerated: 0, progressPct: 40, message: "Replaying VIX spike mean reversion in SPY" });
  const trades = buildVixMeanReversionTrades({ config, spyBars, vixBars });
  const { summary, equityCurve } = summarizeBacktestTrades(trades, config.initialCapital);
  await progress?.({ phase: "completed", currentSymbol: null, currentDate: config.endDate, symbolsProcessed: 2, totalSymbols: 2, tradesGenerated: trades.length, progressPct: 100, message: `Completed ${trades.length} VIX mean-reversion trades` });
  const vixConfig = normalizeVixConfig(config);
  return {
    kind: "backtest",
    generatedAt: new Date().toISOString(),
    config,
    trades,
    summary,
    equityCurve,
    notes: [
      "SPY entries and exits occur at the next daily open using only prior-day VIX information; same-day VIX closes are never used for an open decision.",
      `Entry: $VIX rises at least ${(vixConfig.rise3dPctMin * 100).toFixed(0)}% in three trading days, is at least ${vixConfig.vixLevelMin}, and is above its 20-day average.`,
      `Exit: prior-day $VIX returns to its 20-day average, rises another ${(vixConfig.stopRisePct * 100).toFixed(0)}% from trigger, or ${vixConfig.maxHoldDays} trading days elapse.`,
      `Sizing is capped at ${(vixConfig.maxAccountPct * 100).toFixed(1)}% of initial capital in SPY. SVXY and UVXY are intentionally excluded from this runner.`,
    ],
  };
}
