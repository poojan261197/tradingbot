import type { StrategySweepRunRow, StrategySweepVariantRow } from "@shared/schema";
import type { IStorage } from "../storage-types";

export type SweepRecoveryMode = "fail_stale" | "resume_queued" | "resume_running";

export interface SweepRecoveryConfig {
  enabled: boolean;
  mode: SweepRecoveryMode;
  staleAfterMinutes: number;
  limit: number;
}

export interface SweepRecoveryDecision {
  sweepRunId: number;
  userId: number;
  previousStatus: string;
  newStatus: string;
  completedVariants: number;
  reason: string;
}

export interface SweepRecoveryReport {
  startedAt: string;
  completedAt: string;
  enabled: boolean;
  mode: SweepRecoveryMode;
  staleAfterMinutes: number;
  inspected: number;
  recovered: number;
  ignored: number;
  errors: Array<{ sweepRunId?: number; message: string }>;
  decisions: SweepRecoveryDecision[];
}

type LogFn = (message: string, source?: string) => void;

const ACTIVE_STATUSES = ["queued", "running", "cancel_requested"];

function parseBooleanEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
}

function parseIntEnv(name: string, fallback: number, bounds: { min: number; max: number }): number {
  const parsed = parseInt(process.env[name] ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, parsed));
}

export function parseSweepRecoveryMode(raw = process.env.RESEARCH_SWEEP_RECOVERY_MODE): SweepRecoveryMode {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "resume_queued" || normalized === "resume_running" || normalized === "fail_stale") {
    return normalized;
  }
  return "fail_stale";
}

export function getSweepRecoveryConfig(): SweepRecoveryConfig {
  return {
    enabled: parseBooleanEnv("RESEARCH_SWEEP_RECOVERY_ENABLED", true),
    mode: parseSweepRecoveryMode(),
    staleAfterMinutes: parseIntEnv("RESEARCH_SWEEP_STALE_AFTER_MINUTES", 30, { min: 1, max: 7 * 24 * 60 }),
    limit: parseIntEnv("RESEARCH_SWEEP_RECOVERY_LIMIT", 500, { min: 1, max: 5000 }),
  };
}

function isStale(row: StrategySweepRunRow, staleAfterMinutes: number, nowMs: number): boolean {
  const updated = new Date(row.updatedAt).getTime();
  if (!Number.isFinite(updated)) return true;
  return nowMs - updated >= staleAfterMinutes * 60_000;
}

function completedVariantCount(variants: StrategySweepVariantRow[]): number {
  return variants.filter((variant) => variant.status === "completed").length;
}

async function closeIncompleteVariants(
  storage: IStorage,
  run: StrategySweepRunRow,
  variants: StrategySweepVariantRow[],
  status: "failed" | "canceled",
  reason: string,
  now: string,
): Promise<void> {
  for (const variant of variants) {
    if (variant.status === "completed") continue;
    await storage.updateStrategySweepVariant(variant.id, {
      status,
      promotionDecision: "rejected",
      failureReasonsJson: JSON.stringify([reason]),
      errorMessage: reason,
      updatedAt: now,
    }, run.userId);
  }
}

function queuedReason(mode: SweepRecoveryMode): string {
  if (mode === "resume_queued") {
    return "Queued sweep was not resumed after restart because the persisted run does not include a complete validation gate snapshot.";
  }
  return "Queued sweep was stale after restart and was closed without validation.";
}

function runningReason(mode: SweepRecoveryMode): string {
  if (mode === "resume_running") {
    return "Running sweep was not resumed after restart because exact variant checkpoint resume is not implemented.";
  }
  return "Running sweep was interrupted by server restart and marked failed to avoid promoting incomplete evidence.";
}

export async function recoverStrategySweeps(
  storage: IStorage,
  config: SweepRecoveryConfig = getSweepRecoveryConfig(),
): Promise<SweepRecoveryReport> {
  const startedAt = new Date().toISOString();
  const report: SweepRecoveryReport = {
    startedAt,
    completedAt: startedAt,
    enabled: config.enabled,
    mode: config.mode,
    staleAfterMinutes: config.staleAfterMinutes,
    inspected: 0,
    recovered: 0,
    ignored: 0,
    errors: [],
    decisions: [],
  };

  if (!config.enabled) {
    report.completedAt = new Date().toISOString();
    return report;
  }

  const nowMs = Date.now();
  const activeRuns = await storage.listActiveStrategySweepRuns({
    statuses: ACTIVE_STATUSES,
    limit: config.limit,
  });
  report.inspected = activeRuns.length;

  for (const run of activeRuns) {
    try {
      const stale = isStale(run, config.staleAfterMinutes, nowMs);
      if (run.status !== "cancel_requested" && !stale) {
        report.ignored += 1;
        continue;
      }

      const variants = await storage.listStrategySweepVariants(run.userId, run.id);
      const completedVariants = completedVariantCount(variants);
      const now = new Date().toISOString();
      let newStatus: "failed" | "canceled";
      let reason: string;

      if (run.status === "cancel_requested") {
        newStatus = "canceled";
        reason = "Cancellation request recovered after restart; sweep marked canceled.";
      } else if (run.status === "queued") {
        newStatus = "failed";
        reason = queuedReason(config.mode);
      } else {
        newStatus = "failed";
        reason = runningReason(config.mode);
      }

      await closeIncompleteVariants(storage, run, variants, newStatus, reason, now);
      await storage.updateStrategySweepRun(run.id, {
        status: newStatus,
        completedVariants,
        failureReason: reason,
        updatedAt: now,
      }, run.userId);
      report.recovered += 1;
      report.decisions.push({
        sweepRunId: run.id,
        userId: run.userId,
        previousStatus: run.status,
        newStatus,
        completedVariants,
        reason,
      });
    } catch (error) {
      report.errors.push({
        sweepRunId: run.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  report.completedAt = new Date().toISOString();
  return report;
}

export async function recoverStrategySweepsSafe(
  storage: IStorage,
  config: SweepRecoveryConfig = getSweepRecoveryConfig(),
): Promise<SweepRecoveryReport> {
  try {
    return await recoverStrategySweeps(storage, config);
  } catch (error) {
    const now = new Date().toISOString();
    return {
      startedAt: now,
      completedAt: now,
      enabled: config.enabled,
      mode: config.mode,
      staleAfterMinutes: config.staleAfterMinutes,
      inspected: 0,
      recovered: 0,
      ignored: 0,
      errors: [{ message: error instanceof Error ? error.message : String(error) }],
      decisions: [],
    };
  }
}

export async function recoverStrategySweepsOnBoot(storage: IStorage, log: LogFn = console.log): Promise<SweepRecoveryReport> {
  const report = await recoverStrategySweepsSafe(storage);
  if (!report.enabled) {
    log("[SWEEP RECOVERY] disabled by RESEARCH_SWEEP_RECOVERY_ENABLED", "research");
    return report;
  }
  log(
    `[SWEEP RECOVERY] inspected=${report.inspected} recovered=${report.recovered} ignored=${report.ignored} errors=${report.errors.length} mode=${report.mode}`,
    "research",
  );
  return report;
}
