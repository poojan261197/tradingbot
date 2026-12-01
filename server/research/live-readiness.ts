import type {
  ExecutionCostProfileRow,
  PaperOrderTelemetryRow,
  PaperStrategyActivationRow,
  PaperValidationReportRow,
  PortfolioOptimizationHistoryRow,
  StrategySweepVariantRow,
  StrategyTournamentRunRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";
import { getLatestPaperPortfolioAllocationReport, type PortfolioAllocationReport } from "./portfolio-allocation";
import { summarizeOrderTelemetry, type OrderTelemetryMetrics } from "./order-telemetry";
import type { PaperOutcomeDriftReport } from "./paper-outcome-drift";
import type { StrategyTournamentEntry, StrategyTournamentReport } from "./tournament";
import { getLatestDataQualityReport, type DataQualityReport } from "./data-quality";

export type LiveReadinessStatus = "not_ready" | "needs_more_paper_data" | "ready_for_review" | "blocked";

export interface LiveReadinessGates {
  minPaperTrades: number;
  minExecutionCostSamples: number;
  minTelemetrySamples: number;
  requireTelemetry: boolean;
  requirePortfolioApproval: boolean;
}

export interface LiveReadinessCandidateReport {
  activationId: number;
  strategy: string;
  status: LiveReadinessStatus;
  evidence: {
    paperActivationId: number;
    strategyExperimentId: number | null;
    tournamentRunId: number | null;
    sweepRunId: number | null;
    sweepVariantId: number | null;
    paperValidationReportId: number | null;
    executionCostProfileId: number | null;
    orderTelemetrySampleSize: number;
    portfolioAllocationReportId: number | null;
  };
  metrics: {
    tournamentStatus: string | null;
    paperValidationStatus: string | null;
    paperTrades: number;
    expectedExpectancy: number | null;
    paperExpectancy: number | null;
    executionCostSamples: number;
    telemetrySamples: number;
    portfolioDecision: string | null;
  };
  missingEvidence: string[];
  blockingReasons: string[];
  warningReasons: string[];
}

export interface LiveReadinessReport {
  generatedAt: string;
  status: LiveReadinessStatus;
  gates: LiveReadinessGates;
  candidates: LiveReadinessCandidateReport[];
  evidenceBundle: {
    paperActivationIds: number[];
    tournamentRunIds: number[];
    sweepRunIds: number[];
    sweepVariantIds: number[];
    paperValidationReportIds: number[];
    executionCostProfileId: number | null;
    orderTelemetrySampleSize: number;
    portfolioAllocationReportId: number | null;
    dataQualityReportId: number | null;
  };
  portfolio: {
    rowId: number | null;
    decision: PortfolioAllocationReport["decision"] | null;
    failureReasons: string[];
  };
  executionCosts: {
    profile: ExecutionCostProfileRow | null;
  };
  orderTelemetry: {
    metrics: OrderTelemetryMetrics;
  };
  dataQuality: {
    rowId: number | null;
    status: DataQualityReport["status"] | null;
    blockingReasons: string[];
    warningReasons: string[];
  };
  missingEvidence: string[];
  blockingReasons: string[];
  warningReasons: string[];
  decision: string;
  notes: string[];
}

export interface RunLiveReadinessInput {
  activationId?: number;
  gates?: Partial<LiveReadinessGates>;
  generatedAt?: string;
}

export interface LiveReadinessResult {
  row: PortfolioOptimizationHistoryRow;
  report: LiveReadinessReport;
}

export interface LiveReadinessStorage
  extends Pick<
    IStorage,
    | "getPaperStrategyActivations"
    | "listPaperValidationReports"
    | "getStrategyTournamentRun"
    | "listStrategySweepVariants"
    | "getLatestExecutionCostProfile"
    | "listPaperOrderTelemetry"
    | "getPortfolioOptimizationHistory"
    | "savePortfolioOptimizationHistory"
  > {}

const READINESS_METHOD = "research_live_readiness";

export const DEFAULT_LIVE_READINESS_GATES: LiveReadinessGates = {
  minPaperTrades: 20,
  minExecutionCostSamples: 20,
  minTelemetrySamples: 20,
  requireTelemetry: true,
  requirePortfolioApproval: true,
};

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function readNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readBooleanEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

export function readLiveReadinessGatesFromEnv(): LiveReadinessGates {
  return {
    minPaperTrades: Math.max(0, Math.floor(readNumberEnv("LIVE_READINESS_MIN_PAPER_TRADES", DEFAULT_LIVE_READINESS_GATES.minPaperTrades))),
    minExecutionCostSamples: Math.max(0, Math.floor(readNumberEnv("LIVE_READINESS_MIN_EXECUTION_COST_SAMPLES", DEFAULT_LIVE_READINESS_GATES.minExecutionCostSamples))),
    minTelemetrySamples: Math.max(0, Math.floor(readNumberEnv("LIVE_READINESS_MIN_TELEMETRY_SAMPLES", DEFAULT_LIVE_READINESS_GATES.minTelemetrySamples))),
    requireTelemetry: readBooleanEnv("LIVE_READINESS_REQUIRE_TELEMETRY", DEFAULT_LIVE_READINESS_GATES.requireTelemetry),
    requirePortfolioApproval: readBooleanEnv("LIVE_READINESS_REQUIRE_PORTFOLIO_APPROVAL", DEFAULT_LIVE_READINESS_GATES.requirePortfolioApproval),
  };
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

function tournamentReport(run: StrategyTournamentRunRow | undefined): StrategyTournamentReport | null {
  return parseJson<StrategyTournamentReport | null>(run?.reportJson, null);
}

function tournamentEntry(run: StrategyTournamentRunRow | undefined, strategy: string): StrategyTournamentEntry | null {
  return tournamentReport(run)?.entries.find((entry) => entry.strategy === strategy) ?? null;
}

async function findSweepVariant(
  storage: Pick<IStorage, "listStrategySweepVariants">,
  userId: number,
  sweepRunId: number | null,
  sweepVariantId: number | null,
): Promise<StrategySweepVariantRow | null> {
  if (sweepRunId == null || sweepVariantId == null) return null;
  const variants = await storage.listStrategySweepVariants(userId, sweepRunId);
  return variants.find((variant) => variant.id === sweepVariantId) ?? null;
}

function candidateStatus(params: {
  missing: string[];
  blockers: string[];
  warnings: string[];
  paperTrades: number;
  minPaperTrades: number;
}): LiveReadinessStatus {
  if (params.blockers.length > 0) return "blocked";
  if (params.paperTrades < params.minPaperTrades) return "needs_more_paper_data";
  if (params.missing.length > 0) return "not_ready";
  return "ready_for_review";
}

function mergeStatus(statuses: LiveReadinessStatus[]): LiveReadinessStatus {
  if (statuses.length === 0) return "not_ready";
  if (statuses.includes("blocked")) return "blocked";
  if (statuses.includes("needs_more_paper_data")) return "needs_more_paper_data";
  if (statuses.includes("not_ready")) return "not_ready";
  return "ready_for_review";
}

function reportDecision(status: LiveReadinessStatus, missing: string[], blockers: string[], warnings: string[]): string {
  if (status === "ready_for_review") {
    return "Ready for human live-readiness review because every required research and paper evidence artifact is present and passing.";
  }
  if (status === "needs_more_paper_data") {
    return `Needs more paper data because ${missing.concat(blockers).concat(warnings).join("; ") || "paper trade sample is below configured threshold"}.`;
  }
  if (status === "blocked") {
    return `Blocked from live consideration because ${blockers.join("; ") || "a required gate failed"}.`;
  }
  return `Not ready because ${missing.join("; ") || "required evidence is incomplete"}.`;
}

async function evaluateCandidate(params: {
  storage: LiveReadinessStorage;
  userId: number;
  activation: PaperStrategyActivationRow;
  gates: LiveReadinessGates;
  latestValidation: PaperValidationReportRow | undefined;
  costProfile: ExecutionCostProfileRow | null;
  telemetry: OrderTelemetryMetrics;
  portfolioRowId: number | null;
  portfolio: PortfolioAllocationReport | null;
}): Promise<LiveReadinessCandidateReport> {
  const missing: string[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (params.activation.status !== "paper_active") {
    blockers.push(`activation status is ${params.activation.status}`);
  }
  if (params.activation.latestValidationStatus === "quarantined" || params.activation.status === "failed_validation") {
    blockers.push("candidate has active quarantine or failed validation status");
  }

  const tournament = await params.storage.getStrategyTournamentRun(params.activation.sourceTournamentRunId, params.userId);
  const entry = tournamentEntry(tournament, params.activation.strategy);
  if (!tournament) missing.push("missing tournament run");
  if (!entry) missing.push("missing strategy entry in tournament report");
  if (entry && entry.promotionStatus !== "paper_candidate") {
    blockers.push(`tournament status is ${entry.promotionStatus}`);
  }
  if (entry?.failureReasons.length) {
    blockers.push(`tournament has unresolved failures: ${entry.failureReasons.join("; ")}`);
  }

  const validation = params.latestValidation;
  const drift = parseJson<PaperOutcomeDriftReport | null>(validation?.reportJson, null);
  if (!validation) {
    missing.push("missing paper validation report");
  } else if (validation.status === "failed" || validation.status === "quarantined") {
    blockers.push(`paper validation status is ${validation.status}`);
  } else if (validation.status !== "passed") {
    blockers.push(`paper validation status is ${validation.status}; an explicit passed result is required`);
  }

  const paperTrades = validation?.paperTradeCount ?? drift?.paper.tradeCount ?? 0;
  if (paperTrades < params.gates.minPaperTrades) {
    warnings.push(`paper trade sample ${paperTrades} < ${params.gates.minPaperTrades}`);
  }

  const sweepRunId = drift?.activation.sweepRunId ?? null;
  const sweepVariantId = drift?.activation.sweepVariantId ?? null;
  const sweepVariant = await findSweepVariant(params.storage, params.userId, sweepRunId, sweepVariantId);
  if (sweepRunId != null || sweepVariantId != null) {
    if (!sweepVariant) {
      missing.push("missing sweep variant evidence");
    } else {
      if (sweepVariant.status !== "completed") blockers.push(`sweep variant status is ${sweepVariant.status}`);
      if (sweepVariant.promotionDecision !== "paper_candidate") {
        blockers.push(`sweep promotion decision is ${sweepVariant.promotionDecision}`);
      }
    }
  }

  if (!params.costProfile) {
    missing.push("missing execution cost profile");
  } else if (params.costProfile.sampleSize < params.gates.minExecutionCostSamples) {
    blockers.push(`execution cost sample size ${params.costProfile.sampleSize} < ${params.gates.minExecutionCostSamples}`);
  }

  if (params.telemetry.sampleSize < params.gates.minTelemetrySamples) {
    const reason = `order telemetry sample size ${params.telemetry.sampleSize} < ${params.gates.minTelemetrySamples}`;
    if (params.gates.requireTelemetry) blockers.push(reason);
    else warnings.push(reason);
  }

  if (!params.portfolio) {
    missing.push("missing portfolio allocation report");
  } else if (params.gates.requirePortfolioApproval && params.portfolio.decision !== "approved") {
    blockers.push(`portfolio allocation decision is ${params.portfolio.decision}`);
  } else if (!params.portfolio.weights.some((weight) => weight.activationId === params.activation.id)) {
    blockers.push("candidate is not included in latest portfolio allocation");
  }

  const status = candidateStatus({
    missing,
    blockers,
    warnings,
    paperTrades,
    minPaperTrades: params.gates.minPaperTrades,
  });

  return {
    activationId: params.activation.id,
    strategy: params.activation.strategy,
    status,
    evidence: {
      paperActivationId: params.activation.id,
      strategyExperimentId: null,
      tournamentRunId: tournament?.id ?? null,
      sweepRunId,
      sweepVariantId,
      paperValidationReportId: validation?.id ?? null,
      executionCostProfileId: params.costProfile?.id ?? null,
      orderTelemetrySampleSize: params.telemetry.sampleSize,
      portfolioAllocationReportId: params.portfolioRowId,
    },
    metrics: {
      tournamentStatus: entry?.promotionStatus ?? null,
      paperValidationStatus: validation?.status ?? null,
      paperTrades,
      expectedExpectancy: entry?.expectancy ?? validation?.expectedExpectancy ?? null,
      paperExpectancy: validation?.paperExpectancy ?? drift?.paper.expectancy ?? null,
      executionCostSamples: params.costProfile?.sampleSize ?? 0,
      telemetrySamples: params.telemetry.sampleSize,
      portfolioDecision: params.portfolio?.decision ?? null,
    },
    missingEvidence: missing,
    blockingReasons: blockers,
    warningReasons: warnings,
  };
}

export async function buildLiveReadinessReport(
  storage: LiveReadinessStorage,
  userId: number,
  input: RunLiveReadinessInput = {},
): Promise<LiveReadinessReport> {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const gates: LiveReadinessGates = { ...readLiveReadinessGatesFromEnv(), ...input.gates };
  const activations = await storage.getPaperStrategyActivations(userId, { limit: 500 });
  const targets = activations.filter((activation) =>
    input.activationId != null ? activation.id === input.activationId : activation.status === "paper_active" || activation.status === "failed_validation",
  );
  const validationRows = await storage.listPaperValidationReports(userId, { limit: 1000 });
  const latestValidation = latestReportsByActivation(validationRows);
  const costProfile = await storage.getLatestExecutionCostProfile(userId, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
  });
  const telemetryRows = await storage.listPaperOrderTelemetry(userId, { limit: 1000 });
  const telemetry = summarizeOrderTelemetry(telemetryRows, generatedAt);
  const portfolioLatest = await getLatestPaperPortfolioAllocationReport(storage, userId);
  const portfolio = portfolioLatest?.report ?? null;
  const dataQualityLatest = await getLatestDataQualityReport(storage, userId);
  const dataQuality = dataQualityLatest?.report ?? null;

  const candidates: LiveReadinessCandidateReport[] = [];
  for (const activation of targets) {
    candidates.push(await evaluateCandidate({
      storage,
      userId,
      activation,
      gates,
      latestValidation: latestValidation.get(activation.id),
      costProfile,
      telemetry,
      portfolioRowId: portfolioLatest?.id ?? null,
      portfolio,
    }));
  }

  const missingEvidence = Array.from(new Set(candidates.flatMap((candidate) => candidate.missingEvidence)));
  const blockingReasons = Array.from(new Set(candidates.flatMap((candidate) => candidate.blockingReasons)));
  const warningReasons = Array.from(new Set(candidates.flatMap((candidate) => candidate.warningReasons)));
  if (targets.length === 0) missingEvidence.push("no active or failed paper activations found");
  if (portfolio && portfolio.decision !== "approved") {
    blockingReasons.push(`latest portfolio allocation is ${portfolio.decision}`);
  }
  if (!portfolio && gates.requirePortfolioApproval) {
    missingEvidence.push("missing portfolio allocation report");
  }
  if (!dataQuality) {
    missingEvidence.push("missing data quality report");
  } else if (dataQuality.status === "fail") {
    blockingReasons.push(`data quality failed: ${dataQuality.blockingReasons.join("; ") || "blocking data issues detected"}`);
  } else if (dataQuality.status === "warn") {
    warningReasons.push(...dataQuality.warningReasons.slice(0, 5));
  }
  const finalStatus = blockingReasons.length > 0
    ? "blocked"
    : missingEvidence.length > 0
      ? "not_ready"
      : mergeStatus(candidates.map((candidate) => candidate.status));

  return {
    generatedAt,
    status: targets.length === 0 ? "not_ready" : finalStatus,
    gates,
    candidates,
    evidenceBundle: {
      paperActivationIds: candidates.map((candidate) => candidate.evidence.paperActivationId),
      tournamentRunIds: Array.from(new Set(candidates.map((candidate) => candidate.evidence.tournamentRunId).filter((id): id is number => id != null))),
      sweepRunIds: Array.from(new Set(candidates.map((candidate) => candidate.evidence.sweepRunId).filter((id): id is number => id != null))),
      sweepVariantIds: Array.from(new Set(candidates.map((candidate) => candidate.evidence.sweepVariantId).filter((id): id is number => id != null))),
      paperValidationReportIds: candidates.map((candidate) => candidate.evidence.paperValidationReportId).filter((id): id is number => id != null),
      executionCostProfileId: costProfile?.id ?? null,
      orderTelemetrySampleSize: telemetry.sampleSize,
      portfolioAllocationReportId: portfolioLatest?.id ?? null,
      dataQualityReportId: dataQualityLatest?.id ?? null,
    },
    portfolio: {
      rowId: portfolioLatest?.id ?? null,
      decision: portfolio?.decision ?? null,
      failureReasons: portfolio?.failureReasons ?? [],
    },
    executionCosts: {
      profile: costProfile,
    },
    orderTelemetry: {
      metrics: telemetry,
    },
    dataQuality: {
      rowId: dataQualityLatest?.id ?? null,
      status: dataQuality?.status ?? null,
      blockingReasons: dataQuality?.blockingReasons ?? [],
      warningReasons: dataQuality?.warningReasons ?? [],
    },
    missingEvidence,
    blockingReasons,
    warningReasons,
    decision: reportDecision(targets.length === 0 ? "not_ready" : finalStatus, missingEvidence, blockingReasons, warningReasons),
    notes: [
      "Live-readiness is a research governance report only.",
      "This report never places orders and never enables live-money trading.",
      "Ready for review means ready for human review, not automatic live activation.",
    ],
  };
}

export async function runLiveReadinessReport(
  storage: LiveReadinessStorage,
  userId: number,
  input: RunLiveReadinessInput = {},
): Promise<LiveReadinessResult> {
  const report = await buildLiveReadinessReport(storage, userId, input);
  const row = await storage.savePortfolioOptimizationHistory(userId, {
    timestamp: report.generatedAt,
    method: READINESS_METHOD,
    regime: "research_governance",
    portfolioValue: 0,
    cash: 0,
    allocationJson: JSON.stringify(report.evidenceBundle),
    riskMetricsJson: JSON.stringify(report),
    expectedReturn: 0,
    expectedRisk: report.status === "ready_for_review" ? 0 : 1,
    sharpeRatio: 0,
    rationale: report.decision,
  });
  return { row, report };
}

export async function getLatestLiveReadinessReport(
  storage: Pick<IStorage, "getPortfolioOptimizationHistory">,
  userId: number,
): Promise<(PortfolioOptimizationHistoryRow & { report: LiveReadinessReport | null; evidenceBundle: unknown }) | null> {
  const rows = await storage.getPortfolioOptimizationHistory(userId, { method: READINESS_METHOD, limit: 1 });
  const latest = rows[0];
  if (!latest) return null;
  return {
    ...latest,
    report: parseJson<LiveReadinessReport | null>(latest.riskMetricsJson, null),
    evidenceBundle: parseJson<unknown>(latest.allocationJson, null),
  };
}
