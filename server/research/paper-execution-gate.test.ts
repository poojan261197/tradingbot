import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import {
  assessPaperStrategyExecution,
  loadPaperExecutionGate,
  readPaperExecutionGateModeFromEnv,
} from "./paper-execution-gate";

const USER_ID = 1;

async function saveActiveStrategy(storage: MemStorage, strategy: string) {
  const now = new Date().toISOString();
  return storage.savePaperStrategyActivation(USER_ID, {
    sourceTournamentRunId: 10,
    sourceBacktestRunId: 52,
    strategy,
    status: "paper_active",
    activatedAt: now,
    updatedAt: now,
    pausedAt: null,
    stoppedAt: null,
    activationRationale: "Eligible for paper candidate because gates passed.",
    configSnapshotJson: JSON.stringify({ paperOnly: true }),
    promotionGateSnapshotJson: JSON.stringify({ status: "paper_candidate" }),
    latestValidationStatus: "paper_activation_created",
    notes: null,
  });
}

describe("paper execution gate", () => {
  it("allows only paper-active tournament strategies", async () => {
    const storage = new MemStorage();
    await saveActiveStrategy(storage, "momentum");

    const snapshot = await loadPaperExecutionGate(storage, USER_ID);

    expect(snapshot.allowed).toBe(true);
    expect(snapshot.mode).toBe("research_strict");
    expect(snapshot.activeStrategies).toEqual(["momentum"]);
    expect(assessPaperStrategyExecution(snapshot, "momentum")).toMatchObject({
      allowed: true,
      reason: null,
    });
    expect(assessPaperStrategyExecution(snapshot, "sentiment")).toMatchObject({
      allowed: false,
      reason: expect.stringContaining("not paper-active"),
    });
  });

  it("fails closed when there are no active paper strategies", async () => {
    const storage = new MemStorage();
    const snapshot = await loadPaperExecutionGate(storage, USER_ID);

    expect(snapshot.allowed).toBe(true);
    expect(snapshot.activeStrategies).toEqual([]);
    expect(assessPaperStrategyExecution(snapshot, "momentum")).toMatchObject({
      allowed: false,
      reason: expect.stringContaining("Active paper strategies: none"),
    });
  });

  it("can run legacy paper mode with all generated strategies open", async () => {
    const storage = new MemStorage();
    const snapshot = await loadPaperExecutionGate(storage, USER_ID, "legacy_all");

    expect(snapshot).toMatchObject({
      allowed: true,
      mode: "legacy_all",
      activeStrategies: ["*"],
    });
    expect(assessPaperStrategyExecution(snapshot, "momentum")).toMatchObject({
      allowed: true,
      reason: null,
      activation: null,
    });
    expect(assessPaperStrategyExecution(snapshot, "sentiment")).toMatchObject({
      allowed: true,
      reason: null,
      activation: null,
    });
  });

  it("fails closed outside Alpaca paper mode", async () => {
    const storage = new MemStorage();
    await saveActiveStrategy(storage, "momentum");
    await storage.updateUser(USER_ID, { alpacaPaper: false });

    const snapshot = await loadPaperExecutionGate(storage, USER_ID);

    expect(snapshot).toMatchObject({
      allowed: false,
      mode: "research_strict",
      reason: expect.stringContaining("paper mode"),
      activeStrategies: [],
    });
    expect(assessPaperStrategyExecution(snapshot, "momentum")).toMatchObject({
      allowed: false,
      reason: expect.stringContaining("paper mode"),
    });
  });

  it("parses legacy mode aliases from env", () => {
    expect(readPaperExecutionGateModeFromEnv({ PAPER_EXECUTION_GATE_MODE: "legacy_all" } as NodeJS.ProcessEnv)).toBe("legacy_all");
    expect(readPaperExecutionGateModeFromEnv({ PAPER_EXECUTION_GATE_MODE: "disabled" } as NodeJS.ProcessEnv)).toBe("legacy_all");
    expect(readPaperExecutionGateModeFromEnv({ PAPER_EXECUTION_GATE_MODE: "research_strict" } as NodeJS.ProcessEnv)).toBe("research_strict");
  });
});
