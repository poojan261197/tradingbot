export interface CorrelationRiskAssessment {
  allowed: boolean;
  sizeMultiplier: number;
  maxCorrelation: number;
  averageCorrelation: number;
  relatedSymbols: string[];
  reason: string | null;
}

export interface DynamicExitThresholds {
  stopLossPct: number;
  takeProfitPct: number;
  atrPct: number;
}

export interface PortfolioCorrelationSnapshot {
  pairCount: number;
  maxCorrelation: number;
  averageCorrelation: number;
  highCorrelationPairs: Array<{ pair: string; correlation: number }>;
}

export interface KellySizingSnapshot {
  enoughHistory: boolean;
  recommendedFraction: number;
  recommendedMaxPositionPct: number;
  multiplier: number;
  winRate: number;
}

export interface SectorExposureSnapshot {
  sector: string;
  marketValue: number;
  weight: number;
}

export function assessCorrelationRisk(params: {
  symbol: string;
  openSymbols: string[];
  priceHistory: Record<string, number[]>;
  maxCorrelation: number;
  reduceAt: number;
  lookback: number;
}): CorrelationRiskAssessment {
  const { symbol, openSymbols, priceHistory, maxCorrelation, reduceAt, lookback } = params;
  const baseSeries = priceHistory[symbol] ?? [];
  const correlations: Array<{ symbol: string; value: number }> = [];

  for (const openSymbol of openSymbols) {
    if (openSymbol === symbol) {
      return {
        allowed: false,
        sizeMultiplier: 0,
        maxCorrelation: 1,
        averageCorrelation: 1,
        relatedSymbols: [openSymbol],
        reason: `Position already open for ${symbol}`,
      };
    }

    const otherSeries = priceHistory[openSymbol] ?? [];
    const corr = calculateCorrelationFromPrices(baseSeries, otherSeries, lookback);
    if (corr == null) continue;
    correlations.push({ symbol: openSymbol, value: corr });
  }

  if (correlations.length === 0) {
    return {
      allowed: true,
      sizeMultiplier: 1,
      maxCorrelation: 0,
      averageCorrelation: 0,
      relatedSymbols: [],
      reason: null,
    };
  }

  const maxAbsCorrelation = Math.max(...correlations.map((item) => Math.abs(item.value)));
  const avgAbsCorrelation =
    correlations.reduce((sum, item) => sum + Math.abs(item.value), 0) / correlations.length;
  const relatedSymbols = correlations
    .filter((item) => Math.abs(item.value) >= reduceAt)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .map((item) => item.symbol);

  if (maxAbsCorrelation >= maxCorrelation) {
    return {
      allowed: false,
      sizeMultiplier: 0,
      maxCorrelation: round(maxAbsCorrelation),
      averageCorrelation: round(avgAbsCorrelation),
      relatedSymbols,
      reason: `Blocked by correlation risk (${round(maxAbsCorrelation)} max corr vs ${relatedSymbols.join(", ") || "open positions"})`,
    };
  }

  if (maxAbsCorrelation >= reduceAt) {
    const severity = (maxAbsCorrelation - reduceAt) / Math.max(0.01, maxCorrelation - reduceAt);
    const sizeMultiplier = Math.max(0.35, 1 - severity * 0.5);
    return {
      allowed: true,
      sizeMultiplier: round(sizeMultiplier),
      maxCorrelation: round(maxAbsCorrelation),
      averageCorrelation: round(avgAbsCorrelation),
      relatedSymbols,
      reason: `Correlation haircut applied (${round(maxAbsCorrelation)} max corr)`,
    };
  }

  return {
    allowed: true,
    sizeMultiplier: 1,
    maxCorrelation: round(maxAbsCorrelation),
    averageCorrelation: round(avgAbsCorrelation),
    relatedSymbols,
    reason: null,
  };
}

export function deriveDynamicExitThresholds(params: {
  price: number;
  atr: number;
  baseStopLossPct: number;
  baseTakeProfitPct: number;
  atrStopMultiplier: number;
  rewardRiskRatio: number;
}): DynamicExitThresholds {
  const {
    price,
    atr,
    baseStopLossPct,
    baseTakeProfitPct,
    atrStopMultiplier,
    rewardRiskRatio,
  } = params;

  const atrPct = price > 0 && atr > 0 ? atr / price : 0;
  if (atrPct <= 0) {
    return {
      stopLossPct: baseStopLossPct,
      takeProfitPct: baseTakeProfitPct,
      atrPct: 0,
    };
  }

  const atrDrivenStop = atrPct * atrStopMultiplier;
  const stopLossPct = clamp(
    atrDrivenStop,
    Math.max(0.003, baseStopLossPct * 0.6),
    Math.max(baseStopLossPct, baseStopLossPct * 1.8),
  );
  const atrDrivenTakeProfit = stopLossPct * rewardRiskRatio;
  const takeProfitPct = clamp(
    atrDrivenTakeProfit,
    Math.max(0.005, baseTakeProfitPct * 0.6),
    Math.max(baseTakeProfitPct, baseTakeProfitPct * 2.25),
  );

  return {
    stopLossPct: round(stopLossPct, 4),
    takeProfitPct: round(takeProfitPct, 4),
    atrPct: round(atrPct, 4),
  };
}

