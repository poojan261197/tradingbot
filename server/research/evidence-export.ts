import type {
  ExecutionCostProfileRow,
  PaperValidationReportRow,
  PortfolioOptimizationHistoryRow,
  StrategySweepRunRow,
  StrategySweepVariantRow,
  StrategyTournamentRunRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";
import { latestOrderTelemetrySnapshot, type OrderTelemetryMetrics } from "./order-telemetry";
import { getLatestDataQualityReport, type DataQualityReport } from "./data-quality";
import { getLatestDailyResearchReport, type DailyResearchReport } from "./daily-report";
import { getLatestLiveReadinessReport, type LiveReadinessReport } from "./live-readiness";
import { getLatestPaperPortfolioAllocationReport, type PortfolioAllocationReport } from "./portfolio-allocation";
import { serializeSweepRun } from "./sweep-runner";

export interface EvidenceExportBundle {
  generatedAt: string;
  safetyStatement: string;
  overallReadinessStatus: string | null;
  blockers: string[];
  missingEvidence: string[];
  candidateIds: {
    paperActivationIds: number[];
    tournamentRunIds: number[];
    sweepRunIds: number[];
    sweepVariantIds: number[];
    paperValidationReportIds: number[];
    portfolioAllocationReportId: number | null;
    dataQualityReportId: number | null;
    dailyResearchReportId: number | null;
    liveReadinessReportId: number | null;
    executionCostProfileId: number | null;
  };
  keyMetrics: {
    dataQualityStatus: DataQualityReport["status"] | null;
    dailyHealth: DailyResearchReport["health"] | null;
    liveReadinessStatus: LiveReadinessReport["status"] | null;
    portfolioDecision: PortfolioAllocationReport["decision"] | null;
    executionCostSamples: number;
    telemetrySamples: number;
    telemetryFillRate: number;
    telemetryRejectRate: number;
  };
  evidence: {
    dataQuality: (PortfolioOptimizationHistoryRow & { report: DataQualityReport | null }) | null;
    dailyResearch: (PortfolioOptimizationHistoryRow & { report: DailyResearchReport | null }) | null;
    liveReadiness: (PortfolioOptimizationHistoryRow & { report: LiveReadinessReport | null }) | null;
    tournament: StrategyTournamentRunRow | null;
    sweep: ReturnType<typeof serializeSweepRun> | null;
    paperValidationReports: Array<PaperValidationReportRow & { report: unknown; failureReasons: string[] }>;
    executionCostProfile: ExecutionCostProfileRow | null;
    orderTelemetry: {
      metrics: OrderTelemetryMetrics;
    };
    portfolioAllocation: (PortfolioOptimizationHistoryRow & { report: PortfolioAllocationReport | null }) | null;
  };
}

export interface EvidenceExportStorage
  extends Pick<
    IStorage,
    | "getPortfolioOptimizationHistory"
    | "listStrategyTournamentRuns"
    | "getStrategyTournamentRun"
    | "listStrategySweepRuns"
    | "getStrategySweepRun"
    | "listStrategySweepVariants"
    | "listPaperValidationReports"
    | "getLatestExecutionCostProfile"
    | "listPaperOrderTelemetry"
  > {}

const SAFETY_STATEMENT =
  "This evidence bundle is research-only. It does not enable live trading, does not place orders, and does not approve real-money deployment.";

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function uniqueNumbers(values: Array<number | null | undefined>): number[] {
  return Array.from(new Set(values.filter((value): value is number => Number.isInteger(value))));
}

async function latestTournament(
  storage: EvidenceExportStorage,
  userId: number,
  readiness: LiveReadinessReport | null,
): Promise<StrategyTournamentRunRow | null> {
  const id = readiness?.evidenceBundle.tournamentRunIds[0];
  if (id != null) return await storage.getStrategyTournamentRun(id, userId) ?? null;
  return (await storage.listStrategyTournamentRuns(userId, { status: "completed", limit: 1 }))[0] ?? null;
}

async function latestSweep(
  storage: EvidenceExportStorage,
  userId: number,
  readiness: LiveReadinessReport | null,
): Promise<ReturnType<typeof serializeSweepRun> | null> {
  const id = readiness?.evidenceBundle.sweepRunIds[0];
  const run: StrategySweepRunRow | undefined = id != null
    ? await storage.getStrategySweepRun(id, userId)
    : (await storage.listStrategySweepRuns(userId, { limit: 1 }))[0];
  if (!run) return null;
  const variants: StrategySweepVariantRow[] = await storage.listStrategySweepVariants(userId, run.id);
  return serializeSweepRun(run, variants);
}

function latestPaperValidationReports(rows: PaperValidationReportRow[]): Array<PaperValidationReportRow & { report: unknown; failureReasons: string[] }> {
  return rows.map((row) => ({
    ...row,
    report: parseJson<unknown>(row.reportJson, null),
    failureReasons: parseJson<string[]>(row.failureReasonsJson, []),
  }));
}

export async function buildEvidenceExportBundle(
  storage: EvidenceExportStorage,
  userId: number,
  generatedAt = new Date().toISOString(),
): Promise<EvidenceExportBundle> {
  const dataQuality = await getLatestDataQualityReport(storage, userId);
  const dailyResearch = await getLatestDailyResearchReport(storage, userId);
  const liveReadiness = await getLatestLiveReadinessReport(storage, userId);
  const portfolioAllocation = await getLatestPaperPortfolioAllocationReport(storage, userId);
  const readinessReport = liveReadiness?.report ?? null;
  const tournament = await latestTournament(storage, userId, readinessReport);
  const sweep = await latestSweep(storage, userId, readinessReport);
  const paperValidationRows = await storage.listPaperValidationReports(userId, { limit: 20 });
  const executionCostProfile = await storage.getLatestExecutionCostProfile(userId, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
  });
  const telemetry = await latestOrderTelemetrySnapshot(storage, userId, { limit: 1000 });
  const paperValidationReports = latestPaperValidationReports(paperValidationRows);
  const missingEvidence = Array.from(new Set([
    ...(liveReadiness?.report?.missingEvidence ?? []),
    ...(dataQuality ? [] : ["missing data quality report"]),
    ...(dailyResearch ? [] : ["missing daily research report"]),
    ...(liveReadiness ? [] : ["missing live-readiness report"]),
    ...(portfolioAllocation ? [] : ["missing portfolio allocation report"]),
    ...(tournament ? [] : ["missing tournament report"]),
    ...(paperValidationReports.length ? [] : ["missing paper validation report"]),
    ...(executionCostProfile ? [] : ["missing execution cost profile"]),
  ]));
  const blockers = Array.from(new Set([
    ...(liveReadiness?.report?.blockingReasons ?? []),
    ...(dailyResearch?.report?.blockers ?? []),
    ...(dataQuality?.report?.blockingReasons ?? []),
    ...(portfolioAllocation?.report?.failureReasons ?? []),
  ]));

  return {
    generatedAt,
    safetyStatement: SAFETY_STATEMENT,
    overallReadinessStatus: readinessReport?.status ?? null,
    blockers,
    missingEvidence,
    candidateIds: {
      paperActivationIds: readinessReport?.evidenceBundle.paperActivationIds ?? dailyResearch?.report?.activePaperCandidates.map((candidate) => candidate.activationId) ?? [],
      tournamentRunIds: readinessReport?.evidenceBundle.tournamentRunIds ?? uniqueNumbers([tournament?.id]),
      sweepRunIds: readinessReport?.evidenceBundle.sweepRunIds ?? uniqueNumbers([sweep?.id]),
      sweepVariantIds: readinessReport?.evidenceBundle.sweepVariantIds ?? [],
      paperValidationReportIds: readinessReport?.evidenceBundle.paperValidationReportIds ?? paperValidationReports.map((report) => report.id),
      portfolioAllocationReportId: portfolioAllocation?.id ?? null,
      dataQualityReportId: dataQuality?.id ?? null,
      dailyResearchReportId: dailyResearch?.id ?? null,
      liveReadinessReportId: liveReadiness?.id ?? null,
      executionCostProfileId: executionCostProfile?.id ?? null,
    },
    keyMetrics: {
      dataQualityStatus: dataQuality?.report?.status ?? null,
      dailyHealth: dailyResearch?.report?.health ?? null,
      liveReadinessStatus: readinessReport?.status ?? null,
      portfolioDecision: portfolioAllocation?.report?.decision ?? null,
      executionCostSamples: executionCostProfile?.sampleSize ?? 0,
      telemetrySamples: telemetry.metrics.sampleSize,
      telemetryFillRate: telemetry.metrics.fillRate,
      telemetryRejectRate: telemetry.metrics.rejectRate,
    },
    evidence: {
      dataQuality: dataQuality ? { ...dataQuality, report: dataQuality.report } : null,
      dailyResearch: dailyResearch ? { ...dailyResearch, report: dailyResearch.report } : null,
      liveReadiness: liveReadiness ? { ...liveReadiness, report: liveReadiness.report } : null,
      tournament,
      sweep,
      paperValidationReports,
      executionCostProfile,
      orderTelemetry: {
        metrics: telemetry.metrics,
      },
      portfolioAllocation: portfolioAllocation ? { ...portfolioAllocation, report: portfolioAllocation.report } : null,
    },
  };
}

