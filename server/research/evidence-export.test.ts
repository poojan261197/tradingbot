import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  buildEvidenceExportBundle,
  renderEvidenceBundleJson,
  renderEvidenceBundleMarkdown,
} from "./evidence-export";

async function seedEvidence(storage: MemStorage) {
  const tournament = await storage.saveStrategyTournamentRun(1, {
    name: "audit tournament",
    status: "completed",
    configJson: "{}",
    reportJson: JSON.stringify({ generatedAt: "2026-05-19T00:00:00.000Z", entries: [], winner: null, notes: [] }),
    failureReasonsJson: "[]",
    createdAt: "2026-05-19T00:00:00.000Z",
    completedAt: "2026-05-19T00:10:00.000Z",
  });
  const sweep = await storage.createStrategySweepRun(1, {
    name: "audit sweep",
    status: "completed",
    strategy: "momentum",
    symbolsJson: JSON.stringify(["AAPL"]),
    startDate: "2026-01-01",
    endDate: "2026-05-01",
    configGridJson: "{}",
    totalVariants: 1,
    completedVariants: 1,
    failureReason: null,
    createdAt: "2026-05-19T00:00:00.000Z",
    updatedAt: "2026-05-19T00:00:00.000Z",
  });
  const variant = await storage.createStrategySweepVariant(1, {
    sweepRunId: sweep.id,
    variantIndex: 1,
    strategy: "momentum",
    configJson: "{}",
    backtestRunId: 77,
    tournamentRunId: tournament.id,
    rank: 1,
    promotionDecision: "paper_candidate",
    failureReasonsJson: "[]",
    aggregateMetricsJson: "{}",
    macroRegimeMetricsJson: "{}",
    status: "completed",
    errorMessage: null,
    createdAt: "2026-05-19T00:00:00.000Z",
    updatedAt: "2026-05-19T00:00:00.000Z",
  });
  const activation = await storage.savePaperStrategyActivation(1, {
    sourceTournamentRunId: tournament.id,
    sourceBacktestRunId: 77,
    strategy: "momentum",
    status: "paper_active",
    activatedAt: "2026-05-19T00:00:00.000Z",
    updatedAt: "2026-05-19T00:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    activationRationale: "passed",
    configSnapshotJson: "{}",
    promotionGateSnapshotJson: "{}",
    latestValidationStatus: "passed",
    notes: null,
  });
  const paperValidation = await storage.savePaperValidationReport(1, {
    activationId: activation.id,
    sourceTournamentRunId: tournament.id,
    sourceBacktestRunId: 77,
    strategy: "momentum",
    status: "passed",
    paperTradeCount: 12,
    expectedExpectancy: 10,
    paperExpectancy: 8,
    driftPct: -0.2,
    reportJson: JSON.stringify({
      activation: {
        id: activation.id,
        sweepRunId: sweep.id,
        sweepVariantId: variant.id,
      },
      paper: { tradeCount: 12 },
    }),
    failureReasonsJson: "[]",
    generatedAt: "2026-05-19T01:00:00.000Z",
  });
  const cost = await storage.saveExecutionCostProfile(1, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
    sampleSize: 30,
    avgSlippageBps: 12,
    p50SlippageBps: 10,
    p90SlippageBps: 18,
    p95SlippageBps: 22,
    estimatedSpreadBps: 6,
    rejectRate: 0.01,
    missedRate: 0,
    generatedAt: "2026-05-19T01:05:00.000Z",
    payloadJson: "{}",
  });
  await storage.upsertPaperOrderTelemetry(1, {
    brokerOrderId: "audit-order",
    clientOrderId: null,
    signalTimestamp: "2026-05-19T14:29:55.000Z",
    submittedAt: "2026-05-19T14:30:00.000Z",
    acceptedAt: null,
    filledAt: "2026-05-19T14:30:05.000Z",
    canceledAt: null,
    rejectedAt: null,
    symbol: "AAPL",
    side: "buy",
    requestedQty: 10,
    filledQty: 10,
    requestedPrice: 100,
    notionalPrice: 100,
    avgFillPrice: 100.1,
    orderType: "limit",
    timeInForce: "day",
    status: "filled",
    rejectionReason: null,
    cancelReason: null,
    relatedTradeId: null,
    strategy: "momentum",
    configJson: "{}",
    activationId: activation.id,
    macroRegime: "risk_on",
    eventContextJson: JSON.stringify(["normal_day"]),
    rawBrokerPayloadJson: "{}",
    createdAt: "2026-05-19T14:30:00.000Z",
    updatedAt: "2026-05-19T14:30:05.000Z",
  });
  const dataQuality = await storage.savePortfolioOptimizationHistory(1, {
    timestamp: "2026-05-19T01:10:00.000Z",
    method: "research_data_quality",
    regime: "research_data_quality",
    portfolioValue: 0,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({ generatedAt: "2026-05-19T01:10:00.000Z", status: "pass", blockingReasons: [], warningReasons: [], staleSources: [] }),
    expectedReturn: 0,
    expectedRisk: 0,
    sharpeRatio: 0,
    rationale: "pass",
  });
  const portfolio = await storage.savePortfolioOptimizationHistory(1, {
    timestamp: "2026-05-19T01:20:00.000Z",
    method: "research_portfolio_equal_weight",
    regime: "research_paper",
    portfolioValue: 100000,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({ generatedAt: "2026-05-19T01:20:00.000Z", decision: "approved", failureReasons: [], weights: [{ activationId: activation.id, strategy: "momentum", weight: 1 }] }),
    expectedReturn: 8,
    expectedRisk: 0.05,
    sharpeRatio: 1,
    rationale: "approved",
  });
  const daily = await storage.savePortfolioOptimizationHistory(1, {
    timestamp: "2026-05-19T01:30:00.000Z",
    method: "research_daily_report",
    regime: "research_operations",
    portfolioValue: 0,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({ generatedAt: "2026-05-19T01:30:00.000Z", health: "healthy", activePaperCandidates: [{ activationId: activation.id, strategy: "momentum" }], blockers: [], missingEvidence: [] }),
    expectedReturn: 0,
    expectedRisk: 0,
    sharpeRatio: 0,
    rationale: "healthy",
  });
  const readiness = await storage.savePortfolioOptimizationHistory(1, {
    timestamp: "2026-05-19T01:40:00.000Z",
    method: "research_live_readiness",
    regime: "research_governance",
    portfolioValue: 0,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({
      generatedAt: "2026-05-19T01:40:00.000Z",
      status: "ready_for_review",
      blockingReasons: [],
      missingEvidence: [],
      evidenceBundle: {
        paperActivationIds: [activation.id],
        tournamentRunIds: [tournament.id],
        sweepRunIds: [sweep.id],
        sweepVariantIds: [variant.id],
        paperValidationReportIds: [paperValidation.id],
        executionCostProfileId: cost.id,
        orderTelemetrySampleSize: 1,
        portfolioAllocationReportId: portfolio.id,
        dataQualityReportId: dataQuality.id,
      },
    }),
    expectedReturn: 0,
    expectedRisk: 0,
    sharpeRatio: 0,
    rationale: "ready",
  });
  return { tournament, sweep, variant, activation, paperValidation, cost, dataQuality, portfolio, daily, readiness };
}

