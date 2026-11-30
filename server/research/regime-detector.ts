import type { ResearchMarketBarRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import { DEFAULT_RESEARCH_STOCK_UNIVERSE } from "./research-universe";

export type MarketTrendRegime = "bull" | "bear" | "sideways";
export type VolatilityRegime = "low" | "normal" | "elevated" | "crisis";
export type BreadthRegime = "expanding" | "contracting" | "neutral";
export type RegimeDataQuality = "full" | "partial" | "insufficient";

export interface MarketRegime {
  trend: MarketTrendRegime;
  volatility: VolatilityRegime;
  breadth: BreadthRegime;
  recommendedStrategies: string[];
  avoidStrategies: string[];
}

export interface RegimeDetectionSnapshot extends MarketRegime {
  generatedAt: string;
  spyClose: number | null;
  spySma20: number | null;
  spySma50: number | null;
  spyReturn10d: number | null;
  spyReturn20d: number | null;
  vixClose: number | null;
  vixChange3d: number | null;
  breadthPctAbove50Ma: number | null;
  breadthSymbolCount: number;
  breadthHighs52w: number;
  breadthLows52w: number;
  advanceDeclineSpread: number | null;
  crisis: boolean;
  reasons: string[];
}

export interface CurrentResearchRegimeResponse {
  trend: MarketTrendRegime | "unknown";
  volatility?: VolatilityRegime;
  breadth?: BreadthRegime;
  vix?: number | null;
  spyAbove20MA?: boolean | null;
  spyAbove50MA?: boolean | null;
  breadthPct?: number | null;
  recommendedStrategies?: string[];
  avoidStrategies?: string[];
  computedAt: string;
  dataQuality: RegimeDataQuality;
  missingData?: string[];
  message?: string;
  reasons?: string[];
}

type RegimeStorage = Pick<IStorage, "getResearchMarketBars">;
type BreadthBar = Pick<ResearchMarketBarRow, "symbol" | "timestamp" | "close" | "high" | "low">;
type BreadthSeriesBar = Pick<ResearchMarketBarRow, "timestamp" | "close" | "high" | "low">;

const LONG_ONLY_STRATEGIES = [
  "relative_strength_rotation",
  "earnings_drift",
  "opening_range_breakout",
] as const;
const DEFENSIVE_STRATEGIES = [
  "statistical_pairs_trading",
  "vix_mean_reversion",
] as const;
const ALL_RESEARCH_STRATEGIES = [
  ...LONG_ONLY_STRATEGIES,
  ...DEFENSIVE_STRATEGIES,
] as const;

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return round(slice.reduce((sum, value) => sum + value, 0) / period);
}

