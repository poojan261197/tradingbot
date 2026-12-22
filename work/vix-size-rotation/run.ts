import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

const [pricesFile, vixFile, oldCalendar, recentCalendar, output] = process.argv.slice(2);
if (!output) throw new Error("Supply ETF snapshot, VIX CSV, two calendars, and evidence output");

const symbols = ["SPY", "IWM", "AGG"];
const priceRaw = readFileSync(pricesFile);
const vixRaw = readFileSync(vixFile);
const oldDates: string[] = JSON.parse(readFileSync(oldCalendar, "utf8")).sessions;
const recent: { date: string }[] = JSON.parse(readFileSync(recentCalendar, "utf8")).sessions;
const dates = [...oldDates.filter(d => d >= "2007-05-01"), ...recent.filter(s => s.date > oldDates.at(-1)!).map(s => s.date)];
const prices = JSON.parse(priceRaw.toString()).prices as Record<string, HistoricalBar[]>;
for (const symbol of symbols) {
  const bars = prices[symbol];
  if (!bars || bars.length !== dates.length || bars.some((b, i) => b.t.slice(0, 10) !== dates[i] ||
      ![b.o, b.c, b.h, b.l, b.v].every(x => Number.isFinite(x) && x > 0))) {
    throw new Error("Invalid ETF calendar or prices: " + symbol);
  }
}

const vix = new Map<string, number>();
for (const row of vixRaw.toString().trim().split(/\r?\n/).slice(1)) {
  const [date, , , , close] = row.split(",");
  const [month, day, year] = date.split("/");
  const iso = year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0");
  if (vix.has(iso) || !Number.isFinite(Number(close)) || Number(close) <= 0) throw new Error("Invalid VIX row: " + date);
  vix.set(iso, Number(close));
}
const vixMonths = new Map<string, { date: string; close: number }>();
for (const [date, close] of [...vix].sort(([a], [b]) => a.localeCompare(b))) {
  vixMonths.set(date.slice(0, 7), { date, close });
}
const monthStarts = dates.flatMap((d, i) => i === 0 || dates[i - 1].slice(0, 7) !== d.slice(0, 7) ? [i] : []);
const months = monthStarts.flatMap((start, i) => {
  const month = dates[start].slice(0, 7);
  if (month < "2009-01") return [];
  const signalDate = dates[monthStarts[i - 1] - 1];
  const signal = vixMonths.get(signalDate.slice(0, 7));
  if (!signal || signal.date !== signalDate) throw new Error("Missing exact month-end VIX: " + signalDate);
  const preceding = [...vixMonths.values()].filter(v => v.date < signalDate).slice(-60);
  if (preceding.length !== 60) throw new Error("Missing VIX warmup history");
  const endMonth = new Date(signalDate + "T12:00:00Z");
  const expected = preceding.map((_, j) => new Date(Date.UTC(endMonth.getUTCFullYear(), endMonth.getUTCMonth() - 60 + j, 1)).toISOString().slice(0, 7));
  if (preceding.some((v, j) => v.date.slice(0, 7) !== expected[j])) throw new Error("Missing VIX month");
  const sorted = preceding.map(v => v.close).sort((a, b) => a - b);
  const threshold = sorted[Math.ceil(sorted.length * .8) - 1];
  return [{ month, start, end: monthStarts[i + 1] ?? dates.length, signalDate, threshold, vix: signal.close, high: signal.close > threshold }];
});
const cut = months.findIndex(m => m.month === "2026-01");
if (cut !== 204 || months.length - cut !== 11) throw new Error("Unexpected evaluation calendar");
const open = (i: number) => symbols.map(s => prices[s][i].o);
const close = (i: number) => symbols.map(s => prices[s][i].c);
const initial = 100_000;
const target = (high: boolean) => high ? [0, .3, .2] : [.3, 0, .2];
const staticWeights = [.3, 0, .2];

