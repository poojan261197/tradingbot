import { readFileSync,writeFileSync,existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import type { HistoricalBar } from "../../server/backtest/types";
import { fetchYahooAdjustedDailyBars } from "../../server/data/yahoo-market-bars";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

const offenseVAA=["SPY","EFA","EEM","AGG"],defenseVAA=["IEF","SHY","LQD"];
const offensePAA=["SPY","QQQ","IWM","VGK","EWJ","EEM","VNQ","DBC","GLD","HYG","LQD","TLT"];
const symbols=Array.from(new Set([...offenseVAA,...defenseVAA,...offensePAA]));
type Name="vaa"|"paa";
type Target=number[];
const names:Name[]=["vaa","paa"];
function makeTarget(name:Name,monthEnds:number[][]){
  const close=monthEnds.at(-1)!;
  const weight=symbols.map(()=>0);
  if(name==="vaa"){
    const scores=close.map((price,j)=>[1,3,6,12].reduce((sum,lag,i)=>sum+[12,4,2,1][i]*(price/monthEnds.at(-lag-1)![j]-1),0));
    const offense=offenseVAA.map(s=>symbols.indexOf(s)),defense=defenseVAA.map(s=>symbols.indexOf(s));
    const candidates=offense.every(i=>scores[i]>0)?offense:defense;
    const best=candidates.sort((a,b)=>scores[b]-scores[a]||a-b)[0];
    weight[best]=.5;
  }else{
    const scores=close.map((price,j)=>price/(monthEnds.slice(-13).reduce((sum,row)=>sum+row[j],0)/13)-1);
    const offense=offensePAA.map(s=>symbols.indexOf(s)).sort((a,b)=>scores[b]-scores[a]||a-b);
    const fraction=Math.min(1,offense.filter(i=>scores[i]<=0).length/6);
    const defense=["IEF","SHY"].map(s=>symbols.indexOf(s)).sort((a,b)=>scores[b]-scores[a]||a-b)[0];
    weight[defense]=.5*fraction;
    for(const i of offense.slice(0,6))weight[i]+=.5*(1-fraction)/6;
  }
  return weight;
}
async function main(){
  const [directory,oldCalendar,recentCalendar]=process.argv.slice(2);
  if(!directory||!oldCalendar||!recentCalendar)throw new Error("Supply evidence directory and calendars");
  const old:string[]=JSON.parse(readFileSync(oldCalendar,"utf8")).sessions;
  const recent:{date:string}[]=JSON.parse(readFileSync(recentCalendar,"utf8")).sessions;
  const dates=[...old.filter(d=>d>="2007-05-01"),...recent.filter(s=>s.date>old.at(-1)!).map(s=>s.date)];
  const priceFile=resolve(directory,"protective-etfs.json");
  if(!existsSync(priceFile)){
    const prices:Record<string,HistoricalBar[]>={};
    const cached=JSON.parse(readFileSync(resolve(directory,"etf-adjusted-2005-2026.json"),"utf8")).bySymbol as Record<string,HistoricalBar[]>;
    for(const symbol of symbols){
      prices[symbol]=cached[symbol]?.filter(b=>b.t.slice(0,10)>=dates[0])??await fetchYahooAdjustedDailyBars({symbol,start:dates[0],end:dates.at(-1)!});
      console.log("Loaded",symbol,prices[symbol].length);
    }
    writeFileSync(priceFile,JSON.stringify({fetchedAt:new Date().toISOString(),prices}));
  }
  const raw=readFileSync(priceFile),prices=JSON.parse(raw.toString()).prices as Record<string,HistoricalBar[]>;
  for(const symbol of symbols){
    const bars=prices[symbol];
    if(bars.length!==dates.length||bars.some((b,i)=>b.t.slice(0,10)!==dates[i]||
      ![b.o,b.c,b.h,b.l,b.v].every(x=>Number.isFinite(x)&&x>0)||b.h<Math.max(b.o,b.c)*.999999999||b.l>Math.min(b.o,b.c)*1.000000001)){
      throw new Error("Invalid ETF calendar: "+symbol);
    }
  }
  const opens=dates.map((_,i)=>symbols.map(s=>prices[s][i].o)),closes=dates.map((_,i)=>symbols.map(s=>prices[s][i].c));
  const allStarts=dates.flatMap((date,i)=>i===0||date.slice(0,7)!==dates[i-1].slice(0,7)?[i]:[]);
  const allMonths=allStarts.flatMap((start,i)=>dates[start]>="2009-01-01"?[{start,end:allStarts[i+1]??dates.length-1,
    month:dates[start].slice(0,7),history:allStarts.slice(1,i+1).map(k=>closes[k-1])}]:[]);
  const cut=allMonths.findIndex(m=>m.month>="2026-01");
  const scoreHistory=Object.fromEntries(names.map(name=>[name,allMonths.map(m=>makeTarget(name,m.history))])) as Record<Name,Target[]>;
  function replay(weights:Target[],first:number,last:number,bps:number){
    const capital=100_000,fee=bps/10000;
    let cash=capital,holdings=symbols.map(()=>0),orders=0,turnover=0;
    const nav:number[]=[],monthly:Array<{month:string;returnPct:number;endEquity:number}>=[];
    let monthlyStart=capital;
    for(let i=first;i<last;i++){
      const m=allMonths[i],price=opens[m.start];
      const equity=cash+holdings.reduce((sum,q,j)=>sum+q*price[j],0);
      const target=weights[i-first].map((weight,j)=>equity*weight/price[j]);
      // Rebalance the actual dollar differences. Do not liquidate unchanged assets every month.
      for(const side of [-1,1]){
        for(let j=0;j<symbols.length;j++){
          const delta=target[j]-holdings[j],value=Math.abs(delta*price[j]);
          if(Math.sign(delta)!==side||value<1e-7)continue;
          cash-=delta*price[j]+value*fee+1;holdings[j]=target[j];turnover+=value;orders++;
        }
      }
      if(cash<0)throw new Error("Insufficient rebalance cash");
      const final=i===last-1;
      const lastSession=last===allMonths.length?m.end:m.end-1;
      const end=final?lastSession-1:m.end-1;
      for(let d=m.start;d<=end;d++)nav.push(cash+holdings.reduce((sum,q,j)=>sum+q*closes[d][j],0));
      let value=nav.at(-1)!;
      if(final){
        // The terminal liquidation is at the last scheduled open inside the test range.
        const exit=opens[lastSession];
        for(let j=0;j<symbols.length;j++)if(holdings[j]>0){const sell=holdings[j]*exit[j];cash+=sell*(1-fee)-1;turnover+=sell;orders++;}
        value=cash;
        nav.push(value);
      }
      monthly.push({month:m.month,returnPct:(value/monthlyStart-1)*100,endEquity:value});
      monthlyStart=value;
    }
    const wins=monthly.filter(m=>m.returnPct>0),losses=monthly.filter(m=>m.returnPct<0);
    const sum=(a:typeof monthly)=>a.reduce((s,m)=>s+m.returnPct,0);
    const blocks=[[2009,2012],[2013,2016],[2017,2020],[2021,2025],[2026,2026]].flatMap(([a,b])=>{
      const rows=monthly.filter(m=>+m.month.slice(0,4)>=a&&+m.month.slice(0,4)<=b);
      if(!rows.length)return [];
      const begin=monthly.indexOf(rows[0]);
      return [{from:rows[0].month,through:rows.at(-1)!.month,months:rows.length,
        returnPct:(rows.at(-1)!.endEquity/(begin?monthly[begin-1].endEquity:capital)-1)*100}];
    });
    return {...dailyNavMetrics(nav,capital),monthlyCount:monthly.length,winRate:wins.length/monthly.length,
      profitFactor:losses.length?sum(wins)/-sum(losses):null,expectancy:sum(monthly)/monthly.length,
      positiveFolds:blocks.filter(f=>f.returnPct>0).length,blocks,orders,turnover,monthly,nav};
  }
  function buyHold(first:number,last:number){
    const begin=allMonths[first].start,through=allMonths[last-1].end-(last===allMonths.length?0:1);
    const spy=symbols.indexOf("SPY"),qty=99999/(opens[begin][spy]*1.001);
    const daily=closes.slice(begin,through).map((row)=>qty*row[spy]);
    daily.push(qty*opens[through][spy]*.999-1);
    return dailyNavMetrics(daily,100000);
  }
  const staticW=symbols.map(s=>s==="SPY"?.3:s==="AGG"?.2:0);
  const spy=buyHold(0,cut),spyHoldout=buyHold(cut,allMonths.length);
  const staticBenchmark=replay(Array.from({length:cut},()=>staticW),0,cut,10);
  const staticStress=replay(Array.from({length:cut},()=>staticW),0,cut,20);
  const staticHoldout=replay(Array.from({length:allMonths.length-cut},()=>staticW),cut,allMonths.length,10);
  const staticHoldoutStress=replay(Array.from({length:allMonths.length-cut},()=>staticW),cut,allMonths.length,20);
  const compact=({nav,monthly,...r}:ReturnType<typeof replay>)=>r;
  const results=names.map(name=>{
    const weights=scoreHistory[name].slice(0,cut);
    const base=replay(weights,0,cut,10),stress=replay(weights,0,cut,20);
    const freshWeights=scoreHistory[name].slice(cut);
    const holdout=replay(freshWeights,cut,allMonths.length,10),holdoutStress=replay(freshWeights,cut,allMonths.length,20);
    const post=allMonths.findIndex(m=>m.month>="2018-01");
    const published=replay(weights.slice(post),post,cut,10);
    const controls=weights.slice(1).map((_,i)=>replay(weights.slice(i+1).concat(weights.slice(0,i+1)),0,cut,10));
    const percentile=(key:"sharpe"|"profitFactor")=>controls.map(c=>c[key]??-Infinity).sort((a,b)=>a-b)[Math.ceil(controls.length*.975)-1];
    const control={count:controls.length,sharpe:percentile("sharpe"),profitFactor:percentile("profitFactor")};
    const gates={sample:base.blocks.every(f=>f.months>=30),winRate:base.winRate>=.48,profitFactor:(base.profitFactor??0)>=1.2,
      expectancy:base.expectancy>0&&base.totalReturnPct>0,drawdown:base.drawdownPct<=12,consistency:base.positiveFolds>=3,
      benchmark:base.sharpe!>Math.max(spy.sharpe!,staticBenchmark.sharpe!),
      nullControl:base.sharpe!>control.sharpe&&(base.profitFactor??0)>control.profitFactor,published:published.totalReturnPct>0,
      stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,
      holdout:holdout.totalReturnPct>0&&holdoutStress.totalReturnPct>0&&holdout.expectancy>0};
    return {name,base:compact(base),stress:compact(stress),holdout:compact(holdout),holdoutStress:compact(holdoutStress),
      published:compact(published),control,gates,qualified:Object.values(gates).every(Boolean),weights:scoreHistory[name]};
  });
  const evidence={snapshotSha256:createHash("sha256").update(raw).digest("hex"),symbols,spy,spyHoldout,staticBenchmark:compact(staticBenchmark),
    staticStress:compact(staticStress),staticHoldout:compact(staticHoldout),staticHoldoutStress:compact(staticHoldoutStress),results};
  writeFileSync(resolve(directory,"protective-allocation-evidence.json"),JSON.stringify(evidence,null,2));
  console.log(JSON.stringify({...evidence,results:results.map(({weights,...r})=>r)},null,2));
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
