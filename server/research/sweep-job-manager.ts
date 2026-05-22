import type { IStorage } from "../storage-types";
import {
  buildSweepVariants,
  runStrategySweep,
  serializeSweepRun,
  SweepError,
  type SweepInput,
  type SweepProgress,
  type SweepStatus,
  type SweepValidationRunner,
} from "./sweep-runner";

type ActiveStatus = Extract<SweepStatus, "queued" | "running" | "cancel_requested">;

export interface SweepJobSnapshot {
  jobId: string;
  sweepRunId: number | null;
  userId: number;
  status: SweepStatus;
  completedVariants: number;
  totalVariants: number;
  currentVariantIndex: number | null;
  currentPhase: string;
  cancelRequested: boolean;
  failureReason: string | null;
  startedAt: string;
  updatedAt: string;
}

interface SweepJobState extends SweepJobSnapshot {
  inputKey: string;
}

export class SweepJobError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "SweepJobError";
  }
}

function active(status: SweepStatus): status is ActiveStatus {
  return status === "queued" || status === "running" || status === "cancel_requested";
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function inputKey(input: SweepInput): string {
  return stableJson({
    userId: input.userId,
    strategy: input.strategy,
    symbols: input.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean).sort(),
    start: input.start,
    end: input.end,
    grid: input.grid ?? null,
    preset: input.preset ?? null,
    maxVariants: input.maxVariants ?? null,
    gates: input.gates ?? null,
  });
}

function snapshot(state: SweepJobState): SweepJobSnapshot {
  return {
    jobId: state.jobId,
    sweepRunId: state.sweepRunId,
    userId: state.userId,
    status: state.status,
    completedVariants: state.completedVariants,
    totalVariants: state.totalVariants,
    currentVariantIndex: state.currentVariantIndex,
    currentPhase: state.currentPhase,
    cancelRequested: state.cancelRequested,
    failureReason: state.failureReason,
    startedAt: state.startedAt,
    updatedAt: state.updatedAt,
  };
}

export class SweepJobManager {
  private jobs = new Map<string, SweepJobState>();
  private jobsBySweepRunId = new Map<number, string>();
  private activeInputKeys = new Map<string, string>();
  private nextJobId = 1;

  async start(storage: IStorage, input: SweepInput, validationRunner?: SweepValidationRunner): Promise<SweepJobSnapshot> {
    const variants = buildSweepVariants(input);
    const key = inputKey(input);
    const duplicateJobId = this.activeInputKeys.get(key);
    if (duplicateJobId) {
      const duplicate = this.jobs.get(duplicateJobId);
      if (duplicate && active(duplicate.status)) {
        throw new SweepJobError(`A matching sweep is already ${duplicate.status}.`, 409);
      }
      this.activeInputKeys.delete(key);
    }

    const now = new Date().toISOString();
    const jobId = `sweep-${this.nextJobId++}`;
    const state: SweepJobState = {
      jobId,
      sweepRunId: null,
      userId: input.userId,
      status: "queued",
      completedVariants: 0,
      totalVariants: variants.length,
      currentVariantIndex: null,
      currentPhase: "queued",
      cancelRequested: false,
      failureReason: null,
      startedAt: now,
      updatedAt: now,
      inputKey: key,
    };
    this.jobs.set(jobId, state);
    this.activeInputKeys.set(key, jobId);

    const started = new Promise<SweepJobSnapshot>((resolve, reject) => {
      void runStrategySweep(storage, input, {
        validationRunner,
        onRunCreated: async (sweepRun) => {
          state.sweepRunId = sweepRun.id;
          state.status = "queued";
          state.currentPhase = "created";
          state.updatedAt = new Date().toISOString();
          this.jobsBySweepRunId.set(sweepRun.id, jobId);
          resolve(snapshot(state));
        },
        onProgress: async (progress) => {
          this.applyProgress(state, progress);
        },
        shouldCancel: async () => state.cancelRequested,
      }).then((result) => {
        state.sweepRunId = result.sweepRun.id;
        state.status = result.sweepRun.status as SweepStatus;
        state.completedVariants = result.sweepRun.completedVariants;
        state.totalVariants = result.sweepRun.totalVariants;
        state.currentVariantIndex = null;
        state.currentPhase = result.sweepRun.status;
        state.failureReason = result.sweepRun.failureReason;
        state.updatedAt = new Date().toISOString();
        if (!active(state.status)) this.activeInputKeys.delete(key);
      }).catch(async (error) => {
        const message = error instanceof Error ? error.message : String(error);
        state.status = "failed";
        state.currentPhase = "failed";
        state.failureReason = message;
        state.updatedAt = new Date().toISOString();
        this.activeInputKeys.delete(key);
        if (state.sweepRunId != null) {
          await storage.updateStrategySweepRun(state.sweepRunId, {
            status: "failed",
            failureReason: message,
            updatedAt: state.updatedAt,
          }, input.userId);
        } else {
          reject(error);
        }
      });
    });

    return started;
  }

