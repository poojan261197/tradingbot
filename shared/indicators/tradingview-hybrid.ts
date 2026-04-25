export interface IndicatorBar {
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
  t?: string;
}

export type IndicatorBias = "bullish" | "bearish" | "neutral";
export type RiskLevel = "low" | "normal" | "high";
export type EntryDistance = "near" | "extended" | "far";

export interface QqeModSnapshot {
  available: boolean;
  primaryRsi: number | null;
  primaryDelta: number | null;
  secondaryRsi: number | null;
  secondaryDelta: number | null;
  primaryTrendLine: number | null;
  secondaryTrendLine: number | null;
  bollingerUpper: number | null;
  bollingerLower: number | null;
  upSignal: boolean;
  downSignal: boolean;
  bias: IndicatorBias;
}

export interface SslHybridSeries {
  baseline: Array<number | null>;
  upperChannel: Array<number | null>;
  lowerChannel: Array<number | null>;
  ssl1: Array<number | null>;
  ssl2: Array<number | null>;
  exitLine: Array<number | null>;
}

export interface SslHybridSnapshot {
  available: boolean;
  baseline: number | null;
  upperChannel: number | null;
  lowerChannel: number | null;
  ssl1: number | null;
  ssl2: number | null;
  exitLine: number | null;
  baselineBias: IndicatorBias;
  continuationBias: IndicatorBias;
  exitBias: IndicatorBias;
  riskLevel: RiskLevel;
  entryDistance: EntryDistance;
  atrPercentile: number | null;
  falseBreakoutWarning: boolean;
  baselineCross: IndicatorBias | "none";
  exitSignal: "exit_long" | "exit_short" | "none";
  series: SslHybridSeries;
}

export interface TradingViewIndicatorSnapshot {
  qqe: QqeModSnapshot;
  ssl: SslHybridSnapshot;
  qqeTimeframe: string | null;
  sslTimeframe: string | null;
  confluenceBias: IndicatorBias;
  confluenceScore: number;
  summary: string;
}

type NullableNumber = number | null;

const DEFAULT_QQE_OPTIONS = {
  primary: {
    rsiLength: 6,
    smoothing: 5,
    qqeFactor: 3.0,
  },
  secondary: {
    rsiLength: 6,
    smoothing: 5,
    qqeFactor: 1.61,
    threshold: 3.0,
  },
  bollingerLength: 50,
  bollingerMultiplier: 0.35,
} as const;

const DEFAULT_SSL_OPTIONS = {
  baselineLength: 60,
  ssl2Length: 5,
  exitLength: 15,
  atrLength: 14,
  atrMultiplier: 1.0,
  channelMultiplier: 0.2,
  atrContinuationCriteria: 0.9,
  riskLookback: 100,
  jurikPhase: 3,
  jurikPower: 1,
} as const;

export function computeTradingViewIndicatorSnapshot(params: {
  qqeBars: IndicatorBar[];
  sslBars: IndicatorBar[];
  qqeTimeframe?: string | null;
  sslTimeframe?: string | null;
}): TradingViewIndicatorSnapshot {
  const qqe = computeQqeMod(params.qqeBars);
  const ssl = computeSslHybrid(params.sslBars);
  const confluence = computeConfluenceBias(qqe, ssl);

  const summaryParts: string[] = [];
  if (qqe.available) {
    summaryParts.push(
      qqe.upSignal ? "QQE up" : qqe.downSignal ? "QQE down" : `QQE ${qqe.bias}`,
    );
  }
  if (ssl.available) {
    summaryParts.push(`SSL ${ssl.baselineBias}/${ssl.continuationBias}`);
    summaryParts.push(`${ssl.riskLevel} risk`);
    summaryParts.push(`${ssl.entryDistance} entry`);
  }

  return {
    qqe,
    ssl,
    qqeTimeframe: params.qqeTimeframe ?? null,
    sslTimeframe: params.sslTimeframe ?? null,
    confluenceBias: confluence.bias,
    confluenceScore: round(confluence.score, 4),
    summary: summaryParts.length > 0 ? summaryParts.join(" | ") : "No indicator context",
  };
}