function bulletList(values: string[], empty = "None recorded."): string {
  if (!values.length) return `- ${empty}`;
  return values.map((value) => `- ${value}`).join("\n");
}

function idList(values: number[]): string {
  return values.length ? values.map((value) => `#${value}`).join(", ") : "none";
}

export function renderEvidenceBundleMarkdown(bundle: EvidenceExportBundle): string {
  const ids = bundle.candidateIds;
  const metrics = bundle.keyMetrics;
  return [
    "# Research Evidence Audit Bundle",
    "",
    `Generated: ${bundle.generatedAt}`,
    "",
    `Safety: ${bundle.safetyStatement}`,
    "",
    "## Overall",
    "",
    `- Readiness status: ${bundle.overallReadinessStatus ?? "missing"}`,
    `- Data quality: ${metrics.dataQualityStatus ?? "missing"}`,
    `- Daily health: ${metrics.dailyHealth ?? "missing"}`,
    `- Portfolio decision: ${metrics.portfolioDecision ?? "missing"}`,
    "",
    "## Evidence IDs",
    "",
    `- Paper activations: ${idList(ids.paperActivationIds)}`,
    `- Tournament runs: ${idList(ids.tournamentRunIds)}`,
    `- Sweep runs: ${idList(ids.sweepRunIds)}`,
    `- Sweep variants: ${idList(ids.sweepVariantIds)}`,
    `- Paper validation reports: ${idList(ids.paperValidationReportIds)}`,
    `- Portfolio allocation report: ${ids.portfolioAllocationReportId ? `#${ids.portfolioAllocationReportId}` : "none"}`,
    `- Data quality report: ${ids.dataQualityReportId ? `#${ids.dataQualityReportId}` : "none"}`,
    `- Daily research report: ${ids.dailyResearchReportId ? `#${ids.dailyResearchReportId}` : "none"}`,
    `- Live-readiness report: ${ids.liveReadinessReportId ? `#${ids.liveReadinessReportId}` : "none"}`,
    `- Execution cost profile: ${ids.executionCostProfileId ? `#${ids.executionCostProfileId}` : "none"}`,
    "",
    "## Blockers",
    "",
    bulletList(bundle.blockers),
    "",
    "## Missing Evidence",
    "",
    bulletList(bundle.missingEvidence),
    "",
    "## Key Metrics",
    "",
    `- Execution cost samples: ${metrics.executionCostSamples}`,
    `- Telemetry samples: ${metrics.telemetrySamples}`,
    `- Telemetry fill rate: ${(metrics.telemetryFillRate * 100).toFixed(2)}%`,
    `- Telemetry reject rate: ${(metrics.telemetryRejectRate * 100).toFixed(2)}%`,
    "",
    "## Macro, Event, Cost, And Telemetry Summary",
    "",
    `- Data quality stale sources: ${bundle.evidence.dataQuality?.report?.staleSources.join(", ") || "none"}`,
    `- Data quality warnings: ${bundle.evidence.dataQuality?.report?.warningReasons.slice(0, 5).join("; ") || "none"}`,
    `- Portfolio failures: ${bundle.evidence.portfolioAllocation?.report?.failureReasons.join("; ") || "none"}`,
    `- Cost profile p95 slippage bps: ${bundle.evidence.executionCostProfile?.p95SlippageBps ?? "missing"}`,
    `- Telemetry partial fill rate: ${((bundle.evidence.orderTelemetry.metrics.partialFillRate ?? 0) * 100).toFixed(2)}%`,
    "",
    "## Paper Validation",
    "",
    ...bundle.evidence.paperValidationReports.slice(0, 10).map((report) =>
      `- #${report.id} ${report.strategy}: ${report.status}, trades=${report.paperTradeCount}, drift=${report.driftPct ?? "n/a"}`,
    ),
    "",
    "## Human Review Note",
    "",
    "This bundle supports human review only. It is not an approval to trade live capital.",
    "",
  ].join("\n");
}

export function renderEvidenceBundleJson(bundle: EvidenceExportBundle): string {
  return JSON.stringify(bundle, null, 2);
}

