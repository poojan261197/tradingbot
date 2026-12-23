import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import { CANONICAL_SIP_SOURCE, expectedSessionBars, type RegularSession } from "../../server/research/intraday-session-repair";

const [calendarFile, priceFile, output] = process.argv.slice(2);
if (!output) throw new Error("Supply SIP calendar, adjusted ETF snapshot, and output path");
const calendarRaw = readFileSync(calendarFile), priceRaw = readFileSync(priceFile);
const sessions: RegularSession[] = JSON.parse(calendarRaw.toString()).sessions;
const dates = sessions.map(s => s.date);
const cut = dates.findIndex(d => d >= "2026-01-01");
const initial = 100_000, entryBar = 72, exitBar = 77;
const allocation = .3;

type Bar = { timestamp: string; open: number; high: number; low: number; close: number; volume: number;
  available_at: string; quality_flags_json: string };
const db = new Database("data/trading-agent.db", { readonly: true, fileMustExist: true });
const rows = db.prepare(`select timestamp,open,high,low,close,volume,available_at,quality_flags_json
  from research_market_bars where user_id=1 and symbol='QQQ' and timeframe='5Min' and source=? order by timestamp`).all(CANONICAL_SIP_SOURCE) as Bar[];
db.close();
const byTimestamp = new Map(rows.map(b => [b.timestamp, b]));
if (byTimestamp.size !== rows.length) throw new Error("Duplicate QQQ bars");
const hash = createHash("sha256");
const daily = sessions.map(session => {
  const matched = expectedSessionBars(session).map(t => byTimestamp.get(t));
  if (matched.some(b => !b)) return null;
  const bars = matched as Bar[];
  for (const b of bars) {
    const flags = JSON.parse(b.quality_flags_json);
    if (flags.feed !== "sip" || flags.adjustment !== "raw" || flags.calendar !== "XNYS" ||
        Date.parse(b.available_at) !== Date.parse(b.timestamp) + 300_000 ||
        ![b.open,b.high,b.low,b.close,b.volume].every(x => Number.isFinite(x) && x > 0) ||
        b.low > Math.min(b.open,b.close,b.high) || b.high < Math.max(b.open,b.close,b.low)) {
      throw new Error("Invalid SIP bar: " + b.timestamp);
    }
  }
  hash.update(JSON.stringify(bars.map(b => [b.timestamp,b.open,b.high,b.low,b.close,b.volume,b.available_at])));
  return bars;
});
const missing = dates.filter((_, i) => !daily[i]);
if (missing.join(",") !== "2020-03-09,2020-03-12,2020-03-16,2020-03-18") {
  throw new Error("Unexpected incomplete SIP calendar: " + missing.join(","));
}
const eligible = dates.flatMap((_, i) => daily[i]?.length === 78 && i > 0 && daily[i-1] ? [i] : []);
const selected = eligible.filter(i => {
  const morning = daily[i]![5], prior = daily[i-1]!.at(-1)!;
  if (Date.parse(morning.available_at) > Date.parse(daily[i]![entryBar].timestamp) ||
      Date.parse(prior.available_at) >= Date.parse(morning.available_at)) throw new Error("Look-ahead");
  return morning.close > prior.close;
});

