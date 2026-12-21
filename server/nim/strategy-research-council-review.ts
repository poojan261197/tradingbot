import { createHash } from "node:crypto";
import { z } from "zod";
import type { InsertResearchEvent, ResearchEventRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import type { BacktestResult, WalkForwardReport } from "../backtest/types";
import type { StrategyTournamentEntry, StrategyTournamentReport } from "../research/tournament";
import { NIM_MODELS, nimClient, type NimModelConfig } from "./nim-client";
import {
  runStrategyResearchCouncil,
  strategyResearchCouncilInputSchema,
  type CouncilModelClient,
  type StrategyResearchCouncilInput,
  type StrategyResearchCouncilResult,
} from "./strategy-research-council";

export const STRATEGY_COUNCIL_PROMPT_VERSION = "strategy-council-review-v1";
export const STRATEGY_COUNCIL_REVIEW_CATEGORY = "nim_strategy_council_review";
const PROVIDER_PREFIX = "nvidia_nim_council";

export const strategyCouncilReviewRequestSchema = z.object({
  input: strategyResearchCouncilInputSchema,
  evidence: z.object({
    tournamentRunId: z.number().int().positive().optional(),
    backtestRunId: z.number().int().positive().optional(),
  }).default({}),
});

export type StrategyCouncilReviewRequest = z.infer<typeof strategyCouncilReviewRequestSchema>;

type CouncilReviewStorage = Pick<
  IStorage,
  "getResearchEvents" | "upsertResearchEvents" | "getStrategyTournamentRun" | "getBacktestRun"
>;

export interface CouncilEvidenceSource {
  type: "tournament_run" | "backtest_run";
  id: number;
  kind?: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  contentHash: string;
}

export interface CouncilInputProvenance {
  gateSource: "linked_stored_evidence" | "caller_supplied_unlinked";
  callerGatesIgnored: boolean;
  requestedEvidenceAsOf: string;
  sources: CouncilEvidenceSource[];
  derivedAt: string;
}

export interface CouncilProviderOutcome {
  status: "completed" | "manager_unavailable" | "error";
  before: unknown;
  after: unknown;
  unavailableRoles: StrategyResearchCouncilResult["unavailableRoles"];
  rateLimit: {
    coolingDownRolesBefore: string[];
    coolingDownRolesAfter: string[];
    newlyCoolingDownRoles: string[];
  };
  errors: string[];
}

export interface PersistedStrategyCouncilReview {
  schemaVersion: 1;
  reviewKey: string;
  evidenceHash: string;
  promptVersion: string;
  modelConfig: NimModelConfig;
  userId: number;
  strategyName: string;
  mode: "fast" | "deep";
  status: "completed" | "manager_unavailable" | "error";
  createdAt: string;
  completedAt: string;
  inputProvenance: CouncilInputProvenance;
  input: StrategyResearchCouncilInput;
  result: StrategyResearchCouncilResult | null;
  providerOutcome: CouncilProviderOutcome;
  executionAuthority: "none";
}

export class CouncilReviewError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = "CouncilReviewError";
  }
}

interface CouncilRuntimeClient extends CouncilModelClient {
  getStatus?: () => unknown;
}

interface PreparedEvidence {
  input: StrategyResearchCouncilInput;
  provenance: CouncilInputProvenance;
  evidenceHash: string;
}

interface ReviewRuntimeOptions {
  client?: CouncilRuntimeClient;
  modelConfig?: NimModelConfig;
  now?: () => Date;
}

const inFlightReviews = new Map<string, Promise<{ review: PersistedStrategyCouncilReview; reused: boolean }>>();

function normalizeCanonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeCanonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, normalizeCanonical(entry)]),
    );
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeCanonical(value));
}

