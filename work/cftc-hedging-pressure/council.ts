import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [path, output] = process.argv.slice(2);
if (!path || !output) throw new Error("Supply frozen evidence and council output paths");
const raw = readFileSync(path);
const evidence = JSON.parse(raw.toString());
const candidate = evidence;
const base = candidate.base;
const artifactHash = createHash("sha256").update(raw).digest("hex");
await initStorage();
const result = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: "cftc_legacy_commercial_hedging_pressure_rotation_v1",
    hypothesis: "Weekly 30% allocation to the ETF proxy with highest trailing percentile of commercial net short futures positioning, 20% AGG and 50% cash. Historical PF, stress, consistency, drawdown, benchmark, matched controls and independent switch sample failed; viewed 2026 negative. Evaluate independent research ideas without retuning.",
    mode: "fast",
    evidenceAsOf: "2026-11-30T23:59:59.000Z",
    metrics: { totalTrades: base.cycleCount, winRate: base.winRate, profitFactor: base.profitFactor,
      expectancy: base.expectancy / 100, maxDrawdownPct: base.drawdownPct / 100, sharpeLike: base.sharpe,
      positiveWalkForwardFolds: base.positiveFolds, totalWalkForwardFolds: base.blocks.length },
    gates: { dataQualityPassed: false, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: evidence.symbols, timeframe: "daily", marketRegimes: [],
      dataQualitySummary: JSON.stringify({ artifactHash, units: "Calendar daily NAV Sharpe, drawdown percent in artifact, portfolio expectancy per trade",
        base, stress: candidate.stress, holdout: candidate.holdout, holdoutStress: candidate.holdoutStress,
        controls: {timing: evidence.timingNull, labels: evidence.labelNull}, benchmarks: {spy: evidence.spy, monthlyStatic: evidence.monthlyStatic, weeklyStatic: evidence.weeklyStatic, equal: evidence.equalRisk}, gates: candidate.gates,
        note: "Current CFTC historical snapshot with conservative release delay and exception handling; original report availability and revisions not independently verified. Adjusted ETF prices and futures proxy mismatch. Fresh prospective evidence required. Council has no execution authority." }) },
  },
  evidence: {},
}, 1, storage);
const review = result.review;
const summary = { reviewKey: review.reviewKey, evidenceHash: review.evidenceHash, artifactHash, reused: result.reused,
  status: review.status, decision: review.result?.decision, confidence: review.result?.confidence,
  unavailableRoles: review.result?.unavailableRoles, reasons: review.result?.reasons,
  proposedTests: review.result?.proposedTests, authority: review.executionAuthority };
writeFileSync(output, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
