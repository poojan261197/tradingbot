export interface RegimeBar {
  high: number;
  low: number;
  close: number;
  timestamp?: string;
}

export interface MarketRegimeSnapshot {
  symbol: string;
  regime: "trending" | "ranging" | "uncertain";
  volatility: "high" | "normal" | "low";
  trend: "bullish" | "bearish" | "sideways";
  adx: number;
  plusDI: number;
  minusDI: number;
  atr: number;
  atrPercent: number;
  confidence: number;
  positionSizeMultiplier: number;
  strategyMultipliers: Record<string, number>;
  summary: string;
  updatedAt: string;
}

export interface StrategyCompatibility {
  allowed: boolean;
  reason: string | null;
}

const DEFAULT_LOOKBACK = clampInt(process.env.REGIME_LOOKBACK_DAYS, 20, 10, 50);
const HIGH_VOL_THRESHOLD = clampFloat(
  process.env.VOLATILITY_THRESHOLD,
  0.025,
  0.005,
  0.2,
);
const LOW_VOL_THRESHOLD = Math.max(0.003, HIGH_VOL_THRESHOLD * 0.55);
const TRENDING_ADX_THRESHOLD = 25;
const RANGING_ADX_THRESHOLD = 18;
const OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH = clampFloat(
  process.env.OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH,
  0.75,
  0.3,
  1,
);
const BLOCK_MEAN_REVERSION_IN_UNCERTAIN = (() => {
  const raw = (process.env.BLOCK_MEAN_REVERSION_IN_UNCERTAIN ?? "true").trim().toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "no";
})();

function clampFloat(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = parseInt(raw ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function createDefaultMultipliers(): Record<string, number> {
  return {
    momentum: 1,
    sentiment: 1,
    mean_reversion: 1,
    options: 1,
  };
}

function calculateAtr(bars: RegimeBar[], period: number): number {
  if (bars.length < 2) return 0;

  const trValues: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const current = bars[i]!;
    const previous = bars[i - 1]!;
    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close),
    );
    trValues.push(tr);
  }

  const sample = trValues.slice(-Math.min(period, trValues.length));
  if (sample.length === 0) return 0;
  return sample.reduce((sum, value) => sum + value, 0) / sample.length;
}

function calculateAdx(
  bars: RegimeBar[],
  period: number,
): { adx: number; plusDI: number; minusDI: number } {
  if (bars.length < period * 2) {
    return { adx: 0, plusDI: 0, minusDI: 0 };
  }

  const trValues: number[] = [];
  const plusDmValues: number[] = [];
  const minusDmValues: number[] = [];

  for (let i = 1; i < bars.length; i++) {
    const current = bars[i]!;
    const previous = bars[i - 1]!;

    const upMove = current.high - previous.high;
    const downMove = previous.low - current.low;

    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close),
    );

    trValues.push(tr);
    plusDmValues.push(plusDm);
    minusDmValues.push(minusDm);
  }

  let smoothedTr = trValues.slice(0, period).reduce((sum, value) => sum + value, 0);
  let smoothedPlusDm = plusDmValues.slice(0, period).reduce((sum, value) => sum + value, 0);
  let smoothedMinusDm = minusDmValues.slice(0, period).reduce((sum, value) => sum + value, 0);

  const dxValues: number[] = [];

  for (let i = period; i < trValues.length; i++) {
    if (i > period) {
      smoothedTr = smoothedTr - smoothedTr / period + trValues[i]!;
      smoothedPlusDm = smoothedPlusDm - smoothedPlusDm / period + plusDmValues[i]!;
      smoothedMinusDm = smoothedMinusDm - smoothedMinusDm / period + minusDmValues[i]!;
    }

    if (smoothedTr <= 0) continue;

    const plusDI = (100 * smoothedPlusDm) / smoothedTr;
    const minusDI = (100 * smoothedMinusDm) / smoothedTr;
    const diSum = plusDI + minusDI;
    const dx = diSum > 0 ? (100 * Math.abs(plusDI - minusDI)) / diSum : 0;
    dxValues.push(dx);
  }

  if (dxValues.length === 0) {
    return { adx: 0, plusDI: 0, minusDI: 0 };
  }

  const adxWindow = dxValues.slice(-Math.min(period, dxValues.length));
  const adx = adxWindow.reduce((sum, value) => sum + value, 0) / adxWindow.length;
  const plusDI = smoothedTr > 0 ? (100 * smoothedPlusDm) / smoothedTr : 0;
  const minusDI = smoothedTr > 0 ? (100 * smoothedMinusDm) / smoothedTr : 0;

  return {
    adx: round(adx),
    plusDI: round(plusDI),
    minusDI: round(minusDI),
  };
}