export function canonicalHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function buildCouncilReviewKey(params: {
  evidenceHash: string;
  mode: "fast" | "deep";
  promptVersion?: string;
  modelConfig?: NimModelConfig;
}): string {
  return canonicalHash({
    evidenceHash: params.evidenceHash,
    mode: params.mode,
    promptVersion: params.promptVersion ?? STRATEGY_COUNCIL_PROMPT_VERSION,
    modelConfig: params.modelConfig ?? NIM_MODELS,
  });
}

function parseJson<T>(value: string | null, label: string): T {
  if (!value) throw new CouncilReviewError(`${label} has no persisted result.`, 409);
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new CouncilReviewError(`${label} contains invalid persisted JSON.`, 409);
  }
}

function validSummary(value: unknown): value is BacktestResult["summary"] {
  if (!value || typeof value !== "object") return false;
  const summary = value as Record<string, unknown>;
  return ["totalTrades", "winRate", "profitFactor", "expectancy", "maxDrawdownPct", "sharpeRatio"]
    .every((key) => typeof summary[key] === "number");
}

function backtestMetrics(result: BacktestResult | WalkForwardReport): StrategyResearchCouncilInput["metrics"] {
  const summary = result.kind === "walk_forward" ? result.aggregateTestResult?.summary : result.summary;
  if (!validSummary(summary)) throw new CouncilReviewError("Linked backtest result has no valid summary.", 409);
  const metrics: StrategyResearchCouncilInput["metrics"] = {
    totalTrades: summary.totalTrades,
    winRate: summary.winRate,
    profitFactor: summary.profitFactor,
    expectancy: summary.expectancy,
    maxDrawdownPct: summary.maxDrawdownPct,
    sharpeLike: summary.sharpeRatio,
  };
  if (result.kind === "walk_forward") {
    metrics.positiveWalkForwardFolds = result.consistency.positiveFolds;
    metrics.totalWalkForwardFolds = result.consistency.totalFolds;
  }
  return metrics;
}

function tournamentMetrics(entry: StrategyTournamentEntry): StrategyResearchCouncilInput["metrics"] {
  return {
    totalTrades: entry.totalTrades,
    winRate: entry.winRate,
    profitFactor: entry.profitFactor,
    expectancy: entry.expectancy,
    maxDrawdownPct: entry.maxDrawdownPct,
    sharpeLike: entry.sharpeLikeScore,
    positiveWalkForwardFolds: entry.positiveWalkForwardFolds,
    totalWalkForwardFolds: entry.totalWalkForwardFolds,
    slippageAdjustedPnl: entry.slippageAdjustedPnL,
  };
}

function tournamentWalkForwardPassed(entry: StrategyTournamentEntry, report: StrategyTournamentReport): boolean {
  if (entry.totalWalkForwardFolds <= 0) return false;
  return entry.positiveWalkForwardFolds >= report.gates.minPositiveFolds
    && entry.positiveWalkForwardFolds / entry.totalWalkForwardFolds >= report.gates.minPositiveFoldRatio;
}

function isTournamentReport(value: unknown): value is StrategyTournamentReport {
  if (!value || typeof value !== "object") return false;
  const report = value as Partial<StrategyTournamentReport>;
  return Array.isArray(report.entries) && !!report.gates && typeof report.gates === "object";
}

function isBacktestEvidence(value: unknown): value is BacktestResult | WalkForwardReport {
  if (!value || typeof value !== "object") return false;
  const result = value as { kind?: unknown };
  return result.kind === "backtest" || result.kind === "walk_forward";
}

