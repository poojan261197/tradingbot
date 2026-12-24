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
const claims = evidence.strategy === "claimsRiskPremium";
const retail = evidence.strategy === "retailLeadLag";
const equityCredit = evidence.strategy === "equityCreditLeadLag";
const finra = evidence.strategy === "finraShortFlow";
const aaii = evidence.strategy === "aaiiSentiment";
const putCall = evidence.strategy === "putCallFlow";
const base = candidate.base;
const artifactHash = createHash("sha256").update(raw).digest("hex");
await initStorage();
const result = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: putCall ? "cboe_weekly_equity_put_call_contrarian_v1" : aaii ? "aaii_contrarian_sentiment_allocation_v1" : finra ? "finra_historical_membership_short_flow_timing_v1" : equityCredit ? "equity_to_corporate_credit_lead_lag_v1" : retail ? "retail_industry_relative_return_lead_lag_v1" : claims ? "alfred_claims_uncertainty_risk_premium_v1" : "alfred_baa_credit_spread_trend_v1",
    hypothesis: putCall ? "Frozen weekly Cboe C1 single-stock option ratio above 26 prior weekly observations median selects SPY otherwise IEF. Evaluate fixed rules, source definitions, costs, controls and viewed holdout." : aaii ? "Frozen AAII four-week bull-minus-bear sentiment compared with preceding 52 four-observation means; below median selects SPY, otherwise IEF. Review fixed costs, matched benchmarks, historical and viewed holdout. No tuning." : finra ? "Lower aggregate FINRA off-exchange short volume share versus earlier 26 weekly observations selects SPY, otherwise IEF. Historical PF/stress/drawdown and comparison gates fail, 2026 negative. Evaluate distinct research directions." : equityCredit ? "Positive preceding five-session SPY return selects HYG, otherwise LQD, with AGG and cash. The documented daily equity-credit lead is tested in a frozen weekly ETF proxy. Historical and viewed-2026 negative; assess distinct hypotheses." : retail ? "Weekly XRT relative 21-session performance leads broad equities; allocate SPY if XRT outperformed SPY, otherwise IEF, with AGG and cash. Historical drawdown, benchmarks and matched controls fail, 2026 negative. Evaluate independent directions without retuning." : claims ? "Weekly 30% SPY for above-median normalized initial claims uncertainty, otherwise IEF; 20% AGG and 50% cash. Data coverage, independent switch sample, matched timing and benchmark gates fail despite positive historic and viewed 2026 returns. Evaluate independent alternatives." : "Weekly 30% SPY if the latest strictly earlier ALFRED first-release Baa spread is lower than 20 observations earlier, else 30% IEF, always 20% AGG and 50% cash. Historical PF and stress pass but missing early original releases, sample, drawdown, benchmark and matched controls fail. 2026 positive but too few rotations. Evaluate independent research without retuning.",
    mode: "fast",
    evidenceAsOf: "2026-11-30T23:59:59.000Z",
    metrics: { totalTrades: base.cycleCount, winRate: base.winRate, profitFactor: base.profitFactor,
      expectancy: base.expectancy / 100, maxDrawdownPct: base.drawdownPct / 100, sharpeLike: base.sharpe,
      positiveWalkForwardFolds: base.positiveFolds, totalWalkForwardFolds: base.blocks.length },
    gates: { dataQualityPassed: false, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: equityCredit ? [...evidence.symbols, "SPY"] : retail ? [...evidence.symbols, "XRT"] : evidence.symbols, timeframe: "daily", marketRegimes: [],
      dataQualitySummary: JSON.stringify({ artifactHash, units: "Calendar daily NAV Sharpe, drawdown percent in artifact, portfolio expectancy per trade",
        base, stress: candidate.stress, holdout: candidate.holdout, holdoutStress: candidate.holdoutStress,
        controls: {timing: evidence.timingNull, labels: evidence.labelNull}, benchmarks: {spy: evidence.spy, monthlyStatic: evidence.monthlyStatic, weeklyStatic: evidence.weeklyStatic, equal: evidence.equalRisk, investmentGradeStatic: evidence.investmentGradeStatic, treasuryStatic: evidence.treasuryStatic}, gates: candidate.gates,
        note: putCall ? "C1 archive and explicit date-selected HTML source, displayed ratios cross-checked with contract volumes. Raw execution, archive publication times and untouched prospective evidence remain missing. No paper authority." : aaii ? "Official workbook and recent survey table with verified overlap. One 2021 missing survey was confirmed, and revised preceding observation embargoed. Publication version and raw execution incomplete. No paper authority." : finra ? "390 official consolidated daily files, historical members, minimum symbol coverage 99.801%, no fallback. Off-exchange flows include market-making, not short interest. Historical publication version and raw execution unverified. No paper authority." : equityCredit ? "All 4928 cached daily adjusted observations calendar validated. Raw execution and untouched prospective evidence unavailable. Council has no execution authority." : retail ? "All 4928 Yahoo adjusted XRT sessions aligned. SIP covered 2743 later sessions, one decision disagreement over 566 overlapping decisions. Raw execution, early SIP and fresh prospective evidence unavailable. Council has no execution authority." : claims ? "Official ALFRED ICSA and USPRIV initial releases, normalized with strictly earlier private payroll. 141 static fallback weeks, 52 historical switches and zero 2026 switches. Original source endpoint audit, raw execution and fresh holdout pending. No broker authority." : "Official FRED output type 4 first-release archive returns 3351 observations beginning 2014-01-27 with release dates; 145 missing and 293 fallback weeks. Covered-period same-window benchmark diagnostics also fail. Archival provenance and raw execution remain to be independently validated. Fresh prospective evidence required. Council has no execution authority." }) },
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