describe("research evidence export", () => {
  it("includes required evidence IDs", async () => {
    const storage = new MemStorage();
    const seeded = await seedEvidence(storage);

    const bundle = await buildEvidenceExportBundle(storage, 1, "2026-05-19T02:00:00.000Z");

    expect(bundle.candidateIds.paperActivationIds).toEqual([seeded.activation.id]);
    expect(bundle.candidateIds.tournamentRunIds).toEqual([seeded.tournament.id]);
    expect(bundle.candidateIds.sweepRunIds).toEqual([seeded.sweep.id]);
    expect(bundle.candidateIds.sweepVariantIds).toEqual([seeded.variant.id]);
    expect(bundle.candidateIds.paperValidationReportIds).toEqual([seeded.paperValidation.id]);
    expect(bundle.candidateIds.executionCostProfileId).toBe(seeded.cost.id);
  });

  it("represents missing evidence clearly", async () => {
    const storage = new MemStorage();

    const bundle = await buildEvidenceExportBundle(storage, 1);

    expect(bundle.missingEvidence).toContain("missing data quality report");
    expect(bundle.missingEvidence).toContain("missing live-readiness report");
    expect(bundle.missingEvidence).toContain("missing tournament report");
  });

  it("renders parseable stable JSON", async () => {
    const storage = new MemStorage();
    await seedEvidence(storage);

    const raw = renderEvidenceBundleJson(await buildEvidenceExportBundle(storage, 1));

    expect(JSON.parse(raw).safetyStatement).toContain("research-only");
  });

  it("renders markdown with safety statement and summary sections", async () => {
    const storage = new MemStorage();
    await seedEvidence(storage);

    const markdown = renderEvidenceBundleMarkdown(await buildEvidenceExportBundle(storage, 1));

    expect(markdown).toContain("Research Evidence Audit Bundle");
    expect(markdown).toContain("does not enable live trading");
    expect(markdown).toContain("## Evidence IDs");
  });

  it("does not call live/order paths", async () => {
    const storage = new MemStorage();
    const placeOrder = vi.fn();
    await seedEvidence(storage);

    await buildEvidenceExportBundle(Object.assign(storage, { placeOrder }) as any, 1);

    expect(placeOrder).not.toHaveBeenCalled();
  });
});

