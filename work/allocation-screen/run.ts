import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fetchYahooAdjustedDailyBars } from "../../server/data/yahoo-market-bars";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import type { HistoricalBar } from "../../server/backtest/types";

const symbols = ["SPY", "EFA", "IEF", "GLD", "VNQ"] as const;
const capital = 100_000;
const testStart = "2013-01";
const testEnd = "2025-12";
const names = ["sma10", "absolute12", "top2_absolute12"] as const;
type Name = typeof names[number];
type Weights = number[];

function allocate(name: Name, monthCloses: number[][]): Weights {
  const last = monthCloses.at(-1)!;
  if (name === "sma10") {
    return last.map((price, i) => price > monthCloses.slice(-10).reduce((sum, row) => sum + row[i], 0) / 10 ? 0.2 : 0);
  }
  const momentum = last.map((price, i) => price / monthCloses.at(-13)![i] - 1);
  if (name === "absolute12") return momentum.map((value) => value > 0 ? 0.2 : 0);
  const ranked = momentum.map((value, i) => ({ value, i })).filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value || a.i - b.i).slice(0, 2);
  return momentum.map((_, i) => ranked.some((row) => row.i === i) ? 0.5 : 0);
}

async function main() {
  const directory = process.argv[2];
  const calendarPath = process.argv[3];
  if (!directory || !calendarPath) throw new Error("Usage: tsx work/allocation-screen/run.ts <data-directory> <xnys-calendar-json>");
  const snapshotPath = resolve(directory, "allocation-prices.json");
  const sessions: string[] = JSON.parse(readFileSync(calendarPath, "utf8")).sessions;
  if (!existsSync(snapshotPath)) {
    const prices: Record<string, HistoricalBar[]> = {};
    for (const symbol of symbols) {
      prices[symbol] = await fetchYahooAdjustedDailyBars({ symbol, start: "2005-01-01", end: "2025-12-31" });
    }
    writeFileSync(snapshotPath, JSON.stringify({ fetchedAt: new Date().toISOString(), prices }));
  }
  const snapshot = readFileSync(snapshotPath);
  const { prices, fetchedAt } = JSON.parse(snapshot.toString()) as { prices: Record<string, HistoricalBar[]>; fetchedAt: string };
  for (const symbol of symbols) {
    const bars = prices[symbol];
    if (bars.length !== sessions.length) throw new Error(`${symbol} count mismatch: ${bars.length} vs ${sessions.length}`);
    for (let i = 0; i < bars.length; i++) {
      const { t, o, h, l, c, v } = bars[i];
      if (t.slice(0, 10) !== sessions[i] || ![o,h,l,c,v].every(x => Number.isFinite(x) && x > 0)
        || h < Math.max(o,c) * (1 - 1e-9) || l > Math.min(o,c) * (1 + 1e-9) || h < l) {
        throw new Error(`${symbol} invalid bar on ${sessions[i]}`);
      }
    }
  }
  const opens = sessions.map((_, i) => symbols.map(s => prices[s][i].o));
  const closes = sessions.map((_, i) => symbols.map(s => prices[s][i].c));
  const monthStarts = sessions.flatMap((date, i) => i === 0 || date.slice(0,7) !== sessions[i-1].slice(0,7) ? [i] : []);
  const testMonths = monthStarts.flatMap((start, i) => sessions[start].slice(0,7) >= testStart && sessions[start].slice(0,7) <= testEnd
    ? [{ start, end: monthStarts[i+1] ?? sessions.length - 1, final: i === monthStarts.length - 1, month: sessions[start].slice(0,7),
      history: monthStarts.slice(1, i+1).map(first => closes[first-1]) }] : []);
  if (testMonths.length !== 156 || testMonths[0].history.length < 13) throw new Error("Unexpected test calendar");
  const signals = Object.fromEntries(names.map(name => [name, testMonths.map(m => allocate(name, m.history))])) as Record<Name, Weights[]>;
  // Every month is a separate holding period. Liquidate at the next open (last close at end of test).
  // Each sleeve reserves entry commissions and proportional costs in its allocated cash.
  function replay(weights: Weights[], bps: number) {
    const fee = bps / 10_000;
    let equity = capital;
    const nav: number[] = [];
    const months: Array<{month:string;startEquity:number;endEquity:number;pnl:number;exposed:boolean}> = [];
    const trades: number[] = [];
    for (let i = 0; i < testMonths.length; i++) {
      const { start, end, final, month } = testMonths[i];
      const w = weights[i];
      const opening = equity;
      const cash = opening * (1 - w.reduce((a,b) => a+b,0));
      const shares = w.map((weight, j) => weight > 0 ? (opening * weight - 1) / (opens[start][j] * (1 + fee)) : 0);
      if (shares.some(x => x < 0)) throw new Error("Insufficient allocation");
      for (let day = start; day < end; day++) nav.push(cash + shares.reduce((sum, amount, j) => sum + amount * closes[day][j], 0));
      const exit = final ? closes[end] : opens[end];
      equity = cash;
      for (let j = 0; j < shares.length; j++) {
        if (!shares[j]) continue;
        const sale = shares[j] * exit[j] * (1-fee) - 1;
        equity += sale;
        trades.push(sale - opening * w[j]);
      }
      if (final) nav.push(equity);
      months.push({ month, startEquity: opening, endEquity: equity, pnl: equity-opening, exposed: w.some(x => x > 0) });
    }
    const gains = trades.filter(x => x > 0).reduce((a,b) => a+b,0);
    const losses = -trades.filter(x => x < 0).reduce((a,b) => a+b,0);
    const folds = [[2013,2015],[2016,2018],[2019,2021],[2022,2023],[2024,2025]].map(([from,to]) => {
      const rows = months.filter(m => +m.month.slice(0,4) >= from && +m.month.slice(0,4) <= to);
      return { from, to, returnPct: (rows.at(-1)!.endEquity / rows[0].startEquity - 1) * 100, investedMonths: rows.filter(m => m.exposed).length };
    });
    return { ...dailyNavMetrics(nav, capital), tradeCount: trades.length, winRate: trades.filter(x => x > 0).length / trades.length,
      profitFactor: losses ? gains/losses : null, expectancy: trades.reduce((a,b) => a+b,0)/trades.length,
      positiveFolds: folds.filter(f => f.returnPct > 0).length, folds, investedMonths: months.filter(m => m.exposed).length, nav, months };
  }
  const equal = replay(testMonths.map(() => symbols.map(() => 0.2)), 10);
  const spy = replay(testMonths.map(() => [1,0,0,0,0]), 10);
  const start = testMonths[0].start;
  const spyShares = (capital - 1) / (opens[start][0] * 1.001);
  const spyHold = dailyNavMetrics(closes.slice(start).map((row,i,all) => i === all.length-1 ? spyShares*row[0]*0.999-1 : spyShares*row[0]), capital);
  const results = names.map(name => {
    const base = replay(signals[name], 10);
    const stress = replay(signals[name], 20);
    // Circular shifts preserve the original exposure/weight sequence and holding lengths.
    // Compare each strategy's risk-adjusted result with all nonzero shifts;
    // use 98.33% per hypothesis to account for three predeclared candidates.
    const controls = signals[name].slice(1).map((_,i) => replay(signals[name].slice(i+1).concat(signals[name].slice(0,i+1)),10).sharpe ?? -Infinity).sort((a,b) => a-b);
    const p95 = controls[Math.ceil(controls.length*.95)-1];
    const pAdjusted = controls[Math.ceil(controls.length*(1-.05/names.length))-1];
    const pValue = (1+controls.filter(value => value >= (base.sharpe ?? -Infinity)).length)/(controls.length+1);
    const gates = {
      sample: base.tradeCount >= 30 && base.folds.every(f => f.investedMonths >= 12),
      profitFactor: (base.profitFactor ?? 0) >= 1.15, winRate: base.winRate >= .48, expectancy: base.expectancy > .01,
      drawdown: base.drawdownPct <= 12, consistency: base.positiveFolds >= 3,
      stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
      nullControl: (base.sharpe ?? -Infinity) > pAdjusted && pValue <= .05/names.length,
      benchmark: (base.sharpe ?? -Infinity) > Math.max(equal.sharpe ?? -Infinity,spyHold.sharpe ?? -Infinity),
    };
    return { name, base, stress, control: { count: controls.length, p95, pAdjusted, pValue }, gates,
      qualified: Object.values(gates).every(Boolean), signals: signals[name] };
  });
  const result = { protocol: "monthly-allocation-v1", symbols, fetchedAt, snapshotSha256: createHash("sha256").update(snapshot).digest("hex"),
    calendarSha256: createHash("sha256").update(sessions.join("\n")).digest("hex"), sessions: sessions.length,
    testFrom: sessions[start], testThrough: sessions.at(-1), dataSource: "Yahoo adjusted OHLCV", equal, spy, spyHold, results };
  writeFileSync(resolve(directory,"allocation-evidence.json"),JSON.stringify(result,null,2));
  const compact = ({nav,months,...rest}: typeof equal) => rest;
  console.log(JSON.stringify({ snapshotSha256: result.snapshotSha256, equal: compact(equal), spyHold, results: results.map(r => ({
    name:r.name, base:compact(r.base), stress:compact(r.stress), control:r.control, gates:r.gates, qualified:r.qualified,
  })) },null,2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