  async cancel(storage: IStorage, userId: number, sweepRunId: number): Promise<SweepJobSnapshot> {
    const jobId = this.jobsBySweepRunId.get(sweepRunId);
    const state = jobId ? this.jobs.get(jobId) : undefined;
    if (state && state.userId !== userId) throw new SweepJobError("Sweep was not found.", 404);

    if (state && active(state.status)) {
      state.cancelRequested = true;
      state.status = "cancel_requested";
      state.currentPhase = "cancel_requested";
      state.updatedAt = new Date().toISOString();
      await storage.updateStrategySweepRun(sweepRunId, {
        status: "cancel_requested",
        failureReason: "Cancellation requested.",
        updatedAt: state.updatedAt,
      }, userId);
      return snapshot(state);
    }

    const run = await storage.getStrategySweepRun(sweepRunId, userId);
    if (!run) throw new SweepJobError("Sweep was not found.", 404);
    if (run.status === "completed" || run.status === "failed" || run.status === "canceled") {
      return this.mergePersistedRun(run, state);
    }

    const updatedAt = new Date().toISOString();
    const canceled = await storage.updateStrategySweepRun(sweepRunId, {
      status: "canceled",
      failureReason: "Sweep canceled before an active worker was found.",
      updatedAt,
    }, userId);
    if (!canceled) throw new SweepJobError("Sweep was not found.", 404);
    return this.mergePersistedRun(canceled, state);
  }

  getSnapshotForSweepRun(sweepRunId: number): SweepJobSnapshot | null {
    const jobId = this.jobsBySweepRunId.get(sweepRunId);
    const state = jobId ? this.jobs.get(jobId) : undefined;
    return state ? snapshot(state) : null;
  }

  clear(): void {
    this.jobs.clear();
    this.jobsBySweepRunId.clear();
    this.activeInputKeys.clear();
    this.nextJobId = 1;
  }

  private applyProgress(state: SweepJobState, progress: SweepProgress): void {
    state.sweepRunId = progress.sweepRunId;
    state.status = state.cancelRequested && progress.status === "running" ? "cancel_requested" : progress.status;
    state.completedVariants = progress.completedVariants;
    state.totalVariants = progress.totalVariants;
    state.currentVariantIndex = progress.currentVariantIndex;
    state.currentPhase = state.cancelRequested && progress.status === "running" ? "cancel_requested" : progress.currentPhase;
    state.failureReason = progress.failureReason ?? state.failureReason;
    state.updatedAt = new Date().toISOString();
    this.jobsBySweepRunId.set(progress.sweepRunId, state.jobId);
    if (!active(state.status)) this.activeInputKeys.delete(state.inputKey);
  }

  private mergePersistedRun(run: { id: number; userId: number; status: string; completedVariants: number; totalVariants: number; failureReason: string | null; updatedAt: string }, state?: SweepJobState): SweepJobSnapshot {
    return {
      jobId: state?.jobId ?? `persisted-${run.id}`,
      sweepRunId: run.id,
      userId: run.userId,
      status: run.status as SweepStatus,
      completedVariants: run.completedVariants,
      totalVariants: run.totalVariants,
      currentVariantIndex: state?.currentVariantIndex ?? null,
      currentPhase: state?.currentPhase ?? run.status,
      cancelRequested: state?.cancelRequested ?? false,
      failureReason: run.failureReason,
      startedAt: state?.startedAt ?? run.updatedAt,
      updatedAt: run.updatedAt,
    };
  }
}

export const sweepJobManager = new SweepJobManager();

export async function buildSweepResponse(storage: IStorage, userId: number, sweepRunId: number, job?: SweepJobSnapshot | null) {
  const run = await storage.getStrategySweepRun(sweepRunId, userId);
  if (!run) throw new SweepJobError("Sweep was not found.", 404);
  const variants = await storage.listStrategySweepVariants(userId, sweepRunId);
  const activeJob = job ?? sweepJobManager.getSnapshotForSweepRun(sweepRunId);
  return {
    ...serializeSweepRun(run, variants),
    job: activeJob ?? {
      jobId: `persisted-${run.id}`,
      sweepRunId: run.id,
      userId,
      status: run.status,
      completedVariants: run.completedVariants,
      totalVariants: run.totalVariants,
      currentVariantIndex: null,
      currentPhase: run.status,
      cancelRequested: run.status === "cancel_requested",
      failureReason: run.failureReason,
      startedAt: run.createdAt,
      updatedAt: run.updatedAt,
    },
    topVariants: variants
      .filter((variant) => variant.rank != null)
      .sort((a, b) => (b.rank ?? -999) - (a.rank ?? -999))
      .slice(0, 5)
      .map((variant) => ({
        ...variant,
        config: JSON.parse(variant.configJson),
        failureReasons: variant.failureReasonsJson ? JSON.parse(variant.failureReasonsJson) : [],
        aggregateMetrics: variant.aggregateMetricsJson ? JSON.parse(variant.aggregateMetricsJson) : null,
        macroRegimeMetrics: variant.macroRegimeMetricsJson ? JSON.parse(variant.macroRegimeMetricsJson) : null,
      })),
  };
}

export function normalizeSweepStartError(error: unknown): SweepJobError | SweepError | Error {
  if (error instanceof SweepJobError || error instanceof SweepError || error instanceof Error) return error;
  return new Error(String(error));
}
