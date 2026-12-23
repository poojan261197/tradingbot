import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [releasePath, cfoPath, outputPath] = process.argv.slice(2);
if (!releasePath || !cfoPath || !outputPath) throw new Error("Supply both frozen replays and review output");
const raw = readFileSync(releasePath), other = readFileSync(cfoPath);
const candidate = JSON.parse(raw.toString()), companion = JSON.parse(other.toString());
const base = candidate.historical.base;
const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
const summary = (e: typeof candidate) => ({ strategy: e.strategy, historical: e.historical.base, stress: e.historical.stress,
  holdout: e.holdout.base, holdoutStress: e.holdout.stress, historicalNull: e.historical.null, holdoutNull: e.holdout.null,
  spySharpe: e.historical.spy.sharpe, staticSharpe: e.historical.static.sharpe });
await initStorage();
const { review, reused } = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: "sec_original_8k_release_reaction_v1",
    hypothesis: "Original Item 2.02 filing acceptance, next full-session relative return >2 percentage points, then next open five-session continuation. Companion requires positive same-accession YTD operating cash-flow growth when the matched earlier release contains no cash-flow wording. Both frozen 24-name screens failed historical PF, matched null and benchmarks; the CFO proxy also failed sample and stress. Distinguish filing timing from actual press-release timing and investigate independent novel narrative disclosure, not threshold retuning on viewed 2026 prices.",
    mode: "fast", evidenceAsOf: "2026-11-30T23:59:59.000Z",
    metrics: { winRate: base.winRate, profitFactor: base.pf,
      expectancy: candidate.historical.trades.reduce((sum: number, t: { pnl: number; basis: number }) => sum + t.pnl / t.basis, 0) / base.trades,
      sharpeLike: base.sharpe, maxDrawdownPct: base.drawdown,
      positiveWalkForwardFolds: base.blocks.filter((b: { return: number }) => b.return > 0).length,
      totalWalkForwardFolds: base.blocks.length },
    gates: { dataQualityPassed: false, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: [], timeframe: "original 8-K/10-Q events, daily NAV", marketRegimes: [], dataQualitySummary: JSON.stringify({
      releaseHash: hash(raw), cfoHash: hash(other), sourceAudit: candidate.sourceAudit, inlineCfoAudit: { passed: 77, attempted: 77 },
      candidate: summary(candidate), companion: summary(companion), units: "fractional returns and drawdown, daily NAV Sharpe, trade PF",
      limitations: "Bounded historical cohort, original SEC acceptance may follow public announcement, release-text absence does not establish novelty across earnings calls and other sources, adjusted SIP, repeatedly viewed 2026. Counsel is advisory and no orders authorized." }) },
  }, evidence: {},
}, 1, storage);
const result = { reviewKey: review.reviewKey, evidenceHash: review.evidenceHash, releaseHash: hash(raw), cfoHash: hash(other), reused,
  status: review.status, decision: review.result?.decision, confidence: review.result?.confidence, reasons: review.result?.reasons,
  proposedTests: review.result?.proposedTests, unavailableRoles: review.result?.unavailableRoles, authority: review.executionAuthority };
writeFileSync(outputPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
