import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { initStorage, storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const directory=process.argv[2];
if(!directory)throw new Error("Supply evidence directory");
const raw=readFileSync(resolve(directory,"equity-evidence.json"));
const evidence=JSON.parse(raw.toString());
const candidate=evidence.results.find((r:{name:string})=>r.name==="inverse_variance");
if(!candidate)throw new Error("Missing frozen inverse-variance result");
const {base,stress,control,gates}=candidate;
const hash=createHash("sha256").update(raw).digest("hex");
await initStorage();
const request={input:{
  strategyName:"spy_monthly_inverse_variance_v1",
  hypothesis:"Capped long-only SPY allocation at monthly opens based on prior 21-session realized variance; 10% annual volatility target. Assess rejected evidence and propose a distinct falsifiable follow-up, without overriding gates.",
  mode:"fast" as const,evidenceAsOf:`${evidence.testThrough}T23:59:59.000Z`,
  metrics:{totalTrades:base.tradeCount,winRate:base.winRate,profitFactor:base.profitFactor,
    expectancy:base.expectancy,maxDrawdownPct:base.drawdownPct/100,sharpeLike:base.sharpe,
    positiveWalkForwardFolds:base.positiveFolds,totalWalkForwardFolds:base.folds.length},
  gates:{dataQualityPassed:true,walkForwardPassed:gates.consistency,tournamentPassed:candidate.qualified,paperValidationPassed:false},
  context:{symbols:["SPY"],marketRegimes:[],timeframe:"monthly",
    dataQualitySummary:JSON.stringify({source:"validated Yahoo adjusted OHLCV and XNYS calendar",evidenceSha256:hash,
      baseReturnPct:base.totalReturnPct,stressReturnPct:stress.totalReturnPct,stressProfitFactor:stress.profitFactor,
      stressDrawdownPct:stress.drawdownPct,benchmarkSharpe:evidence.hold.sharpe,nullControl:control,gates,
      limitations:"Retrospective adjustment, no cash interest, complete month liquidation/re-entry, fixed historical blocks, circular null diagnostic. This standalone evidence has no linked tournament ID."})}
},evidence:{}};
const result=await runOrGetStrategyCouncilReview(request,1,storage);
const review=result.review;
const summary={reviewKey:review.reviewKey,evidenceHash:review.evidenceHash,sourceArtifactSha256:hash,
  reused:result.reused,status:review.status,decision:review.result?.decision,confidence:review.result?.confidence,
  reasons:review.result?.reasons,nextSteps:review.result?.requiredNextSteps,proposedTests:review.result?.proposedTests,
  unavailableRoles:review.result?.unavailableRoles,executionAuthority:review.executionAuthority};
writeFileSync(resolve(directory,"inverse-variance-council.json"),JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary,null,2));
