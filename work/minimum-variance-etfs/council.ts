import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [path, output] = process.argv.slice(2);
if (!output) throw Error("Supply frozen evidence and council output paths");
const raw = readFileSync(path), artifactHash = createHash("sha256").update(raw).digest("hex");
const e = JSON.parse(raw.toString()), base = e.base;
if (e.family !== "minimum_variance") throw Error("Wrong frozen evidence family");
await initStorage();
const result = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: "weekly_eight_etf_minimum_variance_triplet_v1",
    hypothesis: "Weekly minimum-variance selection from 56 equal-weight three-fund combinations, including fixed AGG allocation and cash, based on 63 prior completed returns. Assess frozen covariance signal against costed passive and matched controls, stress and viewed 2026.",
    mode: "deep", evidenceAsOf: "2026-11-30T23:59:59.000Z",
    metrics: { winRate: base.winRate, profitFactor: base.profitFactor, expectancy: base.expectancy / 100,
      maxDrawdownPct: base.drawdownPct / 100, sharpeLike: base.sharpe,
      positiveWalkForwardFolds: base.positiveFolds, totalWalkForwardFolds: base.blocks.length },
    gates: { dataQualityPassed: false, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: e.symbols, timeframe: "weekly", marketRegimes: [],
      dataQualitySummary: JSON.stringify({ artifactHash, base, stress: e.stress, holdout: e.holdout, holdoutStress: e.holdoutStress,
        benchmarks: { spy: e.spy.sharpe, monthly: e.monthlyStatic.sharpe, weekly: e.weeklyStatic.sharpe, equal: e.equalSector.sharpe },
        timingNull: e.timingNull, labelNull: e.labelNull, gates: e.gates,
        note: "Historical adjusted ETF archive, conditional surviving universe, no raw execution or prospective evidence. Percent return/drawdown and weekly NAV-cycle PF, daily Sharpe. No execution authority." }) },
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
