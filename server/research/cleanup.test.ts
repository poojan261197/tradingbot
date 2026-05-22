import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import { runResearchCleanup } from "./cleanup";

const NOW = "2026-05-19T12:00:00.000Z";
const OLD = "2025-01-01T12:00:00.000Z";
const RECENT = "2026-05-18T12:00:00.000Z";

async function seedPortfolioReport(storage: MemStorage, method: string, timestamp: string) {
  return storage.savePortfolioOptimizationHistory(1, {
    timestamp,
    method,
    regime: "research",
    portfolioValue: 0,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({ generatedAt: timestamp, status: "pass", blockingReasons: [] }),
    expectedReturn: 0,
    expectedRisk: 0,
    sharpeRatio: 0,
    rationale: method,
  });
}

async function seedTournament(storage: MemStorage, createdAt = OLD) {
  return storage.saveStrategyTournamentRun(1, {
    name: "old tournament",
    status: "completed",
    configJson: "{}",
    reportJson: "{}",
    failureReasonsJson: "[]",
    createdAt,
    completedAt: createdAt,
  });
}

async function seedSweep(storage: MemStorage, tournamentRunId: number, createdAt = OLD) {
  const run = await storage.createStrategySweepRun(1, {
    name: "old sweep",
    status: "completed",
    strategy: "momentum",
    symbolsJson: JSON.stringify(["AAPL"]),
    startDate: "2024-01-01",
    endDate: "2024-02-01",
    configGridJson: "{}",
    totalVariants: 1,
    completedVariants: 1,
    failureReason: null,
    createdAt,
    updatedAt: createdAt,
  });
  const variant = await storage.createStrategySweepVariant(1, {
    sweepRunId: run.id,
    variantIndex: 0,
    strategy: "momentum",
    configJson: "{}",
    backtestRunId: null,
    tournamentRunId,
    rank: 1,
    promotionDecision: "paper_candidate",
    failureReasonsJson: "[]",
    aggregateMetricsJson: "{}",
    macroRegimeMetricsJson: "{}",
    status: "completed",
    errorMessage: null,
    createdAt,
    updatedAt: createdAt,
  });
  return { run, variant };
}

async function seedValidation(storage: MemStorage, activationId: number | null, tournamentRunId: number | null, generatedAt = OLD, reportJson = "{}") {
  return storage.savePaperValidationReport(1, {
    activationId,
    sourceTournamentRunId: tournamentRunId,
    sourceBacktestRunId: null,
    strategy: "momentum",
    status: "passed",
    paperTradeCount: 25,
    expectedExpectancy: 3,
    paperExpectancy: 2,
    driftPct: -0.1,
    reportJson,
    failureReasonsJson: "[]",
    generatedAt,
  });
}

async function seedCostsAndTelemetry(storage: MemStorage, generatedAt = OLD) {
  const cost = await storage.saveExecutionCostProfile(1, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
    sampleSize: 10,
    avgSlippageBps: 5,
    p50SlippageBps: 4,
    p90SlippageBps: 8,
    p95SlippageBps: 10,
    estimatedSpreadBps: 2,
    rejectRate: 0,
    missedRate: 0,
    generatedAt,
    payloadJson: "{}",
  });
  const telemetry = await storage.upsertPaperOrderTelemetry(1, {
    brokerOrderId: `old-${generatedAt}`,
    clientOrderId: null,
    signalTimestamp: generatedAt,
    submittedAt: generatedAt,
    acceptedAt: null,
    filledAt: generatedAt,
    canceledAt: null,
    rejectedAt: null,
    symbol: "AAPL",
    side: "buy",
    requestedQty: 1,
    filledQty: 1,
    requestedPrice: 100,
    notionalPrice: 100,
    avgFillPrice: 100,
    orderType: "market",
    timeInForce: "day",
    status: "filled",
    rejectionReason: null,
    cancelReason: null,
    relatedTradeId: null,
    strategy: "momentum",
    configJson: "{}",
    activationId: null,
    macroRegime: "risk_on",
    eventContextJson: "{}",
    rawBrokerPayloadJson: "{}",
    createdAt: generatedAt,
    updatedAt: generatedAt,
  });
  return { cost, telemetry };
}

function tempDir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

const shortPolicy = (archiveDir = tempDir("research-archive-"), exportDir = tempDir("research-exports-")) => ({
  dailyReportsDays: 30,
  dataQualityReportsDays: 30,
  liveReadinessReportsDays: 30,
  paperValidationReportsDays: 30,
  executionCostProfilesDays: 30,
  orderTelemetryDays: 30,
  sweepRunsDays: 30,
  tournamentRunsDays: 30,
  evidenceExportFilesDays: 30,
  keepMinimumPerType: 0,
  archiveBeforeDelete: true,
  archiveDir,
  exportDir,
});

