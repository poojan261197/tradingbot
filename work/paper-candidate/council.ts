import "dotenv/config";
import { readFileSync,writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { initStorage,storage } from "../../server/storage";
import { runOrGetStrategyCouncilReview } from "../../server/nim/strategy-research-council-review";

const [path,output]=process.argv.slice(2);
if(!path||!output)throw new Error("Supply allocation evidence and review output");
const raw=readFileSync(path),e=JSON.parse(raw.toString());
const paa=e.results.find((r:{name:string})=>r.name==="paa"),base=paa.base;
const evidenceHash=createHash("sha256").update(raw).digest("hex");
await initStorage();
const result=await runOrGetStrategyCouncilReview({input:{strategyName:"protective_breadth_allocation_v1",
  hypothesis:"Protective momentum tactical allocation with 50% cash reserve. It passed absolute risk, stress and holdout checks but failed benchmark and random timing comparisons. Assess whether additional independent evidence could justify promotion; compare with the static 30% SPY/20% AGG/50% cash benchmark used for a separate actual paper control.",
  mode:"fast",evidenceAsOf:"2026-11-30T23:59:59.000Z",
  metrics:{winRate:base.winRate,profitFactor:base.profitFactor,expectancy:base.expectancy,maxDrawdownPct:base.drawdownPct/100,
    sharpeLike:base.sharpe,positiveWalkForwardFolds:base.positiveFolds,totalWalkForwardFolds:base.blocks.length},
  gates:{dataQualityPassed:true,walkForwardPassed:true,tournamentPassed:false,paperValidationPassed:false},
  context:{symbols:e.symbols,marketRegimes:[],timeframe:"monthly",dataQualitySummary:JSON.stringify({evidenceHash,
    metricsUnit:"204 monthly NAV return cycles, not independent individual orders",staticBenchmark:e.staticBenchmark,
    staticStress:e.staticStress,staticHoldout:e.staticHoldout,paa:{base,stress:paa.stress,holdout:paa.holdout,
      holdoutStress:paa.holdoutStress,gates:paa.gates,control:paa.control},spy:e.spy,
    note:"Standalone evidence; no linked tournament. The passive benchmark is an experimental comparator and does not assert timing alpha."})}},evidence:{}},1,storage);
const review=result.review;
const summary={reviewKey:review.reviewKey,evidenceHash:review.evidenceHash,artifactHash:evidenceHash,reused:result.reused,status:review.status,
  decision:review.result?.decision,confidence:review.result?.confidence,reasons:review.result?.reasons,proposedTests:review.result?.proposedTests,
  unavailableRoles:review.result?.unavailableRoles,authority:review.executionAuthority};
writeFileSync(output,JSON.stringify(summary,null,2));console.log(JSON.stringify(summary,null,2));
