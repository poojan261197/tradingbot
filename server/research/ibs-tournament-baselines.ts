import type { BacktestConfig, BacktestTrade, HistoricalBar } from "../backtest/types";

export interface BuyAndHoldBaseline {
  totalReturnPct: number;
  annualizedReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  calmarRatio: number;
  exposureAdjusted: {
    exposurePct: number;
    totalReturnPct: number;
    annualizedReturnPct: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    calmarRatio: number;
  };
}

export interface RandomEntryBaseline {
  iterations: number;
  matchedTradeCount: number;
  meanProfitFactor: number;
  p05ProfitFactor: number;
  p95ProfitFactor: number;
  strategyProfitFactor: number;
  strategyBeatsP95: boolean;
}

export interface IbsTournamentBaselines {
  buyAndHoldSpy: BuyAndHoldBaseline;
  randomEntry: RandomEntryBaseline;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function percentile(values: number[], value: number): number {
  const index = Math.max(0, Math.min(values.length - 1, Math.ceil(values.length * value) - 1));
  return values[index] ?? 0;
}

function ibs(bar: HistoricalBar): number {
  const range = bar.h - bar.l;
  return range > 0 ? (bar.c - bar.l) / range : 0.5;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4_294_967_296;
  };
}

function performanceFromReturns(returns: number[], annualPeriods = 252): Omit<BuyAndHoldBaseline, "exposureAdjusted"> {
  let equity = 1;
  let highWater = 1;
  let maxDrawdownPct = 0;
  for (const dailyReturn of returns) {
    equity *= 1 + dailyReturn;
    highWater = Math.max(highWater, equity);
    maxDrawdownPct = Math.max(maxDrawdownPct, highWater > 0 ? (highWater - equity) / highWater : 0);
  }
  const totalReturnPct = (equity - 1) * 100;
  const annualizedReturnPct = returns.length > 0 ? (Math.pow(equity, annualPeriods / returns.length) - 1) * 100 : 0;
  const mean = returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : 0;
  const variance = returns.length > 1
    ? returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)
    : 0;
  const sharpeRatio = variance > 0 ? mean / Math.sqrt(variance) * Math.sqrt(annualPeriods) : 0;
  const calmarRatio = maxDrawdownPct > 0 ? (annualizedReturnPct / 100) / maxDrawdownPct : 0;
  return {
    totalReturnPct: round(totalReturnPct, 4),
    annualizedReturnPct: round(annualizedReturnPct, 4),
    maxDrawdownPct: round(maxDrawdownPct, 4),
    sharpeRatio: round(sharpeRatio, 4),
    calmarRatio: round(calmarRatio, 4),
  };
}

function averageExposure(trades: BacktestTrade[], start: string, end: string, initialCapital: number): number {
  const startMs = new Date(`${start}T00:00:00.000Z`).getTime();
  const endMs = new Date(`${end}T23:59:59.999Z`).getTime();
  const spanDays = Math.max(1, Math.ceil((endMs - startMs) / 86_400_000));
  const notionalDays = trades.reduce((sum, trade) => {
    const notional = trade.quantity * trade.entryPrice;
    const days = Math.max(1, Math.ceil((new Date(trade.exitDate).getTime() - new Date(trade.entryDate).getTime()) / 86_400_000));
    return sum + notional / initialCapital * days;
  }, 0);
  return Math.max(0, Math.min(1, notionalDays / spanDays));
}

function randomTrade(
  symbol: string,
  bars: HistoricalBar[],
  signalIndex: number,
  config: BacktestConfig,
): { pnl: number; entryIndex: number; exitIndex: number } {
  const entryIndex = Math.min(signalIndex + 1, bars.length - 1);
  const entry = bars[entryIndex]!;
  const rawEntry = entry.o;
  const emergencyStopPct = config.meanReversionEmergencyStopPct ?? 0.15;
  const maxHoldDays = config.meanReversionMaxHoldDays ?? 20;
  const riskPerTradePct = config.meanReversionRiskPerTradePct ?? 0.01;
  const emergencyStop = rawEntry * (1 - emergencyStopPct);
  const riskQuantity = Math.floor(config.initialCapital * riskPerTradePct / (rawEntry * emergencyStopPct));
  const notionalQuantity = Math.floor(config.initialCapital / Math.max(1, config.maxOpenTrades) / rawEntry);
  const quantity = Math.max(1, Math.min(riskQuantity, notionalQuantity));
  let exit = bars.at(-1)!;
  let exitIndex = bars.length - 1;
  let rawExit = exit.c;
  for (let index = entryIndex; index < bars.length; index += 1) {
    const candidate = bars[index]!;
    exit = candidate;
    exitIndex = index;
    const scheduledExit = index > entryIndex && (ibs(bars[index - 1]!) > 0.8 || index - entryIndex >= maxHoldDays);
    if (scheduledExit) { rawExit = candidate.o; break; }
    if (candidate.l <= emergencyStop) {
      rawExit = candidate.o <= emergencyStop ? candidate.o : emergencyStop;
      break;
    }
    rawExit = candidate.c;
  }
  const gross = (rawExit - rawEntry) * quantity;
  const slippage = (rawEntry * config.slippagePct + rawExit * config.slippagePct) * quantity;
  return { pnl: gross - slippage - config.commissionPerTrade, entryIndex, exitIndex };
}

