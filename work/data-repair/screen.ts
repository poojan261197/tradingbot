import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import { CANONICAL_SIP_SOURCE, expectedSessionBars, type RegularSession } from "../../server/research/intraday-session-repair";

const [calendarPath, outputPath]=process.argv.slice(2);
if(!calendarPath||!outputPath)throw new Error("Supply repair calendar and output path");
const calendarRaw=readFileSync(calendarPath);
const sessions:RegularSession[]=JSON.parse(calendarRaw.toString()).sessions;
const symbols=["SPY","QQQ","IWM"];
const db=new Database("data/trading-agent.db",{readonly:true,fileMustExist:true});
type Bar={timestamp:string;open:number;high:number;low:number;close:number;volume:number;available_at:string;quality_flags_json:string};
const dates=sessions.map(s=>s.date);
const raw=symbols.map(symbol=>db.prepare(`select timestamp,open,high,low,close,volume,available_at,quality_flags_json
  from research_market_bars where user_id=1 and symbol=? and timeframe='5Min' and source=? order by timestamp`).all(symbol,CANONICAL_SIP_SOURCE) as Bar[]);
db.close();
const fingerprint=createHash("sha256");
const perSymbol=raw.map(rows=>{
  const byTimestamp=new Map(rows.map(row=>[row.timestamp,row]));
  return sessions.map(session=>{
    const bars=expectedSessionBars(session).map(t=>byTimestamp.get(t));
    if(bars.some(b=>{
      if(!b)return true;
      const f=JSON.parse(b.quality_flags_json);
      return f.feed!=="sip"||f.adjustment!=="raw"||f.calendar!=="XNYS"||Date.parse(b.available_at)<Date.parse(b.timestamp)+300000
        ||![b.open,b.high,b.low,b.close,b.volume].every(x=>Number.isFinite(x)&&x>0)
        ||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close,b.high);
    }))return null;
    const good=bars as Bar[];
    fingerprint.update(JSON.stringify(good.map(({timestamp,open,high,low,close,volume})=>[timestamp,open,high,low,close,volume])));
    return good;
  });
});
const firstHoldout=dates.findIndex(d=>d>="2026-01-01");
type CandidateName="gap_replication"|"opening_selloff"|"overnight_selloff";
type Trade={day:number;symbol:number;entry:number;exit:number;mark:number;signal:boolean;startBar:number;endBar:number};
const candidates:CandidateName[]=["gap_replication","opening_selloff","overnight_selloff"];
function opportunities(name:CandidateName,start:number,end:number){
  const trades:Trade[]=[];
  for(let day=start;day<end;day++){
    for(let sym=0;sym<(name==="gap_replication"?1:3);sym++){
      const all=perSymbol[sym], bars=all[day];
      if(!bars)continue;
      if(name==="gap_replication"){
        const prior=all[day-1];
        if(!prior)continue;
        trades.push({day,symbol:sym,entry:bars[1].open,exit:bars[6].open,mark:bars[6].open,
          startBar:1,endBar:6,signal:bars[0].open/prior.at(-1)!.close-1<=-.005});
      } else if(name==="opening_selloff"){
        trades.push({day,symbol:sym,entry:bars[7].open,exit:bars.at(-1)!.open,mark:bars.at(-1)!.open,
          startBar:7,endBar:bars.length-1,signal:bars[5].close/bars[0].open-1<=-.01});
      } else {
        const next=all[day+1];
        if(day+1>=end||!next)continue;
        trades.push({day,symbol:sym,entry:bars.at(-1)!.open,exit:next[0].open,mark:bars.at(-1)!.close,
          startBar:bars.length-1,endBar:bars.length,signal:bars.at(-2)!.close/bars[0].open-1<=-.01});
      }
    }
  }
  return trades;
}
function replay(name:CandidateName, trades:Trade[], start:number,end:number,bps:number, detailed=false){
  const capital=100_000,fee=bps/10_000;
  const group=new Map<number,Trade[]>();
  for(const trade of trades){const list=group.get(trade.day)??[];list.push(trade);group.set(trade.day,list);}
  let cash=capital,peak=capital,intradayDD=0;
  let pending:Array<{trade:Trade;qty:number;budget:number}>=[],nav:number[]=[],pnl:number[]=[];
  function mark(value:number) {peak=Math.max(peak,value);intradayDD=Math.max(intradayDD,1-value/peak);}
  const overnight=name==="overnight_selloff";
  for(let day=start;day<end;day++){
    for(const {trade,qty,budget} of pending){
      const proceeds=qty*trade.exit*(1-fee)-1;
      cash+=proceeds;pnl.push(proceeds-budget);
    }
    pending=[];
    mark(cash);
    const opening=cash;
    const budget=opening/(name==="gap_replication"?1:3);
    const active=(group.get(day)??[]).map(trade=>({trade,budget,qty:(budget-1)/(trade.entry*(1+fee))}));
    if(active.some(p=>p.qty<=0))throw new Error("Insufficient strategy capital");
    cash-=active.length*budget;
    if(detailed&&active.length){
      const startBar=active[0].trade.startBar,endBar=active[0].trade.endBar;
      for(let bar=startBar;bar<endBar;bar++){
        const positionLow=active.reduce((sum,p)=>sum+p.qty*perSymbol[p.trade.symbol][day]![bar].low,0);
        const positionClose=active.reduce((sum,p)=>sum+p.qty*perSymbol[p.trade.symbol][day]![bar].close,0);
        mark(cash+positionLow);mark(cash+positionClose);
      }
    }
    if(overnight){
      pending=active;
      nav.push(cash+pending.reduce((sum,p)=>sum+p.qty*p.trade.mark,0));
    } else {
      for(const p of active){
        const proceeds=p.qty*p.trade.exit*(1-fee)-1;
        cash+=proceeds;pnl.push(proceeds-p.budget);
      }
      nav.push(cash);
    }
    mark(nav.at(-1)!);
  }
  if(pending.length)throw new Error("Unclosed overnight trade");
  const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
  const positive=pnl.filter(p=>p>0), negative=pnl.filter(p=>p<0);
  const folds=[...new Set(dates.slice(start,end).map(d=>Math.floor((+d.slice(0,4)-2020)/2)))].map(block=>{
    const indexes=dates.slice(start,end).flatMap((d,i)=>Math.floor((+d.slice(0,4)-2020)/2)===block?[i]:[]);
    const begin=indexes[0], last=indexes.at(-1)!;
    return {from:dates[start+begin],through:dates[start+last],returnPct:(nav[last]/(begin?nav[begin-1]:capital)-1)*100};
  });
  return {...dailyNavMetrics(nav,capital),intradayDrawdownPct:100*intradayDD,tradeCount:pnl.length,
    winRate:pnl.length?positive.length/pnl.length:0,profitFactor:negative.length?sum(positive)/-sum(negative):null,
    expectancy:pnl.length?sum(pnl)/pnl.length:0,positiveFolds:folds.filter(f=>f.returnPct>0).length,folds};
}
// Costed adjusted daily SPY benchmark from the local historical snapshots.
const snapshotPath=process.argv[4];
if(!snapshotPath)throw new Error("Supply directory with allocation-prices and spy-holdout-2026 snapshots");
const old=JSON.parse(readFileSync(snapshotPath+"/allocation-prices.json","utf8")).prices.SPY as {t:string;o:number;c:number}[];
const fresh=JSON.parse(readFileSync(snapshotPath+"/spy-holdout-2026.json","utf8")).bars as {t:string;o:number;c:number}[];
const benchmark=(start:number,end:number)=>{
  const data=(start>=firstHoldout?fresh:old).filter(b=>b.t.slice(0,10)>=dates[start]&&b.t.slice(0,10)<=dates[end-1]);
  if(data.length!==end-start||data.some((b,i)=>b.t.slice(0,10)!==dates[start+i]))throw new Error("Benchmark calendar mismatch");
  const qty=99999/(data[0].o*1.001);
  return dailyNavMetrics(data.map((b,i)=>i===data.length-1?qty*b.c*.999-1:qty*b.c),100000);
};
const benchmarkBase=benchmark(0,firstHoldout),benchmarkHoldout=benchmark(firstHoldout,dates.length);
const coverage=perSymbol.map((days,i)=>({symbol:symbols[i],complete:days.filter(Boolean).length,expected:dates.length,
  missing:dates.filter((_,j)=>!days[j])}));
