import { storage } from "../storage";
import { runBacktest } from "./signal-replayer";
import { runWalkForward } from "./walk-forward";
import type {
  BacktestConfig,
  BacktestRunKind,
  BacktestRunProgress,
  BacktestRunStatus,
  WalkForwardConfig,
} from "./types";

interface ActiveBacktestJob {
  runId: number;
  userId: number;
  kind: BacktestRunKind;
  status: BacktestRunStatus;
  progress: BacktestRunProgress;
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
  cancelRequested?: boolean;
  cancelReason?: string | null;
}

const activeJobs = new Map<string, ActiveBacktestJob>();

function key(userId: number, kind: BacktestRunKind): string {
  return `${userId}:${kind}`;
}

function buildInitialProgress(message: string): BacktestRunProgress {
  return {
    phase: "fetching_history",
    currentSymbol: null,
    currentDate: null,
    symbolsProcessed: 0,
    totalSymbols: 0,
    tradesGenerated: 0,
    progressPct: 0,
    message,
  };
}

function getCancellationError(job: ActiveBacktestJob): Error | null {
  if (!job.cancelRequested) return null;
  return new Error(job.cancelReason ?? `${job.kind} run ${job.runId} canceled.`);
}

function buildSummaryJson(kind: BacktestRunKind, result: any): string {
  if (kind === "backtest") {
    return JSON.stringify({
      kind,
      generatedAt: result.generatedAt,
      summary: result.summary,
      tradeCount: result.trades?.length ?? 0,
      notes: result.notes ?? [],
    });
  }
  return JSON.stringify({
    kind,
    generatedAt: result.generatedAt,
    consistency: result.consistency,
    aggregateSummary: result.aggregateTestResult?.summary ?? null,
    foldCount: result.folds?.length ?? 0,
    notes: result.notes ?? [],
  });
}

export function getBacktestJobStatus(userId: number, kind?: BacktestRunKind): ActiveBacktestJob | null {
  if (kind) {
    return activeJobs.get(key(userId, kind)) ?? null;
  }
  return activeJobs.get(key(userId, "backtest")) ?? activeJobs.get(key(userId, "walk_forward")) ?? null;
}

export function cancelBacktestRun(
  userId: number,
  kind?: BacktestRunKind,
  reason?: string,
): ActiveBacktestJob | null {
  const target = kind
    ? activeJobs.get(key(userId, kind)) ?? null
    : getBacktestJobStatus(userId);
  if (!target || (target.status !== "queued" && target.status !== "running")) {
    return null;
  }

  const next: ActiveBacktestJob = {
    ...target,
    cancelRequested: true,
    cancelReason: reason ?? `${target.kind} run canceled by operator.`,
  };
  activeJobs.set(key(target.userId, target.kind), next);
  return next;
}