export function computeQqeMod(
  bars: IndicatorBar[],
  options: Partial<typeof DEFAULT_QQE_OPTIONS> = {},
): QqeModSnapshot {
  const merged = {
    ...DEFAULT_QQE_OPTIONS,
    ...options,
    primary: {
      ...DEFAULT_QQE_OPTIONS.primary,
      ...(options.primary ?? {}),
    },
    secondary: {
      ...DEFAULT_QQE_OPTIONS.secondary,
      ...(options.secondary ?? {}),
    },
  };

  const closes = bars.map((bar) => bar.c);
  if (closes.length < Math.max(merged.bollingerLength, 60)) {
    return createUnavailableQqeSnapshot();
  }

  const primary = calculateQqeSeries(
    closes,
    merged.primary.rsiLength,
    merged.primary.smoothing,
    merged.primary.qqeFactor,
  );
  const secondary = calculateQqeSeries(
    closes,
    merged.secondary.rsiLength,
    merged.secondary.smoothing,
    merged.secondary.qqeFactor,
  );

  const lastIndex = closes.length - 1;
  const primaryRsi = primary.smoothedRsi[lastIndex];
  const secondaryRsi = secondary.smoothedRsi[lastIndex];
  const primaryTrendLine = primary.trendLine[lastIndex];
  const secondaryTrendLine = secondary.trendLine[lastIndex];
  const primaryCentered = centerOnFifty(primary.trendLine);
  const bollingerBasis = computeSma(primaryCentered, merged.bollingerLength);
  const bollingerDeviation = computeStdDev(primaryCentered, merged.bollingerLength).map((value) =>
    value == null ? null : value * merged.bollingerMultiplier,
  );
  const bollingerUpper = combineNullableSeries(bollingerBasis, bollingerDeviation, (basis, deviation) =>
    basis + deviation,
  );
  const bollingerLower = combineNullableSeries(bollingerBasis, bollingerDeviation, (basis, deviation) =>
    basis - deviation,
  );

  const primaryDelta = primaryRsi == null ? null : round(primaryRsi - 50, 4);
  const secondaryDelta = secondaryRsi == null ? null : round(secondaryRsi - 50, 4);
  const upper = bollingerUpper[lastIndex];
  const lower = bollingerLower[lastIndex];

  const upSignal =
    secondaryDelta != null &&
    primaryDelta != null &&
    upper != null &&
    secondaryDelta > merged.secondary.threshold &&
    primaryDelta > upper;
  const downSignal =
    secondaryDelta != null &&
    primaryDelta != null &&
    lower != null &&
    secondaryDelta < -merged.secondary.threshold &&
    primaryDelta < lower;

  let bias: IndicatorBias = "neutral";
  if (upSignal || (primaryDelta != null && secondaryDelta != null && primaryDelta > 0 && secondaryDelta > 0)) {
    bias = "bullish";
  } else if (
    downSignal ||
    (primaryDelta != null && secondaryDelta != null && primaryDelta < 0 && secondaryDelta < 0)
  ) {
    bias = "bearish";
  }

  return {
    available:
      primaryRsi != null &&
      secondaryRsi != null &&
      primaryTrendLine != null &&
      secondaryTrendLine != null,
    primaryRsi: primaryRsi == null ? null : round(primaryRsi, 4),
    primaryDelta,
    secondaryRsi: secondaryRsi == null ? null : round(secondaryRsi, 4),
    secondaryDelta,
    primaryTrendLine: primaryTrendLine == null ? null : round(primaryTrendLine, 4),
    secondaryTrendLine: secondaryTrendLine == null ? null : round(secondaryTrendLine, 4),
    bollingerUpper: upper == null ? null : round(upper, 4),
    bollingerLower: lower == null ? null : round(lower, 4),
    upSignal,
    downSignal,
    bias,
  };
}

