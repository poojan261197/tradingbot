import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

type Day = {date:string;complete:boolean;count:number;marketOpen:number|null;entry:number|null;exit:number|null;close:number|null};
const [directory,calendarFile,key,host] = process.argv.slice(2);
if(!directory||!calendarFile||!key||!host)throw new Error("Supply data directory, calendar JSON, SSH key path and verified host");
const dataFile=resolve(directory,"laptop-spy-opening.json");
if(!existsSync(dataFile)){
  const remote=spawnSync("ssh",["-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ConnectTimeout=10","-i",key,host,
    'cmd /c "cd /d C:\\tradebot\\trading-bot && node - opening SPY"'],{
    input:readFileSync(resolve("work/allocation-screen/laptop-query.cjs")),encoding:"utf8",maxBuffer:5_000_000,
  });
  if(remote.status!==0)throw new Error(`Laptop query failed: ${remote.stderr}`);
  JSON.parse(remote.stdout);
  writeFileSync(dataFile,remote.stdout);
}
const raw=readFileSync(dataFile);
const rows:Day[]=JSON.parse(raw.toString());
const byDate=new Map(rows.map(day=>[day.date,day]));
if(byDate.size!==rows.length)throw new Error("Duplicate day");
const sessions:string[]=JSON.parse(readFileSync(calendarFile,"utf8")).sessions;
const test=sessions.map((date,i)=>({date,prior:sessions[i-1]})).filter(x=>x.date>="2022-01-01"&&x.date<="2025-12-31");
const eligible=test.flatMap(({date,prior})=>{
  const day=byDate.get(date), previous=byDate.get(prior);
  if(!day?.complete||!previous?.complete||!day.marketOpen||!day.entry||!day.exit||!previous.close)return [];
  return [{date,entry:day.entry,exit:day.exit,gap:day.marketOpen/previous.close-1}];
});
const indexed=new Map(eligible.map((day,i)=>[day.date,i]));
const signal=eligible.map(day=>day.gap<=-.005);
const capital=100_000;
const replay=(mask:boolean[],bps:number)=>{
  let equity=capital;
  const fees=bps/10_000, nav:number[]=[], pnl:number[]=[];
  for(const {date} of test){
    const i=indexed.get(date);
    if(i!==undefined&&mask[i]){
      const day=eligible[i];
      const shares=(equity-1)/(day.entry*(1+fees));
      const next=shares*day.exit*(1-fees)-1;
      pnl.push(next-equity);
      equity=next;
    }
    nav.push(equity);
  }
  const gains=pnl.filter(x=>x>0), losses=pnl.filter(x=>x<0);
  const sum=(a:number[])=>a.reduce((x,y)=>x+y,0);
  const folds=[2022,2023,2024,2025].map(year=>{
    const start=test.findIndex(d=>d.date.slice(0,4)===String(year));
    const end=test.findLastIndex(d=>d.date.slice(0,4)===String(year));
    return {year,returnPct:(nav[end]/(start?nav[start-1]:capital)-1)*100,
      eligible:eligible.filter(d=>d.date.startsWith(String(year))).length,
      scheduled:end-start+1,trades:eligible.filter((d,i)=>d.date.startsWith(String(year))&&mask[i]).length};
  });
  return {...dailyNavMetrics(nav,capital),tradeCount:pnl.length,winRate:gains.length/pnl.length,
    profitFactor:losses.length?sum(gains)/-sum(losses):null,expectancy:sum(pnl)/pnl.length,folds,nav};
};
const base=replay(signal,10),stress=replay(signal,20);
let state=20261221;
const groups=[2022,2023,2024,2025].map(year=>eligible.flatMap((day,i)=>day.date.startsWith(String(year))?[i]:[]));
const controls=Array.from({length:1000},()=>{
  const selection=signal.map(()=>false);
  for(const indices of groups){
    const shuffled=indices.slice(),count=indices.filter(i=>signal[i]).length;
    for(let j=0;j<count;j++){
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      const k=j+Math.floor(state/2**32*(shuffled.length-j));
      [shuffled[j],shuffled[k]]=[shuffled[k],shuffled[j]];
      selection[shuffled[j]]=true;
    }
  }
  return replay(selection,10).sharpe??-Infinity;
}).sort((a,b)=>a-b);
const threshold=controls[949], pValue=(1+controls.filter(x=>x>=(base.sharpe??-Infinity)).length)/1001;
// Compare against the same calendar's adjusted SPY buy-and-hold, from the public validated snapshot.
const spy=JSON.parse(readFileSync(resolve(directory,"allocation-prices.json"),"utf8")).prices.SPY as {t:string;o:number;c:number}[];
const history=spy.filter(b=>b.t.slice(0,10)>=test[0].date&&b.t.slice(0,10)<=test.at(-1)!.date);
if(history.length!==test.length||history.some((b,i)=>b.t.slice(0,10)!==test[i].date))throw new Error("Benchmark calendar mismatch");
const shares=(capital-1)/(history[0].o*1.001);
const benchmark=dailyNavMetrics(history.map((b,i)=>i===history.length-1?shares*b.c*.999-1:shares*b.c),capital);
const gates={coverage:base.folds.every(f=>f.eligible/f.scheduled>=.9),sample:base.tradeCount>=30,
  winRate:base.winRate>=.48,profitFactor:(base.profitFactor??0)>=1.15,expectancy:base.expectancy>.01,
  drawdown:base.drawdownPct<=12,consistency:base.folds.filter(f=>f.returnPct>0).length>=3,
  stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,benchmark:base.sharpe!>benchmark.sharpe!,
  nullControl:base.sharpe!>threshold&&pValue<=.05};
const result={snapshotSha256:createHash("sha256").update(raw).digest("hex"),laptopRows:rows.length,eligible:eligible.length,
  totalSessions:test.length,base,stress,benchmark,control:{threshold,pValue},gates,qualified:Object.values(gates).every(Boolean)};
writeFileSync(resolve(directory,"laptop-gap-evidence.json"),JSON.stringify(result,null,2));
const compact=({nav,...rest}:typeof base)=>rest;
console.log(JSON.stringify({...result,base:compact(base),stress:compact(stress)},null,2));
