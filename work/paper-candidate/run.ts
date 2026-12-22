import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import type { HistoricalBar } from "../../server/backtest/types";
import { fetchYahooAdjustedDailyBars } from "../../server/data/yahoo-market-bars";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import { expectedSessionBars, type RegularSession, CANONICAL_SIP_SOURCE } from "../../server/research/intraday-session-repair";

const symbols=["SPY","QQQ","IWM","DIA","XLF","XLK","XLE","XLI","XLV","XLY","XLP","XLU"];
const names=["rayner","connors5","connors10"] as const;
type Name=typeof names[number];
type Order={symbol:number;entry:number;exit:number};
const capital=100_000;
function indicators(bars:HistoricalBar[],period:number){
  let gain=0,loss=0,sum200=0,sum5=0;
  return bars.map((bar,i)=>{
    sum200+=bar.c;if(i>=200)sum200-=bars[i-200].c;
    sum5+=bar.c;if(i>=5)sum5-=bars[i-5].c;
    if(i>0){
      const change=bar.c-bars[i-1].c,g=Math.max(0,change),l=Math.max(0,-change);
      if(i<=period){gain+=g/period;loss+=l/period;}else{gain=(gain*(period-1)+g)/period;loss=(loss*(period-1)+l)/period;}
    }
    return {rsi:i<period?null:loss===0?(gain===0?50:100):100-100/(1+gain/loss),
      sma200:i>=199?sum200/200:null,sma5:i>=4?sum5/5:null};
  });
}