function replay(weights: number[][], from: number, to: number, bps: number) {
  let cash = initial, holdings = symbols.map(() => 0), orders = 0, previous = initial;
  const monthly: { month: string; returnPct: number; equity: number; rotated: boolean }[] = [];
  const nav: number[] = [];
  const fee = bps / 10_000;
  const value = (marks: number[]) => cash + holdings.reduce((sum, quantity, j) => sum + quantity * marks[j], 0);
  for (let i = from; i < to; i++) {
    const m = months[i], opening = open(m.start), equity = value(opening);
    const prior = weights[i - from - 1];
    const current = weights[i - from];
    const targetQty = current.map((weight, j) => equity * weight / opening[j]);
    for (const side of [-1, 1]) for (let j = 0; j < symbols.length; j++) {
      const delta = targetQty[j] - holdings[j];
      if (Math.sign(delta) !== side || Math.abs(delta * opening[j]) < 1e-7) continue;
      cash -= delta * opening[j] + Math.abs(delta * opening[j]) * fee + 1;
      holdings[j] = targetQty[j];
      orders++;
    }
    if (cash < 0) throw new Error("Unfunded allocation");
    const final = i === to - 1;
    for (let d = m.start; d < m.end - (final ? 1 : 0); d++) nav.push(value(close(d)));
    if (final) {
      const exit = open(m.end - 1);
      holdings.forEach((qty, j) => { if (qty > 0) { cash += qty * exit[j] * (1 - fee) - 1; orders++; } });
      holdings = symbols.map(() => 0);
      nav.push(cash);
    }
    const equityEnd = nav.at(-1)!;
    monthly.push({ month: m.month, returnPct: (equityEnd / previous - 1) * 100, equity: equityEnd,
      rotated: !!prior && prior[1] !== current[1] });
    previous = equityEnd;
  }
  const sum = (rows: typeof monthly) => rows.reduce((n, m) => n + m.returnPct, 0);
  const gains = monthly.filter(m => m.returnPct > 0), losses = monthly.filter(m => m.returnPct < 0);
  const blocks = [[2009, 2012], [2013, 2016], [2017, 2020], [2021, 2025], [2026, 2026]].flatMap(([a, b]) => {
    const rows = monthly.filter(m => +m.month.slice(0, 4) >= a && +m.month.slice(0, 4) <= b);
    if (!rows.length) return [];
    const first = monthly.indexOf(rows[0]);
    return [{ from: rows[0].month, through: rows.at(-1)!.month, months: rows.length,
      rotations: rows.filter(m => m.rotated).length, returnPct: (rows.at(-1)!.equity / (first ? monthly[first - 1].equity : initial) - 1) * 100 }];
  });
  return { ...dailyNavMetrics(nav, initial), monthlyCount: monthly.length, orders, rotations: monthly.filter(m => m.rotated).length,
    winRate: gains.length / monthly.length, profitFactor: losses.length ? sum(gains) / -sum(losses) : null,
    expectancy: sum(monthly) / monthly.length, positiveFolds: blocks.filter(b => b.returnPct > 0).length, blocks };
}
function spyBuyHold(from: number, to: number, bps: number) {
  const start = months[from].start, end = months[to - 1].end - 1, fee = bps / 10_000;
  const qty = (initial - 1) / (prices.SPY[start].o * (1 + fee));
  return dailyNavMetrics([...prices.SPY.slice(start, end).map(b => b.c * qty), prices.SPY[end].o * qty * (1 - fee) - 1], initial);
}
const flags = months.map(m => m.high);
const weights = flags.map(target);
const frequencies = flags.slice(0, cut).filter(Boolean).length / cut;
const mixed = [.3 * (1 - frequencies), .3 * frequencies, .2];
const constant = (weight: number[], n: number) => Array.from({ length: n }, () => weight);
const base = replay(weights.slice(0, cut), 0, cut, 10);
const stress = replay(weights.slice(0, cut), 0, cut, 20);
const holdout = replay(weights.slice(cut), cut, months.length, 10);
const holdoutStress = replay(weights.slice(cut), cut, months.length, 20);
const staticBenchmark = replay(constant(staticWeights, cut), 0, cut, 10);
const mixedBenchmark = replay(constant(mixed, cut), 0, cut, 10);
const spy = spyBuyHold(0, cut, 10);
const published = months.findIndex(m => m.month === "2023-01");
const postPublication = replay(weights.slice(published, cut), published, cut, 10);
const controls = weights.slice(0, cut);
const nullResults = controls.slice(1).map((_, i) => replay([...controls.slice(i + 1), ...controls.slice(0, i + 1)], 0, cut, 10));
const percentile = (key: "sharpe" | "profitFactor") => nullResults.map(r => r[key] ?? -Infinity).sort((a, b) => a - b)[Math.ceil(nullResults.length * .95) - 1];
const nullControl = { count: nullResults.length, sharpe: percentile("sharpe"), profitFactor: percentile("profitFactor") };
const gates = {
  sample: base.blocks.every(b => b.months >= 30), winRate: base.winRate >= .48, profitFactor: (base.profitFactor ?? 0) >= 1.2,
  expectancy: base.expectancy > 0 && base.totalReturnPct > 0, drawdown: base.drawdownPct <= 12, consistency: base.positiveFolds >= 3,
  benchmark: base.sharpe! > Math.max(spy.sharpe!, staticBenchmark.sharpe!, mixedBenchmark.sharpe!),
  matchedNull: base.sharpe! > nullControl.sharpe && (base.profitFactor ?? 0) > nullControl.profitFactor,
  published: postPublication.totalReturnPct > 0, stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
  holdout: holdout.totalReturnPct > 0 && holdoutStress.totalReturnPct > 0 && holdout.expectancy > 0,
  independentRotations: base.blocks.every(b => b.rotations >= 30),
};
const hash = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");
const evidence = { pricesSha256: hash(priceRaw), vixSha256: hash(vixRaw), symbols, frequencies, base, stress, holdout, holdoutStress,
  spy, staticBenchmark, mixedBenchmark, postPublication, nullControl, gates, qualified: Object.values(gates).every(Boolean), months };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ ...evidence, months: undefined }, null, 2));
