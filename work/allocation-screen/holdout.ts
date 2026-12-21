import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fetchYahooAdjustedDailyBars } from "../../server/data/yahoo-market-bars";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import type { HistoricalBar } from "../../server/backtest/types";
import { inverseVarianceWeight } from "./inverse-variance";

async function main(){
  const directory=process.argv[2],calendarDeps=process.argv[3];
  if(!directory||!calendarDeps)throw new Error("Supply evidence and calendar dependency directories");
  // Preserve untouched 2026 months; fetch two months of prior history for the first signal.
  const path=resolve(directory,"spy-holdout-2026.json");
  if(!existsSync(path)){
    const bars=await fetchYahooAdjustedDailyBars({symbol:"SPY",start:"2025-11-01",end:"2026-11-30"});
    writeFileSync(path,JSON.stringify({fetchedAt:new Date().toISOString(),bars}));
  }
  const raw=readFileSync(path);
  const {bars}=JSON.parse(raw.toString()) as {bars:HistoricalBar[]};
  const calendar=spawnSync("python",["-c","import exchange_calendars as xc,json; c=xc.get_calendar('XNYS',start='2025-11-01',end='2026-11-30'); print(json.dumps([str(d.date()) for d in c.sessions]))"],{
    env:{...process.env,PYTHONPATH:calendarDeps},encoding:"utf8",
  });
  if(calendar.status!==0)throw new Error(calendar.stderr);
  const sessions:string[]=JSON.parse(calendar.stdout);
  if(bars.length!==sessions.length||bars.some((b,i)=>b.t.slice(0,10)!==sessions[i]
    ||![b.o,b.c,b.h,b.l,b.v].every(x=>x>0&&Number.isFinite(x))||b.h<Math.max(b.o,b.c)*.999999999
    ||b.l>Math.min(b.o,b.c)*1.000000001))throw new Error("Incomplete or invalid calendar bars");
  const first=sessions.findIndex(d=>d>="2026-01-01");
  const starts=sessions.flatMap((d,i)=>i>=first&&d.slice(0,7)!==sessions[i-1].slice(0,7)?[i]:[]);
  const weights=starts.map(i=>inverseVarianceWeight(bars,i));
  function replay(bps:number, allocations:number[], hold=false){
    let equity=100_000;
    const nav:number[]=[], trades=[];
    for(let i=0;i<allocations.length;i++){
      const start=starts[i],end=hold?bars.length-1:starts[i+1]??bars.length-1;
      const final=end===bars.length-1, budget=equity*allocations[i], fee=bps/10_000;
      const qty=budget>1?(budget-1)/(bars[start].o*(1+fee)):0;
      const cash=qty?equity-budget:equity;
      for(let j=start;j<end;j++)nav.push(cash+qty*bars[j].c);
      const after=cash+(qty?qty*(final?bars[end].c:bars[end].o)*(1-fee)-1:0);
      trades.push({date:sessions[start],weight:allocations[i],pnl:after-equity});
      equity=after;
      if(final)nav.push(equity);
    }
    const returns=nav.map((value,i)=>value/(i?nav[i-1]:100_000)-1);
    const mean=returns.reduce((a,b)=>a+b,0)/returns.length;
    const realizedVolPct=100*Math.sqrt(252*returns.reduce((a,b)=>a+(b-mean)**2,0)/(returns.length-1));
    if(nav.length!==sessions.length-first)throw new Error("Incomplete NAV calendar");
    return {...dailyNavMetrics(nav,100_000),realizedVolPct,trades};
  }
  const base=replay(10,weights),stress=replay(20,weights),benchmark=replay(10,[1],true);
  const result={snapshotSha256:createHash("sha256").update(raw).digest("hex"),from:sessions[first],through:sessions.at(-1),
    sessions:sessions.length-first,base,stress,benchmark};
  writeFileSync(resolve(directory,"holdout-evidence.json"),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