async function launchJob(
  userId: number,
  kind: BacktestRunKind,
  config: unknown,
  runner: (progress: (progress: BacktestRunProgress) => Promise<void>) => Promise<any>,
): Promise<{ runId: number }> {
  const activeKey = key(userId, kind);
  const existing = activeJobs.get(activeKey);
  if (existing && (existing.status === "queued" || existing.status === "running")) {
    throw new Error(`A ${kind} run is already active.`);
  }

  const createdAt = new Date().toISOString();
  const progress = buildInitialProgress(kind === "backtest" ? "Queued backtest run" : "Queued walk-forward run");
  const run = await storage.createBacktestRun({
    kind,
    status: "queued",
    configJson: JSON.stringify(config),
    progressJson: JSON.stringify(progress),
    createdAt,
  }, userId);

  activeJobs.set(activeKey, {
    runId: run.id,
    userId,
    kind,
    status: "queued",
    progress,
    startedAt: createdAt,
    completedAt: null,
    errorMessage: null,
    cancelRequested: false,
    cancelReason: null,
  });

  void (async () => {
    try {
      const startedAt = new Date().toISOString();
      activeJobs.set(activeKey, {
        runId: run.id,
        userId,
        kind,
        status: "running",
        progress,
        startedAt,
        completedAt: null,
        errorMessage: null,
        cancelRequested: false,
        cancelReason: null,
      });
      await storage.updateBacktestRun(
        run.id,
        {
          status: "running",
          startedAt,
        },
        userId,
      );

      const startedJob = activeJobs.get(activeKey);
      if (startedJob) {
        const cancellationError = getCancellationError(startedJob);
        if (cancellationError) throw cancellationError;
      }

      const result = await runner(async (nextProgress) => {
        const currentJob = activeJobs.get(activeKey);
        if (currentJob) {
          const cancellationError = getCancellationError(currentJob);
          if (cancellationError) throw cancellationError;
        }
        activeJobs.set(activeKey, {
          runId: run.id,
          userId,
          kind,
          status: nextProgress.phase === "failed" ? "failed" : "running",
          progress: nextProgress,
          startedAt,
          completedAt: null,
          errorMessage: null,
          cancelRequested: currentJob?.cancelRequested ?? false,
          cancelReason: currentJob?.cancelReason ?? null,
        });
        await storage.saveBacktestProgress(run.id, nextProgress, userId);
      });

      const completedJob = activeJobs.get(activeKey);
      if (completedJob) {
        const cancellationError = getCancellationError(completedJob);
        if (cancellationError) throw cancellationError;
      }

      const completedAt = new Date().toISOString();
      await storage.updateBacktestRun(
        run.id,
        {
          status: "completed",
          resultJson: JSON.stringify(result),
          summaryJson: buildSummaryJson(kind, result),
          completedAt,
          progressJson: JSON.stringify({
            ...progress,
            phase: "completed",
            progressPct: 100,
            message: `${kind} completed`,
          }),
        },
        userId,
      );
      activeJobs.set(activeKey, {
        runId: run.id,
        userId,
        kind,
        status: "completed",
        progress: {
          ...progress,
          phase: "completed",
          progressPct: 100,
          message: `${kind} completed`,
        },
        startedAt,
        completedAt,
        errorMessage: null,
        cancelRequested: false,
        cancelReason: null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const completedAt = new Date().toISOString();
      await storage.updateBacktestRun(
        run.id,
        {
          status: "failed",
          errorMessage: message,
          completedAt,
          progressJson: JSON.stringify({
            ...progress,
            phase: "failed",
            progressPct: 100,
            message,
          }),
        },
        userId,
      );
      activeJobs.set(activeKey, {
        runId: run.id,
        userId,
        kind,
        status: "failed",
        progress: {
          ...progress,
          phase: "failed",
          progressPct: 100,
          message,
        },
        startedAt: createdAt,
        completedAt,
        errorMessage: message,
        cancelRequested: false,
        cancelReason: null,
      });
    }
  })();

  return { runId: run.id };
}

export async function startBacktestRun(
  userId: number,
  config: BacktestConfig,
): Promise<{ runId: number }> {
  return launchJob(
    userId,
    "backtest",
    config,
    async (progress) =>
      runBacktest(
        config,
        userId,
        progress,
        // useLatestModel must be explicitly true to use the stored logistic model.
        // Default (undefined) uses heuristic-v1 to avoid compressed logistic scores
        // blocking all entries when the model is not yet performant.
        config.useLatestModel === true
          ? undefined
          : {
              modelOverride: null,
              modelLabel: "heuristic-v1 (useLatestModel not set)",
              mlThreshold: config.mlThreshold,
            },
      ),
  );
}

export async function startWalkForwardRun(
  userId: number,
  config: BacktestConfig,
  walkForwardConfig: WalkForwardConfig,
): Promise<{ runId: number }> {
  return launchJob(
    userId,
    "walk_forward",
    { backtestConfig: config, walkForwardConfig },
    async (progress) => runWalkForward(config, walkForwardConfig, userId, progress),
  );
}