function replay(chosen: number[], start: number, end: number, bps: number, detailed = false) {
  const orders = new Set(chosen);
  if (orders.size !== chosen.length || chosen.some(i => i < start || i >= end)) throw new Error("Invalid selection");
  const fee = bps / 10_000, nav: number[] = [], pnls: number[] = [];
  const ledger: { date: string; priorClose: number; morningClose: number; entry: number; exit: number; pnl: number }[] = [];
  let equity = initial, peak = initial, drawdown = 0;
  function mark(value: number) {
    peak = Math.max(peak, value);
    drawdown = Math.max(drawdown, 1 - value / peak);
  }
  for (let i = start; i < end; i++) {
    if (orders.has(i)) {
      const bars = daily[i]!, entry = bars[entryBar].open, exit = bars[exitBar].open;
      const budget = equity * allocation, cash = equity - budget;
      const quantity = (budget - 1) / (entry * (1 + fee));
      if (quantity <= 0) throw new Error("Insufficient cash");
      if (detailed) {
        mark(cash + quantity * entry);
        for (let j = entryBar; j < exitBar; j++) {
          mark(cash + quantity * bars[j].high);
          mark(cash + quantity * bars[j].low);
        }
      }
      const pnl = quantity * exit * (1 - fee) - 1 - budget;
      equity += pnl;
      pnls.push(pnl);
      if (detailed) ledger.push({date: dates[i], priorClose: daily[i-1]!.at(-1)!.close,
        morningClose: bars[5].close, entry, exit, pnl});
    }
    mark(equity);
    nav.push(equity);
  }
  const gains = pnls.filter(p => p > 0).reduce((a,b) => a+b, 0);
  const losses = -pnls.filter(p => p < 0).reduce((a,b) => a+b, 0);
  const blocks = [[2020,2021],[2022,2023],[2024,2025],[2026,2026]].flatMap(([a,b]) => {
    const indices = dates.slice(start,end).flatMap((d,i) => +d.slice(0,4) >= a && +d.slice(0,4) <= b ? [i] : []);
    if (!indices.length) return [];
    const first = indices[0], last = indices.at(-1)!;
    return [{from: dates[start+first], to: dates[start+last],
      trades: chosen.filter(i => i >= start+first && i <= start+last).length,
      returnPct: 100*(nav[last]/(first ? nav[first-1] : initial)-1)}];
  });
  return {...dailyNavMetrics(nav,initial), intradayDrawdownPct: 100*drawdown, tradeCount: pnls.length,
    winRate: pnls.length ? pnls.filter(p => p > 0).length/pnls.length : 0,
    profitFactor: losses ? gains/losses : null, expectancy: pnls.length ? (gains-losses)/pnls.length : null,
    positiveBlocks: blocks.filter(b => b.returnPct > 0).length, blocks, ledger};
}

const adjusted = JSON.parse(priceRaw.toString()).prices;
const prices = ["SPY","AGG"].map(symbol => {
  const bars = (adjusted[symbol] as HistoricalBar[]).filter(b => b.t.slice(0,10) >= dates[0] && b.t.slice(0,10) <= dates.at(-1)!);
  if (bars.length !== dates.length || bars.some((b,i) => b.t.slice(0,10) !== dates[i] ||
      ![b.o,b.c].every(x => Number.isFinite(x) && x > 0))) throw new Error("Benchmark calendar mismatch: " + symbol);
  return bars;
});
function benchmark(start: number, end: number, weights: number[]) {
  let cash = initial;
  const holdings = [0,0], nav: number[] = [];
  for (let i = start; i < end; i++) {
    if (i === end-1) {
      for (let s = 0; s < 2; s++) if (holdings[s] > 0) {
        cash += holdings[s] * prices[s][i].o * .999 - 1;
        holdings[s] = 0;
      }
    } else if (i === start || (weights[1] > 0 && dates[i].slice(0,7) !== dates[i-1].slice(0,7))) {
      const equity = cash + holdings.reduce((sum,q,s) => sum + q*prices[s][i].o, 0);
      const deltas = weights.map((w,s) => ({s, dollars: equity*w-holdings[s]*prices[s][i].o})).sort((a,b) => a.dollars-b.dollars);
      for (const {s,dollars} of deltas) {
        if (Math.abs(dollars) < 1) continue;
        const amount = dollars > 0 ? Math.min(dollars, Math.max(0,(cash-1)/1.001)) : dollars;
        if (Math.abs(amount) < 1) continue;
        holdings[s] += amount/prices[s][i].o;
        cash -= amount + Math.abs(amount)*.001 + 1;
      }
    }
    nav.push(cash + holdings.reduce((sum,q,s) => sum + q*prices[s][i].c, 0));
  }
  return dailyNavMetrics(nav,initial);
}

