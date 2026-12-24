import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import { claimsSignals, type OriginalRow } from "../claims-risk-premium/signals";
import { finraSignals, type FinraSource } from "../finra-short-flow/signals";
import { putCallSignals, type PutCallSource } from "../put-call-flow/signals";
import { aaiiSignals, type AaiiSource } from "../aaii-sentiment/signals";

const [pricesFile, spreadsFile, oldCalendar, newCalendar, output, strategy = "creditSpread"] = process.argv.slice(2);
if (!output) throw Error("Supply price snapshot, signal source, calendars and output");
const raw = [pricesFile,spreadsFile,oldCalendar,newCalendar].map(file=>readFileSync(file));
const equityCredit = strategy === "equityCredit";
const finra = strategy === "finra";
const aaii = strategy === "aaii";
const putCall = strategy === "putCall";
const symbols = equityCredit ? ["HYG", "LQD", "AGG"] : ["SPY","IEF","AGG"];
const riskSymbols = symbols.slice(0,2);
const prices = JSON.parse(raw[0].toString()).prices as Record<string,HistoricalBar[]>;
const old = JSON.parse(raw[2].toString()).sessions as string[];
const recent = JSON.parse(raw[3].toString()).sessions as {date:string}[];
const dates = [...old.filter(day=>day>="2007-05-01"), ...recent.filter(row=>row.date>old.at(-1)!).map(row=>row.date)];
for (const symbol of new Set([...symbols, "SPY"])) {
  const bars = prices[symbol];
  if (!bars || bars.length!==dates.length || bars.some((bar,i)=>bar.t.slice(0,10)!==dates[i] ||
      ![bar.o,bar.c,bar.h,bar.l,bar.v].every(x=>Number.isFinite(x)&&x>0))) throw Error("Incorrect prices/calendar "+symbol);
}

const monday = (date: string) => {
  const stamp = new Date(date + "T12:00:00Z");
  stamp.setUTCDate(stamp.getUTCDate() - ((stamp.getUTCDay() + 6) % 7));
  return stamp.toISOString().slice(0, 10);
};
const first = dates.indexOf(finra ? "2020-01-02" : putCall ? "2013-01-02" : "2009-01-02"), hold = dates.indexOf("2026-01-02");
if (first < 0 || hold < 0 || dates.at(-1)!=="2026-11-30") throw Error("Missing evaluation boundary");
const starts = dates.flatMap((d,i)=>i>=first&&(i===first||i===hold||monday(d)!==monday(dates[i-1]))?[i]:[]);
const weeks = starts.map((start,i)=>({date:dates[start],start,end:starts[i+1]??dates.length}));
const cut=starts.indexOf(hold);
const opens=dates.map((_,i)=>symbols.map(symbol=>prices[symbol][i].o));
const closes=dates.map((_,i)=>symbols.map(symbol=>prices[symbol][i].c));
const weightsFor = (symbol:string)=>symbols.map(s=>s===symbol?.3:s==="AGG"?.2:0);
const staticWeights=weightsFor(riskSymbols[0]), equalWeights=[.15,.15,.2];
type SpreadRow={date:string;realtime_start:string;realtime_end:string;value:string};
const source=JSON.parse(raw[1].toString()) as {observations?:SpreadRow[];series?:Record<string,OriginalRow[]>; bars?:HistoricalBar[]; symbol?:string};
if (strategy!=="creditSpread"&&strategy!=="claims"&&strategy!=="retail"&&!equityCredit&&!finra&&!aaii&&!putCall) throw Error("Unknown allocation strategy");
const claims=strategy==="claims"?claimsSignals(source.series!,weeks,weightsFor):null;
const retail = strategy === "retail" ? source.bars : undefined;
if (strategy === "retail" && (source.symbol !== "XRT" || !retail || retail.length !== dates.length ||
  retail.some((bar, i) => bar.t.slice(0, 10) !== dates[i] ||
    ![bar.o, bar.h, bar.l, bar.c, bar.v].every(x => Number.isFinite(x) && x > 0)))) {
  throw Error("XRT source failed frozen full-calendar coverage");
}
const retailSignals = retail?.length ? weeks.map(week => {
  const prior = week.start - 1, earlier = prior - 21;
  const retailRatio = retail[prior].c / retail[earlier].c;
  const marketRatio = prices.SPY[prior].c / prices.SPY[earlier].c;
  const selected = retailRatio > marketRatio ? "SPY" : "IEF";
  return { date: week.date, latestDate: dates[prior], previousDate: dates[earlier],
    retailRatio, marketRatio, fallback: false, selected, weights: weightsFor(selected) };
}) : undefined;
const creditSignals = equityCredit ? weeks.map(week => {
  const prior = week.start - 1, earlier = prior - 5;
  const marketRatio = prices.SPY[prior].c / prices.SPY[earlier].c;
  const selected = marketRatio > 1 ? "HYG" : "LQD";
  return { date: week.date, latestDate: dates[prior], previousDate: dates[earlier],
    marketRatio, fallback: false, selected, weights: weightsFor(selected) };
}) : undefined;
const finraData = finra ? finraSignals(JSON.parse(raw[1].toString()) as FinraSource, dates, weeks, weightsFor) : undefined;
const sentiment = aaii ? aaiiSignals(JSON.parse(raw[1].toString()) as AaiiSource, weeks, weightsFor) : undefined;
const optionsData = putCall ? putCallSignals(JSON.parse(raw[1].toString()) as PutCallSource, dates, weeks, weightsFor) : undefined;
const rows=retail||equityCredit||finra||aaii||putCall?[]:claims?source.series!.ICSA:source.observations!;
if(rows.some((row,i)=>(i>0&&rows[i-1].date>=row.date)||row.realtime_start<row.date||
  (row.value!=="."&&(!Number.isFinite(Number(row.value))||Number(row.value)<0)))) throw Error("Invalid first-release spread row");
