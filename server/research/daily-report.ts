import type {
  ExecutionCostProfileRow,
  PaperStrategyActivationRow,
  PaperValidationReportRow,
  PortfolioOptimizationHistoryRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";
import { rebuildPaperExecutionCostProfiles } from "./execution-cost-model";
import { latestOrderTelemetrySnapshot, rebuildOrderTelemetryFromBroker, type BrokerOrderLike, type OrderTelemetryMetrics } from "./order-telemetry";
import { runPaperOutcomeValidation, type PaperOutcomeDriftReport } from "./paper-outcome-drift";
import { runPaperPortfolioAllocation, getLatestPaperPortfolioAllocationReport, type PortfolioAllocationReport } from "./portfolio-allocation";
import { runLiveReadinessReport, getLatestLiveReadinessReport, type LiveReadinessReport } from "./live-readiness";
import { recoverStrategySweepsSafe } from "./sweep-recovery";
import { runDataQualityReport, getLatestDataQualityReport, type DataQualityReport } from "./data-quality";
import { labelPendingSignalOutcomes } from "../ml/signal-learning";
import { buildSignalShadowReport, type SignalShadowReport } from "../ml/signal-shadow-report";
import { buildSignalGateRecommendationReport, type SignalGateRecommendationReport } from "../ml/signal-gate-recommendations";
import { getSignalShadowScheduler, type SignalShadowFreshnessStatus } from "../ml/signal-shadow-scheduler";

export type DailyResearchStepStatus = "run" | "skipped" | "failed";
export type DailyResearchHealth = "healthy" | "needs_attention" | "blocked" | "idle";

export interface DailyResearchStep {
  name: string;
  status: DailyResearchStepStatus;
  startedAt: string;
  completedAt: string;
  message: string;
  details?: unknown;
}

export interface DailyResearchReport {
  generatedAt: string;
  health: DailyResearchHealth;
  steps: DailyResearchStep[];
  activePaperCandidates: Array<{ activationId: number; strategy: string; latestValidationStatus: string }>;
  failedOrQuarantinedCandidates: Array<{ activationId: number; strategy: string; status: string; latestValidationStatus: string }>;
  latestPaperDrift: Array<{
    reportId: number;
    activationId: number | null;
    strategy: string;
    status: string;
    paperTradeCount: number;
    driftPct: number | null;
    failureReasons: string[];
  }>;
  executionCost: {
    source: string;
    sampleSize: number;
    avgSlippageBps: number | null;
    p95SlippageBps: number | null;
    profileId: number | null;
  };
  telemetry: {
    sampleSize: number;
    fillRate: number;
    rejectRate: number;
    partialFillRate: number;
  };
  portfolioAllocation: {
    rowId: number | null;
    status: PortfolioAllocationReport["decision"] | null;
    failureReasons: string[];
  };
  liveReadiness: {
    rowId: number | null;
    status: LiveReadinessReport["status"] | null;
    blockingReasons: string[];
    missingEvidence: string[];
  };
  dataQuality: {
    rowId: number | null;
    status: DataQualityReport["status"] | null;
    staleSources: string[];
    blockingReasons: string[];
    warningReasons: string[];
  };
  signalShadow: {
    totalResolved: number;
    clearResolved: number;
    correctRate: number | null;
    missedOpportunityCount: number;
    topBlockReasons: Array<{ reason: string; total: number; correctRate: number | null }>;
    topMissedOpportunities: Array<{
      signalId: number;
      symbol: string;
      strategy: string;
      status: string;
      direction: string;
      directionalReturnPct: number | null;
      normalizedReason: string;
    }>;
  };
  gateRecommendations: {
    createSweep: number;
    testRelaxation: number;
    keepGate: number;
    collectMoreData: number;
    topRecommendations: Array<{
      id: string;
      strategy: string;
      blockReason: string;
      action: string;
      confidence: string;
      clearSamples: number;
      correctRate: number | null;
      rationale: string;
    }>;
  };
  signalShadowFreshness: {
    latestResolvedAt: string | null;
    minutesSinceLatestResolved: number | null;
    stale: boolean;
    pendingEligibleSample: number;
    recommendation: SignalShadowFreshnessStatus["recommendation"];
    schedulerEnabled: boolean;
    schedulerRunning: boolean;
    lastSuccessAt: string | null;
    lastError: string | null;
  };
  blockers: string[];
  missingEvidence: string[];
  candidatesNeedingMorePaperData: Array<{ activationId: number; strategy: string; reason: string }>;
  candidatesBlockedOrFailed: Array<{ activationId: number; strategy: string; reason: string }>;
  notes: string[];
}

export interface RunDailyResearchReportInput {
  generatedAt?: string;
  orderFetchLimit?: number;
  fetchOrders?: (status: string, limit: number, userId?: number) => Promise<BrokerOrderLike[]>;
  signalOutcomeBackfillLimit?: number;
}

export interface DailyResearchReportResult {
  row: PortfolioOptimizationHistoryRow;
  report: DailyResearchReport;
}

const DAILY_REPORT_METHOD = "research_daily_report";

function nowIso(): string {
  return new Date().toISOString();
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function latestReportsByActivation(reports: PaperValidationReportRow[]): Map<number, PaperValidationReportRow> {
  const latest = new Map<number, PaperValidationReportRow>();
  for (const report of reports) {
    if (report.activationId == null) continue;
    const existing = latest.get(report.activationId);
    if (!existing || report.generatedAt > existing.generatedAt) latest.set(report.activationId, report);
  }
  return latest;
}

async function step<T>(
  steps: DailyResearchStep[],
  name: string,
  fn: () => Promise<T>,
): Promise<T | null> {
  const startedAt = nowIso();
  try {
    const result = await fn();
    steps.push({
      name,
      status: "run",
      startedAt,
      completedAt: nowIso(),
      message: `${name} completed.`,
      details: result,
    });
    return result;
  } catch (error) {
    steps.push({
      name,
      status: "failed",
      startedAt,
      completedAt: nowIso(),
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

function skip(steps: DailyResearchStep[], name: string, message: string): void {
  const timestamp = nowIso();
  steps.push({
    name,
    status: "skipped",
    startedAt: timestamp,
    completedAt: timestamp,
    message,
  });
}

function profileSource(profile: ExecutionCostProfileRow | null): string {
  if (!profile) return "missing";
  const payload = parseJson<{ observationSource?: string }>(profile.payloadJson, {});
  return payload.observationSource ?? profile.source;
}

function summarizePaperReports(reports: PaperValidationReportRow[]) {
  return reports.slice(0, 20).map((report) => ({
    reportId: report.id,
    activationId: report.activationId,
    strategy: report.strategy,
    status: report.status,
    paperTradeCount: report.paperTradeCount,
    driftPct: report.driftPct,
    failureReasons: parseJson<string[]>(report.failureReasonsJson, []),
  }));
}

function summarizeSignalShadow(report: SignalShadowReport): DailyResearchReport["signalShadow"] {
  return {
    totalResolved: report.totalResolved,
    clearResolved: report.clearResolved,
    correctRate: report.overall.correctRate,
    missedOpportunityCount: report.topMissedOpportunities.length,
    topBlockReasons: report.topBlockReasons.slice(0, 8).map((reason) => ({
      reason: reason.reason,
      total: reason.total,
      correctRate: reason.correctRate,
    })),
    topMissedOpportunities: report.topMissedOpportunities.slice(0, 8).map((signal) => ({
      signalId: signal.signalId,
      symbol: signal.symbol,
      strategy: signal.strategy,
      status: signal.status,
      direction: signal.direction,
      directionalReturnPct: signal.directionalReturnPct,
      normalizedReason: signal.normalizedReason,
    })),
  };
}

function summarizeGateRecommendations(report: SignalGateRecommendationReport): DailyResearchReport["gateRecommendations"] {
  return {
    ...report.summary,
    topRecommendations: report.recommendations.slice(0, 6).map((recommendation) => ({
      id: recommendation.id,
      strategy: recommendation.strategy,
      blockReason: recommendation.blockReason,
      action: recommendation.action,
      confidence: recommendation.confidence,
      clearSamples: recommendation.clearSamples,
      correctRate: recommendation.correctRate,
      rationale: recommendation.rationale,
    })),
  };
}

function readinessCandidateBuckets(report: LiveReadinessReport | null): {
  needsMore: DailyResearchReport["candidatesNeedingMorePaperData"];
  blocked: DailyResearchReport["candidatesBlockedOrFailed"];
} {
  if (!report) return { needsMore: [], blocked: [] };
  return {
    needsMore: report.candidates
      .filter((candidate) => candidate.status === "needs_more_paper_data")
      .map((candidate) => ({
        activationId: candidate.activationId,
        strategy: candidate.strategy,
        reason: candidate.warningReasons[0] ?? "needs more paper trades",
      })),
    blocked: report.candidates
      .filter((candidate) => candidate.status === "blocked")
      .map((candidate) => ({
        activationId: candidate.activationId,
        strategy: candidate.strategy,
        reason: candidate.blockingReasons[0] ?? "blocked by readiness gate",
      })),
  };
}

function computeHealth(params: {
  steps: DailyResearchStep[];
  activeCount: number;
  readiness: LiveReadinessReport | null;
  portfolio: PortfolioAllocationReport | null;
  dataQuality: DataQualityReport | null;
}): DailyResearchHealth {
  if (params.activeCount === 0) return "idle";
  if (params.steps.some((step) => step.status === "failed")) return "needs_attention";
  if (params.dataQuality?.status === "fail") return "blocked";
  if (params.readiness?.status === "blocked" || params.portfolio?.decision === "blocked") return "blocked";
  if (params.readiness?.status === "ready_for_review") return "healthy";
  return "needs_attention";
}

export async function buildDailyResearchReport(
  storage: IStorage,
  userId: number,
  input: RunDailyResearchReportInput = {},
): Promise<DailyResearchReport> {
  const generatedAt = input.generatedAt ?? nowIso();
  const steps: DailyResearchStep[] = [];

  await step(steps, "recover_sweeps", async () => {
    const report = await recoverStrategySweepsSafe(storage);
    return {
      inspected: report.inspected,
      recovered: report.recovered,
      ignored: report.ignored,
      errors: report.errors.length,
    };
  });

  await step(steps, "data_quality", () =>
    runDataQualityReport(storage, userId, { asOfIso: generatedAt }),
  );

  await step(steps, "signal_shadow_outcomes", async () => {
    const backfillLimit = input.signalOutcomeBackfillLimit ?? 250;
    const backfill = backfillLimit > 0
      ? await labelPendingSignalOutcomes(userId, {
          limit: backfillLimit,
          actionableOnly: true,
          statuses: ["execution_blocked", "candidate", "executed"],
        })
      : { scanned: 0, resolved: 0 };
    const report = await buildSignalShadowReport(storage, userId, {
      limit: 2500,
      actionableOnly: true,
      statuses: ["execution_blocked", "candidate", "executed"],
      generatedAt,
    });
    return {
      scanned: backfill.scanned,
      resolved: backfill.resolved,
      totalResolved: report.totalResolved,
      clearResolved: report.clearResolved,
      correctRate: report.overall.correctRate,
      missedOpportunityCount: report.topMissedOpportunities.length,
    };
  });

  const initialActivations = await storage.getPaperStrategyActivations(userId, { limit: 500 });
  const hasAnyActivation = initialActivations.length > 0;
  const hasPaperActive = initialActivations.some((activation) => activation.status === "paper_active");

  if (input.fetchOrders) {
    await step(steps, "rebuild_order_telemetry", () =>
      rebuildOrderTelemetryFromBroker(storage, userId, {
        fetchOrders: input.fetchOrders!,
        limit: input.orderFetchLimit ?? 100,
        generatedAt,
      }),
    );
  } else {
    skip(steps, "rebuild_order_telemetry", "No broker order-history fetcher was provided.");
  }

  await step(steps, "rebuild_execution_costs", () =>
    rebuildPaperExecutionCostProfiles(storage, userId, { generatedAt }),
  );

  if (hasPaperActive) {
    await step(steps, "paper_validation", () => runPaperOutcomeValidation(storage, userId));
    await step(steps, "portfolio_allocation", () =>
      runPaperPortfolioAllocation(storage, userId, {
        mode: "expectancy_weighted",
        generatedAt,
      }),
    );
    await step(steps, "live_readiness", () =>
      runLiveReadinessReport(storage, userId, {
        generatedAt,
      }),
    );
  } else {
    const reason = hasAnyActivation
      ? "No paper_active strategy activations are available."
      : "No paper strategy activations exist yet.";
    skip(steps, "paper_validation", reason);
    skip(steps, "portfolio_allocation", reason);
    skip(steps, "live_readiness", reason);
  }

  const activations = await storage.getPaperStrategyActivations(userId, { limit: 500 });
  const validationRows = await storage.listPaperValidationReports(userId, { limit: 200 });
  const latestValidation = latestReportsByActivation(validationRows);
  const latestCostProfile = await storage.getLatestExecutionCostProfile(userId, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
  });
  const telemetrySnapshot = await latestOrderTelemetrySnapshot(storage, userId, { limit: 1000 });
  const portfolioLatest = await getLatestPaperPortfolioAllocationReport(storage, userId);
  const readinessLatest = await getLatestLiveReadinessReport(storage, userId);
  const dataQualityLatest = await getLatestDataQualityReport(storage, userId);
  const signalShadowReport = await buildSignalShadowReport(storage, userId, {
    limit: 2500,
    actionableOnly: true,
    statuses: ["execution_blocked", "candidate", "executed"],
    generatedAt,
  });
  const gateRecommendationReport = await buildSignalGateRecommendationReport(storage, userId, {
    limit: 5000,
    generatedAt,
  });
  const signalShadowFreshness = await getSignalShadowScheduler(storage).getFreshnessStatus(userId, generatedAt);
  const portfolioReport = portfolioLatest?.report ?? null;
  const readinessReport = readinessLatest?.report ?? null;
  const dataQualityReport = dataQualityLatest?.report ?? null;
  const candidateBuckets = readinessCandidateBuckets(readinessReport);

  const activePaperCandidates = activations
    .filter((activation) => activation.status === "paper_active")
    .map((activation) => ({
      activationId: activation.id,
      strategy: activation.strategy,
      latestValidationStatus: latestValidation.get(activation.id)?.status ?? activation.latestValidationStatus,
    }));
  const failedOrQuarantinedCandidates = activations
    .filter((activation) => {
      const validation = latestValidation.get(activation.id);
      return activation.status === "failed_validation" || validation?.status === "failed" || validation?.status === "quarantined";
    })
    .map((activation) => ({
      activationId: activation.id,
      strategy: activation.strategy,
      status: activation.status,
      latestValidationStatus: latestValidation.get(activation.id)?.status ?? activation.latestValidationStatus,
    }));

  const blockers = [
    ...(readinessReport?.blockingReasons ?? []),
    ...(portfolioReport?.failureReasons ?? []),
    ...(dataQualityReport?.blockingReasons ?? []),
    ...steps.filter((item) => item.status === "failed").map((item) => `${item.name}: ${item.message}`),
  ];
  const missingEvidence = Array.from(new Set([
    ...(readinessReport?.missingEvidence ?? []),
    ...(dataQualityReport ? [] : ["missing data quality report"]),
  ]));
  const telemetry: OrderTelemetryMetrics = telemetrySnapshot.metrics;
  const report: DailyResearchReport = {
    generatedAt,
    health: computeHealth({
      steps,
      activeCount: activePaperCandidates.length,
      readiness: readinessReport,
      portfolio: portfolioReport,
      dataQuality: dataQualityReport,
    }),
    steps,
    activePaperCandidates,
    failedOrQuarantinedCandidates,
    latestPaperDrift: summarizePaperReports(validationRows),
    executionCost: {
      source: profileSource(latestCostProfile),
      sampleSize: latestCostProfile?.sampleSize ?? 0,
      avgSlippageBps: latestCostProfile?.avgSlippageBps ?? null,
      p95SlippageBps: latestCostProfile?.p95SlippageBps ?? null,
      profileId: latestCostProfile?.id ?? null,
    },
    telemetry: {
      sampleSize: telemetry.sampleSize,
      fillRate: telemetry.fillRate,
      rejectRate: telemetry.rejectRate,
      partialFillRate: telemetry.partialFillRate,
    },
    portfolioAllocation: {
      rowId: portfolioLatest?.id ?? null,
      status: portfolioReport?.decision ?? null,
      failureReasons: portfolioReport?.failureReasons ?? [],
    },
    liveReadiness: {
      rowId: readinessLatest?.id ?? null,
      status: readinessReport?.status ?? null,
      blockingReasons: readinessReport?.blockingReasons ?? [],
      missingEvidence,
    },
    dataQuality: {
      rowId: dataQualityLatest?.id ?? null,
      status: dataQualityReport?.status ?? null,
      staleSources: dataQualityReport?.staleSources ?? [],
      blockingReasons: dataQualityReport?.blockingReasons ?? [],
      warningReasons: dataQualityReport?.warningReasons ?? [],
    },
    signalShadow: summarizeSignalShadow(signalShadowReport),
    gateRecommendations: summarizeGateRecommendations(gateRecommendationReport),
    signalShadowFreshness: {
      latestResolvedAt: signalShadowFreshness.latestResolvedAt,
      minutesSinceLatestResolved: signalShadowFreshness.minutesSinceLatestResolved,
      stale: signalShadowFreshness.stale,
      pendingEligibleSample: signalShadowFreshness.pendingEligibleSample,
      recommendation: signalShadowFreshness.recommendation,
      schedulerEnabled: signalShadowFreshness.scheduler.enabled,
      schedulerRunning: signalShadowFreshness.scheduler.running,
      lastSuccessAt: signalShadowFreshness.scheduler.lastSuccessAt,
      lastError: signalShadowFreshness.scheduler.lastError,
    },
    blockers: Array.from(new Set(blockers)),
    missingEvidence: Array.from(new Set(missingEvidence)),
    candidatesNeedingMorePaperData: candidateBuckets.needsMore,
    candidatesBlockedOrFailed: [
      ...candidateBuckets.blocked,
      ...failedOrQuarantinedCandidates.map((candidate) => ({
        activationId: candidate.activationId,
        strategy: candidate.strategy,
        reason: `paper activation ${candidate.status}; validation ${candidate.latestValidationStatus}`,
      })),
    ],
    notes: [
      "Daily research operations are research-only and never place orders.",
      "The report summarizes evidence freshness, blockers, and candidates that need more paper data.",
    ],
  };
  return report;
}

export async function runDailyResearchReport(
  storage: IStorage,
  userId: number,
  input: RunDailyResearchReportInput = {},
): Promise<DailyResearchReportResult> {
  const report = await buildDailyResearchReport(storage, userId, input);
  const row = await storage.savePortfolioOptimizationHistory(userId, {
    timestamp: report.generatedAt,
    method: DAILY_REPORT_METHOD,
    regime: "research_operations",
    portfolioValue: 0,
    cash: 0,
    allocationJson: JSON.stringify({
      activePaperCandidates: report.activePaperCandidates.map((candidate) => candidate.activationId),
      failedOrQuarantinedCandidates: report.failedOrQuarantinedCandidates.map((candidate) => candidate.activationId),
    }),
    riskMetricsJson: JSON.stringify(report),
    expectedReturn: 0,
    expectedRisk: report.health === "blocked" ? 1 : 0,
    sharpeRatio: 0,
    rationale: report.blockers.length
      ? `Daily research report has blockers: ${report.blockers.join("; ")}`
      : `Daily research report health: ${report.health}`,
  });
  return { row, report };
}

export async function getLatestDailyResearchReport(
  storage: Pick<IStorage, "getPortfolioOptimizationHistory">,
  userId: number,
): Promise<(PortfolioOptimizationHistoryRow & { report: DailyResearchReport | null; summary: unknown }) | null> {
  const rows = await storage.getPortfolioOptimizationHistory(userId, { method: DAILY_REPORT_METHOD, limit: 1 });
  const latest = rows[0];
  if (!latest) return null;
  return {
    ...latest,
    report: parseJson<DailyResearchReport | null>(latest.riskMetricsJson, null),
    summary: parseJson<unknown>(latest.allocationJson, null),
  };
}
