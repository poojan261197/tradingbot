import type { MarketRegime } from "./regime-detector";

export type ResearchStrategyId =
  | "relative_strength_rotation"
  | "opening_range_breakout"
  | "earnings_drift"
  | "vix_mean_reversion"
  | "statistical_pairs_trading";

export interface StrategySizingInput {
  strategy: ResearchStrategyId;
  accountEquity: number;
  regime: MarketRegime;
  stopDistancePct?: number;
}

export interface StrategySizingDecision {
  strategy: ResearchStrategyId;
  accountEquity: number;
  allowed: boolean;
  maxPositionPct: number;
  maxPositionUsd: number;
  maxTotalExposurePct: number;
  maxTotalExposureUsd: number;
  riskPerTradePct: number | null;
  maxSimultaneousPositions: number;
  perLegPct: number | null;
  notes: string[];
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function dollars(accountEquity: number, pct: number): number {
  return round(Math.max(0, accountEquity) * Math.max(0, pct), 2);
}

function emptyDecision(input: StrategySizingInput, note: string): StrategySizingDecision {
  return {
    strategy: input.strategy,
    accountEquity: input.accountEquity,
    allowed: false,
    maxPositionPct: 0,
    maxPositionUsd: 0,
    maxTotalExposurePct: 0,
    maxTotalExposureUsd: 0,
    riskPerTradePct: null,
    maxSimultaneousPositions: 0,
    perLegPct: null,
    notes: [note],
  };
}

function applyCrisisGate(input: StrategySizingInput): StrategySizingDecision | null {
  if (input.regime.volatility !== "crisis") return null;
  return emptyDecision(input, "Crisis regime: all candidate strategies size to cash.");
}

export function sizeCandidateStrategy(input: StrategySizingInput): StrategySizingDecision {
  if (!Number.isFinite(input.accountEquity) || input.accountEquity <= 0) {
    return emptyDecision(input, "Account equity must be positive.");
  }
  const crisis = applyCrisisGate(input);
  if (crisis) return crisis;

  const notes: string[] = [];
  let maxPositionPct = 0;
  let maxTotalExposurePct = 0;
  let riskPerTradePct: number | null = null;
  let maxSimultaneousPositions = 0;
  let perLegPct: number | null = null;

  switch (input.strategy) {
    case "relative_strength_rotation": {
      const choppyScale = input.regime.trend === "sideways" || input.regime.breadth === "neutral" ? 0.5 : 1;
      maxPositionPct = 0.05 * choppyScale;
      maxTotalExposurePct = 0.25 * choppyScale;
      maxSimultaneousPositions = 5;
      notes.push("Quarter-Kelly research cap; 5% per position and 25% total exposure before regime scaling.");
      if (choppyScale < 1) notes.push("Scaled down 50% in sideways/choppy market.");
      break;
    }
    case "opening_range_breakout": {
      riskPerTradePct = 0.005;
      const stopDistance = Math.max(0, input.stopDistancePct ?? 0);
      maxPositionPct = stopDistance > 0 ? Math.min(0.1, riskPerTradePct / stopDistance) : 0;
      maxTotalExposurePct = maxPositionPct * 3;
      maxSimultaneousPositions = 3;
      notes.push("Risk per ORB trade is 0.5% of account.");
      if (stopDistance <= 0) notes.push("No stop distance supplied; position notional cannot be calculated.");
      break;
    }
    case "earnings_drift": {
      riskPerTradePct = 0.01;
      maxPositionPct = 0.05;
      maxTotalExposurePct = 0.1;
      maxSimultaneousPositions = 2;
      notes.push("Risk per earnings trade is 1%; max two simultaneous earnings positions.");
      break;
    }
    case "vix_mean_reversion": {
      maxPositionPct = 0.02;
      maxTotalExposurePct = 0.02;
      maxSimultaneousPositions = 1;
      notes.push("Tail-risk strategy capped at 2% of account.");
      break;
    }
    case "statistical_pairs_trading": {
      perLegPct = 0.05;
      maxPositionPct = 0.1;
      maxTotalExposurePct = 0.3;
      maxSimultaneousPositions = 3;
      notes.push("Each pair is dollar-neutral with max 5% account per leg and three pairs total.");
      break;
    }
  }

  const avoid = input.regime.avoidStrategies.includes(input.strategy);
  if (avoid) {
    notes.push(`Regime recommends avoiding ${input.strategy}; research size set to zero.`);
    maxPositionPct = 0;
    maxTotalExposurePct = 0;
    riskPerTradePct = riskPerTradePct ?? null;
    maxSimultaneousPositions = 0;
    perLegPct = null;
  }

  return {
    strategy: input.strategy,
    accountEquity: input.accountEquity,
    allowed: !avoid && maxPositionPct > 0,
    maxPositionPct: round(maxPositionPct),
    maxPositionUsd: dollars(input.accountEquity, maxPositionPct),
    maxTotalExposurePct: round(maxTotalExposurePct),
    maxTotalExposureUsd: dollars(input.accountEquity, maxTotalExposurePct),
    riskPerTradePct,
    maxSimultaneousPositions,
    perLegPct,
    notes,
  };
}