export async function prepareCouncilEvidence(
  rawRequest: StrategyCouncilReviewRequest,
  userId: number,
  storage: CouncilReviewStorage,
  now: () => Date = () => new Date(),
): Promise<PreparedEvidence> {
  const request = strategyCouncilReviewRequestSchema.parse(rawRequest);
  const input: StrategyResearchCouncilInput = structuredClone(request.input);
  const sources: CouncilEvidenceSource[] = [];
  const hasLinkedEvidence = request.evidence.tournamentRunId != null || request.evidence.backtestRunId != null;

  let linkedBacktest: BacktestResult | WalkForwardReport | null = null;
  if (request.evidence.backtestRunId != null) {
    const row = await storage.getBacktestRun(request.evidence.backtestRunId, userId);
    if (!row) throw new CouncilReviewError("Linked backtest run was not found for this user.", 404);
    if (row.status !== "completed") throw new CouncilReviewError("Linked backtest run is not completed.", 409);
    const parsed = parseJson<unknown>(row.resultJson, "Linked backtest run");
    if (!isBacktestEvidence(parsed)) throw new CouncilReviewError("Linked backtest run has an unsupported result shape.", 409);
    linkedBacktest = parsed;
    input.metrics = { ...input.metrics, ...backtestMetrics(parsed) };
    sources.push({
      type: "backtest_run",
      id: row.id,
      kind: row.kind,
      status: row.status,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
      contentHash: canonicalHash(parsed),
    });
  }

  let linkedTournament: { report: StrategyTournamentReport; entry: StrategyTournamentEntry } | null = null;
  if (request.evidence.tournamentRunId != null) {
    const row = await storage.getStrategyTournamentRun(request.evidence.tournamentRunId, userId);
    if (!row) throw new CouncilReviewError("Linked tournament run was not found for this user.", 404);
    if (!["completed", "completed_no_candidates"].includes(row.status)) {
      throw new CouncilReviewError("Linked tournament run is not completed.", 409);
    }
    const parsed = parseJson<unknown>(row.reportJson, "Linked tournament run");
    if (!isTournamentReport(parsed)) throw new CouncilReviewError("Linked tournament run has an unsupported report shape.", 409);
    const entry = parsed.entries.find((candidate) => candidate.strategy === input.strategyName);
    if (!entry) throw new CouncilReviewError("Linked tournament does not contain the requested strategy.", 409);
    linkedTournament = { report: parsed, entry };
    input.metrics = { ...input.metrics, ...tournamentMetrics(entry) };
    sources.push({
      type: "tournament_run",
      id: row.id,
      status: row.status,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
      contentHash: canonicalHash(parsed),
    });
  }

  if (hasLinkedEvidence) {
    const walkForwardPassed = linkedTournament
      ? tournamentWalkForwardPassed(linkedTournament.entry, linkedTournament.report)
      : linkedBacktest?.kind === "walk_forward"
        ? linkedBacktest.consistency.totalFolds > 0
          && linkedBacktest.consistency.positiveFolds >= 2
          && linkedBacktest.consistency.positiveFolds / linkedBacktest.consistency.totalFolds >= 0.6
        : false;
    const tournamentPassed = linkedTournament
      ? ["paper_candidate", "paper_active", "live_candidate"].includes(linkedTournament.entry.promotionStatus)
        && linkedTournament.entry.failureReasons.length === 0
      : false;
    input.gates = {
      dataQualityPassed: sources.length > 0,
      walkForwardPassed,
      tournamentPassed,
      paperValidationPassed: false,
    };
  }

  const provenance: CouncilInputProvenance = {
    gateSource: hasLinkedEvidence ? "linked_stored_evidence" : "caller_supplied_unlinked",
    callerGatesIgnored: hasLinkedEvidence,
    requestedEvidenceAsOf: input.evidenceAsOf,
    sources,
    derivedAt: now().toISOString(),
  };
  const evidenceHash = canonicalHash({
    input,
    provenance: {
      gateSource: provenance.gateSource,
      callerGatesIgnored: provenance.callerGatesIgnored,
      requestedEvidenceAsOf: provenance.requestedEvidenceAsOf,
      sources,
    },
  });
  return { input, provenance, evidenceHash };
}

function providerFor(reviewKey: string): string {
  return `${PROVIDER_PREFIX}/${reviewKey}`;
}

