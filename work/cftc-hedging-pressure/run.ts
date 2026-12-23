import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

const [pricesFile, cftcFile, oldCalendar, newCalendar, output] = process.argv.slice(2);
if (!output) throw Error("Supply price snapshot, CFTC data, calendars and output");
const raw = [pricesFile,cftcFile,oldCalendar,newCalendar].map(file=>readFileSync(file));
const symbols = ["SPY","GLD","IEF","AGG"];
const riskSymbols = symbols.slice(0,3);
const codes: Record<string,string> = {"13874A":"SPY","088691":"GLD","043602":"IEF"};
const prices = JSON.parse(raw[0].toString()).prices as Record<string,HistoricalBar[]>;
const old = JSON.parse(raw[2].toString()).sessions as string[];
const recent = JSON.parse(raw[3].toString()).sessions as {date:string}[];
const dates = [...old.filter(day=>day>="2007-05-01"), ...recent.filter(row=>row.date>old.at(-1)!).map(row=>row.date)];
for (const symbol of symbols) {
  const bars = prices[symbol];
  if (!bars || bars.length!==dates.length || bars.some((bar,i)=>bar.t.slice(0,10)!==dates[i] ||
      ![bar.o,bar.c,bar.h,bar.l,bar.v].every(x=>Number.isFinite(x)&&x>0))) throw Error("Incorrect prices/calendar "+symbol);
}

type Position = {report:string;available:string;pressure:number};
type CftcRow = {cftc_contract_market_code:string;report_date_as_yyyy_mm_dd:string;
  open_interest_all:string;comm_positions_long_all:string;comm_positions_short_all:string};