export function buildIbsTournamentBaselines(params: {
  config: BacktestConfig;
  trades: BacktestTrade[];
  barsBySymbol: Map<string, HistoricalBar[]>;
  iterations?: number;
  seed?: number;
}): IbsTournamentBaselines {
  const iterations = params.iterations ?? 1_000;
  const spyBars = params.barsBySymbol.get("SPY") ?? [];
  if (spyBars.length < 2) throw new Error("SPY daily bars are required for tournament baselines.");
  const spyReturns = spyBars.slice(1).map((bar, index) => bar.c / spyBars[index]!.c - 1);
  const rawBuyAndHold = performanceFromReturns(spyReturns);
  const exposurePct = averageExposure(params.trades, params.config.startDate, params.config.endDate, params.config.initialCapital);
  const exposureAdjusted = performanceFromReturns(spyReturns.map((value) => value * exposurePct));
  const buyAndHoldSpy: BuyAndHoldBaseline = { ...rawBuyAndHold, exposureAdjusted: { exposurePct: round(exposurePct, 4), ...exposureAdjusted } };

  const countsBySymbol = new Map<string, number>();
  for (const trade of params.trades) countsBySymbol.set(trade.symbol, (countsBySymbol.get(trade.symbol) ?? 0) + 1);
  const pfs: number[] = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const random = seededRandom((params.seed ?? 41_993) + iteration);
    let grossProfit = 0;
    let grossLoss = 0;
    for (const [symbol, count] of Array.from(countsBySymbol.entries())) {
      const bars = params.barsBySymbol.get(symbol) ?? [];
      const occupiedUntil = new Int32Array(bars.length);
      let generated = 0;
      let attempts = 0;
      while (generated < count && attempts < count * 200) {
        attempts += 1;
        const signalIndex = Math.floor(random() * Math.max(1, bars.length - 1));
        const trade = randomTrade(symbol, bars, signalIndex, params.config);
        if (occupiedUntil[trade.entryIndex]) continue;
        let overlaps = false;
        for (let index = trade.entryIndex; index <= trade.exitIndex; index += 1) {
          if (occupiedUntil[index]) { overlaps = true; break; }
        }
        if (overlaps) continue;
        for (let index = trade.entryIndex; index <= trade.exitIndex; index += 1) occupiedUntil[index] = 1;
        if (trade.pnl > 0) grossProfit += trade.pnl;
        if (trade.pnl < 0) grossLoss += Math.abs(trade.pnl);
        generated += 1;
      }
      if (generated !== count) throw new Error(`Unable to generate ${count} non-overlapping random ${symbol} entries.`);
    }
    pfs.push(grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 999 : 0);
  }
  pfs.sort((a, b) => a - b);
  const strategyProfitFactor = (() => {
    const wins = params.trades.filter((trade) => trade.netPnL > 0).reduce((sum, trade) => sum + trade.netPnL, 0);
    const losses = Math.abs(params.trades.filter((trade) => trade.netPnL < 0).reduce((sum, trade) => sum + trade.netPnL, 0));
    return losses > 0 ? wins / losses : 999;
  })();
  const randomEntry: RandomEntryBaseline = {
    iterations,
    matchedTradeCount: params.trades.length,
    meanProfitFactor: round(pfs.reduce((sum, value) => sum + value, 0) / pfs.length),
    p05ProfitFactor: round(percentile(pfs, 0.05)),
    p95ProfitFactor: round(percentile(pfs, 0.95)),
    strategyProfitFactor: round(strategyProfitFactor),
    strategyBeatsP95: strategyProfitFactor > percentile(pfs, 0.95),
  };
  return {
    buyAndHoldSpy,
    randomEntry,
  };
}