let seed=20261221;
const results=candidates.map(name=>{
  const pool=opportunities(name,0,firstHoldout), selected=pool.filter(t=>t.signal);
  const base=replay(name,selected,0,firstHoldout,10,true),stress=replay(name,selected,0,firstHoldout,20,true);
  const hold=opportunities(name,firstHoldout,dates.length).filter(t=>t.signal);
  const holdout=replay(name,hold,firstHoldout,dates.length,10,true),holdoutStress=replay(name,hold,firstHoldout,dates.length,20,true);
  const groups=new Map<string,Trade[]>();
  for(const trade of pool){const key=dates[trade.day].slice(0,4)+":"+trade.symbol;const g=groups.get(key)??[];g.push(trade);groups.set(key,g);}
  const samples=Array.from({length:1000},()=>{
    const sample:Trade[]=[];
    for(const group of groups.values()){
      const count=group.filter(t=>t.signal).length,copy=group.slice();
      for(let i=0;i<count;i++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const j=i+Math.floor(seed/2**32*(copy.length-i));[copy[i],copy[j]]=[copy[j],copy[i]];
        sample.push(copy[i]);
      }
    }
    return replay(name,sample,0,firstHoldout,10).sharpe??-Infinity;
  }).sort((a,b)=>a-b);
  const threshold=samples[Math.ceil(samples.length*(1-.05/3))-1],pValue=(1+samples.filter(v=>v>=(base.sharpe??-Infinity)).length)/1001;
  const gates={coverage:coverage.slice(0,name==="gap_replication"?1:3).every(c=>c.complete===c.expected),sample:base.tradeCount>=30,
    winRate:base.winRate>=.48,profitFactor:(base.profitFactor??0)>=1.15,expectancy:base.expectancy>0,drawdown:base.drawdownPct<=12,
    consistency:base.positiveFolds>=2,stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,
    benchmark:base.sharpe!>benchmarkBase.sharpe!,nullControl:base.sharpe!>threshold&&pValue<=.05/3,
    holdout:holdout.totalReturnPct>0&&(holdout.profitFactor??0)>=1.15};
  return {name,base,stress,holdout,holdoutStress,control:{threshold,pValue},gates,qualified:Object.values(gates).every(Boolean)};
});
const result={source:CANONICAL_SIP_SOURCE,calendarSha256:createHash("sha256").update(calendarRaw).digest("hex"),
  barSha256:fingerprint.digest("hex"),coverage,benchmarkBase,benchmarkHoldout,results};
writeFileSync(outputPath,JSON.stringify(result,null,2));
console.log(JSON.stringify({...result,coverage:coverage.map(({missing,...c})=>({...c,missingCount:missing.length}))},null,2));
