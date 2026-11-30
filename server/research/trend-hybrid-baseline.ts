import type { BacktestConfig, BacktestTrade, HistoricalBar } from "../backtest/types";
import { isTrendPullbackSignal, normalizeTrendFollowingConfig, simulateTrendPullbackExit } from "../backtest/trend-following-pullback";

export interface TrendHybridRandomBaseline {
  eligibleSignalDays: number;
  eligiblePctOfSymbolDays: number;
  iterations: number;
  matchedTradeCount: number;
  meanProfitFactor: number;
  p95ProfitFactor: number;
  strategyProfitFactor: number;
  strategyBeatsP95: boolean;
}

function rng(seed: number) { let x = seed >>> 0; return () => { x += 0x6D2B79F5; let y = x; y = Math.imul(y ^ y >>> 15, y | 1); y ^= y + Math.imul(y ^ y >>> 7, y | 61); return ((y ^ y >>> 14) >>> 0) / 4294967296; }; }
function pf(pnls: number[]) { const wins = pnls.filter((x) => x > 0).reduce((a, x) => a + x, 0); const losses = Math.abs(pnls.filter((x) => x < 0).reduce((a, x) => a + x, 0)); return losses ? wins / losses : wins ? 999 : 0; }
function percentile(values: number[], p: number) { return values[Math.max(0, Math.ceil(values.length * p) - 1)] ?? 0; }

/** Eligible entries are formed point-in-time from the exact production signal function. */
export function buildTrendHybridRandomBaseline(params: { config: BacktestConfig; trades: BacktestTrade[]; barsBySymbol: Map<string, HistoricalBar[]>; allowedEntryDates?: Set<string>; iterations?: number; seed?: number }): TrendHybridRandomBaseline {
  const trend = normalizeTrendFollowingConfig(params.config);
  const spy = params.barsBySymbol.get("SPY") ?? [];
  const candidates: Array<{ symbol: string; index: number; stop: number; target: number }> = [];
  let symbolDays = 0;
  for (const [symbol, bars] of Array.from(params.barsBySymbol.entries())) {
    if (symbol === "SPY") continue;
    symbolDays += bars.length;
    for (let index = 1; index < bars.length; index += 1) {
      const day = bars[index]!.t.slice(0, 10);
      if (params.allowedEntryDates && !params.allowedEntryDates.has(day)) continue;
      const signal = isTrendPullbackSignal({ bars: bars.filter((bar) => bar.t.slice(0, 10) < day), spyBars: spy.filter((bar) => bar.t.slice(0, 10) < day), config: trend });
      if (!signal) continue;
      const risk = bars[index]!.o - signal.stopPrice;
      if (risk > 0) candidates.push({ symbol, index, stop: signal.stopPrice, target: bars[index]!.o + risk * trend.rewardRisk });
    }
  }
  const iterations = params.iterations ?? 1000;
  const target = params.trades.length;
  const pfs: number[] = [];
  for (let run = 0; run < iterations; run += 1) {
    const random = rng((params.seed ?? 7193) + run);
    const pnls: number[] = [];
    for (let count = 0; count < target; count += 1) {
      const candidate = candidates[Math.floor(random() * candidates.length)]!;
      const bars = params.barsBySymbol.get(candidate.symbol)!;
      const exit = simulateTrendPullbackExit({ bars, entryIndex: candidate.index, stopPrice: candidate.stop, targetPrice: candidate.target, config: trend });
      const entry = bars[candidate.index]!;
      const exitBar = bars[exit.exitIndex]!;
      const quantity = Math.max(1, Math.min(Math.floor(params.config.initialCapital * trend.riskPerTradePct / (entry.o - candidate.stop)), Math.floor(params.config.initialCapital / params.config.maxOpenTrades / entry.o)));
      pnls.push((exit.rawExitPrice - entry.o) * quantity - (entry.o + exitBar.c) * params.config.slippagePct * quantity - params.config.commissionPerTrade);
    }
    pfs.push(pf(pnls));
  }
  pfs.sort((a, b) => a - b);
  const strategyPf = pf(params.trades.map((trade) => trade.netPnL));
  return { eligibleSignalDays: candidates.length, eligiblePctOfSymbolDays: symbolDays ? candidates.length / symbolDays : 0, iterations, matchedTradeCount: target, meanProfitFactor: pfs.reduce((a, x) => a + x, 0) / pfs.length, p95ProfitFactor: percentile(pfs, .95), strategyProfitFactor: strategyPf, strategyBeatsP95: strategyPf > percentile(pfs, .95) };
}
