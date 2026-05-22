import type { Signal } from "@shared/schema";
import type { IStorage } from "../storage-types";
import type { SignalOutcomeVerdict } from "./signal-learning";
import { getEffectiveSignalDirection, isEffectivelyActionableSignal } from "./signal-direction";

export interface SignalShadowReportOptions {
  limit?: number;
  statuses?: string[];
  strategies?: string[];
  actionableOnly?: boolean;
  generatedAt?: string;
}

export interface SignalShadowBucket {
  key: string;
  total: number;
  correct: number;
  incorrect: number;
  mixed: number;
  neutral: number;
  clear: number;
  correctRate: number | null;
  avgDirectionalReturnPct: number | null;
  avgMfePct: number | null;
  avgMaePct: number | null;
}

export interface SignalShadowExample {
  signalId: number;
  symbol: string;
  strategy: string;
  status: string;
  direction: string;
  timestamp: string;
  verdict: SignalOutcomeVerdict | null;
  directionalReturnPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  reason: string;
  normalizedReason: string;
}

export interface SignalShadowReport {
  generatedAt: string;
  filters: {
    limit: number;
    statuses: string[];
    strategies: string[];
    actionableOnly: boolean;
  };
  totalResolved: number;
  actionableResolved: number;
  clearResolved: number;
  neutralResolved: number;
  overall: SignalShadowBucket;
  byStatus: SignalShadowBucket[];
  byStrategy: SignalShadowBucket[];
  byStrategyStatus: SignalShadowBucket[];
  topMissedOpportunities: SignalShadowExample[];
  topBadSignals: SignalShadowExample[];
  topBlockReasons: Array<{
    reason: string;
    total: number;
    correct: number;
    incorrect: number;
    mixed: number;
    neutral: number;
    correctRate: number | null;
  }>;
}

const DEFAULT_LIMIT = 2500;
const DEFAULT_STATUSES = ["execution_blocked", "candidate", "executed", "filtered"];
const NON_EXECUTED_STATUSES = new Set(["execution_blocked", "candidate", "filtered"]);

export async function buildSignalShadowReport(
  store: IStorage,
  userId: number,
  options: SignalShadowReportOptions = {},
): Promise<SignalShadowReport> {
  const limit = clampInt(options.limit, DEFAULT_LIMIT, 1, 50_000);
  const statuses = normalizeStringList(options.statuses);
  const effectiveStatuses = statuses.length > 0 ? statuses : DEFAULT_STATUSES;
  const strategies = normalizeStringList(options.strategies);
  const actionableOnly = options.actionableOnly !== false;
  const statusFilter = new Set(effectiveStatuses);
  const strategyFilter = strategies.length > 0 ? new Set(strategies) : null;

  const rows = (await store.getResolvedSignals(limit, userId)).filter((signal) => {
    if (actionableOnly && !isActionable(signal)) return false;
    if (!statusFilter.has(signal.status)) return false;
    if (strategyFilter && !strategyFilter.has(signal.strategy)) return false;
    return true;
  });

  const overall = buildBucket("all", rows);
  return {
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    filters: {
      limit,
      statuses: effectiveStatuses,
      strategies,
      actionableOnly,
    },
    totalResolved: rows.length,
    actionableResolved: rows.filter(isActionable).length,
    clearResolved: overall.clear,
    neutralResolved: overall.neutral,
    overall,
    byStatus: bucketBy(rows, (signal) => signal.status),
    byStrategy: bucketBy(rows, (signal) => signal.strategy),
    byStrategyStatus: bucketBy(rows, (signal) => `${signal.strategy}:${signal.status}`),
    topMissedOpportunities: topExamples(
      rows.filter((signal) => NON_EXECUTED_STATUSES.has(signal.status) && isPositiveOutcome(signal)),
      "desc",
      10,
    ),
    topBadSignals: topExamples(
      rows.filter((signal) => signal.outcomePrimaryLabel === "incorrect"),
      "asc",
      10,
    ),
    topBlockReasons: buildTopBlockReasons(rows),
  };
}