export function computeSslHybrid(
  bars: IndicatorBar[],
  options: Partial<typeof DEFAULT_SSL_OPTIONS> = {},
): SslHybridSnapshot {
  const merged = { ...DEFAULT_SSL_OPTIONS, ...options };
  if (bars.length < Math.max(merged.riskLookback, merged.baselineLength + 10)) {
    return createUnavailableSslSnapshot(bars.length);
  }

  const opens = bars.map((bar) => bar.o);
  const highs = bars.map((bar) => bar.h);
  const lows = bars.map((bar) => bar.l);
  const closes = bars.map((bar) => bar.c);
  const trSeries = computeTrueRangeSeries(bars);
  const atrSeries = computeWma(trSeries, merged.atrLength);
  const baseline = computeHma(closes, merged.baselineLength);
  const baselineHigh = computeHma(highs, merged.baselineLength);
  const baselineLow = computeHma(lows, merged.baselineLength);
  const ssl2High = computeJma(highs, merged.ssl2Length, merged.jurikPhase, merged.jurikPower);
  const ssl2Low = computeJma(lows, merged.ssl2Length, merged.jurikPhase, merged.jurikPower);
  const exitHigh = computeHma(highs, merged.exitLength);
  const exitLow = computeHma(lows, merged.exitLength);
  const rangeEma = computeEma(trSeries, merged.baselineLength);

  const upperChannel = combineNullableSeries(
    baseline,
    rangeEma,
    (basis, range) => basis + range * merged.channelMultiplier,
  );
  const lowerChannel = combineNullableSeries(
    baseline,
    rangeEma,
    (basis, range) => basis - range * merged.channelMultiplier,
  );

  const ssl1 = computeSslLine(closes, baselineHigh, baselineLow);
  const ssl2 = computeSslLine(closes, ssl2High, ssl2Low);
  const exitLine = computeSslLine(closes, exitHigh, exitLow);

  const lastIndex = closes.length - 1;
  const latestClose = closes[lastIndex] ?? null;
  const latestOpen = opens[lastIndex] ?? null;
  const latestAtr = atrSeries[lastIndex];
  const latestBaseline = baseline[lastIndex];
  const latestUpper = upperChannel[lastIndex];
  const latestLower = lowerChannel[lastIndex];
  const latestSsl1 = ssl1[lastIndex];
  const latestSsl2 = ssl2[lastIndex];
  const latestExit = exitLine[lastIndex];

  const baselineBias =
    latestClose != null && latestUpper != null && latestClose > latestUpper
      ? "bullish"
      : latestClose != null && latestLower != null && latestClose < latestLower
        ? "bearish"
        : "neutral";
  const exitBias =
    latestClose != null && latestExit != null && latestClose > latestExit
      ? "bullish"
      : latestClose != null && latestExit != null && latestClose < latestExit
        ? "bearish"
        : "neutral";

  const upperHalf =
    latestClose != null && latestAtr != null ? latestClose + latestAtr * merged.atrContinuationCriteria : null;
  const lowerHalf =
    latestClose != null && latestAtr != null ? latestClose - latestAtr * merged.atrContinuationCriteria : null;

  const buyAtr =
    latestClose != null &&
    latestBaseline != null &&
    latestSsl2 != null &&
    lowerHalf != null &&
    lowerHalf < latestSsl2 &&
    latestClose > latestBaseline &&
    latestClose > latestSsl2;
  const sellAtr =
    latestClose != null &&
    latestBaseline != null &&
    latestSsl2 != null &&
    upperHalf != null &&
    upperHalf > latestSsl2 &&
    latestClose < latestBaseline &&
    latestClose < latestSsl2;
  const continuationBias: IndicatorBias = buyAtr ? "bullish" : sellAtr ? "bearish" : "neutral";

  const atrPercentile = computePercentRank(atrSeries, merged.riskLookback, lastIndex);
  const riskLevel: RiskLevel =
    atrPercentile != null && atrPercentile > 75
      ? "high"
      : atrPercentile != null && atrPercentile < 25
        ? "low"
        : "normal";

  const distanceFromBaseline =
    latestClose != null && latestBaseline != null && latestAtr != null && latestAtr > 0
      ? Math.abs(latestClose - latestBaseline) / latestAtr
      : null;
  const entryDistance: EntryDistance =
    distanceFromBaseline == null || distanceFromBaseline < 1
      ? "near"
      : distanceFromBaseline < 2
        ? "extended"
        : "far";

  const upperBand =
    latestClose != null && latestAtr != null ? latestClose + latestAtr * merged.atrMultiplier : null;
  const lowerBand =
    latestClose != null && latestAtr != null ? latestClose - latestAtr * merged.atrMultiplier : null;
  const falseBreakoutWarning =
    latestClose != null &&
    latestOpen != null &&
    latestAtr != null &&
    latestBaseline != null &&
    upperBand != null &&
    lowerBand != null &&
    Math.abs(latestClose - latestOpen) > latestAtr &&
    upperBand > latestBaseline &&
    lowerBand < latestBaseline;

  const previousClose = closes[lastIndex - 1] ?? null;
  const previousUpper = upperChannel[lastIndex - 1] ?? null;
  const previousLower = lowerChannel[lastIndex - 1] ?? null;
  const previousExit = exitLine[lastIndex - 1] ?? null;
  const baselineCross =
    previousClose != null && latestClose != null && previousUpper != null && latestUpper != null
      ? previousClose <= previousUpper && latestClose > latestUpper
        ? "bullish"
        : previousLower != null && latestLower != null && previousClose >= previousLower && latestClose < latestLower
          ? "bearish"
          : "none"
      : "none";
  const exitSignal =
    previousClose != null && latestClose != null && previousExit != null && latestExit != null
      ? previousClose >= previousExit && latestClose < latestExit
        ? "exit_long"
        : previousClose <= previousExit && latestClose > latestExit
          ? "exit_short"
          : "none"
      : "none";

  return {
    available:
      latestBaseline != null &&
      latestUpper != null &&
      latestLower != null &&
      latestSsl1 != null &&
      latestSsl2 != null &&
      latestExit != null,
    baseline: latestBaseline == null ? null : round(latestBaseline, 4),
    upperChannel: latestUpper == null ? null : round(latestUpper, 4),
    lowerChannel: latestLower == null ? null : round(latestLower, 4),
    ssl1: latestSsl1 == null ? null : round(latestSsl1, 4),
    ssl2: latestSsl2 == null ? null : round(latestSsl2, 4),
    exitLine: latestExit == null ? null : round(latestExit, 4),
    baselineBias,
    continuationBias,
    exitBias,
    riskLevel,
    entryDistance,
    atrPercentile: atrPercentile == null ? null : round(atrPercentile, 2),
    falseBreakoutWarning,
    baselineCross,
    exitSignal,
    series: {
      baseline,
      upperChannel,
      lowerChannel,
      ssl1,
      ssl2,
      exitLine,
    },
  };
}