function evaluate(start: number, end: number, seed: number) {
  const chosen = selected.filter(i => i >= start && i < end);
  const available = eligible.filter(i => i >= start && i < end);
  const base = replay(chosen,start,end,10,true), stress = replay(chosen,start,end,20,true);
  const pools = new Map<string,number[]>();
  for (const i of available) {
    const key = dates[i].slice(0,7), pool = pools.get(key) ?? [];
    pool.push(i);
    pools.set(key,pool);
  }
  const chosenSet = new Set(chosen);
  const groups = [...pools.values()].map(pool => ({pool,count:pool.filter(i => chosenSet.has(i)).length}));
  function random() {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/2**32;
  }
  const samples = Array.from({length:1000},() => {
    const sample: number[] = [];
    for (const {pool,count} of groups) {
      const copy = pool.slice();
      for (let j=0;j<count;j++) {
        const k = j+Math.floor(random()*(copy.length-j));
        [copy[j],copy[k]]=[copy[k],copy[j]];
        sample.push(copy[j]);
      }
    }
    return replay(sample,start,end,10);
  });
  function percentile(values: (number|null)[]) {
    const sorted = values.filter((v): v is number => v !== null).sort((a,b)=>a-b);
    return sorted.length === samples.length ? sorted[Math.ceil(sorted.length*.95)-1] : null;
  }
  return {base,stress,spy:benchmark(start,end,[1,0]),static:benchmark(start,end,[.3,.2]),
    matched:{n:samples.length,p95Sharpe:percentile(samples.map(m=>m.sharpe)),p95PF:percentile(samples.map(m=>m.profitFactor))},
    eligible:available.length};
}
const historical = evaluate(0,cut,20261223), diagnostic = evaluate(cut,dates.length,20261224);
const {base,stress,spy,static:staticBenchmark,matched} = historical;
const gates = {
  sample:base.blocks.every(b=>b.trades>=30),
  absolute:base.winRate>=.48&&(base.profitFactor??0)>=1.3&&(base.expectancy??0)>0&&base.totalReturnPct>0,
  drawdown:Math.max(base.drawdownPct,base.intradayDrawdownPct,stress.drawdownPct,stress.intradayDrawdownPct)<=12,
  consistency:base.positiveBlocks>=2,
  stress:stress.totalReturnPct>0&&(stress.profitFactor??0)>=1.15,
  benchmark:base.sharpe!==null&&spy.sharpe!==null&&staticBenchmark.sharpe!==null&&base.sharpe>spy.sharpe&&base.sharpe>staticBenchmark.sharpe,
  matched:base.sharpe!==null&&matched.p95Sharpe!==null&&matched.p95PF!==null&&base.sharpe>matched.p95Sharpe&&(base.profitFactor??0)>matched.p95PF,
  diagnostic:diagnostic.base.tradeCount>=12&&diagnostic.base.totalReturnPct>0&&diagnostic.stress.totalReturnPct>0&&
    (diagnostic.base.profitFactor??0)>=1.15&&(diagnostic.stress.profitFactor??0)>=1.15
};
const sha = (raw: Buffer)=>createHash("sha256").update(raw).digest("hex");
const result = {strategy:"qqq_intraday_momentum",source:CANONICAL_SIP_SOURCE,calendarSha256:sha(calendarRaw),
  pricesSha256:sha(priceRaw),sipSha256:hash.digest("hex"),complete:dates.length-missing.length,
  missing,earlyClose:daily.filter(d=>d&&d.length!==78).length,historical,diagnostic,gates,
  pilotPassed:Object.values(gates).every(Boolean)};
writeFileSync(output,JSON.stringify(result,null,2));
const compact = ({ledger,...rest}: ReturnType<typeof replay>)=>rest;
console.log(JSON.stringify({...result,historical:{...historical,base:compact(base),stress:compact(stress)},
  diagnostic:{...diagnostic,base:compact(diagnostic.base),stress:compact(diagnostic.stress)},evidenceSha256:sha(readFileSync(output))}));
