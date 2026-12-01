import type { ShadowEvaluationMaintenanceStats } from "../storage-types";
import type { IStorage } from "../storage-types";

export const SHADOW_MAINTENANCE_CONFIRMATION = "PRUNE STALE SHADOW EVALUATIONS";

export interface ShadowEvaluationMaintenanceInput {
  apply?: boolean;
  confirmationText?: string;
  generatedAt?: string;
  retentionDays?: number;
  batchLimit?: number;
}

export interface ShadowEvaluationMaintenanceReport {
  generatedAt: string;
  cutoff: string;
  retentionDays: number;
  batchLimit: number;
  dryRun: boolean;
  deleted: number;
  before: ShadowEvaluationMaintenanceStats;
  after: ShadowEvaluationMaintenanceStats;
  protectedRows: {
    resolved: number;
    tradeLinked: number;
  };
  notes: string[];
}

export function readShadowEvaluationMaintenanceDefaults(env: NodeJS.ProcessEnv = process.env): {
  retentionDays: number;
  batchLimit: number;
} {
  return {
    retentionDays: clampInt(env.ML_SHADOW_ORPHAN_RETENTION_DAYS, 30, 7, 3650),
    batchLimit: clampInt(env.ML_SHADOW_MAINTENANCE_BATCH_LIMIT, 500, 1, 500),
  };
}

export async function runShadowEvaluationMaintenance(
  storage: Pick<
    IStorage,
    "getShadowEvaluationMaintenanceStats" | "pruneStaleOrphanedShadowEvaluations"
  >,
  userId: number,
  input: ShadowEvaluationMaintenanceInput = {},
): Promise<ShadowEvaluationMaintenanceReport> {
  const defaults = readShadowEvaluationMaintenanceDefaults();
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const generatedAtMs = new Date(generatedAt).getTime();
  if (!Number.isFinite(generatedAtMs)) throw new Error("generatedAt must be a valid ISO timestamp");
  const retentionDays = clampNumber(input.retentionDays, defaults.retentionDays, 7, 3650);
  const batchLimit = clampNumber(input.batchLimit, defaults.batchLimit, 1, 500);
  const cutoff = new Date(generatedAtMs - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const apply = input.apply === true;
  if (apply && input.confirmationText !== SHADOW_MAINTENANCE_CONFIRMATION) {
    throw new Error(`Apply requires confirmationText='${SHADOW_MAINTENANCE_CONFIRMATION}'.`);
  }

  const before = await storage.getShadowEvaluationMaintenanceStats(cutoff, userId);
  const deleted = apply
    ? await storage.pruneStaleOrphanedShadowEvaluations(cutoff, batchLimit, userId)
    : 0;
  const after = apply
    ? await storage.getShadowEvaluationMaintenanceStats(cutoff, userId)
    : before;

  return {
    generatedAt,
    cutoff,
    retentionDays,
    batchLimit,
    dryRun: !apply,
    deleted,
    before,
    after,
    protectedRows: {
      resolved: before.resolved,
      tradeLinked: before.tradeLinked,
    },
    notes: [
      "Only old rows with no trade, no outcome, and no resolution timestamp are eligible.",
      "Resolved and trade-linked evidence is always preserved.",
      apply
        ? `Applied one bounded batch of at most ${batchLimit} rows.`
        : `Preview only. Re-run with explicit confirmation to apply one bounded batch of at most ${batchLimit} rows.`,
    ],
  };
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  return clampNumber(Number(raw), fallback, min, max);
}

function clampNumber(raw: number | undefined, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw as number)));
}
