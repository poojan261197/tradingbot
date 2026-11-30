import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import {
  activatePaperStrategy,
  PaperActivationError,
  transitionPaperActivation,
} from "./paper-activation";
import type {
  PromotionGates,
  PromotionStatus,
  StrategyTournamentEntry,
  StrategyTournamentReport,
} from "./tournament";

const USER_ID = 1;

const gates: PromotionGates = {
  minTrades: 30,
  minWinRate: 0.48,
  minProfitFactor: 1.15,
  minExpectancy: 0.01,
  maxDrawdownPct: 0.12,
  minPositiveFoldRatio: 0.6,
  minPositiveFolds: 2,
  maxPaperBacktestDriftPct: 0.35,
};

function tournamentEntry(
  strategy: string,
  promotionStatus: PromotionStatus,
  failureReasons: string[] = [],
): StrategyTournamentEntry {
  return {
    strategy,
    promotionStatus,
    rankScore: promotionStatus === "paper_candidate" ? 3.2 : -1,
    totalTrades: promotionStatus === "paper_candidate" ? 88 : 9,
    winRate: promotionStatus === "paper_candidate" ? 0.58 : 0.33,
    profitFactor: promotionStatus === "paper_candidate" ? 1.42 : 0.82,
    expectancy: promotionStatus === "paper_candidate" ? 0.18 : -0.09,
    maxDrawdown: promotionStatus === "paper_candidate" ? 120 : 900,
    maxDrawdownPct: promotionStatus === "paper_candidate" ? 0.08 : 0.24,
    sharpeLikeScore: promotionStatus === "paper_candidate" ? 1.1 : -0.4,
    averageHoldBars: 4,
    exposureTimePct: 0.32,
    slippageAdjustedPnL: promotionStatus === "paper_candidate" ? 1400 : -280,
    positiveWalkForwardFolds: promotionStatus === "paper_candidate" ? 4 : 0,
    totalWalkForwardFolds: 5,
    paperVsBacktestDriftPct: null,
    bySymbol: {},
    byRegime: {},
    byHour: {},
    failureReasons,
    decision:
      promotionStatus === "paper_candidate"
        ? "Eligible for paper candidate because tournament gates passed."
        : `Do not promote because ${failureReasons.join("; ") || "gates failed"}.`,
  };
}

async function saveTournament(
  storage: MemStorage,
  entries: StrategyTournamentEntry[],
  reportOverride?: unknown,
) {
  const now = new Date().toISOString();
  const report: StrategyTournamentReport = {
    generatedAt: now,
    gates,
    entries,
    winner: entries.find((entry) => entry.promotionStatus === "paper_candidate") ?? null,
    notes: [],
  };

  return storage.saveStrategyTournamentRun(USER_ID, {
    name: "test tournament",
    status: "completed",
    configJson: JSON.stringify({ sourceRunId: 52, sourceRunKind: "walk_forward" }),
    reportJson:
      reportOverride === undefined
        ? JSON.stringify(report)
        : typeof reportOverride === "string"
          ? reportOverride
          : JSON.stringify(reportOverride),
    failureReasonsJson: JSON.stringify({}),
    createdAt: now,
    completedAt: now,
  });
}

