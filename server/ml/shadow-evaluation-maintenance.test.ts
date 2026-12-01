import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import {
  runShadowEvaluationMaintenance,
  SHADOW_MAINTENANCE_CONFIRMATION,
} from "./shadow-evaluation-maintenance";

const GENERATED_AT = "2026-11-30T18:00:00.000Z";
const OLD = "2026-01-01T18:00:00.000Z";
const RECENT = "2026-11-29T18:00:00.000Z";

async function seed(storage: MemStorage) {
  const base = {
    symbol: "SPY",
    strategy: "momentum",
    direction: "bullish",
    strength: 0.7,
    liveModel: "heuristic-v1",
    liveProbability: 0.7,
    liveDecision: "trade",
    heuristicProbability: 0.7,
    heuristicDecision: "trade",
    logisticProbability: 0.65,
    logisticDecision: "trade",
    agreedOnDecision: 1,
    pnl: null,
  };
  await storage.createShadowEvaluation({ ...base, tradeId: null, outcome: null, entryTime: OLD, resolvedAt: null }, 1);
  await storage.createShadowEvaluation({ ...base, tradeId: null, outcome: null, entryTime: RECENT, resolvedAt: null }, 1);
  await storage.createShadowEvaluation({ ...base, tradeId: 42, outcome: null, entryTime: OLD, resolvedAt: null }, 1);
  await storage.createShadowEvaluation({ ...base, tradeId: 43, outcome: "win", entryTime: OLD, resolvedAt: OLD }, 1);
}

describe("shadow evaluation maintenance", () => {
  it("previews stale orphan counts without deleting data", async () => {
    const storage = new MemStorage();
    await seed(storage);

    const report = await runShadowEvaluationMaintenance(storage, 1, {
      generatedAt: GENERATED_AT,
      retentionDays: 30,
    });

    expect(report.dryRun).toBe(true);
    expect(report.deleted).toBe(0);
    expect(report.before).toMatchObject({ total: 4, orphaned: 2, staleOrphaned: 1, tradeLinked: 2, resolved: 1 });
    expect((await storage.getRecentShadowEvaluations(10, 1))).toHaveLength(4);
  });

  it("requires explicit confirmation before applying", async () => {
    const storage = new MemStorage();
    await seed(storage);

    await expect(runShadowEvaluationMaintenance(storage, 1, {
      generatedAt: GENERATED_AT,
      apply: true,
      confirmationText: "wrong",
    })).rejects.toThrow("Apply requires confirmationText");
  });

  it("deletes only a bounded batch of stale unlinked unresolved rows", async () => {
    const storage = new MemStorage();
    await seed(storage);

    const report = await runShadowEvaluationMaintenance(storage, 1, {
      generatedAt: GENERATED_AT,
      retentionDays: 30,
      batchLimit: 1,
      apply: true,
      confirmationText: SHADOW_MAINTENANCE_CONFIRMATION,
    });

    expect(report.deleted).toBe(1);
    expect(report.after).toMatchObject({ total: 3, orphaned: 1, staleOrphaned: 0, tradeLinked: 2, resolved: 1 });
  });
});