const finite=rows.filter(row=>row.value!==".");
const daysBetween=(a:string,b:string)=>(Date.parse(a)-Date.parse(b))/86400000;
const signals=optionsData?.signals??sentiment?.signals??finraData?.signals??creditSignals??retailSignals??claims?.signals??weeks.map(week=>{
  const available=finite.filter(row=>row.realtime_start<week.date);
  const latest=available.at(-1), previous=available.at(-21);
  const gap=latest&&previous?daysBetween(latest.date,previous.date):NaN;
  const valid=latest&&previous&&daysBetween(week.date,latest.date)<=10&&20<=gap&&gap<=45;
  const selected=valid&&Number(latest.value)>=Number(previous.value)?"IEF":"SPY";
  return {date:week.date,latest:latest??null,previous:previous??null,fallback:!valid,selected,weights:weightsFor(selected)};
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
  const years = finra ? [[2020, 2021], [2022, 2023], [2024, 2025], [2026, 2026]] : [[2009, 2012], [2013, 2016], [2017, 2020], [2021, 2025], [2026, 2026]];
  const blocks = years.flatMap(([a, b]) => {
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
const treasuryStatic=putCall?replay(constant(weightsFor("IEF"),cut),0,cut,10):undefined;
const investmentGradeStatic=equityCredit?replay(constant(weightsFor("LQD"),cut),0,cut,10):undefined;
const timing=historical.slice(1).map((_,i)=>replay([...historical.slice(i+1),...historical.slice(0,i+1)],0,cut,10));
const permutations=[[1,0]];
const labels=permutations.map(p=>replay(historical.map(weight=>[...p.map(i=>weight[i]),weight[2]]),0,cut,10));
function summarize(controls:ReturnType<typeof replay>[]) {
  const pct=(key:"sharpe"|"profitFactor")=>controls.map(c=>c[key]??-Infinity).sort((a,b)=>a-b)[Math.ceil(controls.length*.975)-1];
  return {count:controls.length,sharpe:pct("sharpe"),profitFactor:pct("profitFactor")};
}
const timingNull=summarize(timing),labelNull=summarize(labels);
const gates={...(putCall?{rawExecution:false, publication:false, prospective:false}:{}),...((claims||retail||equityCredit||finra||aaii||putCall)?{coverage:signals.every(signal=>!signal.fallback)}:{}),sample:base.blocks.every(b=>b.cycles>=30&&b.changes>=30),winRate:base.winRate>=.48,
  profitFactor:(base.profitFactor??0)>=1.2,expectancy:base.expectancy>0&&base.totalReturnPct>0,
  drawdown:base.drawdownPct<=12,consistency:base.positiveFolds>=(finra||putCall?2:3),
  benchmark:base.sharpe!>Math.max(spy.sharpe!,monthlyStatic.sharpe!,weeklyStatic.sharpe!,equalRisk.sharpe!,investmentGradeStatic?.sharpe??-Infinity,treasuryStatic?.sharpe??-Infinity),
  matchedNull:base.sharpe!>Math.max(timingNull.sharpe,labelNull.sharpe)&&
    (base.profitFactor??0)>Math.max(timingNull.profitFactor,labelNull.profitFactor),
  stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,
  holdout:holdout.totalReturnPct>0&&holdoutStress.totalReturnPct>0&&holdout.expectancy>0&&
    (holdout.profitFactor??0)>=1.15&&(holdoutStress.profitFactor??0)>=1.15&&holdout.changes>=12};
const coveredStart=signals.findIndex(signal=>!signal.fallback);
if(coveredStart<0||coveredStart>=cut)throw Error("No historical original signal coverage");
const covered={from:weeks[coveredStart].date,base:replay(active.slice(coveredStart,cut),coveredStart,cut,10),
  stress:replay(active.slice(coveredStart,cut),coveredStart,cut,20),spy:spyBuyHold(coveredStart,cut,10),
  static:replay(constant(staticWeights,cut-coveredStart),coveredStart,cut,10)};
const evidence={covered,sourceSha256:raw.map(x=>createHash("sha256").update(x).digest("hex")),symbols,
  ...(optionsData ? { strategy: "putCallFlow", putCallAudit: optionsData.audit, treasuryStatic } : sentiment ? { strategy: "aaiiSentiment", aaiiAudit: sentiment.audit } : finraData ? { strategy: "finraShortFlow", finraAudit: finraData.audit } : equityCredit ? { strategy: "equityCreditLeadLag", signalSymbol: "SPY", sourceBars: dates.length, firstObservation: dates[0], investmentGradeStatic } : retail ? { strategy: "retailLeadLag", signalSymbol: "XRT", sourceBars: retail.length, firstObservation: dates[0] } : { originalRows:rows.length, finiteObservations:finite.length, firstObservation:rows[0].date }),
  fallbackWeeks:signals.filter(signal=>signal.fallback).length,
  selectedHistorical:Object.fromEntries(riskSymbols.map(symbol=>[symbol,signals.slice(0,cut).filter(s=>s.selected===symbol).length])),
  base,stress,holdout,holdoutStress,spy,monthlyStatic,weeklyStatic,equalRisk,timingNull,labelNull,gates,
  qualified:Object.values(gates).every(Boolean),signals,...(claims?{strategy:"claimsRiskPremium",claimsAudit:claims.audit}: {})};
writeFileSync(output,JSON.stringify(evidence));
console.log(JSON.stringify({...evidence,signals:undefined,...(claims?{claimsAudit:{...claims.audit,normalizedRows:undefined}}:{})}));
