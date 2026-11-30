import type { IStorage } from "../storage-types";

export interface PaperExecutionGateActivation {
  id: number;
  strategy: string;
  sourceTournamentRunId: number;
  sourceBacktestRunId: number | null;
  activatedAt: string;
  latestValidationStatus: string;
}

export interface PaperExecutionGateSnapshot {
  allowed: boolean;
  reason: string | null;
  mode: PaperExecutionGateMode;
  activeStrategies: string[];
  activeActivations: PaperExecutionGateActivation[];
}

export interface PaperStrategyGateDecision {
  allowed: boolean;
  reason: string | null;
  activation: PaperExecutionGateActivation | null;
}

export type PaperExecutionGateMode = "research_strict" | "legacy_all";

export function readPaperExecutionGateModeFromEnv(env: NodeJS.ProcessEnv = process.env): PaperExecutionGateMode {
  const raw = (env.PAPER_EXECUTION_GATE_MODE ?? env.PAPER_ACTIVATION_GATE_MODE ?? "research_strict")
    .trim()
    .toLowerCase();
  if (["legacy_all", "legacy", "all", "open", "off", "disabled", "false", "0"].includes(raw)) {
    return "legacy_all";
  }
  return "research_strict";
}

export async function loadPaperExecutionGate(
  storage: Pick<IStorage, "getUserById" | "getPaperStrategyActivations">,
  userId: number,
  mode = readPaperExecutionGateModeFromEnv(),
): Promise<PaperExecutionGateSnapshot> {
  const user = await storage.getUserById(userId);
  if (!user) {
    return {
      allowed: false,
      reason: "Paper activation gate blocked entries because the engine user was not found.",
      mode,
      activeStrategies: [],
      activeActivations: [],
    };
  }
  if (!user.alpacaPaper) {
    return {
      allowed: false,
      reason: "Paper activation gate blocked entries because the account is not configured for Alpaca paper mode.",
      mode,
      activeStrategies: [],
      activeActivations: [],
    };
  }

  if (mode === "legacy_all") {
    return {
      allowed: true,
      reason: "Legacy paper execution mode permits all generated strategies; tournament activation gate is bypassed for paper only.",
      mode,
      activeStrategies: ["*"],
      activeActivations: [],
    };
  }

  const activations = await storage.getPaperStrategyActivations(userId, {
    status: "paper_active",
    limit: 500,
  });
  const activeStrategies = Array.from(new Set(activations.map((activation) => activation.strategy))).sort();
  return {
    allowed: true,
    reason: null,
    mode,
    activeStrategies,
    activeActivations: activations.map((activation) => ({
      id: activation.id,
      strategy: activation.strategy,
      sourceTournamentRunId: activation.sourceTournamentRunId,
      sourceBacktestRunId: activation.sourceBacktestRunId,
      activatedAt: activation.activatedAt,
      latestValidationStatus: activation.latestValidationStatus,
    })),
  };
}

export function assessPaperStrategyExecution(
  snapshot: PaperExecutionGateSnapshot,
  strategy: string,
): PaperStrategyGateDecision {
  if (!snapshot.allowed) {
    return {
      allowed: false,
      reason: snapshot.reason ?? "Paper activation gate blocked entries.",
      activation: null,
    };
  }

  if (snapshot.mode === "legacy_all") {
    return {
      allowed: true,
      reason: null,
      activation: null,
    };
  }

  const activation = snapshot.activeActivations.find((candidate) => candidate.strategy === strategy);
  if (!activation) {
    const activeList = snapshot.activeStrategies.length > 0
      ? snapshot.activeStrategies.join(", ")
      : "none";
    return {
      allowed: false,
      reason:
        `Strategy ${strategy} is not paper-active from a passed tournament. ` +
        `Active paper strategies: ${activeList}.`,
      activation: null,
    };
  }

  return {
    allowed: true,
    reason: null,
    activation,
  };
}
