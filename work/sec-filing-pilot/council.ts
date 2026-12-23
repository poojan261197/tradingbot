import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [path, output] = process.argv.slice(2);
if (!path || !output) throw new Error("Supply replay evidence and output file");
const raw = readFileSync(path), artifactHash = createHash("sha256").update(raw).digest("hex");
const e = JSON.parse(raw.toString()), base = e.historical.base;
const summarize = (part: typeof e.historical) => ({ base: part.base, stress: part.stress, spy: part.spy, static: part.static, null: part.null });
await initStorage();
const { review, reused } = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: "sec_original_10q_eps_drift_v1",
    hypothesis: "Positive year-over-year comparable diluted EPS at original 10-Q acceptance followed by five regular-session holding days. The frozen 24-name historical membership sample failed historical return, PF, stress, risk-adjusted benchmarks and matched event-selection controls. Consider distinct earlier-disclosure or novel-filing hypotheses without tuning the viewed 2026 period. Distinguish price reaction at a 10-Q filing from earnings announcement surprise.",
    mode: "fast", evidenceAsOf: "2026-11-30T23:59:59.000Z",
    metrics: {
      winRate: base.winRate, profitFactor: base.pf,
      expectancy: e.historical.trades.reduce((sum: number, t: { pnl: number; basis: number }) => sum + t.pnl / t.basis, 0) / base.trades,
      sharpeLike: base.sharpe, maxDrawdownPct: base.drawdown,
      positiveWalkForwardFolds: base.blocks.filter((b: { return: number }) => b.return > 0).length,
      totalWalkForwardFolds: base.blocks.length,
    },
    gates: { dataQualityPassed: false, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: [], timeframe: "original quarterly filing, daily NAV", marketRegimes: [],
      dataQualitySummary: JSON.stringify({ artifactHash, panel: e.panel, verified: e.verified, eligibleEvents: e.eligibleEvents, missingPair: e.missingPair,
        badTime: e.badTime, positiveEvents: e.positiveEvents, historical: summarize(e.historical), holdout: summarize(e.holdout),
        renameSensitivity: e.renameSensitivity, unit: "fractional returns and drawdown, daily NAV Sharpe, trade PF, mean trade return expectancy",
        limitations: "Bounded cohort, three unavailable EPS pairs, first/last cover verification, adjusted SIP prices, zero mark for unresolved rename in baseline; separate sensitivity uses observed successor open. Already-viewed 2026 diagnostic. Caller-supplied unlinked research. No broker orders authorized." }) },
  }, evidence: {},
}, 1, storage);
const result = { reviewKey: review.reviewKey, evidenceHash: review.evidenceHash, artifactHash, reused,
  status: review.status, decision: review.result?.decision, confidence: review.result?.confidence,
  reasons: review.result?.reasons, proposedTests: review.result?.proposedTests,
  unavailableRoles: review.result?.unavailableRoles, authority: review.executionAuthority };
writeFileSync(output, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
