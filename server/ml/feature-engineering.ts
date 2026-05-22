import type { TradingViewIndicatorSnapshot } from "@shared/indicators/tradingview-hybrid";
import type { CryptoRegimeSnapshot, MacroRegimeSnapshot } from "../data/market-intelligence-types";
import type { MarketRegimeSnapshot } from "../regime/market-regime";
import {
  generateNimFeatures,
  getDefaultNimFeatures,
  type NimFeatures,
} from "../nim/nim-feature-generator";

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
  qqeBias: number;
  qqePrimaryDelta: number;
  qqeSecondaryDelta: number;
  qqeUpSignal: number;
  qqeDownSignal: number;
  sslBaselineBias: number;
  sslContinuationBias: number;
  sslExitBias: number;
  sslRiskHigh: number;
  sslRiskLow: number;
  sslEntryExtended: number;
  sslEntryFar: number;
  tvConfluenceBias: number;
  tvConfluenceScore: number;
  macroAvailable: number;
  macroRiskScore: number;
  macroRiskOff: number;
  yieldCurveSpread: number;
  ratesLevel: number;
  inflationPressure: number;
  unemploymentPressure: number;
  cryptoAvailable: number;
  cryptoRiskScore: number;
  cryptoRiskOff: number;
  btcDominance: number;
  cryptoMarketMomentum: number;
  cryptoLiquidity: number;
  nim_sentiment_score: number;
  nim_macro_stance: number;
  nim_signal_quality: number;
  nim_available: boolean;
}

export function buildFeatureVector(params: {
  signal: MlSignalContext;
  price: MlPriceSnapshot;
  marketRegime: MarketRegimeSnapshot | null;
  explorationTrade?: boolean;
  tradingViewIndicators?: TradingViewIndicatorSnapshot | null;
  macroRegime?: MacroRegimeSnapshot | null;
  cryptoRegime?: CryptoRegimeSnapshot | null;
  nimFeatures?: NimFeatures | null;
}): MlFeatureVector {
  const { signal, price, marketRegime, tradingViewIndicators, macroRegime, cryptoRegime } = params;
  const isMeanReversionFamily =
    signal.strategy === "mean_reversion" || signal.strategy === "mean_reversion_long";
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
      regimeBias = isMeanReversionFamily ? 0.75 : signal.strategy === "momentum" ? -0.5 : 0.1;
    } else {
      regimeBias = -0.25;
    }
  }

  const qqeBias = encodeBias(tradingViewIndicators?.qqe.bias);
  const sslBaselineBias = encodeBias(tradingViewIndicators?.ssl.baselineBias);
  const sslContinuationBias = encodeBias(tradingViewIndicators?.ssl.continuationBias);
  const sslExitBias = encodeBias(tradingViewIndicators?.ssl.exitBias);
  const tvConfluenceBias = encodeBias(tradingViewIndicators?.confluenceBias);
  const macroFeatures = buildMacroFeatures(macroRegime);
  const cryptoFeatures = buildCryptoFeatures(cryptoRegime);
  const nimFeatures = params.nimFeatures ?? getDefaultNimFeatures();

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
    strategyIsMeanReversion: isMeanReversionFamily ? 1 : 0,
    strategyIsSentiment: signal.strategy === "sentiment" ? 1 : 0,
    strategyIsOptions: signal.strategy === "options" ? 1 : 0,
    qqeBias,
    qqePrimaryDelta: clamp((tradingViewIndicators?.qqe.primaryDelta ?? 0) / 10, -1, 1),
    qqeSecondaryDelta: clamp((tradingViewIndicators?.qqe.secondaryDelta ?? 0) / 10, -1, 1),
    qqeUpSignal: tradingViewIndicators?.qqe.upSignal ? 1 : 0,
    qqeDownSignal: tradingViewIndicators?.qqe.downSignal ? 1 : 0,
    sslBaselineBias,
    sslContinuationBias,
    sslExitBias,
    sslRiskHigh: tradingViewIndicators?.ssl.riskLevel === "high" ? 1 : 0,
    sslRiskLow: tradingViewIndicators?.ssl.riskLevel === "low" ? 1 : 0,
    sslEntryExtended: tradingViewIndicators?.ssl.entryDistance === "extended" ? 1 : 0,
    sslEntryFar: tradingViewIndicators?.ssl.entryDistance === "far" ? 1 : 0,
    tvConfluenceBias,
    tvConfluenceScore: clamp(tradingViewIndicators?.confluenceScore ?? 0, -1, 1),
    ...macroFeatures,
    ...cryptoFeatures,
    nim_sentiment_score: clamp(nimFeatures.nim_sentiment_score, -1, 1),
    nim_macro_stance: clamp(nimFeatures.nim_macro_stance, -1, 1),
    nim_signal_quality: clamp(nimFeatures.nim_signal_quality, 0, 1),
    nim_available: nimFeatures.nim_available,
  };
}

