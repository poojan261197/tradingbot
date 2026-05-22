import type {
  ExecutionCostProfileRow,
  PaperStrategyActivationRow,
  PaperValidationReportRow,
  PortfolioOptimizationHistoryRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";
import { summarizeOrderTelemetry, type OrderTelemetryMetrics } from "./order-telemetry";
import type { DataQualityReport } from "./data-quality";
import type { DailyResearchReport } from "./daily-report";
import type { LiveReadinessCandidateReport, LiveReadinessReport, LiveReadinessStatus } from "./live-readiness";
import type { PortfolioAllocationReport } from "./portfolio-allocation";

export type EvidenceTrendStatus = "improving" | "stable" | "degrading" | "blocked" | "needs_more_data";

export interface EvidenceSnapshot {
  generatedAt: string | null;
  readinessStatus: LiveReadinessStatus | null;
  blockers: string[];
  missingEvidence: string[];
  paperValidationByActivation: Record<string, {
    reportId: number;
    status: string;
    paperTradeCount: number;
    expectedExpectancy: number | null;
    paperExpectancy: number | null;
    driftPct: number | null;
  }>;
  executionCost: {
    source: string | null;
    sampleSize: number;
    avgSlippageBps: number | null;
    p95SlippageBps: number | null;
  };
  telemetry: Pick<OrderTelemetryMetrics, "sampleSize" | "fillRate" | "rejectRate" | "partialFillRate">;
  dataQualityStatus: DataQualityReport["status"] | null;
  dailyHealth: DailyResearchReport["health"] | null;
  portfolioDecision: PortfolioAllocationReport["decision"] | null;
  candidateStatuses: Record<string, {
    activationId: number;
    strategy: string;
    readinessStatus: LiveReadinessStatus;
    paperValidationStatus: string | null;
    paperTradeCount: number;
    blockers: string[];
    warnings: string[];
  }>;
}

export interface EvidenceDiffReport {
  generatedAt: string;
  safetyStatement: string;
  current: EvidenceSnapshot;
  previous: EvidenceSnapshot | null;
  trendStatus: EvidenceTrendStatus;
  changes: {
    readinessStatus: { previous: string | null; current: string | null; changed: boolean };
    blockersAdded: string[];
    blockersRemoved: string[];
    missingEvidenceAdded: string[];
    missingEvidenceRemoved: string[];
    paperValidation: Array<{
      activationId: number;
      strategy: string;
      statusPrevious: string | null;
      statusCurrent: string | null;
      paperTradeCountDelta: number;
      expectancyDriftDelta: number | null;
    }>;
    executionCost: {
      sourcePrevious: string | null;
      sourceCurrent: string | null;
      sampleSizeDelta: number;
      p95SlippageBpsDelta: number | null;
    };
    telemetry: {
      sampleSizeDelta: number;
      fillRateDelta: number;
      rejectRateDelta: number;
      partialFillRateDelta: number;
    };
    dataQualityStatus: { previous: string | null; current: string | null; changed: boolean };
    portfolioDecision: { previous: string | null; current: string | null; changed: boolean };
    candidateStatusChanges: Array<{
      activationId: number;
      strategy: string;
      previous: string | null;
      current: string;
    }>;
  };
  summary: string[];
}

export interface CandidateLeaderboardEntry {
  rank: number;
  activationId: number;
  strategy: string;
  trendStatus: EvidenceTrendStatus;
  score: number;
  readinessStatus: LiveReadinessStatus | null;
  paperValidationStatus: string | null;
  paperTradeCount: number;
  expectancyAfterCosts: number | null;
  drawdownPct: number | null;
  driftPct: number | null;
  telemetryQuality: number;
  dataQualityStatus: DataQualityReport["status"] | null;
  portfolioIncluded: boolean;
  topBlockers: string[];
}

export interface CandidateLeaderboardReport {
  generatedAt: string;
  safetyStatement: string;
  entries: CandidateLeaderboardEntry[];
}

export interface EvidenceDiffStorage
  extends Pick<
    IStorage,
    | "getPortfolioOptimizationHistory"
    | "getPaperStrategyActivations"
    | "listPaperValidationReports"
    | "listExecutionCostProfiles"
    | "listPaperOrderTelemetry"
  > {}

const SAFETY_STATEMENT =
  "Research evidence diffing and leaderboards are research-only. They do not enable live trading and do not place orders.";

const DATA_QUALITY_METHOD = "research_data_quality";
const DAILY_REPORT_METHOD = "research_daily_report";
const READINESS_METHOD = "research_live_readiness";
const PORTFOLIO_METHOD_PREFIX = "research_portfolio_";

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function difference(left: string[], right: string[]): string[] {
  const rightSet = new Set(right);
  return unique(left).filter((item) => !rightSet.has(item));
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function statusRank(status: string | null | undefined): number {
  switch (status) {
    case "ready_for_review":
    case "passed":
    case "healthy":
    case "approved":
    case "pass":
      return 4;
    case "needs_more_paper_data":
    case "pending":
    case "warn":
    case "needs_attention":
      return 3;
    case "not_ready":
    case "idle":
    case "empty":
      return 2;
    case "blocked":
    case "failed":
    case "quarantined":
    case "fail":
      return 1;
    default:
      return 0;
  }
}

async function historyAt(
  storage: Pick<IStorage, "getPortfolioOptimizationHistory">,
  userId: number,
  method: string,
  index: number,
): Promise<PortfolioOptimizationHistoryRow | null> {
  return (await storage.getPortfolioOptimizationHistory(userId, { method, limit: index + 1 }))[index] ?? null;
}

async function portfolioHistoryAt(
  storage: Pick<IStorage, "getPortfolioOptimizationHistory">,
  userId: number,
  index: number,
): Promise<PortfolioOptimizationHistoryRow | null> {
  const rows = await storage.getPortfolioOptimizationHistory(userId, { limit: 100 });
  return rows.filter((row) => row.method.startsWith(PORTFOLIO_METHOD_PREFIX))[index] ?? null;
}

function latestValidationByActivationAtRank(
  reports: PaperValidationReportRow[],
  index: number,
): Map<number, PaperValidationReportRow> {
  const grouped = new Map<number, PaperValidationReportRow[]>();
  for (const report of reports) {
    if (report.activationId == null) continue;
    const rows = grouped.get(report.activationId) ?? [];
    rows.push(report);
    grouped.set(report.activationId, rows);
  }
  const result = new Map<number, PaperValidationReportRow>();
  for (const [activationId, rows] of Array.from(grouped.entries())) {
    rows.sort((a: PaperValidationReportRow, b: PaperValidationReportRow) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime() || b.id - a.id);
    const row = rows[index];
    if (row) result.set(activationId, row);
  }
  return result;
}

function profileSource(profile: ExecutionCostProfileRow | null): string | null {
  if (!profile) return null;
  return parseJson<{ observationSource?: string }>(profile.payloadJson, {}).observationSource ?? profile.source;
}

function candidateStatuses(
  readiness: LiveReadinessReport | null,
  validationByActivation: Map<number, PaperValidationReportRow>,
): EvidenceSnapshot["candidateStatuses"] {
  const result: EvidenceSnapshot["candidateStatuses"] = {};
  for (const candidate of readiness?.candidates ?? []) {
    const validation = validationByActivation.get(candidate.activationId);
    result[String(candidate.activationId)] = {
      activationId: candidate.activationId,
      strategy: candidate.strategy,
      readinessStatus: candidate.status,
      paperValidationStatus: validation?.status ?? candidate.metrics.paperValidationStatus,
      paperTradeCount: validation?.paperTradeCount ?? candidate.metrics.paperTrades,
      blockers: candidate.blockingReasons,
      warnings: candidate.warningReasons,
    };
  }
  return result;
}

export async function buildEvidenceSnapshot(
  storage: EvidenceDiffStorage,
  userId: number,
  index = 0,
): Promise<EvidenceSnapshot | null> {
  const [dataQualityRow, dailyRow, readinessRow, portfolioRow, validationRows, costProfiles] = await Promise.all([
    historyAt(storage, userId, DATA_QUALITY_METHOD, index),
    historyAt(storage, userId, DAILY_REPORT_METHOD, index),
    historyAt(storage, userId, READINESS_METHOD, index),
    portfolioHistoryAt(storage, userId, index),
    storage.listPaperValidationReports(userId, { limit: 1000 }),
    storage.listExecutionCostProfiles(userId, {
      source: "paper",
      scopeType: "universe",
      scopeKey: "ALL",
      limit: index + 1,
    }),
  ]);

  const generatedAt =
    readinessRow?.timestamp ??
    dailyRow?.timestamp ??
    dataQualityRow?.timestamp ??
    portfolioRow?.timestamp ??
    costProfiles[index]?.generatedAt ??
    null;
  if (!generatedAt && validationRows.length === 0) return null;

  const dataQuality = parseJson<DataQualityReport | null>(dataQualityRow?.riskMetricsJson, null);
  const daily = parseJson<DailyResearchReport | null>(dailyRow?.riskMetricsJson, null);
  const readiness = parseJson<LiveReadinessReport | null>(readinessRow?.riskMetricsJson, null);
  const portfolio = parseJson<PortfolioAllocationReport | null>(portfolioRow?.riskMetricsJson, null);
  const validations = latestValidationByActivationAtRank(validationRows, index);
  const profile = costProfiles[index] ?? null;
  const telemetryRows = await storage.listPaperOrderTelemetry(userId, {
    asOfIso: generatedAt ?? undefined,
    limit: 1000,
  });
  const telemetry = summarizeOrderTelemetry(telemetryRows, generatedAt ?? new Date().toISOString());

  const paperValidationByActivation: EvidenceSnapshot["paperValidationByActivation"] = {};
  for (const [activationId, report] of Array.from(validations.entries())) {
    paperValidationByActivation[String(activationId)] = {
      reportId: report.id,
      status: report.status,
      paperTradeCount: report.paperTradeCount,
      expectedExpectancy: report.expectedExpectancy,
      paperExpectancy: report.paperExpectancy,
      driftPct: report.driftPct,
    };
  }

  return {
    generatedAt,
    readinessStatus: readiness?.status ?? null,
    blockers: unique([
      ...(readiness?.blockingReasons ?? []),
      ...(daily?.blockers ?? []),
      ...(dataQuality?.blockingReasons ?? []),
      ...(portfolio?.failureReasons ?? []),
    ]),
    missingEvidence: unique([
      ...(readiness?.missingEvidence ?? []),
      ...(daily?.missingEvidence ?? []),
    ]),
    paperValidationByActivation,
    executionCost: {
      source: profileSource(profile),
      sampleSize: profile?.sampleSize ?? 0,
      avgSlippageBps: profile?.avgSlippageBps ?? null,
      p95SlippageBps: profile?.p95SlippageBps ?? null,
    },
    telemetry: {
      sampleSize: telemetry.sampleSize,
      fillRate: telemetry.fillRate,
      rejectRate: telemetry.rejectRate,
      partialFillRate: telemetry.partialFillRate,
    },
    dataQualityStatus: dataQuality?.status ?? null,
    dailyHealth: daily?.health ?? null,
    portfolioDecision: portfolio?.decision ?? null,
    candidateStatuses: candidateStatuses(readiness, validations),
  };
}

function validationChanges(current: EvidenceSnapshot, previous: EvidenceSnapshot | null): EvidenceDiffReport["changes"]["paperValidation"] {
  const ids = new Set([
    ...Object.keys(current.candidateStatuses),
    ...Object.keys(current.paperValidationByActivation),
    ...Object.keys(previous?.candidateStatuses ?? {}),
    ...Object.keys(previous?.paperValidationByActivation ?? {}),
  ]);
  return Array.from(ids).map((id) => {
    const activationId = Number(id);
    const currentValidation = current.paperValidationByActivation[id];
    const previousValidation = previous?.paperValidationByActivation[id];
    const strategy = current.candidateStatuses[id]?.strategy ?? previous?.candidateStatuses[id]?.strategy ?? "unknown";
    const currentDrift = currentValidation?.driftPct ?? null;
    const previousDrift = previousValidation?.driftPct ?? null;
    return {
      activationId,
      strategy,
      statusPrevious: previousValidation?.status ?? null,
      statusCurrent: currentValidation?.status ?? null,
      paperTradeCountDelta: (currentValidation?.paperTradeCount ?? 0) - (previousValidation?.paperTradeCount ?? 0),
      expectancyDriftDelta:
        currentDrift != null && previousDrift != null ? round(currentDrift - previousDrift, 4) : null,
    };
  });
}

function candidateStatusChanges(current: EvidenceSnapshot, previous: EvidenceSnapshot | null): EvidenceDiffReport["changes"]["candidateStatusChanges"] {
  return Object.values(current.candidateStatuses)
    .filter((candidate) => previous?.candidateStatuses[String(candidate.activationId)]?.readinessStatus !== candidate.readinessStatus)
    .map((candidate) => ({
      activationId: candidate.activationId,
      strategy: candidate.strategy,
      previous: previous?.candidateStatuses[String(candidate.activationId)]?.readinessStatus ?? null,
      current: candidate.readinessStatus,
    }));
}

function inferDiffTrend(current: EvidenceSnapshot, previous: EvidenceSnapshot | null, changes: EvidenceDiffReport["changes"]): EvidenceTrendStatus {
  if (current.readinessStatus === "blocked" || current.blockers.length > 0 || current.dataQualityStatus === "fail") return "blocked";
  if (current.readinessStatus === "needs_more_paper_data" || current.missingEvidence.length > 0) return "needs_more_data";
  if (!previous) return "stable";

  const currentRank = statusRank(current.readinessStatus);
  const previousRank = statusRank(previous.readinessStatus);
  if (currentRank > previousRank || changes.blockersRemoved.length > changes.blockersAdded.length) return "improving";
  if (currentRank < previousRank || changes.blockersAdded.length > changes.blockersRemoved.length) return "degrading";
  if (changes.paperValidation.some((change) => (change.expectancyDriftDelta ?? 0) < -0.1)) return "degrading";
  if (changes.paperValidation.some((change) => change.paperTradeCountDelta > 0 || (change.expectancyDriftDelta ?? 0) > 0.1)) return "improving";
  return "stable";
}

export async function buildEvidenceDiffReport(
  storage: EvidenceDiffStorage,
  userId: number,
  generatedAt = new Date().toISOString(),
): Promise<EvidenceDiffReport> {
  const current = await buildEvidenceSnapshot(storage, userId, 0) ?? {
    generatedAt: null,
    readinessStatus: null,
    blockers: [],
    missingEvidence: ["missing current evidence snapshot"],
    paperValidationByActivation: {},
    executionCost: { source: null, sampleSize: 0, avgSlippageBps: null, p95SlippageBps: null },
    telemetry: { sampleSize: 0, fillRate: 0, rejectRate: 0, partialFillRate: 0 },
    dataQualityStatus: null,
    dailyHealth: null,
    portfolioDecision: null,
    candidateStatuses: {},
  };
  const previous = await buildEvidenceSnapshot(storage, userId, 1);
  const changes: EvidenceDiffReport["changes"] = {
    readinessStatus: {
      previous: previous?.readinessStatus ?? null,
      current: current.readinessStatus,
      changed: (previous?.readinessStatus ?? null) !== current.readinessStatus,
    },
    blockersAdded: difference(current.blockers, previous?.blockers ?? []),
    blockersRemoved: difference(previous?.blockers ?? [], current.blockers),
    missingEvidenceAdded: difference(current.missingEvidence, previous?.missingEvidence ?? []),
    missingEvidenceRemoved: difference(previous?.missingEvidence ?? [], current.missingEvidence),
    paperValidation: validationChanges(current, previous),
    executionCost: {
      sourcePrevious: previous?.executionCost.source ?? null,
      sourceCurrent: current.executionCost.source,
      sampleSizeDelta: current.executionCost.sampleSize - (previous?.executionCost.sampleSize ?? 0),
      p95SlippageBpsDelta:
        current.executionCost.p95SlippageBps != null && previous?.executionCost.p95SlippageBps != null
          ? round(current.executionCost.p95SlippageBps - previous.executionCost.p95SlippageBps, 4)
          : null,
    },
    telemetry: {
      sampleSizeDelta: current.telemetry.sampleSize - (previous?.telemetry.sampleSize ?? 0),
      fillRateDelta: round(current.telemetry.fillRate - (previous?.telemetry.fillRate ?? 0), 4),
      rejectRateDelta: round(current.telemetry.rejectRate - (previous?.telemetry.rejectRate ?? 0), 4),
      partialFillRateDelta: round(current.telemetry.partialFillRate - (previous?.telemetry.partialFillRate ?? 0), 4),
    },
    dataQualityStatus: {
      previous: previous?.dataQualityStatus ?? null,
      current: current.dataQualityStatus,
      changed: (previous?.dataQualityStatus ?? null) !== current.dataQualityStatus,
    },
    portfolioDecision: {
      previous: previous?.portfolioDecision ?? null,
      current: current.portfolioDecision,
      changed: (previous?.portfolioDecision ?? null) !== current.portfolioDecision,
    },
    candidateStatusChanges: candidateStatusChanges(current, previous),
  };
  const trendStatus = inferDiffTrend(current, previous, changes);
  const summary = [
    previous ? `Compared ${current.generatedAt ?? "current"} against ${previous.generatedAt ?? "previous"}.` : "No previous evidence snapshot was available.",
    changes.blockersAdded.length ? `New blockers: ${changes.blockersAdded.join("; ")}.` : "No new blockers.",
    changes.blockersRemoved.length ? `Removed blockers: ${changes.blockersRemoved.join("; ")}.` : "",
    changes.candidateStatusChanges.length ? `${changes.candidateStatusChanges.length} candidate status changes detected.` : "Candidate statuses are unchanged.",
  ].filter(Boolean);

  return {
    generatedAt,
    safetyStatement: SAFETY_STATEMENT,
    current,
    previous,
    trendStatus,
    changes,
    summary,
  };
}

function portfolioWeightFor(portfolio: PortfolioAllocationReport | null, activationId: number): PortfolioAllocationReport["weights"][number] | null {
  return portfolio?.weights.find((weight) => weight.activationId === activationId) ?? null;
}

function latestValidationForActivation(reports: PaperValidationReportRow[], activationId: number): PaperValidationReportRow | null {
  return reports.find((report) => report.activationId === activationId) ?? null;
}

function candidateTrend(current: LiveReadinessCandidateReport | undefined, previous: EvidenceSnapshot | null, score: number): EvidenceTrendStatus {
  if (!current) return "needs_more_data";
  if (current.status === "blocked" || current.blockingReasons.length > 0) return "blocked";
  if (current.status === "needs_more_paper_data" || current.metrics.paperTrades < 20) return "needs_more_data";
  const previousStatus = previous?.candidateStatuses[String(current.activationId)]?.readinessStatus ?? null;
  if (!previousStatus) return "stable";
  const previousRank = statusRank(previousStatus);
  const currentRank = statusRank(current.status);
  if (currentRank > previousRank || score >= 80) return "improving";
  if (currentRank < previousRank) return "degrading";
  return "stable";
}

function scoreCandidate(params: {
  readiness: LiveReadinessCandidateReport | undefined;
  validation: PaperValidationReportRow | null;
  portfolioWeight: PortfolioAllocationReport["weights"][number] | null;
  telemetry: EvidenceSnapshot["telemetry"];
  dataQualityStatus: DataQualityReport["status"] | null;
}): number {
  const readiness = params.readiness;
  let score = 0;
  score += readiness?.status === "ready_for_review" ? 35 : readiness?.status === "needs_more_paper_data" ? 18 : readiness?.status === "not_ready" ? 8 : 0;
  score += params.validation?.status === "passed" ? 18 : params.validation?.status === "pending" ? 8 : params.validation?.status === "failed" || params.validation?.status === "quarantined" ? -20 : 0;
  score += clamp((params.validation?.paperTradeCount ?? readiness?.metrics.paperTrades ?? 0) / 40, 0, 1) * 12;
  const expectancy = params.portfolioWeight?.executionCostAdjustedExpectancy ?? readiness?.metrics.paperExpectancy ?? readiness?.metrics.expectedExpectancy ?? 0;
  score += clamp(expectancy / 20, -1, 1) * 12;
  score -= clamp((params.portfolioWeight?.maxDrawdownPct ?? 0) / 0.15, 0, 1) * 8;
  score -= clamp(Math.abs(params.validation?.driftPct ?? 0), 0, 1) * 10;
  const telemetryQuality = params.telemetry.sampleSize > 0
    ? clamp(params.telemetry.fillRate - params.telemetry.rejectRate - params.telemetry.partialFillRate * 0.5, 0, 1)
    : 0;
  score += telemetryQuality * 10;
  score += params.dataQualityStatus === "pass" ? 8 : params.dataQualityStatus === "warn" ? 2 : params.dataQualityStatus === "fail" ? -15 : 0;
  score += params.portfolioWeight ? 8 : 0;
  return round(clamp(score, 0, 100), 2);
}

export async function buildCandidateLeaderboard(
  storage: EvidenceDiffStorage,
  userId: number,
  generatedAt = new Date().toISOString(),
): Promise<CandidateLeaderboardReport> {
  const [snapshot, previous, readinessRow, portfolioRow, activations, validationRows] = await Promise.all([
    buildEvidenceSnapshot(storage, userId, 0),
    buildEvidenceSnapshot(storage, userId, 1),
    historyAt(storage, userId, READINESS_METHOD, 0),
    portfolioHistoryAt(storage, userId, 0),
    storage.getPaperStrategyActivations(userId, { limit: 500 }),
    storage.listPaperValidationReports(userId, { limit: 1000 }),
  ]);
  const readiness = parseJson<LiveReadinessReport | null>(readinessRow?.riskMetricsJson, null);
  const portfolio = parseJson<PortfolioAllocationReport | null>(portfolioRow?.riskMetricsJson, null);
  const readinessByActivation = new Map((readiness?.candidates ?? []).map((candidate) => [candidate.activationId, candidate] as const));
  const activeOrRecent = activations.filter((activation) =>
    ["paper_active", "failed_validation", "paused"].includes(activation.status),
  );

  const entries = activeOrRecent.map((activation: PaperStrategyActivationRow) => {
    const readinessCandidate = readinessByActivation.get(activation.id);
    const validation = latestValidationForActivation(validationRows, activation.id);
    const weight = portfolioWeightFor(portfolio, activation.id);
    const telemetry = snapshot?.telemetry ?? { sampleSize: 0, fillRate: 0, rejectRate: 0, partialFillRate: 0 };
    const score = scoreCandidate({
      readiness: readinessCandidate,
      validation,
      portfolioWeight: weight,
      telemetry,
      dataQualityStatus: snapshot?.dataQualityStatus ?? null,
    });
    const telemetryQuality = telemetry.sampleSize > 0
      ? round(clamp(telemetry.fillRate - telemetry.rejectRate - telemetry.partialFillRate * 0.5, 0, 1), 4)
      : 0;
    return {
      rank: 0,
      activationId: activation.id,
      strategy: activation.strategy,
      trendStatus: candidateTrend(readinessCandidate, previous, score),
      score,
      readinessStatus: readinessCandidate?.status ?? null,
      paperValidationStatus: validation?.status ?? readinessCandidate?.metrics.paperValidationStatus ?? activation.latestValidationStatus,
      paperTradeCount: validation?.paperTradeCount ?? readinessCandidate?.metrics.paperTrades ?? 0,
      expectancyAfterCosts: weight?.executionCostAdjustedExpectancy ?? readinessCandidate?.metrics.paperExpectancy ?? null,
      drawdownPct: weight?.maxDrawdownPct ?? null,
      driftPct: validation?.driftPct ?? null,
      telemetryQuality,
      dataQualityStatus: snapshot?.dataQualityStatus ?? null,
      portfolioIncluded: !!weight,
      topBlockers: unique([
        ...(readinessCandidate?.blockingReasons ?? []),
        ...(activation.status === "failed_validation" ? ["activation failed validation"] : []),
        ...(snapshot?.dataQualityStatus === "fail" ? ["data quality failed"] : []),
      ]).slice(0, 5),
    };
  });

  entries.sort((a, b) => {
    const statusDelta = statusRank(b.readinessStatus) - statusRank(a.readinessStatus);
    if (statusDelta !== 0) return statusDelta;
    return b.score - a.score || b.paperTradeCount - a.paperTradeCount || a.activationId - b.activationId;
  });

  return {
    generatedAt,
    safetyStatement: SAFETY_STATEMENT,
    entries: entries.map((entry, index) => ({ ...entry, rank: index + 1 })),
  };
}
