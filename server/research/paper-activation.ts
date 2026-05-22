import type { PaperStrategyActivationRow, StrategyTournamentRunRow, UserRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import type { PromotionGates, StrategyTournamentEntry, StrategyTournamentReport } from "./tournament";

export type PaperActivationStatus = "paper_active" | "paused" | "stopped" | "failed_validation";

export interface ActivatePaperStrategyInput {
  tournamentRunId: number;
  strategy: string;
  notes?: string | null;
}

export interface PaperActivationStorage
  extends Pick<
    IStorage,
    | "getUserById"
    | "getStrategyTournamentRun"
    | "getPaperStrategyActivations"
    | "savePaperStrategyActivation"
    | "updatePaperStrategyActivation"
  > {}

export class PaperActivationError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "PaperActivationError";
  }
}

function parseJson<T>(raw: string | null | undefined, label: string): T {
  if (!raw) {
    throw new PaperActivationError(`${label} is missing or empty.`, 400);
  }
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new PaperActivationError(
      `${label} is malformed JSON: ${error instanceof Error ? error.message : String(error)}`,
      400,
    );
  }
}

function assertPaperOnlyUser(user: UserRow | undefined): void {
  if (!user) {
    throw new PaperActivationError("User was not found.", 404);
  }
  if (!user.alpacaPaper) {
    throw new PaperActivationError(
      "Paper activation is blocked because this user is not configured for Alpaca paper mode.",
      403,
    );
  }
}

function findStrategyEntry(report: StrategyTournamentReport, strategy: string): StrategyTournamentEntry {
  if (!Array.isArray(report.entries)) {
    throw new PaperActivationError("Tournament report is malformed: entries array is missing.", 400);
  }
  const entry = report.entries.find((candidate) => candidate.strategy === strategy);
  if (!entry) {
    throw new PaperActivationError(`Strategy ${strategy} was not found in the tournament report.`, 404);
  }
  return entry;
}

function assertPaperCandidate(entry: StrategyTournamentEntry): void {
  if (entry.promotionStatus === "paper_candidate") return;
  throw new PaperActivationError(
    `Strategy ${entry.strategy} cannot be activated for paper trading because its tournament status is ${entry.promotionStatus}. Required status: paper_candidate.`,
    400,
    {
      strategy: entry.strategy,
      currentStatus: entry.promotionStatus,
      requiredStatus: "paper_candidate",
      failureReasons: entry.failureReasons,
    },
  );
}

function sourceBacktestRunId(tournamentRun: StrategyTournamentRunRow): number | null {
  const config = parseJson<{ sourceRunId?: unknown }>(tournamentRun.configJson, "Tournament config");
  const sourceRunId = Number(config.sourceRunId);
  return Number.isInteger(sourceRunId) && sourceRunId > 0 ? sourceRunId : null;
}

function buildGateSnapshot(report: StrategyTournamentReport, entry: StrategyTournamentEntry): string {
  const gates = (report as StrategyTournamentReport & { gates?: PromotionGates }).gates ?? null;
  return JSON.stringify({
    gates,
    status: entry.promotionStatus,
    rankScore: entry.rankScore,
    totalTrades: entry.totalTrades,
    winRate: entry.winRate,
    profitFactor: entry.profitFactor,
    expectancy: entry.expectancy,
    maxDrawdownPct: entry.maxDrawdownPct,
    positiveWalkForwardFolds: entry.positiveWalkForwardFolds,
    totalWalkForwardFolds: entry.totalWalkForwardFolds,
    failureReasons: entry.failureReasons,
    decision: entry.decision,
  });
}

export async function activatePaperStrategy(
  storage: PaperActivationStorage,
  userId: number,
  input: ActivatePaperStrategyInput,
): Promise<{ activation: PaperStrategyActivationRow; reused: boolean }> {
  const [user, tournamentRun, existingActivations] = await Promise.all([
    storage.getUserById(userId),
    storage.getStrategyTournamentRun(input.tournamentRunId, userId),
    storage.getPaperStrategyActivations(userId, {
      status: "paper_active",
      limit: 500,
    }),
  ]);
  assertPaperOnlyUser(user);
  if (!tournamentRun) {
    throw new PaperActivationError(`Tournament run ${input.tournamentRunId} was not found.`, 404);
  }
  if (tournamentRun.status !== "completed") {
    throw new PaperActivationError(
      `Tournament run ${input.tournamentRunId} is ${tournamentRun.status}; only completed tournament reports can activate paper strategies.`,
      400,
    );
  }

  const report = parseJson<StrategyTournamentReport>(tournamentRun.reportJson, "Tournament report");
  const entry = findStrategyEntry(report, input.strategy);
  assertPaperCandidate(entry);

  const existing = existingActivations.find(
    (activation) =>
      activation.sourceTournamentRunId === input.tournamentRunId &&
      activation.strategy === input.strategy,
  );
  if (existing) {
    return { activation: existing, reused: true };
  }

  const now = new Date().toISOString();
  const sourceRunId = sourceBacktestRunId(tournamentRun);
  let activation: PaperStrategyActivationRow;
  try {
    activation = await storage.savePaperStrategyActivation(userId, {
      sourceTournamentRunId: input.tournamentRunId,
      sourceBacktestRunId: sourceRunId,
      strategy: input.strategy,
      status: "paper_active",
      activatedAt: now,
      updatedAt: now,
      pausedAt: null,
      stoppedAt: null,
      activationRationale: entry.decision,
      configSnapshotJson: JSON.stringify({
        tournamentRunId: input.tournamentRunId,
        sourceBacktestRunId: sourceRunId,
        strategy: input.strategy,
        activatedAt: now,
        paperOnly: true,
      }),
      promotionGateSnapshotJson: buildGateSnapshot(report, entry),
      latestValidationStatus: "paper_activation_created",
      notes: input.notes ?? null,
    });
  } catch (error) {
    const activeAgain = await storage.getPaperStrategyActivations(userId, {
      status: "paper_active",
      limit: 500,
    });
    const raced = activeAgain.find(
      (candidate) =>
        candidate.sourceTournamentRunId === input.tournamentRunId &&
        candidate.strategy === input.strategy,
    );
    if (raced) {
      return { activation: raced, reused: true };
    }
    throw error;
  }

  return { activation, reused: false };
}

export async function transitionPaperActivation(
  storage: Pick<IStorage, "updatePaperStrategyActivation">,
  userId: number,
  id: number,
  status: Extract<PaperActivationStatus, "paused" | "stopped">,
): Promise<PaperStrategyActivationRow> {
  const now = new Date().toISOString();
  const activation = await storage.updatePaperStrategyActivation(
    id,
    {
      status,
      updatedAt: now,
      pausedAt: status === "paused" ? now : undefined,
      stoppedAt: status === "stopped" ? now : undefined,
      latestValidationStatus: status === "paused" ? "operator_paused" : "operator_stopped",
    },
    userId,
  );
  if (!activation) {
    throw new PaperActivationError(`Paper activation ${id} was not found.`, 404);
  }
  return activation;
}
