import type { MarketRegimeSnapshot } from "./regime/market-regime";

export type GateStrategy = "momentum" | "mean_reversion" | "sentiment" | "options" | string;
export type GateDirection = "bullish" | "bearish" | "neutral";

export interface GatePriceSnapshot {
  rsi: number;
  changePct: number;
  volume: number;
  volumeRatio?: number;
}

export interface StrategyGateAssessment {
  allowed: boolean;
  reason: string | null;
  code: GateCounterKey;
}

// Default empty — operators set EXCLUDED_SYMBOLS=SYM1,SYM2 to exclude specific tickers
const DEFAULT_EXCLUDED_SYMBOLS: string[] = [];

export const GATE_COUNTER_KEYS = [
  "rejected_mean_reversion_uncertain_high",
  "rejected_momentum_uncertain_high",
  "rejected_momentum_strict_rsi",
  "rejected_momentum_strict_volume",
  "rejected_momentum_strict_daychange",
  "rejected_excluded_symbol",
  "rejected_regime_confidence_too_low",
  "passed_all_gates",
] as const;

export type GateCounterKey = (typeof GATE_COUNTER_KEYS)[number];
export type GateCounters = Record<GateCounterKey, number>;

function parseEnvBool(key: string, fallback: boolean): boolean {
  const raw = process.env[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function parseEnvFloat(key: string, fallback: number, bounds?: { min?: number; max?: number }): number {
  const n = Number(process.env[key]);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(bounds?.max ?? n, Math.max(bounds?.min ?? n, n));
}

export function createGateCounters(): GateCounters {
  return Object.fromEntries(GATE_COUNTER_KEYS.map((key) => [key, 0])) as GateCounters;
}

export function incrementGateCounter(counters: GateCounters, code: GateCounterKey): void {
  counters[code] = (counters[code] ?? 0) + 1;
}

function parseSymbolCsv(raw: string | undefined, fallback: string[]): string[] {
  if (raw == null) return [...fallback];
  if (raw.trim() === "") return [];
  return raw
    .split(",")
    .map((symbol) => symbol.trim().toUpperCase().replace(/[^A-Z0-9./&-]/g, ""))
    .filter(Boolean);
}

export function getExcludedSymbols(): Set<string> {
  const explicit = process.env.EXCLUDED_SYMBOLS;
  const primary = parseSymbolCsv(explicit, DEFAULT_EXCLUDED_SYMBOLS);
  const legacy = explicit == null ? parseSymbolCsv(process.env.SYMBOL_EXCLUSION_LIST, []) : [];
  return new Set([...primary, ...legacy]);
}

export function isSymbolExcluded(symbol: string): boolean {
  return getExcludedSymbols().has(symbol.trim().toUpperCase());
}

export function isUncertainHighRegime(regime: MarketRegimeSnapshot | null | undefined): boolean {
  return regime?.regime === "uncertain" && regime.volatility === "high";
}

export function resolveVolumeRatio(price: GatePriceSnapshot): number {
  if (Number.isFinite(price.volumeRatio) && price.volumeRatio != null && price.volumeRatio > 0) {
    return price.volumeRatio;
  }
  // Fallback: raw volume treated as absolute; operators can tune with MOMENTUM_STRICT_VOLUME_RATIO_MIN
  if (!Number.isFinite(price.volume) || price.volume <= 0) return 1;
  return price.volume;
}

function assessStrictMomentum(price: GatePriceSnapshot, direction: GateDirection): StrategyGateAssessment {
  const volumeRatio = resolveVolumeRatio(price);
  const changePct = Number(price.changePct);
  const rsi = Number(price.rsi);
  const volumeMin = parseEnvFloat("MOMENTUM_STRICT_VOLUME_RATIO_MIN", 0, { min: 0 });
  const longRsiMin = parseEnvFloat("MOMENTUM_STRICT_RSI_LONG_MIN", 45, { min: 0, max: 100 });
  const longRsiMax = parseEnvFloat("MOMENTUM_STRICT_RSI_LONG_MAX", 75, { min: 0, max: 100 });
  const shortRsiMin = parseEnvFloat("MOMENTUM_STRICT_RSI_SHORT_MIN", 25, { min: 0, max: 100 });
  const shortRsiMax = parseEnvFloat("MOMENTUM_STRICT_RSI_SHORT_MAX", 55, { min: 0, max: 100 });
  const dayChangeMin = parseEnvFloat("MOMENTUM_STRICT_DAYCHANGE_MIN", 0, { min: 0 });
  const dayChangeMax = parseEnvFloat("MOMENTUM_STRICT_DAYCHANGE_MAX", 10, { min: 0 });

  if (volumeMin > 0 && volumeRatio <= volumeMin) {
    return {
      allowed: false,
      code: "rejected_momentum_strict_volume",
      reason: `Momentum strict: volume ratio ${volumeRatio.toFixed(2)}x below ${volumeMin.toFixed(2)}x minimum`,
    };
  }

  if (direction === "bullish") {
    if (rsi < longRsiMin || rsi > longRsiMax) {
      return {
        allowed: false,
        code: "rejected_momentum_strict_rsi",
        reason: `Momentum strict: long RSI ${rsi.toFixed(1)} outside [${longRsiMin}, ${longRsiMax}]`,
      };
    }
    if (dayChangeMin > 0 && (changePct < dayChangeMin || changePct > dayChangeMax)) {
      return {
        allowed: false,
        code: "rejected_momentum_strict_daychange",
        reason: `Momentum strict: long day change ${changePct.toFixed(2)}% outside [${dayChangeMin}%, ${dayChangeMax}%]`,
      };
    }
  } else if (direction === "bearish") {
    if (rsi < shortRsiMin || rsi > shortRsiMax) {
      return {
        allowed: false,
        code: "rejected_momentum_strict_rsi",
        reason: `Momentum strict: short RSI ${rsi.toFixed(1)} outside [${shortRsiMin}, ${shortRsiMax}]`,
      };
    }
    if (dayChangeMin > 0 && (changePct > -dayChangeMin || changePct < -dayChangeMax)) {
      return {
        allowed: false,
        code: "rejected_momentum_strict_daychange",
        reason: `Momentum strict: short day change ${changePct.toFixed(2)}% outside [-${dayChangeMax}%, -${dayChangeMin}%]`,
      };
    }
  } else {
    return {
      allowed: false,
      code: "rejected_momentum_strict_daychange",
      reason: "Momentum strict: neutral signals blocked",
    };
  }

  return { allowed: true, reason: null, code: "passed_all_gates" };
}

export function assessConfiguredStrategyGate(params: {
  symbol: string;
  strategy: GateStrategy;
  direction: GateDirection;
  price: GatePriceSnapshot;
  regime: MarketRegimeSnapshot | null | undefined;
}): StrategyGateAssessment {
  const symbol = params.symbol.trim().toUpperCase();

  if (isSymbolExcluded(symbol)) {
    return {
      allowed: false,
      code: "rejected_excluded_symbol",
      reason: `Symbol excluded: ${symbol}`,
    };
  }

  if (
    params.strategy === "mean_reversion" &&
    parseEnvBool("GATE_MEAN_REVERSION_UNCERTAIN_HIGH", true) &&
    isUncertainHighRegime(params.regime)
  ) {
    return {
      allowed: false,
      code: "rejected_mean_reversion_uncertain_high",
      reason: "Mean reversion gated: uncertain + high-volatility regime",
    };
  }

  if (
    params.strategy === "momentum" &&
    parseEnvBool("GATE_MOMENTUM_UNCERTAIN_HIGH", false) &&
    isUncertainHighRegime(params.regime)
  ) {
    return {
      allowed: false,
      code: "rejected_momentum_uncertain_high",
      reason: "Momentum gated: uncertain + high-volatility regime",
    };
  }

  if (params.strategy === "momentum" && parseEnvBool("MOMENTUM_STRICT_MODE", false)) {
    return assessStrictMomentum(params.price, params.direction);
  }

  const regimeMinConfidence = parseEnvFloat("REGIME_MIN_CONFIDENCE", 0, { min: 0, max: 1 });
  if (
    regimeMinConfidence > 0 &&
    params.regime != null &&
    Number.isFinite(params.regime.confidence) &&
    params.regime.confidence < regimeMinConfidence
  ) {
    return {
      allowed: false,
      code: "rejected_regime_confidence_too_low",
      reason: `Regime confidence ${(params.regime.confidence * 100).toFixed(0)}% below ${(regimeMinConfidence * 100).toFixed(0)}% minimum`,
    };
  }

  return { allowed: true, reason: null, code: "passed_all_gates" };
}
