import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import type { HistoricalBar } from "../../server/backtest/types";

const [dataDirectory, existingDirectory, historicalCalendar, calendarDeps] = process.argv.slice(2);
if (!dataDirectory || !existingDirectory || !historicalCalendar || !calendarDeps) {
  throw new Error("Expected output directory, allocation-screen directory, historical calendar and calendar dependencies");
}
const capital = 100_000;
const weight = 0.35;
const boundaries = ["2013-01-01", "2016-01-01", "2019-01-01", "2022-01-01", "2026-01-01"];
const names = ["term_slope_positive", "variance_premium_positive"] as const;
type Signal = typeof names[number];
type Window = { entry: number; exit: number; year: number; block: number; signal: Record<Signal, boolean> };
type Slice = { bars: HistoricalBar[]; first: number; last: number; weeks: Window[]; blocks: string[] };

function sha(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}
async function getCboe(name: "VIX" | "VIX3M") {
  const path = resolve(dataDirectory, name + "_History.csv");
  if (!existsSync(path)) {
    const url = `https://cdn.cboe.com/api/global/us_indices/daily_prices/${name}_History.csv`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Cboe ${name} HTTP ${response.status}`);
    writeFileSync(path, await response.text());
  }
  const bytes = readFileSync(path);
  const lines = bytes.toString().trim().split(/\r?\n/);
  const headers = lines.shift()!.split(",").map(x => x.trim().toUpperCase());
  const dateColumn = headers.indexOf("DATE");
  const closeColumn = headers.indexOf("CLOSE");
  if (dateColumn < 0 || closeColumn < 0) throw new Error(`Unexpected ${name} headers: ${headers.join(",")}`);
  const values = new Map<string, number>();
  for (const line of lines) {
    const fields = line.split(",");
    const rawDate = fields[dateColumn];
    const parts = rawDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!parts) throw new Error(`Unrecognized ${name} date ${rawDate}`);
    const date = `${parts[3]}-${parts[1].padStart(2,"0")}-${parts[2].padStart(2,"0")}`;
    const value = Number(fields[closeColumn]);
    if (!Number.isFinite(value) || value <= 0 || values.has(date)) throw new Error(`Invalid ${name} close on ${date}`);
    values.set(date, value);
  }
  return { hash: sha(bytes), values };
}
function validate(bars: HistoricalBar[], sessions: string[]) {
  if (bars.length !== sessions.length || bars.some((b,i) => b.t.slice(0,10) !== sessions[i]
    || [b.o,b.h,b.l,b.c,b.v].some(x=>!Number.isFinite(x)||x<=0)
    || b.h<Math.max(b.o,b.c)*.999999999 || b.l>Math.min(b.o,b.c)*1.000000001)) {
    throw new Error("SPY snapshot has missing or invalid exchange sessions");
  }
}
function weekKey(date: string) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay()+6)%7));
  return d.toISOString().slice(0,10);
}
function construct(bars: HistoricalBar[], bounds: string[], vix: Map<string,number>, thirdMonth: Map<string,number>): Slice {
  const dates = bars.map(b=>b.t.slice(0,10));
  const first = dates.findIndex(d=>d>=bounds[0]);
  const last = dates.findLastIndex(d=>d<bounds.at(-1)!);
  if (first < 22 || last < first) throw new Error("Insufficient test history");
  const groups: {entry:number;exit:number}[] = [];
  for (let i=0;i<dates.length;i++) {
    if (i===0 || weekKey(dates[i])!==weekKey(dates[i-1])) groups.push({entry:i,exit:i});
    else groups.at(-1)!.exit=i;
  }
  const weeks: Window[] = [];
  for (const {entry,exit} of groups) {
    if (entry<first || exit>last || entry===exit) continue;
    if (exit===dates.length-1 && new Date(dates[exit]+"T00:00:00Z").getUTCDay()!==5) continue;
    const block = bounds.findIndex((d,i)=> i<bounds.length-1 && dates[entry]>=d && dates[entry]<bounds[i+1]);
    if (block<0 || dates[exit]>=bounds[block+1]) continue;
    const signalIndex=entry-1, signalDate=dates[signalIndex];
    const implied=vix.get(signalDate), implied3m=thirdMonth.get(signalDate);
    if (implied===undefined || implied3m===undefined) throw new Error("Missing weekly Cboe signal: "+signalDate);
    const realized=252/21*Array.from({length:21},(_,k)=>{
      const i=signalIndex-k;
      return Math.log(bars[i].c/bars[i-1].c)**2;
    }).reduce((a,b)=>a+b,0);
    weeks.push({entry,exit,year:Number(dates[entry].slice(0,4)),block,
      signal:{term_slope_positive:implied3m>implied,variance_premium_positive:(implied/100)**2>realized}});
  }
  return {bars,first,last,weeks,blocks:bounds};
}
function simulate(slice: Slice, mask: boolean[], bps: number, buyHold = false) {
  const {bars,first,last,weeks,blocks}=slice;
  const fee=bps/10_000;
  let equity=capital, cursor=first;
  const nav:number[]=[], trades:{entry:number;exit:number;pnl:number}[]=[];
  const orders=buyHold?[{entry:first,exit:last}]:weeks.filter((_,i)=>mask[i]);
  for (const {entry,exit} of orders) {
    if(entry<cursor||exit<entry||exit>last)throw new Error("Overlapping or invalid trade");
    while(cursor<entry){nav.push(equity);cursor++;}
    const opening=equity;
    const budget=opening*(buyHold?1:weight);
    const shares=(budget-1)/(bars[entry].o*(1+fee));
    const cash=opening-budget;
    while(cursor<exit){nav.push(cash+shares*bars[cursor].c);cursor++;}
    equity=cash+shares*bars[exit].c*(1-fee)-1;
    trades.push({entry,exit,pnl:equity-opening});
    nav.push(equity);cursor++;
  }
  while(cursor<=last){nav.push(equity);cursor++;}
  if(nav.length!==last-first+1)throw new Error("Daily NAV length mismatch");
  const wins=trades.filter(t=>t.pnl>0), losses=trades.filter(t=>t.pnl<0);
  const grossWin=wins.reduce((a,t)=>a+t.pnl,0),grossLoss=-losses.reduce((a,t)=>a+t.pnl,0);
  const folds=blocks.slice(0,-1).map((start,i)=>{
    const stop=blocks[i+1];
    const startIndex=bars.findIndex(b=>b.t.slice(0,10)>=start);
    const lastIndex=bars.findLastIndex(b=>b.t.slice(0,10)<stop);
    const opening=startIndex>first?nav[startIndex-first-1]:capital;
    return {start,stopExclusive:stop,tradeCount:trades.filter(t=>t.entry>=startIndex&&t.exit<=lastIndex).length,
      returnPct:(nav[lastIndex-first]/opening-1)*100};
  });
  return {...dailyNavMetrics(nav,capital),profitFactor:grossLoss>0?grossWin/grossLoss:null,tradeCount:trades.length,
    winRate:trades.length?wins.length/trades.length:null,positiveFolds:folds.filter(f=>f.returnPct>0).length,folds,nav};
}
function nullControl(slice:Slice,mask:boolean[],base:ReturnType<typeof simulate>) {
  const groups=new Map<number,number[]>();
  for(let i=0;i<slice.weeks.length;i++){
    const year=slice.weeks[i].year;
    if(!groups.has(year))groups.set(year,[]);
    groups.get(year)!.push(i);
  }
  let state=195732;
  const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/2**32;};
  const sharpes:number[]=[],pfs:number[]=[];
  for(let trial=0;trial<1000;trial++){
    const permuted=mask.map(()=>false);
    for(const indices of groups.values()){
      const active=indices.filter(i=>mask[i]).length;
      const sample=indices.slice();
      for(let k=0;k<active;k++){
        const j=k+Math.floor(random()*(sample.length-k));
        [sample[k],sample[j]]=[sample[j],sample[k]];
        permuted[sample[k]]=true;
      }
    }
    const result=simulate(slice,permuted,10);
    if(result.sharpe===null||result.profitFactor===null)throw new Error("Undefined null-control metric");
    sharpes.push(result.sharpe);pfs.push(result.profitFactor);
  }
  if(base.sharpe===null||base.profitFactor===null)throw new Error("Undefined observed metric");
  const summarize=(values:number[],observed:number)=>{
    const sorted=values.sort((a,b)=>a-b);
    return {p95:sorted[Math.ceil(sorted.length*.95)-1],p975:sorted[Math.ceil(sorted.length*.975)-1],
      upperTailFraction:(1+sorted.filter(v=>v>=observed).length)/(sorted.length+1)};
  };
  return {count:1000,sharpe:summarize(sharpes,base.sharpe),profitFactor:summarize(pfs,base.profitFactor)};
}
async function main(){
  mkdirSync(dataDirectory,{recursive:true});
  const [vix,thirdMonth]=await Promise.all([getCboe("VIX"),getCboe("VIX3M")]);
  const rawHistorical=readFileSync(resolve(existingDirectory,"allocation-prices.json"));
  const rawHoldout=readFileSync(resolve(existingDirectory,"spy-holdout-2026.json"));
  const historical:HistoricalBar[]=JSON.parse(rawHistorical.toString()).prices.SPY;
  const holdout:HistoricalBar[]=JSON.parse(rawHoldout.toString()).bars;
  validate(historical,JSON.parse(readFileSync(historicalCalendar,"utf8")).sessions);
  const cal=spawnSync("python",["-c","import exchange_calendars as xc,json; c=xc.get_calendar('XNYS',start='2025-11-01',end='2026-11-30'); print(json.dumps([str(d.date()) for d in c.sessions]))"],
    {env:{...process.env,PYTHONPATH:calendarDeps},encoding:"utf8"});
  if(cal.status!==0)throw new Error(cal.stderr);
  validate(holdout,JSON.parse(cal.stdout));
  const oos=construct(historical,boundaries,vix.values,thirdMonth.values);
  const untouched=construct(holdout,["2026-01-01","2026-12-01"],vix.values,thirdMonth.values);
  const benchmark=simulate(oos,[],10,true);
  const holdBenchmark=simulate(untouched,[],10,true);
  const constant=simulate(oos,oos.weeks.map(()=>true),10);
  const results=names.map(name=>{
    const mask=oos.weeks.map(w=>w.signal[name]);
    const freshMask=untouched.weeks.map(w=>w.signal[name]);
    const base=simulate(oos,mask,10),stress=simulate(oos,mask,20);
    const freshBase=simulate(untouched,freshMask,10),freshStress=simulate(untouched,freshMask,20);
    const nulls=nullControl(oos,mask,base);
    const gates={sample:base.folds.every(f=>f.tradeCount>=30),consistency:base.positiveFolds>=3,
      basePf:(base.profitFactor??0)>=1.30,stressPf:(stress.profitFactor??0)>=1.15,
      returns:base.totalReturnPct>0&&stress.totalReturnPct>0,drawdown:base.drawdownPct<=12,
      benchmark:(base.sharpe??-Infinity)>(benchmark.sharpe??Infinity),
      nullSharpe:(base.sharpe??-Infinity)>nulls.sharpe.p975,
      nullPf:(base.profitFactor??0)>nulls.profitFactor.p975,
      holdout:freshBase.tradeCount>=12&&freshBase.totalReturnPct>0&&freshStress.totalReturnPct>0&&(freshStress.profitFactor??0)>=1.10};
    return {name,base,stress,holdout:{base:freshBase,stress:freshStress},nulls,gates,qualified:Object.values(gates).every(Boolean)};
  });
  const evidence={hashes:{historical:sha(rawHistorical),holdout:sha(rawHoldout),vix:vix.hash,vix3m:thirdMonth.hash},
    historicalSessions:oos.last-oos.first+1,holdoutSessions:untouched.last-untouched.first+1,
    historicalWeeks:oos.weeks.length,holdoutWeeks:untouched.weeks.length,
    benchmarks:{spy:benchmark,allWeeks35Pct:constant,spyHoldout:holdBenchmark},results};
  writeFileSync(resolve(dataDirectory,"weekly-volatility-evidence.json"),JSON.stringify(evidence,null,2));
  console.log(JSON.stringify(evidence,(key,value)=>key==="nav"?undefined:value,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