const positions = new Map(riskSymbols.map(symbol=>[symbol,[] as Position[]]));
const addDays = (day:string,days:number)=>new Date(Date.parse(day+"T00:00:00Z")+days*86400000).toISOString().slice(0,10);
for (const row of JSON.parse(raw[1].toString()) as CftcRow[]) {
  const symbol = codes[row.cftc_contract_market_code];
  if (!symbol) throw Error("Unexpected CFTC code");
  const report=row.report_date_as_yyyy_mm_dd.slice(0,10), oi=Number(row.open_interest_all),
    longs=Number(row.comm_positions_long_all), shorts=Number(row.comm_positions_short_all);
  if (![oi,longs,shorts].every(Number.isSafeInteger)||oi<=0||longs<0||shorts<0||longs>oi||shorts>oi)
    throw Error("Invalid position counts");
  let available=addDays(report,14);
  if (report>="2023-01-31"&&report<="2023-03-24"&&available<"2023-04-01") available="2023-04-01";
  if (report>="2025-09-30"&&report<="2025-12-29"&&available<"2026-01-10") available="2026-01-10";
  const rows=positions.get(symbol)!;
  if (rows.length && rows.at(-1)!.report>=report) throw Error("Unsorted or duplicate CFTC report");
  rows.push({report,available,pressure:(shorts-longs)/oi});
}
const monday = (date: string) => {
  const stamp = new Date(date + "T12:00:00Z");
  stamp.setUTCDate(stamp.getUTCDate() - ((stamp.getUTCDay() + 6) % 7));
  return stamp.toISOString().slice(0, 10);
};
const first = dates.indexOf("2020-01-02"), hold = dates.indexOf("2026-01-02");
if (first < 0 || hold < 0 || dates.at(-1)!=="2026-11-30") throw Error("Missing evaluation boundary");
const starts = dates.flatMap((d,i)=>i>=first&&(i===first||i===hold||monday(d)!==monday(dates[i-1]))?[i]:[]);
const weeks = starts.map((start,i)=>({date:dates[start],start,end:starts[i+1]??dates.length}));
const cut=starts.indexOf(hold);
const opens=dates.map((_,i)=>symbols.map(symbol=>prices[symbol][i].o));
const closes=dates.map((_,i)=>symbols.map(symbol=>prices[symbol][i].c));
const weightsFor = (symbol:string)=>symbols.map(s=>s===symbol?.3:s==="AGG"?.2:0);
const staticWeights=weightsFor("SPY"), equalWeights=[.1,.1,.1,.2];
const signals=weeks.map(week=>{
  const scores=riskSymbols.map(symbol=>{
    const eligible=positions.get(symbol)!.filter(row=>row.available<week.date);
    const latest=eligible.at(-1);
    if (!latest||latest.report<addDays(week.date,-35)) return null;
    const preceding=eligible.slice(0,-1).slice(-156);
    const minimum=new Date(latest.report+"T00:00:00Z"); minimum.setUTCFullYear(minimum.getUTCFullYear()-4);
    if (preceding.length!==156||preceding[0].report<minimum.toISOString().slice(0,10)) return null;
    return {symbol,...latest,percentile:preceding.filter(row=>row.pressure<=latest.pressure).length/156};
  });
  const valid=scores.filter(score=>score!==null);
  valid.sort((a,b)=>b.percentile-a.percentile);
  const fallback=valid.length!==riskSymbols.length;
  const selected=fallback?"SPY":valid[0].symbol;
  return {date:week.date,scores,fallback,selected,weights:weightsFor(selected)};
});
const active=signals.map(signal=>signal.weights);
const initial = 100_000;
type Cycle = { date: string; returnPct: number; equity: number; changed: boolean };
function replay(weights: number[][], from: number, to: number, bps: number, monthly = false) {
  let cash = initial, holdings = symbols.map(() => 0), orders = 0, previous = initial;
  const cycles: Cycle[] = [], nav: number[] = [];
  const fee = bps / 10_000;
  const value = (marks: number[]) => cash + holdings.reduce((sum, q, j) => sum + q * marks[j], 0);
  function rebalance(d: number, targets: number[]) {
    const opening = opens[d], equity = value(opening);
    const q = targets.map((w, j) => equity * w / opening[j]);
    for (const side of [-1, 1]) for (let j = 0; j < symbols.length; j++) {
      const delta = q[j] - holdings[j], notional = Math.abs(delta * opening[j]);
      if (Math.sign(delta) !== side || notional < 1e-7) continue;
      cash -= delta * opening[j] + notional * fee + 1;
      holdings[j] = q[j]; orders++;
    }
    if (cash < 0) throw new Error("Unfunded allocation");
  }
  for (let i = from; i < to; i++) {
    const w = weeks[i], target = weights[i - from], prior = weights[i - from - 1];
    const final = i === to - 1;
    for (let d = w.start; d < w.end; d++) {
      if (final && d === w.end - 1) {
        const exit = opens[d];
        holdings.forEach((q, j) => { if (q > 0) { cash += q * exit[j] * (1 - fee) - 1; orders++; } });
        holdings = symbols.map(() => 0); nav.push(cash);
      } else {
        if ((!monthly && d === w.start) || (monthly && (d === weeks[from].start ||
          dates[d].slice(0, 7) !== dates[d - 1].slice(0, 7)))) rebalance(d, target);
        nav.push(value(closes[d]));
      }
    }
    const equity = nav.at(-1)!;
    cycles.push({ date: w.date, returnPct: (equity / previous - 1) * 100, equity,
      changed: !!prior && target.some((x, j) => x !== prior[j]) });
    previous = equity;
  }
  const sum = (a: Cycle[]) => a.reduce((n, c) => n + c.returnPct, 0);
  const wins = cycles.filter(c => c.returnPct > 0), losses = cycles.filter(c => c.returnPct < 0);
  // Blocks use calendar NAV at each year's final session, rather than attributing a cross-year week to the wrong return block.
  const blocks = [[2020, 2021], [2022, 2023], [2024, 2025], [2026, 2026]].flatMap(([a, b]) => {
    const rows = cycles.filter(c => +c.date.slice(0, 4) >= a && +c.date.slice(0, 4) <= b);
    const indices = nav.flatMap((_, j) => {
      const year = +dates[weeks[from].start + j].slice(0, 4);
      return year >= a && year <= b ? [j] : [];
    });
    if (!indices.length) return [];
    const start = indices[0], end = indices.at(-1)!;
    return { from: dates[weeks[from].start + start], through: dates[weeks[from].start + end],
      cycles: rows.length, changes: rows.filter(c => c.changed).length,
      returnPct: (nav[end] / (start ? nav[start - 1] : initial) - 1) * 100 };
  });
  return { ...dailyNavMetrics(nav, initial), cycleCount: cycles.length, orders, changes: cycles.filter(c => c.changed).length,
    winRate: wins.length / cycles.length, profitFactor: losses.length ? sum(wins) / -sum(losses) : null,
    expectancy: sum(cycles) / cycles.length, positiveFolds: blocks.filter(b => b.returnPct > 0).length, blocks };
}
function spyBuyHold(from: number, to: number, bps: number) {
  const start = weeks[from].start, end = weeks[to - 1].end - 1, fee = bps / 10_000;
  const qty = (initial - 1) / (prices.SPY[start].o * (1 + fee));
  return dailyNavMetrics([...prices.SPY.slice(start, end).map(b => qty * b.c), qty * prices.SPY[end].o * (1 - fee) - 1], initial);
}

