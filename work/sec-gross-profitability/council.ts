import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [input, output] = process.argv.slice(2);
if (!input || !output)
  throw new Error("Provide frozen replay and output paths");
const raw = readFileSync(input);
const candidate = JSON.parse(raw.toString());
const base = candidate.historical.base;
const repurchase = candidate.strategy === "original_common_stock_repurchase_intensity";
const hash = createHash("sha256").update(raw).digest("hex");
await initStorage();
const { review, reused } = await runOrGetStrategyCouncilReview(
  {
    input: {
      strategyName: repurchase ? "sec_original_common_stock_repurchase_intensity_v1" : "sec_original_quarterly_gross_profitability_rank_v1",
      hypothesis:
        repurchase ? "Highest-quartile original common-stock repurchase cash outlay normalized to assets and fiscal duration, ranked against earlier eligible peers. Historical benchmark and matched controls fail with two unresolved exits; 2026 diagnostic is positive. Evaluate independent hypotheses without tuning viewed results." : "Highest-quartile original quarterly gross-profit-to-assets rank among at least 12 contemporaneous historical peers, next open entry and 60-session hold. Historical benchmark, matched control and sample gates fail; the 2026 viewed interval loses money. Evaluate independent hypotheses.",
      mode: "fast",
      evidenceAsOf: "2026-11-30T23:59:59.000Z",
      metrics: {
        winRate: base.winRate,
        profitFactor: base.pf,
        expectancy:
          candidate.historical.trades.reduce(
            (sum: number, t: { pnl: number; basis: number }) =>
              sum + t.pnl / t.basis,
            0,
          ) / base.trades,
        sharpeLike: base.sharpe,
        maxDrawdownPct: base.drawdown,
        positiveWalkForwardFolds: base.blocks.filter(
          (b: { return: number }) => b.return > 0,
        ).length,
        totalWalkForwardFolds: base.blocks.length,
      },
      gates: {
        dataQualityPassed: false,
        walkForwardPassed: false,
        tournamentPassed: false,
        paperValidationPassed: false,
      },
      context: {
        symbols: [],
        timeframe: "original SEC filings, daily NAV",
        marketRegimes: [],
        dataQualitySummary: JSON.stringify({
          hash,
          sourceAudit: candidate.sourceAudit,
          historical: base,
          stress: candidate.historical.stress,
          historicalNull: candidate.historical.null,
          spy: candidate.historical.spy,
          static: candidate.historical.static,
          holdout: candidate.holdout.base,
          holdoutStress: candidate.holdout.stress,
          holdoutNull: candidate.holdout.null,
          limitations:
            repurchase ? "Bounded 45-of-48 verified cohort, same-accession facts, original inline audit pending, adjusted SIP, unresolved terminal events and repeatedly viewed 2026. Reserved issuer cohort remains untested. No formal walk-forward or tournament or orders authorized." : "Bounded development cohort, 45 of 48 identities verified, incomplete gross-profit fact coverage, original inline fact audit pending, adjusted SIP, 2026 repeatedly viewed and negative. Reserved issuer cohort remains untested. No formal walk-forward or tournament and no orders authorized.",
        }),
      },
    },
    evidence: {},
  },
  1,
  storage,
);
const result = {
  reviewKey: review.reviewKey,
  evidenceHash: review.evidenceHash,
  hash,
  reused,
  status: review.status,
  decision: review.result?.decision,
  confidence: review.result?.confidence,
  reasons: review.result?.reasons,
  proposedTests: review.result?.proposedTests,
  unavailableRoles: review.result?.unavailableRoles,
  authority: review.executionAuthority,
};
writeFileSync(output, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
