import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import { inverseVarianceWeight } from "./inverse-variance";

const directory = process.argv[2];
if (!directory) throw new Error("Supply allocation snapshot directory");
const raw = readFileSync(resolve(directory, "allocation-prices.json"));
const bars: HistoricalBar[] = JSON.parse(raw.toString()).prices.SPY;
const capital = 100_000;
const first = bars.findIndex(b => b.t >= "2018-01-01");
const end = bars.length - 1;
const dates = bars.map(b=>b.t.slice(0,10));
const monthStarts = dates.flatMap((date,i) => i === 0 || date.slice(0,7) !== dates[i-1].slice(0,7) ? [i] : []);
const starts = monthStarts.filter(i => i >= first);
type Order = { entry:number; exit:number; weight:number; exitAtClose:boolean };
const calendarOrders: Order[] = starts.slice(1).map(i=>({entry:i-1,exit:i+2,weight:1,exitAtClose:true}));
// Previous 21 completed daily returns, with a fixed 10% annual variance target and no leverage.
const volWeights = starts.map(i => inverseVarianceWeight(bars,i));
function volOrders(weights:number[]): Order[] {
  return starts.map((entry,i)=>({entry,exit:starts[i+1]??end,weight:weights[i],exitAtClose:i===starts.length-1}));
}
function replay(orders:Order[],bps:number){
  const fee=bps/10_000;
  let equity=capital, cursor=first;
  const nav:number[]=[], trades:number[]=[];
  for(const {entry,exit,weight,exitAtClose} of orders){
    if(entry<cursor || exit<=entry || exit>end || weight<0 || weight>1) throw new Error("Invalid order");
    while(cursor<entry){nav.push(equity);cursor++;}
    const opening=equity;
    const budget=equity*weight;
    const shares=budget>1?(budget-1)/(bars[entry].o*(1+fee)):0;
    const cash=shares?equity-budget:equity;
    while(cursor<exit){nav.push(cash+shares*bars[cursor].c);cursor++;}
    equity=cash+(shares?shares*(exitAtClose?bars[exit].c:bars[exit].o)*(1-fee)-1:0);
    if(shares)trades.push(equity-opening);
    if(exitAtClose){nav.push(equity);cursor++;}
  }
  while(cursor<=end){nav.push(equity);cursor++;}
  const folds=[[2018,2019],[2020,2021],[2022,2023],[2024,2025]].map(([from,to])=>{
    const startIndex=dates.findIndex(d=>d>=`${from}-01-01`)-first;
    const finishIndex=dates.findLastIndex(d=>d<=`${to}-12-31`)-first;
    const previous=startIndex===0?capital:nav[startIndex-1];
    return {from,to,returnPct:(nav[finishIndex]/previous-1)*100};
  });
  const positive=trades.filter(x=>x>0),negative=trades.filter(x=>x<0);
  const sum=(x:number[])=>x.reduce((a,b)=>a+b,0);
  if(nav.length!==end-first+1)throw new Error("Invalid daily NAV length");
  return {...dailyNavMetrics(nav,capital),tradeCount:trades.length,winRate:positive.length/trades.length,
    profitFactor:negative.length?sum(positive)/-sum(negative):null,expectancy:sum(trades)/trades.length,
    positiveFolds:folds.filter(f=>f.returnPct>0).length,folds,nav};
}
const hold=replay([{entry:first,exit:end,weight:1,exitAtClose:true}],10);
// Draw one four-day window inside each month, matching the number and length of holds.
function calendarControls(){
  let state=18261;
  return Array.from({length:1000},()=>{
    const orders=starts.slice(1).map((start,i)=>{
      const prev=starts[i], length=start-prev;
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      const entry=prev+Math.floor((state/2**32)*(length-3));
      return {entry,exit:entry+3,weight:1,exitAtClose:true};
    });
    return replay(orders,10).sharpe!;
  });
}
const controls=[calendarControls(),volWeights.slice(1).map((_,i)=>replay(volOrders(volWeights.slice(i+1).concat(volWeights.slice(0,i+1))),10).sharpe!)];
const results=[calendarOrders,volOrders(volWeights)].map((orders,i)=>{
  const base=replay(orders,10),stress=replay(orders,20);
  const scores=controls[i].sort((a,b)=>a-b);
  const threshold=scores[Math.ceil(scores.length*.975)-1];
  const pValue=(1+scores.filter(x=>x>=base.sharpe!).length)/(1+scores.length);
  const gates={sample:base.tradeCount>=30,winRate:base.winRate>=.48,profitFactor:(base.profitFactor??0)>=1.15,
    expectancy:base.expectancy>.01,drawdown:base.drawdownPct<=12,consistency:base.positiveFolds>=3,
    stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,benchmark:base.sharpe!>hold.sharpe!,
    nullControl:base.sharpe!>threshold&&pValue<=.025};
  return {name:["turn_of_month","inverse_variance"][i],base,stress,control:{count:scores.length,threshold,pValue},gates,
    qualified:Object.values(gates).every(Boolean),orders};
});
const result={snapshotSha256:createHash("sha256").update(raw).digest("hex"),testFrom:dates[first],testThrough:dates[end],hold,results};
writeFileSync(resolve(directory,"equity-evidence.json"),JSON.stringify(result,null,2));
const compact=({nav,...rest}:typeof hold)=>rest;
console.log(JSON.stringify({benchmark:compact(hold),results:results.map(r=>({name:r.name,base:compact(r.base),stress:compact(r.stress),
  control:r.control,gates:r.gates,qualified:r.qualified}))},null,2));
