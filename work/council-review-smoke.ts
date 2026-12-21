import "dotenv/config";

const [{ initStorage, storage }, { runOrGetStrategyCouncilReview }] = await Promise.all([
  import("../server/storage"),
  import("../server/nim/strategy-research-council-review"),
]);

const tournamentRunId = Number(process.argv[2]);
const backtestRunId = Number(process.argv[3]);
const strategyName = process.argv[4]?.trim();

if (![tournamentRunId, backtestRunId].every((value) => Number.isInteger(value) && value > 0) || !strategyName) {
  throw new Error("Usage: npx tsx work/council-review-smoke.ts <tournament-id> <backtest-id> <strategy>");
}

await initStorage();
const tournament = await storage.getStrategyTournamentRun(tournamentRunId, 1);
if (!tournament) throw new Error(`Tournament ${tournamentRunId} was not found for user 1.`);

const request = {
  input: {
    strategyName,
    hypothesis: "Research-only review of canonical persisted tournament and backtest evidence.",
    mode: "fast" as const,
    evidenceAsOf: tournament.completedAt ?? tournament.createdAt,
    metrics: {},
    gates: {
      dataQualityPassed: false,
      walkForwardPassed: false,
      tournamentPassed: false,
      paperValidationPassed: false,
    },
    context: {
      symbols: [] as string[],
      marketRegimes: [] as string[],
      dataQualitySummary: "Metrics and deterministic gates must be derived from linked persisted evidence.",
    },
  },
  evidence: { tournamentRunId, backtestRunId },
};

const first = await runOrGetStrategyCouncilReview(request, 1, storage);
const second = await runOrGetStrategyCouncilReview(request, 1, storage);

console.log(JSON.stringify({
  firstReused: first.reused,
  secondReused: second.reused,
  sameReviewKey: first.review.reviewKey === second.review.reviewKey,
  reviewKeyPrefix: first.review.reviewKey.slice(0, 12),
  evidenceHashPrefix: first.review.evidenceHash.slice(0, 12),
  status: first.review.status,
  decision: first.review.result?.decision ?? null,
  decisionSource: first.review.result?.decisionSource ?? null,
  managerStatus: first.review.result?.managerStatus ?? null,
  unavailableRoles: first.review.result?.unavailableRoles ?? [],
  executionAuthority: first.review.executionAuthority,
  gateSource: first.review.inputProvenance.gateSource,
  callerGatesIgnored: first.review.inputProvenance.callerGatesIgnored,
}, null, 2));