const constant=(weight:number[],n:number)=>Array.from({length:n},()=>weight);
const historical=active.slice(0,cut);
const base=replay(historical,0,cut,10), stress=replay(historical,0,cut,20);
const holdout=replay(active.slice(cut),cut,weeks.length,10),holdoutStress=replay(active.slice(cut),cut,weeks.length,20);
const spy=spyBuyHold(0,cut,10), monthlyStatic=replay(constant(staticWeights,cut),0,cut,10,true),
  weeklyStatic=replay(constant(staticWeights,cut),0,cut,10),equalRisk=replay(constant(equalWeights,cut),0,cut,10);
const timing=historical.slice(1).map((_,i)=>replay([...historical.slice(i+1),...historical.slice(0,i+1)],0,cut,10));
const permutations=[[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
const labels=permutations.map(p=>replay(historical.map(weight=>[...p.map(i=>weight[i]),weight[3]]),0,cut,10));
function summarize(controls:ReturnType<typeof replay>[]) {
  const pct=(key:"sharpe"|"profitFactor")=>controls.map(c=>c[key]??-Infinity).sort((a,b)=>a-b)[Math.ceil(controls.length*.975)-1];
  return {count:controls.length,sharpe:pct("sharpe"),profitFactor:pct("profitFactor")};
}
const timingNull=summarize(timing),labelNull=summarize(labels);
const gates={sample:base.blocks.every(b=>b.cycles>=30&&b.changes>=30),winRate:base.winRate>=.48,
  profitFactor:(base.profitFactor??0)>=1.2,expectancy:base.expectancy>0&&base.totalReturnPct>0,
  drawdown:base.drawdownPct<=12,consistency:base.positiveFolds>=3,
  benchmark:base.sharpe!>Math.max(spy.sharpe!,monthlyStatic.sharpe!,weeklyStatic.sharpe!,equalRisk.sharpe!),
  matchedNull:base.sharpe!>Math.max(timingNull.sharpe,labelNull.sharpe)&&
    (base.profitFactor??0)>Math.max(timingNull.profitFactor,labelNull.profitFactor),
  stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,
  holdout:holdout.totalReturnPct>0&&holdoutStress.totalReturnPct>0&&holdout.expectancy>0&&
    (holdout.profitFactor??0)>=1.15&&(holdoutStress.profitFactor??0)>=1.15&&holdout.changes>=12};
const evidence={sourceSha256:raw.map(x=>createHash("sha256").update(x).digest("hex")),symbols,
  rowsBySymbol:Object.fromEntries([...positions].map(([symbol,rows])=>[symbol,rows.length])),
  fallbackWeeks:signals.filter(signal=>signal.fallback).length,
  selectedHistorical:Object.fromEntries(riskSymbols.map(symbol=>[symbol,signals.slice(0,cut).filter(s=>s.selected===symbol).length])),
  base,stress,holdout,holdoutStress,spy,monthlyStatic,weeklyStatic,equalRisk,timingNull,labelNull,gates,
  qualified:Object.values(gates).every(Boolean),signals};
writeFileSync(output,JSON.stringify(evidence));
console.log(JSON.stringify({...evidence,signals:undefined}));
