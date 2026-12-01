import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "fs";
import path from "path";
import type {
  ExecutionCostProfileRow,
  PaperStrategyActivationRow,
  PaperValidationReportRow,
  PortfolioOptimizationHistoryRow,
  StrategySweepRunRow,
  StrategySweepVariantRow,
  StrategyTournamentRunRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";

export interface ResearchRetentionPolicy {
  dailyReportsDays: number;
  dataQualityReportsDays: number;
  liveReadinessReportsDays: number;
  paperValidationReportsDays: number;
  executionCostProfilesDays: number;
  orderTelemetryDays: number;
  sweepRunsDays: number;
  tournamentRunsDays: number;
  evidenceExportFilesDays: number;
  keepMinimumPerType: number;
  archiveBeforeDelete: boolean;
  archiveDir: string;
  exportDir: string;
}

export interface ResearchCleanupInput {
  dryRun?: boolean;
  apply?: boolean;
  archive?: boolean;
  generatedAt?: string;
  policy?: Partial<ResearchRetentionPolicy>;
}

export interface ResearchCleanupArtifact {
  type: string;
  id?: number;
  path?: string;
  timestamp: string;
  reason: string;
  preserved?: boolean;
}

export interface ResearchCleanupReport {
  generatedAt: string;
  dryRun: boolean;
  applied: boolean;
  policy: ResearchRetentionPolicy;
  archivePath: string | null;
  candidates: Record<string, ResearchCleanupArtifact[]>;
  preserved: Record<string, ResearchCleanupArtifact[]>;
  deleted: Record<string, number>;
  estimatedRowsRemoved: number;
  estimatedFilesRemoved: number;
  notes: string[];
}

export interface ResearchCleanupStorage
  extends Pick<
    IStorage,
    | "getPortfolioOptimizationHistory"
    | "getPaperStrategyActivations"
    | "listPaperValidationReports"
    | "listExecutionCostProfiles"
    | "listPaperOrderTelemetry"
    | "listStrategySweepRuns"
    | "listStrategySweepVariants"
    | "listStrategyTournamentRuns"
    | "deleteResearchArtifacts"
  > {}

const DAILY_REPORT_METHOD = "research_daily_report";
const DATA_QUALITY_METHOD = "research_data_quality";
const READINESS_METHOD = "research_live_readiness";

export const DEFAULT_RESEARCH_RETENTION_POLICY: ResearchRetentionPolicy = {
  dailyReportsDays: 120,
  dataQualityReportsDays: 120,
  liveReadinessReportsDays: 180,
  paperValidationReportsDays: 180,
  executionCostProfilesDays: 180,
  orderTelemetryDays: 90,
  sweepRunsDays: 180,
  tournamentRunsDays: 180,
  evidenceExportFilesDays: 180,
  keepMinimumPerType: 10,
  archiveBeforeDelete: true,
  archiveDir: "research-archive",
  exportDir: "research-exports",
};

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

export function readResearchRetentionPolicyFromEnv(overrides: Partial<ResearchRetentionPolicy> = {}): ResearchRetentionPolicy {
  return {
    dailyReportsDays: readNumberEnv("RESEARCH_RETENTION_DAILY_REPORTS_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.dailyReportsDays),
    dataQualityReportsDays: readNumberEnv("RESEARCH_RETENTION_DATA_QUALITY_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.dataQualityReportsDays),
    liveReadinessReportsDays: readNumberEnv("RESEARCH_RETENTION_LIVE_READINESS_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.liveReadinessReportsDays),
    paperValidationReportsDays: readNumberEnv("RESEARCH_RETENTION_PAPER_VALIDATION_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.paperValidationReportsDays),
    executionCostProfilesDays: readNumberEnv("RESEARCH_RETENTION_EXECUTION_COST_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.executionCostProfilesDays),
    orderTelemetryDays: readNumberEnv("RESEARCH_RETENTION_ORDER_TELEMETRY_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.orderTelemetryDays),
    sweepRunsDays: readNumberEnv("RESEARCH_RETENTION_SWEEP_RUNS_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.sweepRunsDays),
    tournamentRunsDays: readNumberEnv("RESEARCH_RETENTION_TOURNAMENT_RUNS_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.tournamentRunsDays),
    evidenceExportFilesDays: readNumberEnv("RESEARCH_RETENTION_EXPORT_FILES_DAYS", DEFAULT_RESEARCH_RETENTION_POLICY.evidenceExportFilesDays),
    keepMinimumPerType: Math.max(0, Math.floor(readNumberEnv("RESEARCH_RETENTION_KEEP_MINIMUM", DEFAULT_RESEARCH_RETENTION_POLICY.keepMinimumPerType))),
    archiveBeforeDelete: readBooleanEnv("RESEARCH_CLEANUP_ARCHIVE_BEFORE_DELETE", DEFAULT_RESEARCH_RETENTION_POLICY.archiveBeforeDelete),
    archiveDir: process.env.RESEARCH_ARCHIVE_DIR?.trim() || DEFAULT_RESEARCH_RETENTION_POLICY.archiveDir,
    exportDir: process.env.RESEARCH_EXPORT_DIR?.trim() || DEFAULT_RESEARCH_RETENTION_POLICY.exportDir,
    ...overrides,
  };
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function cutoffIso(generatedAt: string, days: number): string {
  return new Date(new Date(generatedAt).getTime() - Math.max(0, days) * 24 * 60 * 60 * 1000).toISOString();
}

function artifact(type: string, id: number | undefined, timestamp: string, reason: string): ResearchCleanupArtifact {
  return { type, id, timestamp, reason };
}

function keepNewestAndFilter<T>(
  rows: T[],
  keepMinimum: number,
  timestamp: (row: T) => string | null,
  cutoff: string,
  preserve: (row: T) => boolean,
): { candidates: T[]; preserved: T[] } {
  const sorted = [...rows].sort((a, b) => {
    const left = timestamp(a) ?? "";
    const right = timestamp(b) ?? "";
    return right.localeCompare(left);
  });
  const candidates: T[] = [];
  const preserved: T[] = [];
  sorted.forEach((row, index) => {
    const ts = timestamp(row);
    if (index < keepMinimum || !ts || ts >= cutoff || preserve(row)) {
      if (preserve(row)) preserved.push(row);
      return;
    }
    candidates.push(row);
  });
  return { candidates, preserved };
}

function groupPush(groups: Record<string, ResearchCleanupArtifact[]>, item: ResearchCleanupArtifact): void {
  groups[item.type] = groups[item.type] ?? [];
  groups[item.type]!.push(item);
}

function uniqueNumbers(values: Array<number | null | undefined>): Set<number> {
  return new Set(values.filter((value): value is number => Number.isInteger(value)));
}

function resolveSafeChild(root: string, child: string): string | null {
  const rootAbs = path.resolve(root);
  const childAbs = path.resolve(rootAbs, child);
  if (childAbs !== rootAbs && !childAbs.startsWith(`${rootAbs}${path.sep}`)) return null;
  return childAbs;
}

function collectExportFiles(policy: ResearchRetentionPolicy, generatedAt: string): ResearchCleanupArtifact[] {
  if (!existsSync(policy.exportDir)) return [];
  const cutoff = cutoffIso(generatedAt, policy.evidenceExportFilesDays);
  const files = readdirSync(policy.exportDir)
    .filter((name) => name.endsWith(".json") || name.endsWith(".md"))
    .map((name) => {
      const fullPath = resolveSafeChild(policy.exportDir, name);
      if (!fullPath) return null;
      const stat = statSync(fullPath);
      return { name, fullPath, mtimeIso: stat.mtime.toISOString() };
    })
    .filter((item): item is { name: string; fullPath: string; mtimeIso: string } => item != null)
    .sort((a, b) => b.mtimeIso.localeCompare(a.mtimeIso));
  return files
    .filter((file, index) => index >= policy.keepMinimumPerType && file.mtimeIso < cutoff)
    .map((file) => ({
      type: "evidenceExportFiles",
      path: file.fullPath,
      timestamp: file.mtimeIso,
      reason: `older than ${policy.evidenceExportFilesDays}d export retention`,
    }));
}

function archivePayload(params: {
  generatedAt: string;
  candidates: Record<string, ResearchCleanupArtifact[]>;
  rows: Record<string, unknown[]>;
  files: ResearchCleanupArtifact[];
}) {
  return {
    generatedAt: params.generatedAt,
    safety: "Research cleanup archive only. No live trading behavior is changed.",
    candidates: params.candidates,
    rows: params.rows,
    files: params.files.map((file) => ({
      path: file.path,
      timestamp: file.timestamp,
      reason: file.reason,
    })),
  };
}

function safeTimestamp(iso: string): string {
  return iso.replace(/[:.]/g, "-");
}

function writeArchive(params: {
  archiveDir: string;
  generatedAt: string;
  payload: unknown;
  files: ResearchCleanupArtifact[];
}): string {
  mkdirSync(params.archiveDir, { recursive: true });
  const base = `research-cleanup-${safeTimestamp(params.generatedAt)}`;
  const archivePath = path.join(params.archiveDir, `${base}.json`);
  writeFileSync(archivePath, JSON.stringify(params.payload, null, 2), "utf8");
  const fileArchiveDir = path.join(params.archiveDir, `${base}-files`);
  for (const file of params.files) {
    if (!file.path || !existsSync(file.path)) continue;
    mkdirSync(fileArchiveDir, { recursive: true });
    copyFileSync(file.path, path.join(fileArchiveDir, path.basename(file.path)));
  }
  return archivePath;
}

export async function runResearchCleanup(
  storage: ResearchCleanupStorage,
  userId: number,
  input: ResearchCleanupInput = {},
): Promise<ResearchCleanupReport> {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const dryRun = input.apply === true ? false : input.dryRun !== false;
  const policy = readResearchRetentionPolicyFromEnv({
    ...input.policy,
    archiveBeforeDelete: input.archive ?? input.policy?.archiveBeforeDelete ?? readResearchRetentionPolicyFromEnv().archiveBeforeDelete,
  });
  const candidates: Record<string, ResearchCleanupArtifact[]> = {};
  const preserved: Record<string, ResearchCleanupArtifact[]> = {};

  const [
    dailyReports,
    dataQualityReports,
    readinessReports,
    paperValidations,
    executionCosts,
    telemetryRows,
    sweepRuns,
    tournaments,
    activations,
  ] = await Promise.all([
    storage.getPortfolioOptimizationHistory(userId, { method: DAILY_REPORT_METHOD, limit: 10000 }),
    storage.getPortfolioOptimizationHistory(userId, { method: DATA_QUALITY_METHOD, limit: 10000 }),
    storage.getPortfolioOptimizationHistory(userId, { method: READINESS_METHOD, limit: 10000 }),
    storage.listPaperValidationReports(userId, { limit: 10000 }),
    storage.listExecutionCostProfiles(userId, { limit: 10000 }),
    storage.listPaperOrderTelemetry(userId, { limit: 10000 }),
    storage.listStrategySweepRuns(userId, { limit: 10000 }),
    storage.listStrategyTournamentRuns(userId, { limit: 10000 }),
    storage.getPaperStrategyActivations(userId, { limit: 10000 }),
  ]);

  const protectedActivations = activations.filter((row) => row.status === "paper_active" || row.status === "paused");
  const protectedActivationIds = uniqueNumbers(protectedActivations.map((row) => row.id));
  const protectedTournamentIds = uniqueNumbers(protectedActivations.map((row) => row.sourceTournamentRunId));
  const protectedSweepRunIds = new Set<number>();
  const protectedSweepVariantIds = new Set<number>();

  for (const report of paperValidations) {
    if (report.activationId == null || !protectedActivationIds.has(report.activationId)) continue;
    protectedTournamentIds.add(report.sourceTournamentRunId ?? -1);
    const parsed = parseJson<{ activation?: { sweepRunId?: number | null; sweepVariantId?: number | null } }>(report.reportJson, {});
    if (parsed.activation?.sweepRunId != null) protectedSweepRunIds.add(parsed.activation.sweepRunId);
    if (parsed.activation?.sweepVariantId != null) protectedSweepVariantIds.add(parsed.activation.sweepVariantId);
  }

  const addRows = <T extends { id: number }>(
    type: string,
    rows: T[],
    days: number,
    timestamp: (row: T) => string | null,
    preserveRow: (row: T) => boolean,
  ) => {
    const selected = keepNewestAndFilter(rows, policy.keepMinimumPerType, timestamp, cutoffIso(generatedAt, days), preserveRow);
    for (const row of selected.candidates) {
      groupPush(candidates, artifact(type, row.id, timestamp(row) ?? generatedAt, `older than ${days}d retention`));
    }
    for (const row of selected.preserved) {
      groupPush(preserved, { ...artifact(type, row.id, timestamp(row) ?? generatedAt, "linked to active paper candidate"), preserved: true });
    }
  };

  addRows("dailyReports", dailyReports, policy.dailyReportsDays, (row) => row.timestamp, () => false);
  addRows("dataQualityReports", dataQualityReports, policy.dataQualityReportsDays, (row) => row.timestamp, () => false);
  addRows("liveReadinessReports", readinessReports, policy.liveReadinessReportsDays, (row) => row.timestamp, () => false);
  addRows(
    "paperValidationReports",
    paperValidations,
    policy.paperValidationReportsDays,
    (row) => row.generatedAt,
    (row) => row.activationId != null && protectedActivationIds.has(row.activationId),
  );
  addRows("executionCostProfiles", executionCosts, policy.executionCostProfilesDays, (row) => row.generatedAt, () => false);
  addRows("orderTelemetryRows", telemetryRows, policy.orderTelemetryDays, (row) => row.updatedAt, (row) => row.activationId != null && protectedActivationIds.has(row.activationId));
  addRows(
    "sweepRuns",
    sweepRuns.filter((run) => !["queued", "running", "cancel_requested"].includes(run.status)),
    policy.sweepRunsDays,
    (row) => row.updatedAt,
    (row) => protectedSweepRunIds.has(row.id),
  );
  addRows("tournamentRuns", tournaments, policy.tournamentRunsDays, (row) => row.completedAt ?? row.createdAt, (row) => protectedTournamentIds.has(row.id));

  for (const file of collectExportFiles(policy, generatedAt)) groupPush(candidates, file);

  const idsFor = (type: string) => (candidates[type] ?? []).map((item) => item.id).filter((id): id is number => id != null);
  const sweepRunIds = idsFor("sweepRuns");
  const sweepVariantIds: number[] = [];
  for (const sweepRun of sweepRuns.filter((run) => sweepRunIds.includes(run.id))) {
    const variants: StrategySweepVariantRow[] = await storage.listStrategySweepVariants(userId, sweepRun.id);
    for (const variant of variants) {
      if (!protectedSweepVariantIds.has(variant.id)) sweepVariantIds.push(variant.id);
    }
  }

  const rowsForArchive: Record<string, unknown[]> = {
    dailyReports: dailyReports.filter((row) => idsFor("dailyReports").includes(row.id)),
    dataQualityReports: dataQualityReports.filter((row) => idsFor("dataQualityReports").includes(row.id)),
    liveReadinessReports: readinessReports.filter((row) => idsFor("liveReadinessReports").includes(row.id)),
    paperValidationReports: paperValidations.filter((row) => idsFor("paperValidationReports").includes(row.id)),
    executionCostProfiles: executionCosts.filter((row) => idsFor("executionCostProfiles").includes(row.id)),
    orderTelemetryRows: telemetryRows.filter((row) => idsFor("orderTelemetryRows").includes(row.id)),
    sweepRuns: sweepRuns.filter((row) => sweepRunIds.includes(row.id)),
    tournamentRuns: tournaments.filter((row) => idsFor("tournamentRuns").includes(row.id)),
  };
  const exportFileCandidates = candidates.evidenceExportFiles ?? [];
  let archivePath: string | null = null;
  const hasCandidates = Object.values(candidates).some((items) => items.length > 0);
  if (!dryRun && policy.archiveBeforeDelete && hasCandidates) {
    archivePath = writeArchive({
      archiveDir: policy.archiveDir,
      generatedAt,
      payload: archivePayload({ generatedAt, candidates, rows: rowsForArchive, files: exportFileCandidates }),
      files: exportFileCandidates,
    });
  }

  const deleted = dryRun
    ? {
        portfolioOptimizationHistory: 0,
        paperValidationReports: 0,
        executionCostProfiles: 0,
        paperOrderTelemetry: 0,
        strategySweepRuns: 0,
        strategySweepVariants: 0,
        strategyTournamentRuns: 0,
      }
    : await storage.deleteResearchArtifacts(userId, {
        portfolioOptimizationHistoryIds: [
          ...idsFor("dailyReports"),
          ...idsFor("dataQualityReports"),
          ...idsFor("liveReadinessReports"),
        ],
        paperValidationReportIds: idsFor("paperValidationReports"),
        executionCostProfileIds: idsFor("executionCostProfiles"),
        paperOrderTelemetryIds: idsFor("orderTelemetryRows"),
        strategySweepRunIds: sweepRunIds,
        strategySweepVariantIds: sweepVariantIds,
        strategyTournamentRunIds: idsFor("tournamentRuns"),
      });

  let deletedFiles = 0;
  if (!dryRun) {
    for (const file of exportFileCandidates) {
      if (!file.path) continue;
      const safe = resolveSafeChild(policy.exportDir, path.basename(file.path));
      if (!safe || path.resolve(file.path) !== safe || !existsSync(file.path)) continue;
      rmSync(file.path, { force: true });
      deletedFiles += 1;
    }
  }

  const estimatedRowsRemoved = Object.entries(candidates)
    .filter(([type]) => type !== "evidenceExportFiles")
    .reduce((sum, [, items]) => sum + items.length, 0);
  const estimatedFilesRemoved = exportFileCandidates.length;

  return {
    generatedAt,
    dryRun,
    applied: !dryRun,
    policy,
    archivePath,
    candidates,
    preserved,
    deleted: {
      dailyReports: dryRun ? 0 : idsFor("dailyReports").length,
      dataQualityReports: dryRun ? 0 : idsFor("dataQualityReports").length,
      liveReadinessReports: dryRun ? 0 : idsFor("liveReadinessReports").length,
      paperValidationReports: deleted.paperValidationReports,
      executionCostProfiles: deleted.executionCostProfiles,
      orderTelemetryRows: deleted.paperOrderTelemetry,
      sweepRuns: deleted.strategySweepRuns,
      sweepVariants: deleted.strategySweepVariants,
      tournamentRuns: deleted.strategyTournamentRuns,
      evidenceExportFiles: deletedFiles,
    },
    estimatedRowsRemoved,
    estimatedFilesRemoved,
    notes: [
      dryRun ? "Dry run only; no rows or files were deleted." : "Cleanup applied to eligible research artifacts.",
      "Active paper candidate evidence is preserved.",
      "Cleanup is research-only and never places orders.",
    ],
  };
}
