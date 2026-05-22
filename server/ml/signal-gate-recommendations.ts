import type { Signal } from "@shared/schema";
import type { IStorage } from "../storage-types";
import { normalizeBlockReason } from "./signal-shadow-report";

export type SignalGateRecommendationAction =
  | "create_research_sweep"
  | "test_gate_relaxation"
  | "keep_gate"
  | "collect_more_data";

export interface SignalGateRecommendationOptions {
  limit?: number;
  minClearSamples?: number;
  generatedAt?: string;
}

export interface SignalGateRecommendation {
  id: string;
  strategy: string;
  status: string;
  blockReason: string;
  action: SignalGateRecommendationAction;
  confidence: "low" | "medium" | "high";
  clearSamples: number;
  totalSamples: number;
  correctRate: number | null;
  avgDirectionalReturnPct: number | null;
  rationale: string;
  suggestedSweep: {
    strategy: string;
    preset?: "small" | "momentum_basic" | "mean_reversion_guarded" | "mean_reversion_long_guarded" | "rayner_rsi_pullback";
    grid: Record<string, unknown[]>;
    maxVariants: number;
    name: string;
  } | null;
}

export interface SignalGateRecommendationReport {
  generatedAt: string;
  totalGroups: number;
  recommendations: SignalGateRecommendation[];
  summary: {
    createSweep: number;
    testRelaxation: number;
    keepGate: number;
    collectMoreData: number;
  };
  notes: string[];
}

const DEFAULT_LIMIT = 5000;
const DEFAULT_MIN_CLEAR_SAMPLES = 5;
const NON_EXECUTED_STATUSES = new Set(["execution_blocked", "candidate", "filtered"]);

export async function buildSignalGateRecommendationReport(
  store: Pick<IStorage, "getResolvedSignals">,
  userId: number,
  options: SignalGateRecommendationOptions = {},
): Promise<SignalGateRecommendationReport> {
  const limit = clampInt(options.limit, DEFAULT_LIMIT, 1, 50_000);
  const minClearSamples = clampInt(options.minClearSamples, DEFAULT_MIN_CLEAR_SAMPLES, 1, 500);
  const rows = (await store.getResolvedSignals(limit, userId)).filter(
    (signal) => isActionable(signal) && NON_EXECUTED_STATUSES.has(signal.status),
  );
  const groups = groupSignals(rows);
  const recommendations = Array.from(groups.entries())
    .map(([key, signals]) => buildRecommendation(key, signals, minClearSamples))
    .sort((a, b) => {
      const actionRank = actionPriority(b.action) - actionPriority(a.action);
      if (actionRank !== 0) return actionRank;
      return (b.correctRate ?? -1) - (a.correctRate ?? -1) || b.clearSamples - a.clearSamples;
    })
    .slice(0, 20);

  return {
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    totalGroups: groups.size,
    recommendations,
    summary: {
      createSweep: recommendations.filter((item) => item.action === "create_research_sweep").length,
      testRelaxation: recommendations.filter((item) => item.action === "test_gate_relaxation").length,
      keepGate: recommendations.filter((item) => item.action === "keep_gate").length,
      collectMoreData: recommendations.filter((item) => item.action === "collect_more_data").length,
    },
    notes: [
      "Signal gate recommendations are research-only and never change live or paper execution gates.",
      "Create-sweep recommendations still require historical validation, tournament gates, and paper activation approval.",
    ],
  };
}