function calculateQqeSeries(
  closes: number[],
  rsiLength: number,
  smoothingFactor: number,
  qqeFactor: number,
): {
  smoothedRsi: Array<number | null>;
  trendLine: Array<number | null>;
} {
  const wildersLength = Math.max(1, rsiLength * 2 - 1);
  const rsi = computeRsi(closes, rsiLength);
  const smoothedRsi = computeEma(rsi, smoothingFactor);
  const atrRsi: Array<number | null> = closes.map((_, index) => {
    if (index === 0) return null;
    const current = smoothedRsi[index];
    const previous = smoothedRsi[index - 1];
    if (current == null || previous == null) return null;
    return Math.abs(previous - current);
  });
  const smoothedAtrRsi = computeEma(atrRsi, wildersLength);
  const dynamicAtrRsi = smoothedAtrRsi.map((value) => (value == null ? null : value * qqeFactor));

  const longBand: Array<number | null> = Array(closes.length).fill(null);
  const shortBand: Array<number | null> = Array(closes.length).fill(null);
  const trendDirection: Array<number> = Array(closes.length).fill(0);
  const trendLine: Array<number | null> = Array(closes.length).fill(null);

  for (let index = 0; index < closes.length; index++) {
    const rsiValue = smoothedRsi[index];
    const delta = dynamicAtrRsi[index];
    if (rsiValue == null || delta == null) {
      continue;
    }

    const nextShortBand = rsiValue + delta;
    const nextLongBand = rsiValue - delta;
    const previousRsi = smoothedRsi[index - 1];
    const previousLongBand = index > 0 ? longBand[index - 1] : null;
    const previousShortBand = index > 0 ? shortBand[index - 1] : null;

    const currentLongBand =
      previousRsi != null &&
      previousLongBand != null &&
      previousRsi > previousLongBand &&
      rsiValue > previousLongBand
        ? Math.max(previousLongBand, nextLongBand)
        : nextLongBand;
    const currentShortBand =
      previousRsi != null &&
      previousShortBand != null &&
      previousRsi < previousShortBand &&
      rsiValue < previousShortBand
        ? Math.min(previousShortBand, nextShortBand)
        : nextShortBand;
    longBand[index] = currentLongBand;
    shortBand[index] = currentShortBand;

    const crossedShort =
      index > 0 &&
      previousShortBand != null &&
      previousRsi != null &&
      crossed(previousRsi, rsiValue, previousShortBand, currentShortBand);
    const crossedLong =
      index > 0 &&
      previousLongBand != null &&
      previousRsi != null &&
      crossed(previousLongBand, currentLongBand, previousRsi, rsiValue);

    if (crossedShort) {
      trendDirection[index] = 1;
    } else if (crossedLong) {
      trendDirection[index] = -1;
    } else {
      trendDirection[index] = index > 0 ? trendDirection[index - 1] : 0;
    }

    trendLine[index] = trendDirection[index] === 1 ? longBand[index] : shortBand[index];
  }

  return {
    smoothedRsi,
    trendLine,
  };
}

