import { displayCanadaSymbol } from "./canada-config";

export interface CanadaBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CanadaPriceSnapshot {
  symbol: string;
  displaySymbol: string;
  providerSymbol: string;
  provider: string;
  currency: "CAD";
  latestDate: string;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  high: number;
  low: number;
  open: number;
  prevClose: number;
  rsi: number;
  sma20: number;
  sma50: number;
  bollingerUpper: number;
  bollingerLower: number;
  atr: number;
  atrPct: number;
  twentyDayHigh: number;
  twentyDayLow: number;
  bars: CanadaBar[];
  fetchedAt: string;
}

export type CanadaSignalDirection = "bullish" | "bearish" | "neutral";

export interface CanadaStrategySignal {
  symbol: string;
  strategy: "canada_momentum" | "canada_mean_reversion" | "canada_breakout";
  direction: CanadaSignalDirection;
  strength: number;
  reason: string;
  referencePrice: number;
  featureSnapshot: Record<string, unknown>;
}

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  return average(values.slice(-Math.min(period, values.length)));
}

function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = average(values);
  return Math.sqrt(average(values.map((value) => Math.pow(value - mean, 2))));
}

function rsi(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  const deltas = closes.slice(1).map((close, index) => close - closes[index]);
  const recent = deltas.slice(-period);
  const gains = recent.filter((delta) => delta > 0).reduce((sum, delta) => sum + delta, 0) / period;
  const losses = Math.abs(recent.filter((delta) => delta < 0).reduce((sum, delta) => sum + delta, 0)) / period;
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function atr(bars: CanadaBar[], period = 14): number {
  if (bars.length < 2) return 0;
  const ranges: number[] = [];
  for (let index = 1; index < bars.length; index += 1) {
    const current = bars[index];
    const previous = bars[index - 1];
    ranges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close),
      ),
    );
  }
  return sma(ranges, period);
}

