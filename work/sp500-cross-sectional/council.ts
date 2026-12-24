import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [path, output, modeArg] = process.argv.slice(2);
if (!path || !output) throw new Error("Supply frozen evidence and review output");
const raw = readFileSync(path), artifactHash = createHash("sha256").update(raw).digest("hex");
const e = JSON.parse(raw.toString()), candidate = e.results[0], base = candidate.base;
const highProximity = candidate.name === "high_proximity";
const lowIdio = candidate.name === "low_idiosyncratic_volatility";
const highAmihud = candidate.name === "high_amihud";
const highIntraday = candidate.name === "high_intraday_return";
const lowMax = candidate.name === "low_maximum_return";
const highVolume = candidate.name === "high_volume_shock";
const lowOption = candidate.name === "low_option_stock_volume";
const lowShort = candidate.name === "low_short_flow";
const summary = (r: typeof base) => ({ returnPct: r.totalReturnPct, pf: r.profitFactor, drawdownPct: r.drawdownPct,
  sharpe: r.sharpe, weeklyCount: r.weeklyCount, skipped: r.skipped, locked: r.locked.length, positiveBlocks: r.positiveBlocks });
await initStorage();
const result = await runOrGetStrategyCouncilReview({
  input: {
    strategyName: highAmihud ? "sp500_weekly_high_amihud_illiquidity_v1" : highIntraday ? "sp500_weekly_high_intraday_return_v1" : lowMax ? "sp500_weekly_low_maximum_daily_return_v1" : highVolume ? "sp500_weekly_high_dollar_volume_shock_v1" : lowOption ? "sp500_weekly_low_option_stock_volume_v1" : lowShort ? "sp500_weekly_low_off_exchange_short_flow_v1" : lowIdio ? "sp500_weekly_low_market_residual_volatility_v1" : highProximity ? "sp500_weekly_52week_high_proximity_v1" : "sp500_weekly_medium_term_momentum_v1",
    hypothesis: highAmihud ? "Frozen high Amihud price impact rank using 63 prior absolute daily adjusted returns divided by raw SIP dollar volume. Evaluate continuation of the liquidity premium in large caps against costs, controls, benchmarks and viewed holdout." : highIntraday ? "Frozen ranking of trailing 21-session intraday return winners, with 20 historical members bought at next weekly open and held open-to-open. Assess offsetting overnight reversal, matched controls, benchmarks, cost stress and viewed holdout." : lowMax ? "Frozen weekly lowest maximum daily return over 21 completed sessions, using 20 historical S&P 500 constituent identities. Assess long-only low lottery demand evidence, matched controls, costs, data and holdout without tuning." : highVolume ? "Frozen weekly high dollar-volume shock rank from raw SIP VWAP and shares, with 50 prior sessions, historical S&P 500 membership and the 20-stock sleeve. Review evidence against costed benchmarks, matched selections and viewed holdout without tuning." : lowOption ? "Frozen weekly low option-to-stock volume across historical S&P 500 members, using five prior sessions of Cboe stock-option contracts and raw SIP stock shares. Evaluate fixed selection against the passive benchmark, matched controls, costs and holdout; consider partial venue coverage and archive timing. No tuning on viewed outcomes." : lowShort ? "Frozen cross-sectional weekly selection of 20 historical S&P 500 members with lowest prior daily FINRA off-exchange short-volume share. Baseline, terminal sensitivities, stress and benchmarks do not qualify. Evaluate distinctly motivated hypotheses without retuning." : lowIdio ? "Review the frozen weekly low market-model residual-volatility stock selection with negative historical and 2026 lower-bound diagnostics. Identify distinct research directions without tuning viewed outcomes." : highProximity ? "Evaluate the frozen weekly 52-week closing-high proximity diagnostic using historical S&P 500 membership. Both historical and 2026 diagnostics are negative, with unresolved terminal exits. Identify independent hypotheses without adjusting viewed parameters." : "Evaluate the frozen weekly 6-to-1-month stock momentum diagnostic using historical S&P 500 membership. 2026 returns were strong, but historical lower-bound performance, data completeness, terminal execution, benchmark and matched null fail. Identify whether resolving terminal events or obtaining independent evidence can materially change research conclusions; propose distinct, falsifiable ideas without tuning on already-viewed 2026 prices.",
    mode: modeArg === "fast" ? "fast" : "deep", evidenceAsOf: "2026-11-30T23:59:59.000Z",
    metrics: { winRate: base.winRate, profitFactor: base.profitFactor, expectancy: base.expectancy,
      maxDrawdownPct: base.drawdownPct / 100, sharpeLike: base.sharpe,
      positiveWalkForwardFolds: base.positiveBlocks, totalWalkForwardFolds: base.blocks.length },
    gates: { dataQualityPassed: false, walkForwardPassed: false, tournamentPassed: false, paperValidationPassed: false },
    context: { symbols: ["SPY", "AGG"], timeframe: "weekly stock portfolio", marketRegimes: [],
      dataQualitySummary: JSON.stringify({ artifactHash, sourceIntervals: e.coverage.intervals_cached,
        coverage: e.coverage.membership_coverage, missingMembership: e.coverage.membership_expected - e.coverage.membership_valid,
        units: "Percent returns/drawdown, daily calendar NAV Sharpe, weekly NAV-cycle PF, expectancy is decimal weekly return",
        base: summary(base), stress: summary(candidate.stress), holdout: summary(candidate.holdout),
        holdoutStress: summary(candidate.holdoutStress), matchedControls: candidate.control, gates: candidate.gates,
        benchmark: { spySharpe: e.spy.sharpe, staticSharpe: e.staticBenchmark.sharpe },
        terminalCases: base.locked, companionReversal: highAmihud || highIntraday || lowMax || highProximity || lowIdio || lowShort || lowOption || highVolume ? undefined : summary(e.results[1].base),
        note: "The zero mark for unresolved held assets is a downside sensitivity, not verified sale or terminal value. No raw execution or prospective evidence yet. Caller-supplied unlinked research. Council cannot authorize orders." }) },
  }, evidence: {},
}, 1, storage);
const review = result.review;
const report = { reviewKey: review.reviewKey, evidenceHash: review.evidenceHash, artifactHash, reused: result.reused,
  status: review.status, decision: review.result?.decision, confidence: review.result?.confidence,
  reasons: review.result?.reasons, proposedTests: review.result?.proposedTests,
  unavailableRoles: review.result?.unavailableRoles, authority: review.executionAuthority };
writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
