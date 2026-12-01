import type { InsertShadowEvaluation, ShadowEvaluationRow } from "@shared/schema";

export interface ShadowEvaluationSamplingConfig {
  minIntervalMinutes: number;
  primeLimit: number;
}

interface SampleEntry {
  id: number;
  entryTime: string;
}

export function readShadowEvaluationSamplingConfig(env: NodeJS.ProcessEnv = process.env): ShadowEvaluationSamplingConfig {
  return {
    minIntervalMinutes: clampInt(env.ML_SHADOW_SAMPLE_INTERVAL_MINUTES, 60, 1, 24 * 60),
    primeLimit: clampInt(env.ML_SHADOW_SAMPLE_PRIME_LIMIT, 5000, 100, 20_000),
  };
}

export class ShadowEvaluationSampler {
  private readonly samples = new Map<string, SampleEntry>();
  private readonly keysById = new Map<string, string>();
  private readonly primedUsers = new Set<number>();

  constructor(private readonly config: ShadowEvaluationSamplingConfig = readShadowEvaluationSamplingConfig()) {}

  async ensurePrimed(
    userId: number,
    loader: (limit: number, userId: number) => Promise<ShadowEvaluationRow[]>,
  ): Promise<void> {
    if (this.primedUsers.has(userId)) return;
    const rows = await loader(this.config.primeLimit, userId);
    for (const row of rows) {
      if (row.tradeId != null || row.outcome != null || row.resolvedAt != null) continue;
      this.record(userId, row);
    }
    this.primedUsers.add(userId);
  }

  findReusable(
    userId: number,
    evaluation: InsertShadowEvaluation,
    asOfIso: string,
  ): number | null {
    const key = sampleKey(userId, evaluation);
    const existing = this.samples.get(key);
    if (!existing) return null;
    const asOfMs = new Date(asOfIso).getTime();
    const sampledAtMs = new Date(existing.entryTime).getTime();
    if (!Number.isFinite(asOfMs) || !Number.isFinite(sampledAtMs)) {
      this.removeKey(key, existing.id);
      return null;
    }
    if (asOfMs - sampledAtMs >= this.config.minIntervalMinutes * 60_000) {
      this.removeKey(key, existing.id);
      return null;
    }
    return existing.id;
  }

  record(userId: number, row: ShadowEvaluationRow): void {
    const key = sampleKey(userId, row);
    const current = this.samples.get(key);
    if (current && current.entryTime >= row.entryTime) return;
    if (current) this.keysById.delete(idKey(userId, current.id));
    this.samples.set(key, { id: row.id, entryTime: row.entryTime });
    this.keysById.set(idKey(userId, row.id), key);
  }

  forget(userId: number, id: number): void {
    const lookup = idKey(userId, id);
    const key = this.keysById.get(lookup);
    if (!key) return;
    this.samples.delete(key);
    this.keysById.delete(lookup);
  }

  private removeKey(key: string, id: number): void {
    this.samples.delete(key);
    for (const [lookup, mappedKey] of Array.from(this.keysById.entries())) {
      if (mappedKey === key && lookup.endsWith(`:${id}`)) this.keysById.delete(lookup);
    }
  }
}

function sampleKey(
  userId: number,
  row: Pick<
    InsertShadowEvaluation,
    | "symbol"
    | "strategy"
    | "direction"
    | "liveModel"
    | "liveDecision"
    | "heuristicDecision"
    | "logisticDecision"
    | "agreedOnDecision"
  >,
): string {
  return [
    userId,
    row.symbol.trim().toUpperCase(),
    row.strategy,
    row.direction,
    row.liveModel,
    row.liveDecision,
    row.heuristicDecision,
    row.logisticDecision ?? "unknown",
    row.agreedOnDecision ?? 0,
  ].join("|");
}

function idKey(userId: number, id: number): string {
  return `${userId}:${id}`;
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}