function parseStoredReview(row: ResearchEventRow): PersistedStrategyCouncilReview | null {
  try {
    const parsed = JSON.parse(row.payloadJson) as PersistedStrategyCouncilReview;
    if (parsed?.schemaVersion !== 1 || typeof parsed.reviewKey !== "string" || parsed.executionAuthority !== "none") return null;
    return parsed;
  } catch {
    return null;
  }
}

function coolingDownRoles(status: unknown): string[] {
  if (!status || typeof status !== "object") return [];
  const roles = (status as { roles?: unknown }).roles;
  if (!roles || typeof roles !== "object") return [];
  return Object.entries(roles as Record<string, unknown>).flatMap(([role, value]) => {
    if (!value || typeof value !== "object") return [];
    return Number((value as { cooling_down_keys?: unknown }).cooling_down_keys) > 0 ? [role] : [];
  });
}

async function findReview(
  userId: number,
  strategyName: string,
  reviewKey: string,
  storage: CouncilReviewStorage,
): Promise<PersistedStrategyCouncilReview | null> {
  const rows = await storage.getResearchEvents(userId, {
    category: STRATEGY_COUNCIL_REVIEW_CATEGORY,
    provider: providerFor(reviewKey),
    subjectKey: strategyName,
  });
  return rows.map(parseStoredReview).find((review): review is PersistedStrategyCouncilReview => review?.reviewKey === reviewKey) ?? null;
}

async function persistReview(review: PersistedStrategyCouncilReview, storage: CouncilReviewStorage): Promise<void> {
  const row: InsertResearchEvent = {
    userId: review.userId,
    category: STRATEGY_COUNCIL_REVIEW_CATEGORY,
    provider: providerFor(review.reviewKey),
    subjectKey: review.strategyName,
    sourceId: review.reviewKey,
    eventTime: review.input.evidenceAsOf,
    availableAt: review.completedAt,
    fetchedAt: review.completedAt,
    payloadJson: JSON.stringify(review),
    qualityFlagsJson: JSON.stringify({
      status: review.status,
      managerStatus: review.result?.managerStatus ?? "unavailable",
      unavailableRoles: review.providerOutcome.unavailableRoles,
      rateLimitedRoles: review.providerOutcome.rateLimit.coolingDownRolesAfter,
    }),
  };
  await storage.upsertResearchEvents(review.userId, [row]);
}

async function executeCouncilReview(params: {
  request: StrategyCouncilReviewRequest;
  userId: number;
  storage: CouncilReviewStorage;
  prepared: PreparedEvidence;
  reviewKey: string;
  modelConfig: NimModelConfig;
  client: CouncilRuntimeClient;
  now: () => Date;
}): Promise<{ review: PersistedStrategyCouncilReview; reused: boolean }> {
  const existing = await findReview(params.userId, params.prepared.input.strategyName, params.reviewKey, params.storage);
  if (existing) return { review: existing, reused: true };

  const createdAt = params.now().toISOString();
  const before = params.client.getStatus?.() ?? null;
  let result: StrategyResearchCouncilResult | null = null;
  let thrownError: string | null = null;
  try {
    result = await runStrategyResearchCouncil(params.prepared.input, params.client);
  } catch (error) {
    thrownError = error instanceof Error ? error.message : String(error);
  }
  const after = params.client.getStatus?.() ?? null;
  const beforeCooling = coolingDownRoles(before);
  const afterCooling = coolingDownRoles(after);
  const unavailableRoles = result?.unavailableRoles ?? ["manager" as const];
  const errors = [
    ...(thrownError ? [thrownError] : []),
    ...(result?.managerStatus === "unavailable" ? ["Research manager response was unavailable or invalid."] : []),
    ...result?.findings
      .filter((finding) => finding.confidence === 0 && finding.verdict === "insufficient")
      .map((finding) => `${finding.role} response was unavailable or invalid.`) ?? [],
  ];
  const status: PersistedStrategyCouncilReview["status"] = thrownError
    ? "error"
    : result?.managerStatus === "unavailable"
      ? "manager_unavailable"
      : "completed";
  const completedAt = params.now().toISOString();
  const providerOutcome: CouncilProviderOutcome = {
    status,
    before,
    after,
    unavailableRoles,
    rateLimit: {
      coolingDownRolesBefore: beforeCooling,
      coolingDownRolesAfter: afterCooling,
      newlyCoolingDownRoles: afterCooling.filter((role) => !beforeCooling.includes(role)),
    },
    errors: Array.from(new Set(errors)),
  };
  const review: PersistedStrategyCouncilReview = {
    schemaVersion: 1,
    reviewKey: params.reviewKey,
    evidenceHash: params.prepared.evidenceHash,
    promptVersion: STRATEGY_COUNCIL_PROMPT_VERSION,
    modelConfig: params.modelConfig,
    userId: params.userId,
    strategyName: params.prepared.input.strategyName,
    mode: params.prepared.input.mode,
    status,
    createdAt,
    completedAt,
    inputProvenance: params.prepared.provenance,
    input: params.prepared.input,
    result,
    providerOutcome,
    executionAuthority: "none",
  };
  await persistReview(review, params.storage);
  return { review, reused: false };
}