function computeSslLine(
  closes: number[],
  highSeries: Array<number | null>,
  lowSeries: Array<number | null>,
): Array<number | null> {
  const result: Array<number | null> = Array(closes.length).fill(null);
  let hlv = 0;
  for (let index = 0; index < closes.length; index++) {
    const highValue = highSeries[index];
    const lowValue = lowSeries[index];
    const close = closes[index];
    if (highValue == null || lowValue == null) {
      continue;
    }
    if (close > highValue) {
      hlv = 1;
    } else if (close < lowValue) {
      hlv = -1;
    }
    result[index] = hlv < 0 ? highValue : lowValue;
  }
  return result;
}

function computeTrueRangeSeries(bars: IndicatorBar[]): number[] {
  return bars.map((bar, index) => {
    if (index === 0) return bar.h - bar.l;
    const previousClose = bars[index - 1]?.c ?? bar.c;
    return Math.max(bar.h - bar.l, Math.abs(bar.h - previousClose), Math.abs(bar.l - previousClose));
  });
}

function computeConfluenceBias(qqe: QqeModSnapshot, ssl: SslHybridSnapshot): {
  bias: IndicatorBias;
  score: number;
} {
  let score = 0;

  if (qqe.upSignal) score += 0.45;
  if (qqe.downSignal) score -= 0.45;
  if (qqe.bias === "bullish") score += 0.2;
  if (qqe.bias === "bearish") score -= 0.2;

  if (ssl.baselineBias === "bullish") score += 0.3;
  if (ssl.baselineBias === "bearish") score -= 0.3;
  if (ssl.continuationBias === "bullish") score += 0.25;
  if (ssl.continuationBias === "bearish") score -= 0.25;

  if (ssl.riskLevel === "high") score *= 0.7;
  if (ssl.entryDistance === "far") score *= 0.75;

  return {
    bias: score > 0.35 ? "bullish" : score < -0.35 ? "bearish" : "neutral",
    score: clamp(score, -1, 1),
  };
}

function createUnavailableQqeSnapshot(): QqeModSnapshot {
  return {
    available: false,
    primaryRsi: null,
    primaryDelta: null,
    secondaryRsi: null,
    secondaryDelta: null,
    primaryTrendLine: null,
    secondaryTrendLine: null,
    bollingerUpper: null,
    bollingerLower: null,
    upSignal: false,
    downSignal: false,
    bias: "neutral",
  };
}

function createUnavailableSslSnapshot(length: number): SslHybridSnapshot {
  const blankSeries = Array<number | null>(length).fill(null);
  return {
    available: false,
    baseline: null,
    upperChannel: null,
    lowerChannel: null,
    ssl1: null,
    ssl2: null,
    exitLine: null,
    baselineBias: "neutral",
    continuationBias: "neutral",
    exitBias: "neutral",
    riskLevel: "normal",
    entryDistance: "near",
    atrPercentile: null,
    falseBreakoutWarning: false,
    baselineCross: "none",
    exitSignal: "none",
    series: {
      baseline: blankSeries,
      upperChannel: [...blankSeries],
      lowerChannel: [...blankSeries],
      ssl1: [...blankSeries],
      ssl2: [...blankSeries],
      exitLine: [...blankSeries],
    },
  };
}

function centerOnFifty(values: Array<number | null>): Array<number | null> {
  return values.map((value) => (value == null ? null : value - 50));
}

function combineNullableSeries(
  left: Array<number | null>,
  right: Array<number | null>,
  combine: (leftValue: number, rightValue: number) => number,
): Array<number | null> {
  return left.map((leftValue, index) => {
    const rightValue = right[index];
    if (leftValue == null || rightValue == null) return null;
    return combine(leftValue, rightValue);
  });
}

function computeRsi(values: number[], length: number): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  if (values.length <= length) return result;

  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= length; index++) {
    const delta = values[index]! - values[index - 1]!;
    gains += Math.max(delta, 0);
    losses += Math.max(-delta, 0);
  }

  let averageGain = gains / length;
  let averageLoss = losses / length;
  result[length] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);

  for (let index = length + 1; index < values.length; index++) {
    const delta = values[index]! - values[index - 1]!;
    averageGain = (averageGain * (length - 1) + Math.max(delta, 0)) / length;
    averageLoss = (averageLoss * (length - 1) + Math.max(-delta, 0)) / length;
    result[index] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
  }

  return result;
}

