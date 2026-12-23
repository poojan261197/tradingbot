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
const studies: Record<string, { name: string; hypothesis: string; limitations: string }> = {
  original_annual_piotroski_strength: {
    name: "sec_original_annual_piotroski_strength_v1",
    hypothesis: "Original annual nine-component financial strength with score at least eight and next-open 60-session holding. The explicit complete-facts pilot has no positive events and cannot establish an active strategy. Review coverage and prospective independent research without changing the threshold.",
    limitations: "Cached submissions omit some archives, quarterly cover identity only, original annual inline numeric, issuance and settlement evidence pending. The explicit zero cash-proceeds requirement is an offering proxy. No trades, no definable PF or expectancy. Reserved issuer cohort unopened; no orders authorized.",
  },
  original_quarterly_gross_profitability_rank: {
    name: "sec_original_quarterly_gross_profitability_rank_v1",
    hypothesis: "Highest-quartile original quarterly gross-profit-to-assets rank among at least 12 contemporaneous historical peers, next open entry and 60-session hold. Historical benchmark, matched control and sample gates fail; the 2026 viewed interval loses money. Evaluate independent hypotheses.",
    limitations: "Bounded development cohort, 45 of 48 identities verified, incomplete gross-profit fact coverage, original inline fact audit pending, adjusted SIP, 2026 repeatedly viewed and negative. Reserved issuer cohort remains untested. No formal walk-forward or tournament and no orders authorized.",
  },
  original_common_stock_repurchase_intensity: {
    name: "sec_original_common_stock_repurchase_intensity_v1",
    hypothesis: "Highest-quartile original common-stock repurchase cash outlay normalized to assets and fiscal duration, ranked against earlier eligible peers. Historical benchmark and matched controls fail with two unresolved exits; 2026 diagnostic is positive. Evaluate independent hypotheses without tuning viewed results.",
    limitations: "Bounded 45-of-48 verified cohort, same-accession facts, original inline audit pending, adjusted SIP, unresolved terminal events and repeatedly viewed 2026. Reserved issuer cohort remains untested. No formal walk-forward or tournament or orders authorized.",
  },
  original_quarterly_filing_acceleration: {
    name: "sec_original_quarterly_filing_acceleration_v1",
    hypothesis: "Original quarterly filing lag in exchange sessions is strictly shorter than the previously accepted same-quarter original filing. Next open entry and 20-session hold. Historical PF, consistency, benchmark, matched controls and cost gates fail. Evaluate independent hypotheses without adjusting viewed results.",
    limitations: "Bounded 45-of-48 verified cohort, original SEC submission acceptance metadata, original filing header audit pending, adjusted SIP, 2026 repeatedly viewed. No formal walk-forward or tournament or orders authorized.",
  },
  original_quarterly_book_to_market_rank: {
    name: "sec_original_quarterly_book_to_market_rank_v1",
    hypothesis: "Highest-quartile original positive book equity divided by positive reported common shares times a strictly earlier identity-scoped raw SIP close, ranked against earlier eligible original filing peers. Next open and 60-session hold. Historical benchmark and matched control fail; 2026 diagnostic is positive. Evaluate independent hypotheses without tuning viewed results.",
    limitations: "45 of 48 verified identities, twelve excluded for multiple cover symbols; original inline reconciliation and share-class/split validation pending. Raw valuation marks and ordinary trade marks audited; adjusted execution diagnostic and unresolved terminal economics. No formal walk-forward or tournament or orders authorized.",
  },
  original_quarterly_operating_efficiency_improvement: {
    name: "sec_original_quarterly_operating_efficiency_improvement_v1",
    hypothesis: "Original annualized quarterly revenue/ending assets strictly increases against earlier same-quarter original ratio with identical revenue tag. Next open and 60-session hold. Historical benchmark and matched controls fail despite positive viewed 2026.",
    limitations: "45 of 48 verified identities; original inline validation pending, adjusted execution diagnostic with two historical and one 2026 locked exits. Reserved issuer cohort unopened. No formal walk-forward or tournament or orders authorized.",
  },
  original_quarterly_current_ratio_improvement: {
    name: "sec_original_quarterly_current_ratio_improvement_v1",
    hypothesis: "Original classified current assets/current liabilities strictly increases versus earlier accepted same fiscal quarter original ratio. Next open and 60-session hold. Historical benchmark and matched controls fail despite positive viewed 2026.",
    limitations: "45 of 48 verified identities; original inline reconciliation pending, unclassified or ambiguous amounts excluded, adjusted execution diagnostic and one 2026 locked exit. Reserved issuer cohort unopened. No formal walk-forward or tournament or orders authorized.",
  },
  regular_quarterly_dividend_increase: {
    name: "regular_quarterly_dividend_increase_v1",
    hypothesis: "Regular domestic quarterly cash dividend strictly increases versus prior comparable dividend adjusted by intervening splits. Decision on the later of ex-date and vendor process date, next open and 60-session hold. Historical benchmark and matched controls fail despite positive viewed 2026.",
    limitations: "45 of 48 verified historical identities; historical action archive lacks original declaration and point-in-time source availability evidence, adjusted execution diagnostic, no formal walk-forward or tournament or orders authorized. Reserved issuer holdout unopened.",
  },
  original_direct_insider_purchase: {
    name: "sec_original_direct_insider_purchase_v1",
    hypothesis: "Original single officer or director Form 4 direct common-stock purchase code P with at least $50,000 reported notional. Next open and 20-session hold. Historical PF, stress, benchmark and matched controls fail; 2026 through September negative. Evaluate independent hypotheses.",
    limitations: "45 of 48 verified identities; original SEC flat-file archive rows matched to SEC acceptance metadata, 57 unmatched cached accessions and 1,433 symbol exclusions. Code P includes private purchases; original XML and footnote audit pending. Two zero-mark historical exits; adjusted execution diagnostic. Reserved issuer cohort unopened. No formal walk-forward, tournament or orders authorized.",
  },
  original_quarterly_cash_flow_yield_rank: {
    name: "sec_original_quarterly_cash_flow_yield_rank_v1",
    hypothesis: "Highest quartile original annualized operating cash flow divided by original shares times a strictly earlier raw SIP close, ranked against earlier eligible peers. Next open and 60-session hold. Historical PF, cost, benchmark and matched control fail; viewed 2026 diagnostic positive. Evaluate independent hypotheses without retuning.",
    limitations: "45 of 48 verified identities; twelve multiple-symbol cover exclusions, original inline reconciliation and economic share-class/split audit pending, adjusted execution diagnostic with historical locked exits. No formal walk-forward or tournament or orders authorized.",
  },
};
const study = studies[candidate.strategy];
if (!study) throw new Error("Unknown SEC study");
const hash = createHash("sha256").update(raw).digest("hex");
await initStorage();
const { review, reused } = await runOrGetStrategyCouncilReview(
  {
    input: {
      strategyName: study.name,
      hypothesis: study.hypothesis,
      mode: "fast",
      evidenceAsOf: `${candidate.diagnosticEnd ?? "2026-11-30"}T23:59:59.000Z`,
      metrics: {
        winRate: base.winRate,
        profitFactor: base.pf ?? undefined,
        expectancy: base.trades ? candidate.historical.trades.reduce(
            (sum: number, t: { pnl: number; basis: number }) =>
              sum + t.pnl / t.basis,
            0,
          ) / base.trades : undefined,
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
          sourceAudit: candidate.sourceAudit && { ...candidate.sourceAudit, submissionSnapshotHashes: undefined },
          historical: base,
          stress: candidate.historical.stress,
          historicalNull: candidate.historical.null,
          spy: candidate.historical.spy,
          static: candidate.historical.static,
          holdout: candidate.holdout.base,
          holdoutStress: candidate.holdout.stress,
          holdoutNull: candidate.holdout.null,
          limitations: study.limitations,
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
