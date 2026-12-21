import { describe, expect, it, vi } from "vitest";
import { runStrategyResearchCouncil, type StrategyResearchCouncilInput } from "./strategy-research-council";

const baseInput: StrategyResearchCouncilInput = {
  strategyName: "ibs_010",
  hypothesis: "Daily ETF mean reversion after a low internal bar strength close.",
  mode: "fast",
  evidenceAsOf: "2026-06-24T00:45:09.522Z",
  metrics: {
    totalTrades: 836,
    winRate: 0.6447,
    profitFactor: 1.62,
    maxDrawdownPct: 0.0201,
    positiveWalkForwardFolds: 8,
    totalWalkForwardFolds: 8,
  },
  gates: {
    dataQualityPassed: true,
    walkForwardPassed: true,
    tournamentPassed: false,
    paperValidationPassed: false,
  },
  context: { symbols: ["SPY", "QQQ", "IWM"], marketRegimes: ["unknown"] },
};

function finding(verdict: "support" | "oppose" | "mixed" | "insufficient") {
  return JSON.stringify({
    verdict,
    score: verdict === "support" ? 0.6 : verdict === "oppose" ? -0.6 : 0,
    confidence: 0.7,
    evidence: ["Supplied evidence only"],
    risks: ["Paper behavior is unknown"],
    data_gaps: ["Forward paper sample"],
  });
}

describe("runStrategyResearchCouncil", () => {
  it("cannot advance to paper review without the deterministic tournament gate", async () => {
    const replies = [
      finding("support"),
      finding("mixed"),
      finding("mixed"),
      JSON.stringify({
        decision: "paper_review",
        confidence: 0.72,
        thesis: "The historical evidence is promising but needs forward validation.",
        reasons: ["Walk-forward folds are positive."],
        required_next_steps: ["Run the deterministic tournament."],
        proposed_tests: ["Paper trade with execution telemetry."],
      }),
    ];
    const client = { askModel: vi.fn(async () => replies.shift() ?? null) };

    const result = await runStrategyResearchCouncil(baseInput, client);

    expect(result.decision).toBe("backtest");
    expect(result.reasons.join(" ")).toContain("Paper review requires");
    expect(result.executionAuthority).toBe("none");
    expect(client.askModel).toHaveBeenCalledTimes(4);
  });

  it("fails closed when model responses are unavailable", async () => {
    const client = { askModel: vi.fn(async () => null) };

    const result = await runStrategyResearchCouncil(baseInput, client);

    expect(result.decision).toBe("reject");
    expect(result.confidence).toBe(0);
    expect(result.findings.every((finding) => finding.verdict === "insufficient")).toBe(true);
    expect(result.managerStatus).toBe("unavailable");
    expect(result.decisionSource).toBe("fail_closed_manager_unavailable");
    expect(result.unavailableRoles).toContain("manager");
    expect(result.executionAuthority).toBe("none");
  });
});
