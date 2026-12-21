import { describe, expect, it, vi } from "vitest";
import type { InsertResearchEvent, ResearchEventRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import type { StrategyResearchCouncilInput } from "./strategy-research-council";
import {
  buildCouncilReviewKey,
  canonicalHash,
  runOrGetStrategyCouncilReview,
} from "./strategy-research-council-review";

const baseInput: StrategyResearchCouncilInput = {
  strategyName: "ibs_010",
  hypothesis: "Daily ETF mean reversion after a low internal bar strength close.",
  mode: "fast",
  evidenceAsOf: "2026-06-24T00:45:09.522Z",
  metrics: { totalTrades: 999 },
  gates: {
    dataQualityPassed: true,
    walkForwardPassed: true,
    tournamentPassed: true,
    paperValidationPassed: true,
  },
  context: { symbols: ["SPY"], marketRegimes: ["unknown"] },
};

function finding(verdict: "support" | "mixed" = "support") {
  return JSON.stringify({
    verdict,
    score: verdict === "support" ? 0.5 : 0,
    confidence: 0.7,
    evidence: ["Persisted evidence only"],
    risks: ["Forward behavior is unknown"],
    data_gaps: ["Paper sample"],
  });
}

function managerDecision() {
  return JSON.stringify({
    decision: "paper_review",
    confidence: 0.7,
    thesis: "The stored research evidence supports forward paper review.",
    reasons: ["Stored walk-forward and tournament gates passed."],
    required_next_steps: ["Collect paper telemetry."],
    proposed_tests: ["Measure execution drift."],
  });
}

function successfulClient() {
  const replies = [finding(), finding("mixed"), finding("mixed"), managerDecision()];
  return {
    askModel: vi.fn(async () => replies.shift() ?? null),
    getStatus: vi.fn(() => ({
      enabled: true,
      roles: {
        sentiment: { cooling_down_keys: 0 },
        reasoning: { cooling_down_keys: 0 },
        general: { cooling_down_keys: 0 },
      },
    })),
  };
}

class MemoryReviewStorage {
  events: ResearchEventRow[] = [];
  tournament: Awaited<ReturnType<IStorage["getStrategyTournamentRun"]>>;

  async getResearchEvents(
    userId: number,
    params: Parameters<IStorage["getResearchEvents"]>[1],
  ): Promise<ResearchEventRow[]> {
    return this.events.filter((event) => event.userId === userId
      && (params.category == null || event.category === params.category)
      && (params.provider == null || event.provider === params.provider)
      && (params.subjectKey == null || event.subjectKey === params.subjectKey));
  }

  async upsertResearchEvents(userId: number, rows: InsertResearchEvent[]): Promise<number> {
    for (const row of rows) {
      const index = this.events.findIndex((event) => event.userId === userId
        && event.category === row.category
        && event.provider === row.provider
        && event.subjectKey === row.subjectKey
        && event.eventTime === row.eventTime);
      const stored = { id: index >= 0 ? this.events[index]!.id : this.events.length + 1, ...row } as ResearchEventRow;
      if (index >= 0) this.events[index] = stored;
      else this.events.push(stored);
    }
    return rows.length;
  }

  async getStrategyTournamentRun(id: number, userId: number) {
    return this.tournament?.id === id && this.tournament.userId === userId ? this.tournament : undefined;
  }

  async getBacktestRun() {
    return undefined;
  }
}

describe("persistent strategy council reviews", () => {
  it("builds canonical review keys independent of object key ordering", () => {
    const left = canonicalHash({ metrics: { winRate: 0.6, trades: 10 }, strategy: "x" });
    const right = canonicalHash({ strategy: "x", metrics: { trades: 10, winRate: 0.6 } });
    expect(left).toBe(right);
    expect(buildCouncilReviewKey({ evidenceHash: left, mode: "fast" }))
      .toBe(buildCouncilReviewKey({ evidenceHash: right, mode: "fast" }));
  });

  it("returns the stored review without repeating model calls", async () => {
    const storage = new MemoryReviewStorage();
    const client = successfulClient();
    const request = { input: baseInput, evidence: {} };

    const first = await runOrGetStrategyCouncilReview(request, 7, storage, { client });
    const second = await runOrGetStrategyCouncilReview(request, 7, storage, { client });

    expect(first.reused).toBe(false);
    expect(second.reused).toBe(true);
    expect(second.review.reviewKey).toBe(first.review.reviewKey);
    expect(client.askModel).toHaveBeenCalledTimes(4);
    expect(storage.events).toHaveLength(1);
    expect(first.review.userId).toBe(7);
    expect(first.review.executionAuthority).toBe("none");
  });

  it("derives metrics and all gate flags from linked tournament evidence", async () => {
    const storage = new MemoryReviewStorage();
    storage.tournament = {
      id: 31,
      userId: 7,
      name: "stored tournament",
      status: "completed_no_candidates",
      configJson: "{}",
      reportJson: JSON.stringify({
        generatedAt: "2026-06-24T00:40:00.000Z",
        gates: { minPositiveFolds: 2, minPositiveFoldRatio: 0.6 },
        entries: [{
          strategy: "ibs_010",
          promotionStatus: "paper_candidate",
          totalTrades: 42,
          winRate: 0.57,
          profitFactor: 1.31,
          expectancy: 0.08,
          maxDrawdownPct: 0.09,
          sharpeLikeScore: 1.1,
          positiveWalkForwardFolds: 3,
          totalWalkForwardFolds: 4,
          slippageAdjustedPnL: 125,
          failureReasons: [],
        }],
      }),
      failureReasonsJson: null,
      createdAt: "2026-06-23T20:00:00.000Z",
      completedAt: "2026-06-24T00:40:00.000Z",
    };
    const client = successfulClient();

    const response = await runOrGetStrategyCouncilReview({
      input: baseInput,
      evidence: { tournamentRunId: 31 },
    }, 7, storage, { client });

    expect(response.review.input.metrics.totalTrades).toBe(42);
    expect(response.review.input.gates).toEqual({
      dataQualityPassed: true,
      walkForwardPassed: true,
      tournamentPassed: true,
      paperValidationPassed: false,
    });
    expect(response.review.inputProvenance.callerGatesIgnored).toBe(true);
    expect(response.review.inputProvenance.sources[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("persists manager unavailability separately from a substantive rejection", async () => {
    const storage = new MemoryReviewStorage();
    const client = {
      askModel: vi.fn(async () => null),
      getStatus: vi.fn(() => ({ roles: { reasoning: { cooling_down_keys: 1 } } })),
    };

    const response = await runOrGetStrategyCouncilReview({ input: baseInput, evidence: {} }, 7, storage, { client });

    expect(response.review.status).toBe("manager_unavailable");
    expect(response.review.result?.decision).toBe("reject");
    expect(response.review.result?.managerStatus).toBe("unavailable");
    expect(response.review.result?.decisionSource).toBe("fail_closed_manager_unavailable");
    expect(response.review.providerOutcome.unavailableRoles).toContain("manager");
    expect(response.review.providerOutcome.rateLimit.coolingDownRolesAfter).toContain("reasoning");
    expect(storage.events[0]?.qualityFlagsJson).toContain("manager_unavailable");
  });
});
