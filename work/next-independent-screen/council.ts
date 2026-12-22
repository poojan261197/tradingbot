import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [path, output] = process.argv.slice(2);
if (!path || !output) throw new Error("Supply frozen evidence and council output paths");
const raw = readFileSync(path);
const evidence = JSON.parse(raw.toString());
const candidate = evidence.results[1];
const base = candidate.base;
const artifactHash = createHash("sha256").update(raw).digest("hex");
await initStorage();
const result = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: "etf_channel_breakout_55_20",
    hypothesis: "The long-only 55/20 ETF channel rule has positive costed historical and 2026 returns, but fails the deterministic matched timing, benchmark Sharpe, and stressed holdout PF gates. Identify the evidence-supported failure mechanism and genuinely independent research ideas without retuning this candidate on the viewed holdout.",
    mode: "fast",
    evidenceAsOf: "2026-11-30T23:59:59.000Z",
    metrics: { totalTrades: base.tradeCount, winRate: base.winRate, profitFactor: base.profitFactor,
      expectancy: base.expectancy, maxDrawdownPct: base.drawdownPct / 100, sharpeLike: base.sharpe,
      positiveWalkForwardFolds: base.positiveFolds, totalWalkForwardFolds: base.folds.length },
    gates: { dataQualityPassed: true, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: evidence.symbols, timeframe: "daily", marketRegimes: [],
      dataQualitySummary: JSON.stringify({ artifactHash, units: "Calendar daily NAV Sharpe, drawdown percent in artifact, portfolio expectancy per trade",
        base, stress: candidate.stress, holdout: candidate.holdout, holdoutStress: candidate.holdoutStress,
        controls: candidate.control, benchmarks: evidence.benchmarks, gates: candidate.gates,
        note: "Caller-supplied standalone evidence. The 2026 data has been viewed; new prospective evidence is required. Council has no execution authority." }) },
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
