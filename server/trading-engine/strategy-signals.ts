import type { StockBar } from "../alpaca-client";
import type { MlFeatureVector } from "../ml/feature-engineering";
import type { KronosSignalCheck } from "../ml/kronos-client";
import type { MlPrediction } from "../ml/predictor";
import {
  calculateATR,
  calculateBollinger,
  calculateMACD,
  calculateRSI,
  calculateSMA,
} from "./indicators";

export interface PriceData {
  symbol: string;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  high: number;
  low: number;
  open: number;
  prevClose: number;
  rsi: number;
  macd: number;
  macdSignal: number;
  sma20: number;
  sma50: number;
  bollingerUpper: number;
  bollingerLower: number;
  atr: number;
  bid: number;
  ask: number;
}

export interface StrategySignal {
  symbol: string;
  baseSymbol?: string;
  assetType?: "stock" | "crypto";
  referencePrice?: number | null;
  direction: "bullish" | "bearish" | "neutral";
  strength: number;
  strategy: string;
  reason: string;
  relativeStrengthTier?: "leader" | "neutral" | "laggard";
  relativeStrengthDelta?: number | null;
  mlPrediction?: MlPrediction | null;
  mlFeatures?: MlFeatureVector | null;
  shadowEvaluationId?: number | null;
  explorationTrade?: boolean;
  regimeOverride?: boolean;
  paperActivationId?: number | null;
  auditMetadata?: Record<string, unknown> | null;
  kronosCheck?: KronosSignalCheck | null;
}

export function momentumStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  if (data.rsi < 30) { score += 0.3; reasons.push(`RSI oversold (${data.rsi})`); }
  else if (data.rsi > 70) { score -= 0.3; reasons.push(`RSI overbought (${data.rsi})`); }

  if (data.macd > data.macdSignal) { score += 0.25; reasons.push("MACD bullish crossover"); }
  else { score -= 0.25; reasons.push("MACD bearish"); }

  if (data.sma20 > data.sma50) { score += 0.2; reasons.push("20-SMA > 50-SMA (uptrend)"); }
  else { score -= 0.2; reasons.push("20-SMA < 50-SMA (downtrend)"); }

  if (data.changePct > 0.5) { score += 0.15; reasons.push(`Strong momentum +${data.changePct}%`); }
  else if (data.changePct < -0.5) { score -= 0.15; reasons.push(`Weak momentum ${data.changePct}%`); }

  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return signal(data, direction, score, "momentum", reasons);
}

export function meanReversionStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];
  const bollingerRange = data.bollingerUpper - data.bollingerLower;
  if (bollingerRange > 0) {
    const position = (data.price - data.bollingerLower) / bollingerRange;
    if (position < 0.1) { score += 0.4; reasons.push(`Near lower Bollinger (${(position * 100).toFixed(0)}%)`); }
    else if (position > 0.9) { score -= 0.4; reasons.push(`Near upper Bollinger (${(position * 100).toFixed(0)}%)`); }
  }

  const distanceFromSma = data.sma20 > 0 ? (data.price - data.sma20) / data.sma20 : 0;
  if (distanceFromSma < -0.02) { score += 0.3; reasons.push(`Below SMA20 by ${(distanceFromSma * 100).toFixed(1)}%`); }
  else if (distanceFromSma > 0.02) { score -= 0.3; reasons.push(`Above SMA20 by ${(distanceFromSma * 100).toFixed(1)}%`); }

  if (data.rsi < 25) { score += 0.3; reasons.push(`Extreme RSI oversold (${data.rsi})`); }
  else if (data.rsi > 75) { score -= 0.3; reasons.push(`Extreme RSI overbought (${data.rsi})`); }

  const direction = score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral";
  return signal(data, direction, score, "mean_reversion", reasons);
}

export function meanReversionLongStrategy(data: PriceData): StrategySignal {
  const result = meanReversionStrategy(data);
  if (result.direction !== "bullish") {
    return {
      ...result,
      direction: "neutral",
      strength: 0,
      strategy: "mean_reversion_long",
      reason: result.reason
        ? `${result.reason}; long-only variant blocks bearish/short mean reversion`
        : "Long-only variant blocks bearish/short mean reversion",
    };
  }
  return {
    ...result,
    strategy: "mean_reversion_long",
    reason: result.reason ? `${result.reason}; long-only mean reversion` : "Long-only mean reversion",
  };
}

