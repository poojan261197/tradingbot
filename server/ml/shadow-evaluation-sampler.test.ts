import { describe, expect, it, vi } from "vitest";
import type { InsertShadowEvaluation, ShadowEvaluationRow } from "@shared/schema";
import { ShadowEvaluationSampler } from "./shadow-evaluation-sampler";

const base: InsertShadowEvaluation = {
  tradeId: null,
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
  outcome: null,
  pnl: null,
  entryTime: "2026-11-30T17:00:00.000Z",
  resolvedAt: null,
};

function row(id: number, overrides: Partial<ShadowEvaluationRow> = {}): ShadowEvaluationRow {
  return { id, userId: 1, ...base, ...overrides } as ShadowEvaluationRow;
}

describe("ShadowEvaluationSampler", () => {
  it("reuses the same decision sample inside the interval", async () => {
    const sampler = new ShadowEvaluationSampler({ minIntervalMinutes: 60, primeLimit: 5000 });
    const loader = vi.fn(async () => [row(12)]);
    await sampler.ensurePrimed(1, loader);

    expect(sampler.findReusable(1, base, "2026-11-30T17:59:59.000Z")).toBe(12);
    expect(loader).toHaveBeenCalledTimes(1);
    await sampler.ensurePrimed(1, loader);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("allows a fresh sample after the interval", () => {
    const sampler = new ShadowEvaluationSampler({ minIntervalMinutes: 60, primeLimit: 5000 });
    sampler.record(1, row(12));

    expect(sampler.findReusable(1, base, "2026-11-30T18:00:00.000Z")).toBeNull();
  });

  it("does not prime trade-linked or resolved rows", async () => {
    const sampler = new ShadowEvaluationSampler({ minIntervalMinutes: 60, primeLimit: 5000 });
    await sampler.ensurePrimed(1, async () => [
      row(1, { tradeId: 42 }),
      row(2, { outcome: "win", resolvedAt: "2026-11-30T17:30:00.000Z" }),
    ]);

    expect(sampler.findReusable(1, base, "2026-11-30T17:30:00.000Z")).toBeNull();
  });

  it("forgets a reused sample as soon as it becomes trade-linked", () => {
    const sampler = new ShadowEvaluationSampler({ minIntervalMinutes: 60, primeLimit: 5000 });
    sampler.record(1, row(12));
    sampler.forget(1, 12);

    expect(sampler.findReusable(1, base, "2026-11-30T17:30:00.000Z")).toBeNull();
  });
});