describe("research artifact cleanup", () => {
  it("dry-run does not delete eligible artifacts", async () => {
    const storage = new MemStorage();
    await seedPortfolioReport(storage, "research_daily_report", OLD);

    const report = await runResearchCleanup(storage, 1, {
      dryRun: true,
      generatedAt: NOW,
      policy: shortPolicy(),
    });

    expect(report.dryRun).toBe(true);
    expect(report.estimatedRowsRemoved).toBe(1);
    expect((await storage.getPortfolioOptimizationHistory(1, { method: "research_daily_report", limit: 10 }))).toHaveLength(1);
  });

  it("apply deletes only eligible old artifacts and preserves recent artifacts", async () => {
    const storage = new MemStorage();
    await seedPortfolioReport(storage, "research_daily_report", OLD);
    await seedPortfolioReport(storage, "research_daily_report", RECENT);
    await seedCostsAndTelemetry(storage, OLD);
    await seedCostsAndTelemetry(storage, RECENT);

    const report = await runResearchCleanup(storage, 1, {
      apply: true,
      generatedAt: NOW,
      policy: shortPolicy(),
    });

    expect(report.applied).toBe(true);
    expect(report.deleted.dailyReports).toBe(1);
    expect(report.deleted.executionCostProfiles).toBe(1);
    expect(report.deleted.orderTelemetryRows).toBe(1);
    expect((await storage.getPortfolioOptimizationHistory(1, { method: "research_daily_report", limit: 10 }))).toHaveLength(1);
    expect((await storage.listExecutionCostProfiles(1, { limit: 10 }))).toHaveLength(1);
    expect((await storage.listPaperOrderTelemetry(1, { limit: 10 }))).toHaveLength(1);
  });

  it("writes archive files before deletion", async () => {
    const storage = new MemStorage();
    const archiveDir = tempDir("research-archive-");
    const exportDir = tempDir("research-exports-");
    await seedPortfolioReport(storage, "research_data_quality", OLD);
    const exportPath = path.join(exportDir, "research-evidence-old.json");
    writeFileSync(exportPath, JSON.stringify({ old: true }), "utf8");
    const oldDate = new Date(OLD);
    utimesSync(exportPath, oldDate, oldDate);

    const report = await runResearchCleanup(storage, 1, {
      apply: true,
      generatedAt: NOW,
      policy: shortPolicy(archiveDir, exportDir),
    });

    expect(report.archivePath).toBeTruthy();
    expect(existsSync(report.archivePath!)).toBe(true);
    expect(readFileSync(report.archivePath!, "utf8")).toContain("dataQualityReports");
    expect(existsSync(exportPath)).toBe(false);
    rmSync(archiveDir, { recursive: true, force: true });
    rmSync(exportDir, { recursive: true, force: true });
  });

  it("preserves linked active candidate evidence", async () => {
    const storage = new MemStorage();
    const tournament = await seedTournament(storage);
    const sweep = await seedSweep(storage, tournament.id);
    const activation = await storage.savePaperStrategyActivation(1, {
      sourceTournamentRunId: tournament.id,
      sourceBacktestRunId: null,
      strategy: "momentum",
      status: "paper_active",
      activatedAt: RECENT,
      updatedAt: RECENT,
      pausedAt: null,
      stoppedAt: null,
      activationRationale: "active",
      configSnapshotJson: "{}",
      promotionGateSnapshotJson: "{}",
      latestValidationStatus: "passed",
      notes: null,
    });
    await seedValidation(
      storage,
      activation.id,
      tournament.id,
      OLD,
      JSON.stringify({ activation: { sweepRunId: sweep.run.id, sweepVariantId: sweep.variant.id } }),
    );

    const report = await runResearchCleanup(storage, 1, {
      apply: true,
      generatedAt: NOW,
      policy: shortPolicy(),
    });

    expect(report.preserved.paperValidationReports?.length).toBe(1);
    expect(report.preserved.tournamentRuns?.length).toBe(1);
    expect(report.preserved.sweepRuns?.length).toBe(1);
    expect(await storage.getStrategyTournamentRun(tournament.id, 1)).toBeTruthy();
    expect(await storage.getStrategySweepRun(sweep.run.id, 1)).toBeTruthy();
    expect(await storage.listPaperValidationReports(1, { activationId: activation.id })).toHaveLength(1);
  });

  it("does not call live/order paths", async () => {
    const storage = new MemStorage();
    const placeOrder = vi.fn();
    await seedPortfolioReport(storage, "research_daily_report", OLD);

    await runResearchCleanup(Object.assign(storage, { placeOrder }) as any, 1, {
      dryRun: true,
      generatedAt: NOW,
      policy: shortPolicy(),
    });

    expect(placeOrder).not.toHaveBeenCalled();
  });
});
