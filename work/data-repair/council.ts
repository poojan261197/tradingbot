import "dotenv/config";
import { readFileSync,writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { initStorage,storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [path,output]=process.argv.slice(2);
if(!path||!output)throw new Error("Supply repaired strategy evidence path and output path");
const raw=readFileSync(path),evidence=JSON.parse(raw.toString());
const candidate=evidence.results.find((r:{name:string})=>r.name==="overnight_selloff");
const {base,stress,holdout,holdoutStress,control,gates}=candidate;
const artifactHash=createHash("sha256").update(raw).digest("hex");
await initStorage();
const review=await runOrGetStrategyCouncilReview({input:{
  strategyName:"three_etf_overnight_selloff_v1",mode:"fast",evidenceAsOf:"2026-11-30T23:59:59.000Z",
  hypothesis:"Long up to one-third allocated to each of SPY, QQQ, IWM after a 1% regular-session decline, buy final bar open and sell next regular open. Historical failure but positive 2026 holdout motivates a falsifiable regime hypothesis; assess it without promotion.",
  metrics:{totalTrades:base.tradeCount,winRate:base.winRate,profitFactor:base.profitFactor,expectancy:base.expectancy,
    maxDrawdownPct:base.drawdownPct/100,sharpeLike:base.sharpe,positiveWalkForwardFolds:base.positiveFolds,totalWalkForwardFolds:base.folds.length},
  gates:{dataQualityPassed:gates.coverage,walkForwardPassed:gates.consistency,tournamentPassed:candidate.qualified,paperValidationPassed:false},
  context:{symbols:["SPY","QQQ","IWM"],marketRegimes:[],timeframe:"5Min",
    dataQualitySummary:JSON.stringify({source:"canonical raw SIP historical 5-minute bars",artifactHash,
      coverage:evidence.coverage,baseReturnPct:base.totalReturnPct,stressReturnPct:stress.totalReturnPct,
      holdoutReturnPct:holdout.totalReturnPct,holdoutPF:holdout.profitFactor,holdoutStressReturnPct:holdoutStress.totalReturnPct,
      holdoutStressPF:holdoutStress.profitFactor,control,gates,
      limitations:"Four documented 2020 market-wide circuit-breaker halts are omitted. Raw overnight excludes distributions. Retrospective complete-session filtering is conditional. No linked tournament. 2026 positive only after prior negative blocks; cannot authorize paper execution."})}},evidence:{}},1,storage);
const summary={reviewKey:review.review.reviewKey,reused:review.reused,status:review.review.status,artifactHash,
  decision:review.review.result?.decision,confidence:review.review.result?.confidence,reasons:review.review.result?.reasons,
  proposedTests:review.review.result?.proposedTests,unavailableRoles:review.review.result?.unavailableRoles};
writeFileSync(output,JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary,null,2));