function bucketBy(rows: Signal[], keyFn: (signal: Signal) => string): SignalShadowBucket[] {
  const groups = new Map<string, Signal[]>();
  for (const row of rows) {
    const key = keyFn(row) || "unknown";
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return Array.from(groups.entries())
    .map(([key, groupRows]) => buildBucket(key, groupRows))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

function buildBucket(key: string, rows: Signal[]): SignalShadowBucket {
  const correct = rows.filter((row) => row.outcomePrimaryLabel === "correct").length;
  const incorrect = rows.filter((row) => row.outcomePrimaryLabel === "incorrect").length;
  const mixed = rows.filter((row) => row.outcomePrimaryLabel === "mixed").length;
  const neutral = rows.filter((row) => row.outcomePrimaryLabel === "neutral").length;
  const clear = correct + incorrect;
  return {
    key,
    total: rows.length,
    correct,
    incorrect,
    mixed,
    neutral,
    clear,
    correctRate: clear > 0 ? round(correct / clear, 4) : null,
    avgDirectionalReturnPct: average(rows.map(directionalReturnPct)),
    avgMfePct: average(rows.map((row) => row.mfePct ?? null)),
    avgMaePct: average(rows.map((row) => row.maePct ?? null)),
  };
}

function buildTopBlockReasons(rows: Signal[]): SignalShadowReport["topBlockReasons"] {
  const grouped = new Map<string, Signal[]>();
  for (const row of rows.filter((signal) => NON_EXECUTED_STATUSES.has(signal.status))) {
    const reason = normalizeBlockReason(row.reason);
    grouped.set(reason, [...(grouped.get(reason) ?? []), row]);
  }
  return Array.from(grouped.entries())
    .map(([reason, groupRows]) => {
      const bucket = buildBucket(reason, groupRows);
      return {
        reason,
        total: bucket.total,
        correct: bucket.correct,
        incorrect: bucket.incorrect,
        mixed: bucket.mixed,
        neutral: bucket.neutral,
        correctRate: bucket.correctRate,
      };
    })
    .sort((a, b) => b.total - a.total || a.reason.localeCompare(b.reason))
    .slice(0, 12);
}

function topExamples(rows: Signal[], sortDirection: "asc" | "desc", limit: number): SignalShadowExample[] {
  return [...rows]
    .sort((a, b) => {
      const delta = (directionalReturnPct(a) ?? 0) - (directionalReturnPct(b) ?? 0);
      return sortDirection === "asc" ? delta : -delta;
    })
    .slice(0, limit)
    .map((signal) => ({
      signalId: signal.id,
      symbol: signal.symbol,
      strategy: signal.strategy,
      status: signal.status,
      direction: getEffectiveSignalDirection(signal),
      timestamp: signal.timestamp,
      verdict: (signal.outcomePrimaryLabel as SignalOutcomeVerdict | null) ?? null,
      directionalReturnPct: directionalReturnPct(signal),
      mfePct: nullableRound(signal.mfePct, 4),
      maePct: nullableRound(signal.maePct, 4),
      reason: signal.reason,
      normalizedReason: normalizeBlockReason(signal.reason),
    }));
}

function isPositiveOutcome(signal: Signal): boolean {
  if (signal.outcomePrimaryLabel !== "correct" && signal.outcomePrimaryLabel !== "mixed") return false;
  return (directionalReturnPct(signal) ?? 0) > 0;
}

function isActionable(signal: Signal): boolean {
  return isEffectivelyActionableSignal(signal);
}

function directionalReturnPct(signal: Signal): number | null {
  const raw = signal.outcomePrimaryReturnPct;
  if (raw == null || !Number.isFinite(raw)) return null;
  const directionAdjusted = getEffectiveSignalDirection(signal) === "bearish" ? -raw : raw;
  return round(directionAdjusted, 4);
}

export function normalizeBlockReason(reason: string): string {
  const stripped = reason
    .replace(/^EXECUTION BLOCKED:\s*/i, "")
    .replace(/^FILTERED:\s*/i, "")
    .trim();
  const lower = stripped.toLowerCase();
  if (lower.includes("paper activation gate")) return "Paper activation gate";
  if (lower.includes("options master lock")) return "Options master lock";
  if (lower.includes("market is closed")) return "Market closed";
  if (lower.includes("late-day cutoff")) return "Late-day cutoff";
  if (lower.includes("cooldown")) return "Symbol cooldown";
  if (lower.includes("daily loss")) return "Daily loss guard";
  if (lower.includes("max open")) return "Max open trades";
  if (lower.includes("expected value")) return "Expected value filter";
  if (lower.includes("ml confidence")) return "ML confidence too low";
  return stripped || "Unspecified block reason";
}

function normalizeStringList(values: string[] | undefined): string[] {
  return Array.from(new Set((values ?? []).map((value) => value.trim()).filter(Boolean)));
}

function average(values: Array<number | null | undefined>): number | null {
  const finite = values.filter((value): value is number => value != null && Number.isFinite(value));
  if (!finite.length) return null;
  return round(finite.reduce((sum, value) => sum + value, 0) / finite.length, 4);
}

function nullableRound(value: number | null | undefined, digits: number): number | null {
  return value != null && Number.isFinite(value) ? round(value, digits) : null;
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