export function summarizePortfolioCorrelation(params: {
  symbols: string[];
  priceHistory: Record<string, number[]>;
  lookback: number;
  highCorrelationThreshold: number;
}): PortfolioCorrelationSnapshot {
  const { symbols, priceHistory, lookback, highCorrelationThreshold } = params;
  const uniqueSymbols = Array.from(new Set(symbols));
  const pairValues: Array<{ pair: string; correlation: number }> = [];

  for (let i = 0; i < uniqueSymbols.length; i++) {
    for (let j = i + 1; j < uniqueSymbols.length; j++) {
      const left = uniqueSymbols[i]!;
      const right = uniqueSymbols[j]!;
      const corr = calculateCorrelationFromPrices(
        priceHistory[left] ?? [],
        priceHistory[right] ?? [],
        lookback,
      );
      if (corr == null) continue;
      pairValues.push({
        pair: `${left}/${right}`,
        correlation: round(corr),
      });
    }
  }

  if (pairValues.length === 0) {
    return {
      pairCount: 0,
      maxCorrelation: 0,
      averageCorrelation: 0,
      highCorrelationPairs: [],
    };
  }

  const absValues = pairValues.map((item) => Math.abs(item.correlation));
  const maxCorrelation = Math.max(...absValues);
  const averageCorrelation = absValues.reduce((sum, value) => sum + value, 0) / absValues.length;

  return {
    pairCount: pairValues.length,
    maxCorrelation: round(maxCorrelation),
    averageCorrelation: round(averageCorrelation),
    highCorrelationPairs: pairValues
      .filter((item) => Math.abs(item.correlation) >= highCorrelationThreshold)
      .sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation))
      .slice(0, 5),
  };
}

export function computeKellySizing(params: {
  winRate: number;
  totalTrades: number;
  rewardRiskRatio: number;
  kellyFraction: number;
  baseMaxPositionPct: number;
}): KellySizingSnapshot {
  const {
    winRate,
    totalTrades,
    rewardRiskRatio,
    kellyFraction,
    baseMaxPositionPct,
  } = params;

  if (totalTrades < 8 || rewardRiskRatio <= 0 || baseMaxPositionPct <= 0) {
    return {
      enoughHistory: false,
      recommendedFraction: 0,
      recommendedMaxPositionPct: baseMaxPositionPct,
      multiplier: 1,
      winRate: round(winRate, 4),
    };
  }

  const q = 1 - winRate;
  const fullKelly = winRate - q / rewardRiskRatio;
  const fractionalKelly = Math.max(0, fullKelly) * kellyFraction;
  const recommendedMaxPositionPct = Math.min(baseMaxPositionPct * 1.5, fractionalKelly);
  const multiplier = clamp(recommendedMaxPositionPct / baseMaxPositionPct, 0.25, 1.5);

  return {
    enoughHistory: true,
    recommendedFraction: round(fractionalKelly, 4),
    recommendedMaxPositionPct: round(recommendedMaxPositionPct, 4),
    multiplier: round(multiplier, 3),
    winRate: round(winRate, 4),
  };
}

export function summarizeSectorExposure(params: {
  positions: Array<{ symbol: string; marketValue: number }>;
  portfolioValue: number;
}): SectorExposureSnapshot[] {
  const { positions, portfolioValue } = params;
  const bySector = new Map<string, number>();

  for (const position of positions) {
    const sector = resolveSectorForSymbol(position.symbol);
    bySector.set(sector, (bySector.get(sector) ?? 0) + Math.abs(position.marketValue));
  }

  return Array.from(bySector.entries())
    .map(([sector, marketValue]) => ({
      sector,
      marketValue: round(marketValue),
      weight: portfolioValue > 0 ? round(marketValue / portfolioValue, 4) : 0,
    }))
    .sort((a, b) => b.marketValue - a.marketValue);
}

export function resolveSectorForSymbol(symbol: string): string {
  const base = extractUnderlyingSymbol(symbol);
  const sectorMap: Record<string, string> = {
    AAPL: "Technology",
    MSFT: "Technology",
    NVDA: "Technology",
    AMD: "Technology",
    GOOGL: "Communication",
    META: "Communication",
    NFLX: "Communication",
    AMZN: "Consumer",
    TSLA: "Consumer",
    SPY: "Index ETF",
    QQQ: "Index ETF",
    IWM: "Index ETF",
    BTCUSD: "Crypto",
    BTC: "Crypto",
  };

  return sectorMap[base] ?? "Other";
}

function extractUnderlyingSymbol(symbol: string): string {
  const normalized = symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const optionPrefix = normalized.match(/^[A-Z]+/);
  return optionPrefix?.[0] ?? normalized;
}

function calculateCorrelationFromPrices(
  aPrices: number[],
  bPrices: number[],
  lookback: number,
): number | null {
  if (aPrices.length < lookback + 1 || bPrices.length < lookback + 1) return null;
  const aReturns = toReturns(aPrices.slice(-lookback - 1));
  const bReturns = toReturns(bPrices.slice(-lookback - 1));
  const n = Math.min(aReturns.length, bReturns.length);
  if (n < 5) return null;
  return pearsonCorrelation(aReturns.slice(-n), bReturns.slice(-n));
}

function toReturns(prices: number[]): number[] {
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const prev = prices[i - 1]!;
    const next = prices[i]!;
    if (prev <= 0 || !Number.isFinite(prev) || !Number.isFinite(next)) continue;
    returns.push((next - prev) / prev);
  }
  return returns;
}

function pearsonCorrelation(a: number[], b: number[]): number | null {
  if (a.length !== b.length || a.length < 2) return null;
  const meanA = a.reduce((sum, value) => sum + value, 0) / a.length;
  const meanB = b.reduce((sum, value) => sum + value, 0) / b.length;

  let numerator = 0;
  let denomA = 0;
  let denomB = 0;

  for (let i = 0; i < a.length; i++) {
    const deltaA = a[i]! - meanA;
    const deltaB = b[i]! - meanB;
    numerator += deltaA * deltaB;
    denomA += deltaA * deltaA;
    denomB += deltaB * deltaB;
  }

  if (denomA <= 0 || denomB <= 0) return null;
  return numerator / Math.sqrt(denomA * denomB);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