export async function runOrGetStrategyCouncilReview(
  rawRequest: StrategyCouncilReviewRequest,
  userId: number,
  storage: CouncilReviewStorage,
  options: ReviewRuntimeOptions = {},
): Promise<{ review: PersistedStrategyCouncilReview; reused: boolean }> {
  const request = strategyCouncilReviewRequestSchema.parse(rawRequest);
  const now = options.now ?? (() => new Date());
  const modelConfig = options.modelConfig ?? NIM_MODELS;
  const client = options.client ?? nimClient;
  const prepared = await prepareCouncilEvidence(request, userId, storage, now);
  const reviewKey = buildCouncilReviewKey({
    evidenceHash: prepared.evidenceHash,
    mode: prepared.input.mode,
    promptVersion: STRATEGY_COUNCIL_PROMPT_VERSION,
    modelConfig,
  });
  const inFlightKey = `${userId}:${reviewKey}`;
  const active = inFlightReviews.get(inFlightKey);
  if (active) return active.then(({ review }) => ({ review, reused: true }));
  const promise = executeCouncilReview({ request, userId, storage, prepared, reviewKey, modelConfig, client, now });
  inFlightReviews.set(inFlightKey, promise);
  try {
    return await promise;
  } finally {
    inFlightReviews.delete(inFlightKey);
  }
}

export async function listStrategyCouncilReviews(
  userId: number,
  storage: CouncilReviewStorage,
  options: { strategyName?: string; limit?: number } = {},
): Promise<PersistedStrategyCouncilReview[]> {
  const rows = await storage.getResearchEvents(userId, {
    category: STRATEGY_COUNCIL_REVIEW_CATEGORY,
    subjectKey: options.strategyName,
  });
  const limit = Math.max(1, Math.min(100, options.limit ?? 25));
  return rows
    .map(parseStoredReview)
    .filter((review): review is PersistedStrategyCouncilReview => review != null)
    .sort((left, right) => right.completedAt.localeCompare(left.completedAt))
    .slice(0, limit);
}

export async function getLatestStrategyCouncilReview(
  userId: number,
  storage: CouncilReviewStorage,
  strategyName?: string,
): Promise<PersistedStrategyCouncilReview | null> {
  return (await listStrategyCouncilReviews(userId, storage, { strategyName, limit: 1 }))[0] ?? null;
}

export function getStrategyCouncilProviderStatus() {
  return {
    promptVersion: STRATEGY_COUNCIL_PROMPT_VERSION,
    modelConfig: NIM_MODELS,
    provider: nimClient.getStatus(),
    executionAuthority: "none" as const,
  };
}
