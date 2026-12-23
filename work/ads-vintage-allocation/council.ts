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
    strategyName: "ads_real_time_vintage_allocation_v1",
    hypothesis: "Weekly 30% SPY if the strictly earlier real-time ADS vintage latest observation is positive, else 30% IEF, always 20% AGG and 50% cash. Historical sample and consistency pass, but PF, cost, drawdown, benchmark and matched null fail; 2026 negative. Evaluate independent research without retuning.",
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
        note: "Official Philadelphia Fed archive of original vintage columns, 1589 endpoints. Historical publication timestamp/archival provenance and raw adjusted-execution reconciliation remain to be independently validated. Fresh prospective evidence required. Council has no execution authority." }) },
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