function buildMacroFeatures(snapshot: MacroRegimeSnapshot | null | undefined) {
  if (!snapshot?.available) {
    return {
      macroRiskScore: 0.5,
      macroAvailable: 0,
      macroRiskOff: 0,
      yieldCurveSpread: 0,
      ratesLevel: 0,
      inflationPressure: 0,
      unemploymentPressure: 0,
    };
  }
  return {
    macroAvailable: 1,
    macroRiskScore: clamp(snapshot.riskScore, 0, 1),
    macroRiskOff: snapshot.regime === "risk_off" ? 1 : 0,
    yieldCurveSpread: clamp((snapshot.yieldCurveSpread ?? 0) / 3, -1, 1),
    ratesLevel: clamp((snapshot.fedFundsRate ?? 0) / 8, 0, 1),
    inflationPressure: clamp(((snapshot.cpiYoY ?? 2) - 2) / 6, 0, 1),
    unemploymentPressure: clamp(((snapshot.unemploymentRate ?? 4) - 4) / 6, 0, 1),
  };
}

function buildCryptoFeatures(snapshot: CryptoRegimeSnapshot | null | undefined) {
  if (!snapshot?.available) {
    return {
      cryptoRiskScore: 0.5,
      cryptoAvailable: 0,
      cryptoRiskOff: 0,
      btcDominance: 0.5,
      cryptoMarketMomentum: 0,
      cryptoLiquidity: 0,
    };
  }
  return {
    cryptoAvailable: 1,
    cryptoRiskScore: clamp(snapshot.riskScore, 0, 1),
    cryptoRiskOff: snapshot.regime === "risk_off" ? 1 : 0,
    btcDominance: clamp((snapshot.bitcoinDominancePct ?? 50) / 100, 0, 1),
    cryptoMarketMomentum: clamp((snapshot.marketCapChangePct24h ?? 0) / 10, -1, 1),
    cryptoLiquidity: clamp((snapshot.volumeToMarketCapPct ?? 0) / 12, 0, 1),
  };
}

export async function buildFeatureVectorWithNim(params: {
  signal: MlSignalContext;
  price: MlPriceSnapshot;
  marketRegime: MarketRegimeSnapshot | null;
  explorationTrade?: boolean;
  tradingViewIndicators?: TradingViewIndicatorSnapshot | null;
  macroRegime?: MacroRegimeSnapshot | null;
  cryptoRegime?: CryptoRegimeSnapshot | null;
  asOfDate?: string | null;
  vixLevel?: number | null;
  spyChange5dPct?: number | null;
  fedStance?: string | null;
  historicalMode?: boolean;
  replayDate?: string | null;
  userId?: number;
  skipLiveNim?: boolean;
}): Promise<MlFeatureVector> {
  const nimFeatures =
    params.skipLiveNim && !params.historicalMode && !params.replayDate
      ? getDefaultNimFeatures()
      : await generateNimFeatures(params.signal.symbol, {
          strategy: params.signal.strategy,
          rsi: params.price.rsi,
          macd: params.price.macd - params.price.macdSignal,
          volumeRatio: safeRatio(params.price.volume, 50_000_000),
          dayChange: params.price.changePct,
          regime: params.marketRegime,
          macroRegime: params.macroRegime ?? null,
          asOfDate: params.asOfDate ?? null,
          vixLevel: params.vixLevel ?? null,
          spyChange5dPct: params.spyChange5dPct ?? null,
          fedStance: params.fedStance ?? null,
          historicalMode: params.historicalMode ?? false,
          replayDate: params.replayDate ?? null,
          userId: params.userId,
        });

  return buildFeatureVector({
    ...params,
    nimFeatures,
  });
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

function encodeBias(value: "bullish" | "bearish" | "neutral" | null | undefined): number {
  if (value === "bullish") return 1;
  if (value === "bearish") return -1;
  return 0;
}
