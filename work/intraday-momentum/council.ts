import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [input, output] = process.argv.slice(2);
if (!output) throw new Error("Supply evidence input and output paths");
const raw = readFileSync(input), evidence = JSON.parse(raw.toString());
const artifactHash = createHash("sha256").update(raw).digest("hex");
const { historical, diagnostic, gates } = evidence;
const base = historical.base;
const summary = (section: typeof historical) => ({
  base: { ...section.base, ledger: undefined }, stress: { ...section.stress, ledger: undefined },
  spy: section.spy, static: section.static, matched: section.matched, eligible: section.eligible,
});
await initStorage();
const { review, reused } = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: "qqq_intraday_momentum_v1",
    mode: "fast", evidenceAsOf: "2026-11-30T23:59:59.000Z",
    hypothesis: "Positive previous-close to first-half-hour QQQ return predicts the final half-hour. Long 30% NAV at 15:30, exit 15:55; historical and viewed 2026 diagnostics fail after realistic costs. Assess limitations and independent alternatives.",
    metrics: {
      totalTrades: base.tradeCount, winRate: base.winRate, profitFactor: base.profitFactor,
      expectancy: base.expectancy, maxDrawdownPct: base.drawdownPct / 100,
      sharpeLike: base.sharpe, positiveWalkForwardFolds: base.positiveBlocks, totalWalkForwardFolds: base.blocks.length,
    },
    gates: { dataQualityPassed: false, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: ["QQQ"], timeframe: "5Min", marketRegimes: [],
      dataQualitySummary: JSON.stringify({artifactHash, complete: evidence.complete, missing: evidence.missing,
        earlyClose: evidence.earlyClose, historical: summary(historical), diagnostic: summary(diagnostic), gates,
        limitations: "Raw SIP signal lacks corporate-action reconciliation, four documented market-wide halt sessions and early closes excluded, 2026 already viewed. No tournament or execution authority."}) },
  }, evidence: {},
}, 1, storage);
const result = {reviewKey: review.reviewKey, reused, artifactHash, status: review.status, decision: review.result?.decision,
  confidence: review.result?.confidence, reasons: review.result?.reasons, proposedTests: review.result?.proposedTests,
  unavailableRoles: review.result?.unavailableRoles, authority: review.executionAuthority};
writeFileSync(output, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