export function buildCanadaPriceSnapshot(params: {
  symbol: string;
  providerSymbol: string;
  provider: string;
  bars: CanadaBar[];
  fetchedAt?: string;
}): CanadaPriceSnapshot | null {
  const bars = params.bars
    .filter(
      (bar) =>
        Number.isFinite(bar.open) &&
        Number.isFinite(bar.high) &&
        Number.isFinite(bar.low) &&
        Number.isFinite(bar.close),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  if (bars.length < 20) return null;

  const latest = bars[bars.length - 1];
  const previous = bars[bars.length - 2] ?? latest;
  const closes = bars.map((bar) => bar.close);
  const recentCloses = closes.slice(-20);
  const avg20 = sma(closes, 20);
  const std20 = stdev(recentCloses);
  const trueAtr = atr(bars, 14);
  const prior20 = bars.slice(-21, -1);

  return {
    symbol: params.symbol,
    displaySymbol: displayCanadaSymbol(params.symbol),
    providerSymbol: params.providerSymbol,
    provider: params.provider,
    currency: "CAD",
    latestDate: latest.date,
    price: round(latest.close, 4),
    change: round(latest.close - previous.close, 4),
    changePct: previous.close > 0 ? round(((latest.close - previous.close) / previous.close) * 100, 4) : 0,
    volume: latest.volume,
    high: latest.high,
    low: latest.low,
    open: latest.open,
    prevClose: previous.close,
    rsi: round(rsi(closes), 2),
    sma20: round(avg20, 4),
    sma50: round(sma(closes, 50), 4),
    bollingerUpper: round(avg20 + 2 * std20, 4),
    bollingerLower: round(avg20 - 2 * std20, 4),
    atr: round(trueAtr, 4),
    atrPct: latest.close > 0 ? round(trueAtr / latest.close, 5) : 0,
    twentyDayHigh: Math.max(...prior20.map((bar) => bar.high)),
    twentyDayLow: Math.min(...prior20.map((bar) => bar.low)),
    bars,
    fetchedAt: params.fetchedAt ?? new Date().toISOString(),
  };
}

function baseFeatures(snapshot: CanadaPriceSnapshot): Record<string, unknown> {
  return {
    market: "CA",
    currency: snapshot.currency,
    provider: snapshot.provider,
    providerSymbol: snapshot.providerSymbol,
    latestDate: snapshot.latestDate,
    price: snapshot.price,
    changePct: snapshot.changePct,
    volume: snapshot.volume,
    rsi: snapshot.rsi,
    sma20: snapshot.sma20,
    sma50: snapshot.sma50,
    atrPct: snapshot.atrPct,
    twentyDayHigh: snapshot.twentyDayHigh,
    twentyDayLow: snapshot.twentyDayLow,
  };
}

export function buildCanadaStrategySignals(snapshot: CanadaPriceSnapshot): CanadaStrategySignal[] {
  return [
    buildMomentumSignal(snapshot),
    buildMeanReversionSignal(snapshot),
    buildBreakoutSignal(snapshot),
  ];
}

function buildMomentumSignal(snapshot: CanadaPriceSnapshot): CanadaStrategySignal {
  let score = 0;
  const reasons: string[] = [];
  if (snapshot.price > snapshot.sma20) {
    score += 0.22;
    reasons.push("price above SMA20");
  } else {
    score -= 0.22;
    reasons.push("price below SMA20");
  }
  if (snapshot.sma20 > snapshot.sma50) {
    score += 0.22;
    reasons.push("SMA20 above SMA50");
  } else {
    score -= 0.22;
    reasons.push("SMA20 below SMA50");
  }
  if (snapshot.changePct > 0.75) {
    score += 0.24;
    reasons.push(`daily momentum +${snapshot.changePct.toFixed(2)}%`);
  } else if (snapshot.changePct < -0.75) {
    score -= 0.24;
    reasons.push(`daily weakness ${snapshot.changePct.toFixed(2)}%`);
  }
  if (snapshot.rsi >= 45 && snapshot.rsi <= 72) {
    score += 0.18;
    reasons.push(`healthy RSI ${snapshot.rsi.toFixed(0)}`);
  } else if (snapshot.rsi > 78) {
    score -= 0.18;
    reasons.push(`extended RSI ${snapshot.rsi.toFixed(0)}`);
  } else if (snapshot.rsi < 35) {
    score -= 0.12;
    reasons.push(`weak RSI ${snapshot.rsi.toFixed(0)}`);
  }

  return {
    symbol: snapshot.symbol,
    strategy: "canada_momentum",
    direction: score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral",
    strength: round(clamp(Math.abs(score), 0, 1), 4),
    reason: reasons.join("; "),
    referencePrice: snapshot.price,
    featureSnapshot: { ...baseFeatures(snapshot), canadaMomentumScore: round(score, 4) },
  };
}

function buildMeanReversionSignal(snapshot: CanadaPriceSnapshot): CanadaStrategySignal {
  let score = 0;
  const reasons: string[] = [];
  const bandWidth = snapshot.bollingerUpper - snapshot.bollingerLower;
  const bandPosition = bandWidth > 0 ? (snapshot.price - snapshot.bollingerLower) / bandWidth : 0.5;
  if (bandPosition < 0.15) {
    score += 0.35;
    reasons.push(`near lower band ${(bandPosition * 100).toFixed(0)}%`);
  } else if (bandPosition > 0.85) {
    score -= 0.35;
    reasons.push(`near upper band ${(bandPosition * 100).toFixed(0)}%`);
  }
  if (snapshot.rsi < 32) {
    score += 0.3;
    reasons.push(`oversold RSI ${snapshot.rsi.toFixed(0)}`);
  } else if (snapshot.rsi > 70) {
    score -= 0.3;
    reasons.push(`overbought RSI ${snapshot.rsi.toFixed(0)}`);
  }
  const distanceFromSma = snapshot.sma20 > 0 ? (snapshot.price - snapshot.sma20) / snapshot.sma20 : 0;
  if (distanceFromSma < -0.03) {
    score += 0.2;
    reasons.push(`below SMA20 ${(distanceFromSma * 100).toFixed(1)}%`);
  } else if (distanceFromSma > 0.03) {
    score -= 0.2;
    reasons.push(`above SMA20 +${(distanceFromSma * 100).toFixed(1)}%`);
  }

  return {
    symbol: snapshot.symbol,
    strategy: "canada_mean_reversion",
    direction: score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral",
    strength: round(clamp(Math.abs(score), 0, 1), 4),
    reason: reasons.join("; "),
    referencePrice: snapshot.price,
    featureSnapshot: { ...baseFeatures(snapshot), canadaMeanReversionScore: round(score, 4) },
  };
}

function buildBreakoutSignal(snapshot: CanadaPriceSnapshot): CanadaStrategySignal {
  let score = 0;
  const reasons: string[] = [];
  const closeToHigh = snapshot.twentyDayHigh > 0 ? snapshot.price / snapshot.twentyDayHigh : 0;
  const closeToLow = snapshot.twentyDayLow > 0 ? snapshot.price / snapshot.twentyDayLow : 1;
  if (snapshot.price > snapshot.twentyDayHigh && snapshot.volume > average(snapshot.bars.slice(-20).map((bar) => bar.volume))) {
    score += 0.48;
    reasons.push("20-day high breakout with above-average volume");
  } else if (closeToHigh > 0.985 && snapshot.changePct > 0) {
    score += 0.28;
    reasons.push("pressing near 20-day high");
  }
  if (snapshot.price < snapshot.twentyDayLow) {
    score -= 0.45;
    reasons.push("20-day low breakdown");
  } else if (closeToLow < 1.015 && snapshot.changePct < 0) {
    score -= 0.25;
    reasons.push("pressing near 20-day low");
  }
  if (snapshot.sma20 > snapshot.sma50) score += 0.12;
  if (snapshot.sma20 < snapshot.sma50) score -= 0.12;

  return {
    symbol: snapshot.symbol,
    strategy: "canada_breakout",
    direction: score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral",
    strength: round(clamp(Math.abs(score), 0, 1), 4),
    reason: reasons.join("; "),
    referencePrice: snapshot.price,
    featureSnapshot: { ...baseFeatures(snapshot), canadaBreakoutScore: round(score, 4) },
  };
}