function computeSma(values: Array<number | null>, length: number): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  for (let index = 0; index < values.length; index++) {
    const start = index - length + 1;
    if (start < 0) continue;
    const window = values.slice(start, index + 1);
    if (window.some((value) => value == null)) continue;
    const numericWindow = window as number[];
    const total = numericWindow.reduce((sum, value) => sum + value, 0);
    result[index] = total / length;
  }
  return result;
}

function computeStdDev(values: Array<number | null>, length: number): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  const sma = computeSma(values, length);
  for (let index = 0; index < values.length; index++) {
    const mean = sma[index];
    const start = index - length + 1;
    if (mean == null || start < 0) continue;
    const window = values.slice(start, index + 1);
    if (window.some((value) => value == null)) continue;
    const numericWindow = window as number[];
    const variance =
      numericWindow.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / length;
    result[index] = Math.sqrt(variance);
  }
  return result;
}

function computeEma(values: Array<number | null>, length: number): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  const alpha = 2 / (length + 1);
  let previous: number | null = null;
  for (let index = 0; index < values.length; index++) {
    const current = values[index];
    if (current == null) continue;
    previous = previous == null ? current : current * alpha + previous * (1 - alpha);
    result[index] = previous;
  }
  return result;
}

function computeWma(values: Array<number | null>, length: number): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  const denominator = (length * (length + 1)) / 2;
  for (let index = 0; index < values.length; index++) {
    const start = index - length + 1;
    if (start < 0) continue;
    const window = values.slice(start, index + 1);
    if (window.some((value) => value == null)) continue;
    let weighted = 0;
    for (let offset = 0; offset < window.length; offset++) {
      weighted += (window[offset] ?? 0) * (offset + 1);
    }
    result[index] = weighted / denominator;
  }
  return result;
}

function computeHma(values: number[], length: number): Array<number | null> {
  const boxed = values.map((value) => value as number | null);
  const half = Math.max(1, Math.floor(length / 2));
  const sqrtLength = Math.max(1, Math.round(Math.sqrt(length)));
  const halfWma = computeWma(boxed, half);
  const fullWma = computeWma(boxed, length);
  const deltaSeries = boxed.map((_, index) => {
    const halfValue = halfWma[index];
    const fullValue = fullWma[index];
    if (halfValue == null || fullValue == null) return null;
    return halfValue * 2 - fullValue;
  });
  return computeWma(deltaSeries, sqrtLength);
}

function computeJma(
  values: number[],
  length: number,
  phase: number,
  power: number,
): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  const phaseRatio = phase < -100 ? 0.5 : phase > 100 ? 2.5 : phase / 100 + 1.5;
  const beta = 0.45 * Math.max(length - 1, 1) / (0.45 * Math.max(length - 1, 1) + 2);
  const alpha = Math.pow(beta, power);
  let e0 = 0;
  let e1 = 0;
  let e2 = 0;
  let jma = values[0] ?? 0;

  for (let index = 0; index < values.length; index++) {
    const source = values[index] ?? 0;
    if (index === 0) {
      e0 = source;
      e1 = 0;
      e2 = 0;
      jma = source;
      result[index] = jma;
      continue;
    }
    e0 = (1 - alpha) * source + alpha * e0;
    e1 = (source - e0) * (1 - beta) + beta * e1;
    e2 = (e0 + phaseRatio * e1 - jma) * Math.pow(1 - alpha, 2) + Math.pow(alpha, 2) * e2;
    jma = e2 + jma;
    result[index] = jma;
  }

  return result;
}

function computePercentRank(
  values: Array<number | null>,
  lookback: number,
  index: number,
): number | null {
  const current = values[index];
  if (current == null) return null;
  const start = Math.max(0, index - lookback + 1);
  const window = values.slice(start, index + 1).filter((value): value is number => value != null);
  if (window.length < 2) return null;
  const lessOrEqual = window.filter((value) => value <= current + 1e-12).length;
  return ((lessOrEqual - 1) / (window.length - 1)) * 100;
}

function crossed(
  previousLeft: number,
  currentLeft: number,
  previousRight: number,
  currentRight: number,
): boolean {
  const previousDelta = previousLeft - previousRight;
  const currentDelta = currentLeft - currentRight;
  return (previousDelta <= 0 && currentDelta > 0) || (previousDelta >= 0 && currentDelta < 0);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