function groupSignals(rows: Signal[]): Map<string, Signal[]> {
  const groups = new Map<string, Signal[]>();
  for (const row of rows) {
    const reason = normalizeBlockReason(row.reason);
    const key = `${row.strategy}|${row.status}|${reason}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

function buildRecommendation(key: string, signals: Signal[], minClearSamples: number): SignalGateRecommendation {
  const [strategy, status, blockReason] = key.split("|") as [string, string, string];
  const clearSignals = signals.filter((signal) => signal.outcomePrimaryLabel === "correct" || signal.outcomePrimaryLabel === "incorrect");
  const correct = clearSignals.filter((signal) => signal.outcomePrimaryLabel === "correct").length;
  const clearSamples = clearSignals.length;
  const correctRate = clearSamples > 0 ? round(correct / clearSamples, 4) : null;
  const avgDirectionalReturnPct = average(clearSignals.map(directionalReturnPct));
  const confidence = confidenceFor(clearSamples, minClearSamples);
  const suggestedSweep = sweepSuggestion(strategy, blockReason);
  let action: SignalGateRecommendationAction = "collect_more_data";
  let rationale = `Collect more clear samples for ${strategy} blocked by ${blockReason}.`;

  if (clearSamples >= minClearSamples && correctRate != null) {
    if (correctRate >= 0.58 && (avgDirectionalReturnPct ?? 0) > 0) {
      action = suggestedSweep ? "create_research_sweep" : "test_gate_relaxation";
      rationale = `${strategy} signals blocked by ${blockReason} resolved favorably ${formatPct(correctRate)} of clear samples; test this as a research experiment only.`;
    } else if (correctRate <= 0.42 || (avgDirectionalReturnPct ?? 0) < 0) {
      action = "keep_gate";
      rationale = `${blockReason} appears protective for ${strategy}; blocked clear samples resolved favorably only ${formatPct(correctRate)}.`;
    } else {
      action = "collect_more_data";
      rationale = `${strategy} blocked by ${blockReason} is inconclusive at ${formatPct(correctRate)} clear hit rate.`;
    }
  }

  return {
    id: stableId(strategy, status, blockReason),
    strategy,
    status,
    blockReason,
    action,
    confidence,
    clearSamples,
    totalSamples: signals.length,
    correctRate,
    avgDirectionalReturnPct,
    rationale,
    suggestedSweep: action === "create_research_sweep" ? suggestedSweep : null,
  };
}

function sweepSuggestion(strategy: string, blockReason: string): SignalGateRecommendation["suggestedSweep"] {
  const name = `Shadow gate test: ${strategy} / ${blockReason}`;
  if (strategy === "mean_reversion" || strategy === "mean_reversion_long") {
    return {
      strategy,
      preset: strategy === "mean_reversion_long" ? "mean_reversion_long_guarded" : "mean_reversion_guarded",
      grid: {
        meanReversionOnlyRanging: [true],
        excludeBearishRegimes: [true],
        minSignalStrength: [0.45, 0.55, 0.65],
        stopLossPct: [0.015, 0.02],
        takeProfitPct: [0.025, 0.035],
      },
      maxVariants: 24,
      name,
    };
  }
  if (strategy === "rayner_rsi_pullback") {
    return {
      strategy,
      preset: "rayner_rsi_pullback",
      grid: {
        raynerEntryRsi: [25, 30, 35],
        raynerExitRsi: [40, 45],
        raynerMaxHoldDays: [7, 10],
      },
      maxVariants: 12,
      name,
    };
  }
  if (strategy === "momentum") {
    return {
      strategy,
      preset: "momentum_basic",
      grid: {
        minSignalStrength: [0.45, 0.55, 0.65],
        mlThreshold: [0.55, 0.65],
        stopLossPct: [0.015, 0.025],
        takeProfitPct: [0.03, 0.05],
      },
      maxVariants: 24,
      name,
    };
  }
  return null;
}

function confidenceFor(clearSamples: number, minClearSamples: number): SignalGateRecommendation["confidence"] {
  if (clearSamples >= Math.max(30, minClearSamples * 4)) return "high";
  if (clearSamples >= Math.max(12, minClearSamples * 2)) return "medium";
  return "low";
}

function actionPriority(action: SignalGateRecommendationAction): number {
  if (action === "create_research_sweep") return 4;
  if (action === "test_gate_relaxation") return 3;
  if (action === "keep_gate") return 2;
  return 1;
}

function stableId(strategy: string, status: string, reason: string): string {
  return `${strategy}:${status}:${reason}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
}

function isActionable(signal: Signal): boolean {
  return signal.direction === "bullish" || signal.direction === "bearish";
}

function directionalReturnPct(signal: Signal): number | null {
  const raw = signal.outcomePrimaryReturnPct;
  if (raw == null || !Number.isFinite(raw)) return null;
  return round(signal.direction === "bearish" ? -raw : raw, 4);
}

function average(values: Array<number | null | undefined>): number | null {
  const finite = values.filter((value): value is number => value != null && Number.isFinite(value));
  if (!finite.length) return null;
  return round(finite.reduce((sum, value) => sum + value, 0) / finite.length, 4);
}

function formatPct(value: number): string {
  return `${round(value * 100, 2)}%`;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}
