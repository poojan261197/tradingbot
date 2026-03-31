import type { MarketRegimeSnapshot } from "../regime/market-regime";

export interface MlSignalContext {
  symbol: string;
  strategy: string;
  direction: "bullish" | "bearish" | "neutral";
  strength: number;
}

export interface MlPriceSnapshot {
  price: number;
  changePct: number;
  volume: number;
  rsi: number;
  macd: number;
  macdSignal: number;
  sma20: number;
  sma50: number;
  atr: number;
  bollingerUpper: number;
  bollingerLower: number;
}

export interface MlFeatureVector {
  symbol: string;
  strategy: string;
  direction: "bullish" | "bearish" | "neutral";
  explorationTrade: number;
  signalStrength: number;
  trendBias: number;
  momentumBias: number;
  meanReversionBias: number;
  volatilityPct: number;
  volumeBias: number;
  regimeConfidence: number;
  regimeBias: number;
  regimeIsTrending: number;
  regimeIsRanging: number;
  regimeIsVolatile: number;
  regimeIsUncertain: number;
  strategyIsMomentum: number;
  strategyIsMeanReversion: number;
  strategyIsSentiment: number;
  strategyIsOptions: number;
}

export function buildFeatureVector(params: {
  signal: MlSignalContext;
  price: MlPriceSnapshot;
  marketRegime: MarketRegimeSnapshot | null;
  explorationTrade?: boolean;
}): MlFeatureVector {
  const { signal, price, marketRegime } = params;
  const directionSign =
    signal.direction === "bullish" ? 1 : signal.direction === "bearish" ? -1 : 0;
  const trendBiasRaw =
    (safeRatio(price.price - price.sma20, price.sma20) * 0.6) +
    (safeRatio(price.sma20 - price.sma50, price.sma50) * 0.4);
  const momentumBiasRaw =
    (normalizeRange(price.rsi, 0, 100) - 0.5) * 2 +
    clamp(safeRatio(price.macd - price.macdSignal, Math.max(Math.abs(price.price), 1)), -1, 1);
  const bbRange = price.bollingerUpper - price.bollingerLower;
  const bbPosition = bbRange > 0 ? safeRatio(price.price - price.bollingerLower, bbRange) : 0.5;
  const meanReversionBiasRaw = clamp((0.5 - bbPosition) * 2, -1, 1);
  const volatilityPct = safeRatio(price.atr, Math.max(price.price, 1));
  const volumeBiasRaw = clamp(safeRatio(price.volume, 50_000_000), 0, 2) - 1;

  let regimeBias = 0;
  if (marketRegime) {
    if (marketRegime.regime === "trending") {
      regimeBias = directionSign === 0
        ? 0
        : (marketRegime.trend === "bullish" ? 1 : marketRegime.trend === "bearish" ? -1 : 0) * directionSign;
    } else if (marketRegime.regime === "ranging") {
      regimeBias = signal.strategy === "mean_reversion" ? 0.75 : signal.strategy === "momentum" ? -0.5 : 0.1;
    } else {
      regimeBias = -0.25;
    }
  }

  return {
    symbol: signal.symbol,
    strategy: signal.strategy,
    direction: signal.direction,
    explorationTrade: params.explorationTrade ? 1 : 0,
    signalStrength: clamp(signal.strength, 0, 1),
    trendBias: clamp(trendBiasRaw * directionSign, -1, 1),
    momentumBias: clamp(momentumBiasRaw * directionSign, -1, 1),
    meanReversionBias: clamp(meanReversionBiasRaw * directionSign, -1, 1),
    volatilityPct: clamp(volatilityPct, 0, 1),
    volumeBias: clamp(volumeBiasRaw, -1, 1),
    regimeConfidence: clamp(marketRegime?.confidence ?? 0, 0, 1),
    regimeBias: clamp(regimeBias, -1, 1),
    regimeIsTrending: marketRegime?.regime === "trending" ? 1 : 0,
    regimeIsRanging: marketRegime?.regime === "ranging" ? 1 : 0,
    regimeIsVolatile: marketRegime?.volatility === "high" ? 1 : 0,
    regimeIsUncertain: !marketRegime || marketRegime.regime === "uncertain" ? 1 : 0,
    strategyIsMomentum: signal.strategy === "momentum" ? 1 : 0,
    strategyIsMeanReversion: signal.strategy === "mean_reversion" ? 1 : 0,
    strategyIsSentiment: signal.strategy === "sentiment" ? 1 : 0,
    strategyIsOptions: signal.strategy === "options" ? 1 : 0,
  };
}

function normalizeRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || max <= min) return 0;
  return clamp((value - min) / (max - min), 0, 1);
}

function safeRatio(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return 0;
  return numerator / denominator;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