export function sentimentStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];
  if (data.volume > 50_000_000) {
    if (data.changePct > 0) { score += 0.3; reasons.push("High volume bullish move"); }
    else { score -= 0.3; reasons.push("High volume selloff"); }
  }
  if (data.changePct > 1.5) { score += 0.35; reasons.push(`Strong positive sentiment +${data.changePct}%`); }
  else if (data.changePct < -1.5) { score -= 0.35; reasons.push(`Negative sentiment ${data.changePct}%`); }
  if (data.price > data.sma20 && data.changePct > 0) { score += 0.2; reasons.push("Bullish trend confirmed"); }
  else if (data.price < data.sma20 && data.changePct < 0) { score -= 0.2; reasons.push("Bearish trend confirmed"); }
  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return signal(data, direction, score, "sentiment", reasons);
}

export function optionsStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];
  const volatilityProxy = data.price > 0 ? data.atr / data.price : 0;
  if (volatilityProxy > 0.02) {
    reasons.push(`High IV proxy (ATR/Price: ${(volatilityProxy * 100).toFixed(2)}%)`);
    if (data.rsi > 60) { score -= 0.3; reasons.push("Sell call premium (high IV + overbought)"); }
    else if (data.rsi < 40) { score += 0.3; reasons.push("Sell put premium (high IV + oversold)"); }
  } else {
    reasons.push(`Low IV proxy (ATR/Price: ${(volatilityProxy * 100).toFixed(2)}%)`);
    if (data.macd > data.macdSignal) { score += 0.35; reasons.push("Buy calls (low IV + bullish MACD)"); }
    else { score -= 0.35; reasons.push("Buy puts (low IV + bearish MACD)"); }
  }
  const bollingerWidth = data.price > 0 ? (data.bollingerUpper - data.bollingerLower) / data.price : 0;
  if (bollingerWidth < 0.03) {
    score += Math.sign(data.changePct) * 0.2;
    reasons.push("Bollinger squeeze (breakout imminent)");
  }
  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return signal(data, direction, score, "options", reasons, "stock");
}

export function buildPriceDataFromHistoricalBars(
  symbol: string,
  dailyBars: StockBar[],
  intradayBars: StockBar[] = [],
): PriceData | null {
  const combinedBars = [...dailyBars, ...intradayBars].sort(
    (left, right) => new Date(left.t).getTime() - new Date(right.t).getTime(),
  );
  if (combinedBars.length === 0) return null;
  const latestBar = intradayBars[intradayBars.length - 1] ?? dailyBars[dailyBars.length - 1];
  if (!latestBar) return null;
  const previousCloseBar = dailyBars
    .filter((bar) => new Date(bar.t).getTime() < new Date(latestBar.t).getTime())
    .at(-1) ?? latestBar;
  const currentSessionBars = intradayBars.length > 0 ? intradayBars : [latestBar];
  const priceHistory = combinedBars.map((bar) => bar.c);
  const macd = calculateMACD(priceHistory);
  const bollinger = calculateBollinger(priceHistory, 20);
  return {
    symbol,
    price: round2(latestBar.c),
    change: round2(latestBar.c - previousCloseBar.c),
    changePct: previousCloseBar.c > 0 ? round2(((latestBar.c - previousCloseBar.c) / previousCloseBar.c) * 100) : 0,
    volume: currentSessionBars.reduce((sum, bar) => sum + (bar.v || 0), 0),
    high: Math.max(...currentSessionBars.map((bar) => bar.h)),
    low: Math.min(...currentSessionBars.map((bar) => bar.l)),
    open: currentSessionBars[0]?.o ?? latestBar.o,
    prevClose: round2(previousCloseBar.c),
    rsi: round2(calculateRSI(priceHistory)),
    macd: round2(macd.macd),
    macdSignal: round2(macd.signal),
    sma20: round2(calculateSMA(priceHistory, 20)),
    sma50: round2(calculateSMA(priceHistory, 50)),
    bollingerUpper: round2(bollinger.upper),
    bollingerLower: round2(bollinger.lower),
    atr: round2(calculateATR(priceHistory)),
    bid: round2(latestBar.c),
    ask: round2(latestBar.c),
  };
}

export function buildStrategySignalForPriceData(strategy: string, data: PriceData): StrategySignal | null {
  switch (strategy) {
    case "momentum": return momentumStrategy(data);
    case "mean_reversion": return meanReversionStrategy(data);
    case "mean_reversion_long": return meanReversionLongStrategy(data);
    case "sentiment": return sentimentStrategy(data);
    case "options": return optionsStrategy(data);
    default: return null;
  }
}

function signal(
  data: PriceData,
  direction: StrategySignal["direction"],
  score: number,
  strategy: string,
  reasons: string[],
  assetType: StrategySignal["assetType"] = data.symbol.includes("/") ? "crypto" : "stock",
): StrategySignal {
  return {
    symbol: data.symbol,
    baseSymbol: data.symbol,
    assetType,
    referencePrice: data.price,
    direction,
    strength: Math.min(1, Math.abs(score)),
    strategy,
    reason: reasons.join("; "),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