export function classifyMarketRegime(
  symbol: string,
  bars: RegimeBar[],
  updatedAt: string = new Date().toISOString(),
): MarketRegimeSnapshot {
  const cleanBars = bars.filter(
    (bar) => Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.close),
  );
  const latest = cleanBars[cleanBars.length - 1];

  if (!latest || cleanBars.length < DEFAULT_LOOKBACK + 5) {
    return {
      symbol,
      regime: "uncertain",
      volatility: "normal",
      trend: "sideways",
      adx: 0,
      plusDI: 0,
      minusDI: 0,
      atr: 0,
      atrPercent: 0,
      confidence: 0,
      positionSizeMultiplier: 0.7,
      strategyMultipliers: {
        momentum: 0.9,
        sentiment: 0.9,
        mean_reversion: 0.9,
        options: 0.9,
      },
      summary: "Insufficient data",
      updatedAt,
    };
  }

  const atr = calculateAtr(cleanBars, DEFAULT_LOOKBACK);
  const atrPercent = latest.close > 0 ? atr / latest.close : 0;
  const { adx, plusDI, minusDI } = calculateAdx(cleanBars, Math.min(14, DEFAULT_LOOKBACK));

  let trend: MarketRegimeSnapshot["trend"] = "sideways";
  if (plusDI > minusDI + 2) trend = "bullish";
  if (minusDI > plusDI + 2) trend = "bearish";

  let regime: MarketRegimeSnapshot["regime"] = "uncertain";
  if (adx >= TRENDING_ADX_THRESHOLD) regime = "trending";
  else if (adx <= RANGING_ADX_THRESHOLD) regime = "ranging";

  let volatility: MarketRegimeSnapshot["volatility"] = "normal";
  if (atrPercent >= HIGH_VOL_THRESHOLD) volatility = "high";
  else if (atrPercent <= LOW_VOL_THRESHOLD) volatility = "low";

  const strategyMultipliers = createDefaultMultipliers();
  let positionSizeMultiplier = 1;

  if (regime === "trending") {
    strategyMultipliers.momentum *= 1.25;
    strategyMultipliers.sentiment *= 1.1;
    strategyMultipliers.mean_reversion *= 0.65;
    positionSizeMultiplier *= 0.95;
  } else if (regime === "ranging") {
    strategyMultipliers.mean_reversion *= 1.2;
    strategyMultipliers.options *= 1.05;
    strategyMultipliers.momentum *= 0.85;
    positionSizeMultiplier *= 1;
  } else {
    strategyMultipliers.momentum *= 0.9;
    strategyMultipliers.sentiment *= 0.9;
    strategyMultipliers.mean_reversion *= 0.9;
    strategyMultipliers.options *= 0.9;
    positionSizeMultiplier *= 0.7;
  }

  if (volatility === "high") {
    strategyMultipliers.momentum *= 0.95;
    strategyMultipliers.mean_reversion *= 0.9;
    strategyMultipliers.options *= 1.1;
    positionSizeMultiplier *= 0.75;
  } else if (volatility === "low") {
    strategyMultipliers.mean_reversion *= 1.05;
    strategyMultipliers.momentum *= 0.95;
    strategyMultipliers.options *= 0.95;
    positionSizeMultiplier *= 0.9;
  }

  const confidence = Math.min(
    1,
    0.35 + Math.min(adx / 50, 0.45) + Math.min(Math.abs(atrPercent - HIGH_VOL_THRESHOLD) / HIGH_VOL_THRESHOLD, 0.2),
  );

  const trendLabel = regime === "trending" ? `${trend} trend` : regime;
  const summary = `${toTitleCase(trendLabel)} | ${toTitleCase(volatility)} vol`;

  return {
    symbol,
    regime,
    volatility,
    trend,
    adx,
    plusDI,
    minusDI,
    atr: round(atr, 4),
    atrPercent: round(atrPercent, 4),
    confidence: round(confidence),
    positionSizeMultiplier: round(Math.max(0.45, Math.min(1.1, positionSizeMultiplier))),
    strategyMultipliers: Object.fromEntries(
      Object.entries(strategyMultipliers).map(([key, value]) => [key, round(value, 3)]),
    ),
    summary,
    updatedAt,
  };
}

export function getRegimeAdjustedWeight(
  baseWeight: number,
  strategy: string,
  regime: MarketRegimeSnapshot | null | undefined,
): number {
  if (!regime) return baseWeight;
  const multiplier = regime.strategyMultipliers[strategy] ?? 1;
  return baseWeight * multiplier;
}

export function getRegimePositionSizeMultiplier(
  regime: MarketRegimeSnapshot | null | undefined,
): number {
  if (!regime) return 1;
  return regime.positionSizeMultiplier;
}

export function assessStrategyCompatibility(
  strategy: string,
  regime: MarketRegimeSnapshot | null | undefined,
  signalStrength = 0,
): StrategyCompatibility {
  if (!regime) {
    return { allowed: true, reason: null };
  }

  if (BLOCK_MEAN_REVERSION_IN_UNCERTAIN && strategy === "mean_reversion" && regime.regime === "uncertain") {
    return {
      allowed: false,
      reason: "Mean reversion blocked in uncertain regime",
    };
  }

  if (strategy === "mean_reversion" && (regime.regime === "trending" || regime.volatility === "high")) {
    return {
      allowed: false,
      reason: `Mean reversion disabled during ${regime.regime} / ${regime.volatility}-volatility conditions`,
    };
  }

  if (strategy === "momentum" && regime.regime === "ranging" && regime.trend === "sideways") {
    return {
      allowed: false,
      reason: "Momentum disabled in sideways ranging conditions",
    };
  }

  if (
    strategy === "options" &&
    regime.regime === "uncertain" &&
    regime.confidence < 0.5 &&
    signalStrength < OPTIONS_UNCERTAIN_MIN_SIGNAL_STRENGTH
  ) {
    return {
      allowed: false,
      reason: "Options entries paused while regime confidence is low",
    };
  }

  return { allowed: true, reason: null };
}

function toTitleCase(value: string): string {
  return value
    .split(/[\s_]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