async function main(){
  const [directory,calendarOld,calendarRecent]=process.argv.slice(2);
  if(!directory||!calendarOld||!calendarRecent)throw new Error("Supply evidence directory and both calendar files");
  const old:string[]=JSON.parse(readFileSync(calendarOld,"utf8")).sessions;
  const repairSessions:RegularSession[]=JSON.parse(readFileSync(calendarRecent,"utf8")).sessions;
  const dates=[...old,...repairSessions.filter(s=>s.date>old.at(-1)!).map(s=>s.date)];
  const first=dates.findIndex(d=>d>="2007-01-01"),holdout=dates.findIndex(d=>d>="2026-01-01");
  const path=resolve(directory,"etf-adjusted-2005-2026.json");
  if(!existsSync(path)){
    const bySymbol:Record<string,HistoricalBar[]>={};
    for(const symbol of symbols){
      bySymbol[symbol]=await fetchYahooAdjustedDailyBars({symbol,start:dates[0],end:dates.at(-1)!});
      console.log("Fetched",symbol,bySymbol[symbol].length);
    }
    writeFileSync(path,JSON.stringify({fetchedAt:new Date().toISOString(),bySymbol}));
  }
  const raw=readFileSync(path);
  const bySymbol=JSON.parse(raw.toString()).bySymbol as Record<string,HistoricalBar[]>;
  const all=symbols.map(symbol=>{
    const bars=bySymbol[symbol];
    if(!bars||bars.length!==dates.length||bars.some((b,i)=>b.t.slice(0,10)!==dates[i]
      ||![b.o,b.h,b.l,b.c,b.v].every(x=>Number.isFinite(x)&&x>0)||b.h<Math.max(b.o,b.c)*.999999999
      ||b.l>Math.min(b.o,b.c)*1.000000001))throw new Error("Incomplete adjusted OHLCV calendar: "+symbol);
    return bars;
  });
  const data2=all.map(b=>indicators(b,2)),data10=all.map(b=>indicators(b,10));
  function schedule(name:Name,start:number,end:number, universe=symbols.length){
    const ind=name==="rayner"?data10:data2;
    const active:Order[]=[];const closed:Order[]=[];
    for(let day=start;day<end;day++){
      for(let k=active.length-1;k>=0;k--){
        const position=active[k], s=position.symbol, prev=day-1, held=day-position.entry;
        const exit=held>=10||(name==="rayner"?ind[s][prev].rsi!>40:all[s][prev].c>ind[s][prev].sma5!);
        if(exit||day===end-1){position.exit=day;closed.push(position);active.splice(k,1);}
      }
      if(day>=end-1)continue;
      const prev=day-1;
      if(name==="rayner"&&all[0][prev].c<=ind[0][prev].sma200!)continue;
      const candidates=Array.from({length:universe},(_,s)=>s).filter(s=>ind[s][prev].rsi!==null
        && ind[s][prev].sma200!==null && all[s][prev].c>ind[s][prev].sma200!
        &&ind[s][prev].rsi!<(name==="rayner"?30:name==="connors5"?5:10)
        &&!active.some(p=>p.symbol===s)&&!closed.some(p=>p.exit===day&&p.symbol===s))
        .sort((a,b)=>ind[a][prev].rsi!-ind[b][prev].rsi!||symbols[a].localeCompare(symbols[b]));
      for(const s of candidates.slice(0,Math.min(2,4-active.length)))active.push({symbol:s,entry:day,exit:-1});
    }
    if(active.length||closed.some(p=>p.exit<=p.entry))throw new Error("Invalid order schedule");
    return closed.sort((a,b)=>a.entry-b.entry||a.symbol-b.symbol);
  }
  function replay(orders:Order[],start:number,end:number,bps:number,prices=all){
    let cash=capital;const fee=bps/10000;
    const nav:number[]=[], pnl:number[]=[], positions:Array<{order:Order;qty:number;budget:number}>=[];
    const entries=new Map<number,Order[]>();for(const order of orders){const a=entries.get(order.entry)??[];a.push(order);entries.set(order.entry,a);}
    let exposed=0;
    for(let day=start;day<end;day++){
      for(let k=positions.length-1;k>=0;k--){
        const p=positions[k];if(p.order.exit!==day)continue;
        const sale=p.qty*prices[p.order.symbol][day].o*(1-fee)-1;
        cash+=sale;pnl.push(sale-p.budget);positions.splice(k,1);
      }
      const before=cash+positions.reduce((sum,p)=>sum+p.qty*prices[p.order.symbol][day].o,0);
      for(const order of entries.get(day)??[]){
        if(positions.length>=4||positions.some(p=>p.order.symbol===order.symbol))throw new Error("Control overlap");
        const budget=Math.min(cash,before/4);
        if(budget<=1)continue;
        const qty=(budget-1)/(prices[order.symbol][day].o*(1+fee));
        cash-=budget;positions.push({order,qty,budget});
      }
      if(positions.length)exposed++;
      nav.push(cash+positions.reduce((sum,p)=>sum+p.qty*prices[p.order.symbol][day].c,0));
    }
    if(positions.length)throw new Error("Open positions at range end");
    const wins=pnl.filter(x=>x>0),loss=pnl.filter(x=>x<0);
    const sum=(a:number[])=>a.reduce((x,y)=>x+y,0);
    const blocks=[[2007,2010],[2011,2014],[2015,2018],[2019,2022],[2023,2025],[2026,2026]].flatMap(([a,b])=>{
      const indexes=dates.slice(start,end).flatMap((d,i)=>+d.slice(0,4)>=a&&+d.slice(0,4)<=b?[i]:[]);
      if(!indexes.length)return [];
      const f=indexes[0],l=indexes.at(-1)!;
      return [{from:dates[start+f],through:dates[start+l],returnPct:(nav[l]/(f?nav[f-1]:capital)-1)*100,
        trades:orders.filter(o=>o.exit>=start+f&&o.exit<=start+l).length}];
    });
    return {...dailyNavMetrics(nav,capital),tradeCount:pnl.length,winRate:pnl.length?wins.length/pnl.length:0,
      profitFactor:loss.length?sum(wins)/-sum(loss):null,expectancy:pnl.length?sum(pnl)/pnl.length:0,
      positiveFolds:blocks.filter(f=>f.returnPct>0).length,blocks,exposurePct:exposed/nav.length*100,nav};
  }
  function benchmark(start:number,end:number){
    const quantity=99999/(all[0][start].o*1.001);
    return dailyNavMetrics(all[0].slice(start,end).map((bar,i)=>i===end-start-1?quantity*bar.o*.999-1:quantity*bar.c),capital);
  }
  const spy=benchmark(first,holdout),spyHoldout=benchmark(holdout,dates.length);
  let seed=20261221;
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}
  const ranges=new Map<string,{first:number;last:number}>();
  for(let i=first;i<holdout;i++){
    const year=dates[i].slice(0,4),range=ranges.get(year);
    if(range)range.last=i;else ranges.set(year,{first:i,last:i});
  }
  function randomize(orders:Order[],start:number,end:number){
    const occupied=new Uint8Array(end-start),entryCounts=new Uint8Array(end-start);
    const bySymbol=symbols.map(()=>new Uint8Array(end-start));
    const result:Order[]=[];
    // Place longer trades first to reduce rejection; each draw preserves symbol/duration/year.
    for(const original of [...orders].sort((a,b)=>(b.exit-b.entry)-(a.exit-a.entry))){
      const year=dates[original.entry].slice(0,4),duration=original.exit-original.entry;
      const range=ranges.get(year)!;
      const low=Math.max(start,range.first),high=Math.min(range.last,end-duration-1);
      let accepted=false;
      for(let tries=0;tries<100;tries++){
        if(high<low)break;
        const entry=low+Math.floor(random()*(high-low+1));
        if(entryCounts[entry-start]>=2)continue;
        let available=true;
        for(let d=entry;d<entry+duration;d++)if(occupied[d-start]>=4||bySymbol[original.symbol][d-start]){available=false;break;}
        if(!available)continue;
        for(let d=entry;d<entry+duration;d++){occupied[d-start]++;bySymbol[original.symbol][d-start]=1;}
        entryCounts[entry-start]++;result.push({symbol:original.symbol,entry,exit:entry+duration});accepted=true;break;
      }
      if(!accepted)return null;
    }
    return result;
  }
  const compact=({nav,...rest}:ReturnType<typeof replay>)=>rest;
  // Execution cross-check with the independently repaired SIP opens. Preserve
  // Yahoo adjusted close-to-raw price scale per date to account for distributions/splits.
  const db=new Database("data/trading-agent.db",{readonly:true,fileMustExist:true});
  const query=db.prepare("select timestamp,open,close from research_market_bars where user_id=1 and symbol=? and source=? and timeframe='5Min' and timestamp>=? and timestamp<=? order by timestamp");
  const sip=all.map(b=>b.map(x=>({...x})));
  const missing=new Set<number>();
  let observations=0, discrepancyBps=0;
  const startRecent=dates.findIndex(d=>d>="2020-01-01");
  for(let s=0;s<3;s++){
    const rows=query.all(symbols[s],CANONICAL_SIP_SOURCE,expectedSessionBars(repairSessions[0])[0],
      expectedSessionBars(repairSessions.at(-1)!).at(-1)) as {timestamp:string;open:number;close:number}[];
    const map=new Map(rows.map(r=>[r.timestamp,r]));
    for(const session of repairSessions){
      const i=dates.indexOf(session.date);
      if(i<0)continue;
      const expected=expectedSessionBars(session);
      const open=map.get(expected[0]),close=map.get(expected.at(-1)!);
      if(!open||!close||!expected.every(t=>map.has(t))){missing.add(i);continue;}
      const scale=all[s][i].c/close.close;
      sip[s][i].o=open.open*scale;
      observations++;discrepancyBps+=Math.abs(sip[s][i].o/all[s][i].o-1)*10000;
    }
  }
  db.close();
  const results=names.map(name=>{
    const orders=schedule(name,first,holdout),base=replay(orders,first,holdout,10),stress=replay(orders,first,holdout,20);
    const testOrders=schedule(name,holdout,dates.length),recent=replay(testOrders,holdout,dates.length,10),recentStress=replay(testOrders,holdout,dates.length,20);
    const sims:Array<{sharpe:number;pf:number}>=[];
    for(let i=0;i<1500&&sims.length<1000;i++){
      const randomOrders=randomize(orders,first,holdout);
      if(!randomOrders)continue;
      const r=replay(randomOrders,first,holdout,10);
      sims.push({sharpe:r.sharpe??-Infinity,pf:r.profitFactor??0});
    }
    function percentile(key:"sharpe"|"pf"){
      const values=sims.map(s=>s[key]).sort((a,b)=>a-b);
      return values[Math.ceil(values.length*(1-.05/3))-1]??Infinity;
    }
    const control={count:sims.length,sharpe:percentile("sharpe"),profitFactor:percentile("pf")};
    const subset=schedule(name,startRecent,dates.length,3).filter(o=>!missing.has(o.entry)&&!missing.has(o.exit));
    const sipResult=replay(subset,startRecent,dates.length,10,sip);
    const gates={sample:base.blocks.every(f=>f.trades>=30),winRate:base.winRate>=.48,profitFactor:(base.profitFactor??0)>=1.2,
      expectancy:base.expectancy>0,drawdown:base.drawdownPct<=12,consistency:base.positiveFolds>=3,
      benchmark:base.sharpe!>spy.sharpe!,nullControl:control.count>=950&&base.sharpe!>control.sharpe&&(base.profitFactor??0)>control.profitFactor,
      stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,
      holdout:recent.tradeCount>=12&&recent.totalReturnPct>0&&recentStress.totalReturnPct>0&&(recent.profitFactor??0)>=1.15&&(recentStress.profitFactor??0)>=1.15};
    return {name,base:compact(base),stress:compact(stress),holdout:compact(recent),holdoutStress:compact(recentStress),control,
      sipSubset:compact(sipResult),gates,qualified:Object.values(gates).every(Boolean),orders,testOrders};
  });
  const output={dataHash:createHash("sha256").update(raw).digest("hex"),sessions:dates.length,symbols,spy,spyHoldout,
    sipCrosscheck:{observations,meanAbsOpeningDifferenceBps:discrepancyBps/observations,missingSessions:missing.size},
    results};
  writeFileSync(resolve(directory,"evidence.json"),JSON.stringify(output,null,2));
  console.log(JSON.stringify({...output,results:results.map(({orders,testOrders,...r})=>r)},null,2));
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