describe("paper strategy activation", () => {
  it("rejects activation for non-paper candidates", async () => {
    const storage = new MemStorage();
    const tournament = await saveTournament(storage, [
      tournamentEntry("momentum", "research_candidate", ["profit factor below gate"]),
    ]);

    await expect(
      activatePaperStrategy(storage, USER_ID, {
        tournamentRunId: tournament.id,
        strategy: "momentum",
      }),
    ).rejects.toMatchObject({
      name: "PaperActivationError",
      statusCode: 400,
      message: expect.stringContaining("Required status: paper_candidate"),
    });
  });

  it("activates a tournament-approved strategy for paper only", async () => {
    const storage = new MemStorage();
    const tournament = await saveTournament(storage, [
      tournamentEntry("momentum", "paper_candidate"),
    ]);

    const result = await activatePaperStrategy(storage, USER_ID, {
      tournamentRunId: tournament.id,
      strategy: "momentum",
      notes: "operator approved",
    });

    expect(result.reused).toBe(false);
    expect(result.activation).toMatchObject({
      userId: USER_ID,
      sourceTournamentRunId: tournament.id,
      sourceBacktestRunId: 52,
      strategy: "momentum",
      status: "paper_active",
      latestValidationStatus: "paper_activation_created",
      notes: "operator approved",
    });
    expect(JSON.parse(result.activation.configSnapshotJson)).toMatchObject({
      paperOnly: true,
      tournamentRunId: tournament.id,
      sourceBacktestRunId: 52,
      minimumTradingDays: 30,
      initialSizing: "broker_minimum",
      monitoring: {
        evaluator: "nightly_strategy_evaluator",
        autoPauseOnDrawdownMultipleOfMaxWalkForwardFold: 2,
        autoPauseOnWinRateBelowMinWalkForwardFold: true,
      },
    });
    expect(JSON.parse(result.activation.promotionGateSnapshotJson)).toMatchObject({
      status: "paper_candidate",
      profitFactor: 1.42,
      failureReasons: [],
    });
  });

  it("blocks activation when the account is not in Alpaca paper mode", async () => {
    const storage = new MemStorage();
    await storage.updateUser(USER_ID, { alpacaPaper: false });
    const tournament = await saveTournament(storage, [
      tournamentEntry("momentum", "paper_candidate"),
    ]);

    await expect(
      activatePaperStrategy(storage, USER_ID, {
        tournamentRunId: tournament.id,
        strategy: "momentum",
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining("paper mode"),
    });
  });

  it("reuses an existing active activation for the same tournament and strategy", async () => {
    const storage = new MemStorage();
    const tournament = await saveTournament(storage, [
      tournamentEntry("mean_reversion", "paper_candidate"),
    ]);

    const first = await activatePaperStrategy(storage, USER_ID, {
      tournamentRunId: tournament.id,
      strategy: "mean_reversion",
    });
    const second = await activatePaperStrategy(storage, USER_ID, {
      tournamentRunId: tournament.id,
      strategy: "mean_reversion",
    });
    const active = await storage.getPaperStrategyActivations(USER_ID, { status: "paper_active" });

    expect(second.reused).toBe(true);
    expect(second.activation.id).toBe(first.activation.id);
    expect(active).toHaveLength(1);
  });

  it("supports pause and stop transitions", async () => {
    const storage = new MemStorage();
    const tournament = await saveTournament(storage, [
      tournamentEntry("sentiment", "paper_candidate"),
    ]);
    const { activation } = await activatePaperStrategy(storage, USER_ID, {
      tournamentRunId: tournament.id,
      strategy: "sentiment",
    });

    const paused = await transitionPaperActivation(storage, USER_ID, activation.id, "paused");
    expect(paused.status).toBe("paused");
    expect(paused.pausedAt).toEqual(expect.any(String));
    expect(paused.latestValidationStatus).toBe("operator_paused");

    const stopped = await transitionPaperActivation(storage, USER_ID, activation.id, "stopped");
    expect(stopped.status).toBe("stopped");
    expect(stopped.stoppedAt).toEqual(expect.any(String));
    expect(stopped.latestValidationStatus).toBe("operator_stopped");
  });

  it("rejects malformed tournament reports", async () => {
    const storage = new MemStorage();
    const tournament = await saveTournament(storage, [], "{not valid json");

    await expect(
      activatePaperStrategy(storage, USER_ID, {
        tournamentRunId: tournament.id,
        strategy: "momentum",
      }),
    ).rejects.toBeInstanceOf(PaperActivationError);
  });

  it("lists activations with status filtering", async () => {
    const storage = new MemStorage();
    const tournament = await saveTournament(storage, [
      tournamentEntry("momentum", "paper_candidate"),
      tournamentEntry("sentiment", "paper_candidate"),
    ]);

    const momentum = await activatePaperStrategy(storage, USER_ID, {
      tournamentRunId: tournament.id,
      strategy: "momentum",
    });
    await activatePaperStrategy(storage, USER_ID, {
      tournamentRunId: tournament.id,
      strategy: "sentiment",
    });
    await transitionPaperActivation(storage, USER_ID, momentum.activation.id, "paused");

    const active = await storage.getPaperStrategyActivations(USER_ID, { status: "paper_active" });
    const paused = await storage.getPaperStrategyActivations(USER_ID, { status: "paused" });

    expect(active.map((row) => row.strategy)).toEqual(["sentiment"]);
    expect(paused.map((row) => row.strategy)).toEqual(["momentum"]);
  });
});