function sortedBars<T extends Pick<ResearchMarketBarRow, "timestamp">>(bars: T[]): T[] {
  return [...bars].sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

function sortedCloses(bars: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>): number[] {
  return sortedBars(bars)
    .map((bar) => Number(bar.close))
    .filter((close) => Number.isFinite(close) && close > 0);
}

function returnFromLookback(values: number[], lookback: number): number | null {
  const latest = values.at(-1);
  const previous = values.length > lookback ? values[values.length - 1 - lookback] : null;
  return latest != null && previous != null && previous > 0
    ? round((latest - previous) / previous)
    : null;
}

function latestVixChange3d(vixCloses: number[]): number | null {
  return returnFromLookback(vixCloses, 3);
}

function computeBreadth(
  bars: BreadthBar[],
): {
  breadth: BreadthRegime;
  pctAbove50Ma: number | null;
  symbolCount: number;
  highs52w: number;
  lows52w: number;
  advanceDeclineSpread: number | null;
  reason: string;
} {
  const bySymbol = new Map<string, BreadthSeriesBar[]>();
  for (const bar of bars) {
    const rows = bySymbol.get(bar.symbol) ?? [];
    rows.push(bar);
    bySymbol.set(bar.symbol, rows);
  }

  let highs52w = 0;
  let lows52w = 0;
  let advancing = 0;
  let declining = 0;
  let advDeclineCount = 0;
  let above50Ma = 0;
  let maEligibleCount = 0;

  for (const rows of Array.from(bySymbol.values())) {
    const sorted: BreadthSeriesBar[] = sortedBars(rows).slice(-252);
    if (sorted.length < 2) continue;
    const latest = sorted.at(-1)!;
    const previous = sorted.at(-2)!;
    const closes = sorted
      .map((row) => Number(row.close))
      .filter((close) => Number.isFinite(close) && close > 0);
    const ma50 = sma(closes, 50);
    if (ma50 != null) {
      maEligibleCount += 1;
      if (Number(latest.close) > ma50) above50Ma += 1;
    }
    const high52w = Math.max(...sorted.map((row) => Number(row.high)).filter(Number.isFinite));
    const low52w = Math.min(...sorted.map((row) => Number(row.low)).filter(Number.isFinite));
    if (Number.isFinite(high52w) && latest.close >= high52w * 0.995) highs52w += 1;
    if (Number.isFinite(low52w) && latest.close <= low52w * 1.005) lows52w += 1;
    if (latest.close > previous.close) advancing += 1;
    if (latest.close < previous.close) declining += 1;
    advDeclineCount += 1;
  }

  const advanceDeclineSpread = advDeclineCount > 0
    ? round((advancing - declining) / advDeclineCount)
    : null;
  const pctAbove50Ma = maEligibleCount > 0 ? round(above50Ma / maEligibleCount) : null;
  if (pctAbove50Ma != null && pctAbove50Ma > 0.6) {
    return {
      breadth: "expanding",
      pctAbove50Ma,
      symbolCount: maEligibleCount,
      highs52w,
      lows52w,
      advanceDeclineSpread,
      reason: `${Math.round(pctAbove50Ma * 100)}% of the research universe is above its 50-day moving average.`,
    };
  }
  if (pctAbove50Ma != null && pctAbove50Ma < 0.4) {
    return {
      breadth: "contracting",
      pctAbove50Ma,
      symbolCount: maEligibleCount,
      highs52w,
      lows52w,
      advanceDeclineSpread,
      reason: `${Math.round(pctAbove50Ma * 100)}% of the research universe is above its 50-day moving average.`,
    };
  }
  return {
    breadth: "neutral",
    pctAbove50Ma,
    symbolCount: maEligibleCount,
    highs52w,
    lows52w,
    advanceDeclineSpread,
    reason: pctAbove50Ma == null
      ? "Breadth is unavailable because fewer than 50 daily bars exist for the research universe."
      : `${Math.round(pctAbove50Ma * 100)}% of the research universe is above its 50-day moving average.`,
  };
}

function volatilityRegime(vixClose: number | null, spyReturn10d: number | null): VolatilityRegime {
  if ((vixClose != null && vixClose > 40) || (spyReturn10d != null && spyReturn10d <= -0.1)) {
    return "crisis";
  }
  if (vixClose == null) return "normal";
  if (vixClose < 15) return "low";
  if (vixClose <= 25) return "normal";
  return "elevated";
}

function recommendations(params: {
  trend: MarketTrendRegime;
  volatility: VolatilityRegime;
}): { recommendedStrategies: string[]; avoidStrategies: string[] } {
  if (params.volatility === "crisis") {
    return {
      recommendedStrategies: [],
      avoidStrategies: [...ALL_RESEARCH_STRATEGIES],
    };
  }
  if (params.trend === "bull") {
    return {
      recommendedStrategies: [...LONG_ONLY_STRATEGIES],
      avoidStrategies: [...DEFENSIVE_STRATEGIES],
    };
  }
  if (params.trend === "bear") {
    return {
      recommendedStrategies: [...DEFENSIVE_STRATEGIES],
      avoidStrategies: [...LONG_ONLY_STRATEGIES],
    };
  }
  return {
    recommendedStrategies: [...DEFENSIVE_STRATEGIES],
    avoidStrategies: [...LONG_ONLY_STRATEGIES],
  };
}

export function detectResearchMarketRegime(params: {
  spyBars: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>;
  vixBars?: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>;
  universeBars?: Array<Pick<ResearchMarketBarRow, "symbol" | "timestamp" | "close" | "high" | "low">>;
  generatedAt?: string;
}): RegimeDetectionSnapshot {
  const spyCloses = sortedCloses(params.spyBars);
  const vixCloses = sortedCloses(params.vixBars ?? []);
  const spyClose = spyCloses.at(-1) ?? null;
  const spySma20 = sma(spyCloses, 20);
  const spySma50 = sma(spyCloses, 50);
  const spyReturn10d = returnFromLookback(spyCloses, 10);
  const spyReturn20d = returnFromLookback(spyCloses, 20);
  const vixClose = vixCloses.at(-1) ?? null;
  const vixChange3d = latestVixChange3d(vixCloses);
  const breadthSnapshot = computeBreadth(params.universeBars ?? []);
  const volatility = volatilityRegime(vixClose, spyReturn10d);
  const reasons: string[] = [breadthSnapshot.reason];

  let trend: MarketTrendRegime = "sideways";
  const aboveTrend = spyClose != null && spySma20 != null && spySma50 != null && spyClose > spySma20 && spyClose > spySma50;
  const belowTrend = spyClose != null && spySma20 != null && spySma50 != null && spyClose < spySma20 && spyClose < spySma50;
  const nearSma50 = spyClose != null && spySma50 != null && Math.abs(spyClose / spySma50 - 1) <= 0.02;

  if (volatility === "crisis") {
    trend = "bear";
    reasons.push("Crisis regime: VIX above 40 or SPY down more than 10% in 10 trading days.");
  } else if (aboveTrend && breadthSnapshot.breadth === "expanding" && (vixClose == null || vixClose < 20)) {
    trend = "bull";
    reasons.push("Bull regime: SPY above 20/50-day moving averages, breadth expanding, and VIX below 20.");
  } else if (belowTrend && breadthSnapshot.breadth === "contracting" && (vixClose ?? 0) > 25) {
    trend = "bear";
    reasons.push("Bear regime: SPY below 20/50-day moving averages, breadth contracting, and VIX above 25.");
  } else {
    trend = "sideways";
    reasons.push(
      nearSma50
        ? "Sideways regime: SPY oscillating near 50-day moving average."
        : "Sideways regime: trend, breadth, or volatility filters are mixed.",
    );
  }

  if (vixClose == null) {
    reasons.push("No VIX bars available; volatility defaults to normal until VIX data is backfilled.");
  } else if (volatility === "low") {
    reasons.push("VIX below 15.");
  } else if (volatility === "normal") {
    reasons.push("VIX between 15 and 25.");
  } else if (volatility === "elevated") {
    reasons.push("VIX above 25 but below crisis threshold.");
  }

  const strategyLists = recommendations({ trend, volatility });
  return {
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    trend,
    volatility,
    breadth: breadthSnapshot.breadth,
    recommendedStrategies: strategyLists.recommendedStrategies,
    avoidStrategies: strategyLists.avoidStrategies,
    spyClose,
    spySma20,
    spySma50,
    spyReturn10d,
    spyReturn20d,
    vixClose,
    vixChange3d,
    breadthPctAbove50Ma: breadthSnapshot.pctAbove50Ma,
    breadthSymbolCount: breadthSnapshot.symbolCount,
    breadthHighs52w: breadthSnapshot.highs52w,
    breadthLows52w: breadthSnapshot.lows52w,
    advanceDeclineSpread: breadthSnapshot.advanceDeclineSpread,
    crisis: volatility === "crisis",
    reasons,
  };
}

function daysAgoIso(days: number, now = new Date()): string {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString();
}

async function getDailyBars(
  storage: RegimeStorage,
  userId: number,
  symbol: string,
  startIso: string,
  endIso: string,
): Promise<ResearchMarketBarRow[]> {
  return storage.getResearchMarketBars(userId, {
    symbol,
    timeframe: "1Day",
    startIso,
    endIso,
  });
}

function enoughBars(rows: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>, minimum: number): boolean {
  return sortedCloses(rows).length >= minimum;
}

export async function buildCurrentResearchMarketRegime(
  storage: RegimeStorage,
  userId: number,
  options: {
    now?: Date;
    universeSymbols?: string[];
  } = {},
): Promise<CurrentResearchRegimeResponse> {
  const now = options.now ?? new Date();
  const computedAt = now.toISOString();
  const endIso = computedAt;
  const dailyStartIso = daysAgoIso(120, now);
  const vixStartIso = daysAgoIso(45, now);
  const universeSymbols = options.universeSymbols ?? DEFAULT_RESEARCH_STOCK_UNIVERSE;

  const [spyBars, vixBars, universeBarsBySymbol] = await Promise.all([
    getDailyBars(storage, userId, "SPY", dailyStartIso, endIso),
    getDailyBars(storage, userId, "$VIX", vixStartIso, endIso),
    Promise.all(universeSymbols.map(async (symbol) => getDailyBars(storage, userId, symbol, dailyStartIso, endIso))),
  ]);
  const universeBars = universeBarsBySymbol.flat();
  const missingData: string[] = [];
  if (!enoughBars(spyBars, 50)) missingData.push("spy_bars");
  if (!enoughBars(vixBars, 4)) missingData.push("vix_bars");

  const breadthEligibleSymbols = new Set(
    universeBarsBySymbol
      .map((rows, index) => (enoughBars(rows, 50) ? universeSymbols[index] : null))
      .filter((symbol): symbol is string => symbol != null),
  );
  if (breadthEligibleSymbols.size < Math.min(10, universeSymbols.length)) {
    missingData.push("breadth_bars");
  }

  if (missingData.includes("spy_bars")) {
    return {
      trend: "unknown",
      computedAt,
      dataQuality: "insufficient",
      missingData,
      message: "Run backfill scripts before regime detection is reliable",
    };
  }

  const snapshot = detectResearchMarketRegime({
    spyBars,
    vixBars,
    universeBars,
    generatedAt: computedAt,
  });
  const dataQuality: RegimeDataQuality = missingData.length === 0 ? "full" : "partial";
  return {
    trend: snapshot.trend,
    volatility: snapshot.volatility,
    breadth: snapshot.breadth,
    vix: snapshot.vixClose,
    spyAbove20MA: snapshot.spyClose != null && snapshot.spySma20 != null ? snapshot.spyClose > snapshot.spySma20 : null,
    spyAbove50MA: snapshot.spyClose != null && snapshot.spySma50 != null ? snapshot.spyClose > snapshot.spySma50 : null,
    breadthPct: snapshot.breadthPctAbove50Ma,
    recommendedStrategies: snapshot.recommendedStrategies,
    avoidStrategies: snapshot.avoidStrategies,
    computedAt,
    dataQuality,
    missingData: missingData.length > 0 ? missingData : undefined,
    message: dataQuality === "partial" ? "Some regime inputs are missing; run backfill scripts for full confidence" : undefined,
    reasons: snapshot.reasons,
  };
}
