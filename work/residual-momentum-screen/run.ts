import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

const [sectorFile, bondFile, oldCalendar, newCalendar, output] = process.argv.slice(2);
if (!output) throw new Error("Supply sector and bond snapshots, both calendars, and evidence path");
const raw = [sectorFile, bondFile, oldCalendar, newCalendar].map(f => readFileSync(f));
const sectors = ["XLF", "XLK", "XLE", "XLI", "XLV", "XLY", "XLP", "XLU"];
const symbols = ["SPY", "AGG", ...sectors];
const prices = JSON.parse(raw[0].toString()).bySymbol as Record<string, HistoricalBar[]>;
const bond = JSON.parse(raw[1].toString()).prices.AGG as HistoricalBar[];
const oldDates: string[] = JSON.parse(raw[2].toString()).sessions;
const recent: { date: string }[] = JSON.parse(raw[3].toString()).sessions;
const dates = [...oldDates, ...recent.filter(s => s.date > oldDates.at(-1)!).map(s => s.date)];
function assertBars(symbol: string, bars: HistoricalBar[], expected: string[]) {
  if (bars.length !== expected.length || bars.some((b, i) => b.t.slice(0, 10) !== expected[i] ||
    ![b.o, b.c, b.h, b.l, b.v].every(x => Number.isFinite(x) && x > 0))) throw new Error("Calendar or price mismatch: " + symbol);
}
for (const s of ["SPY", ...sectors]) assertBars(s, prices[s], dates);
assertBars("AGG", bond, dates.filter(d => d >= "2007-05-01"));
const offset = dates.indexOf("2007-05-01");
const starts = dates.flatMap((date, i) => i === 0 || date.slice(0, 7) !== dates[i - 1].slice(0, 7) ? [i] : []);
const months = starts.flatMap((start, i) => dates[start] >= "2009-01-01" ? [{ month: dates[start].slice(0, 7), start,
  end: starts[i + 1] ?? dates.length, index: i }] : []);
const cut = months.findIndex(m => m.month === "2026-01");
if (cut !== 204 || months.length - cut !== 11) throw new Error("Unexpected evaluation calendar");
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
function monthlyReturns(symbol: string, index: number) {
  if (index < 38) throw new Error("Insufficient monthly warmup");
  return Array.from({ length: 36 }, (_, j) => {
    const m = index - 36 + j;
    return prices[symbol][starts[m + 1] - 1].c / prices[symbol][starts[m] - 1].c - 1;
  });
}
function score(symbol: string, index: number) {
  const market = monthlyReturns("SPY", index), asset = monthlyReturns(symbol, index);
  const m = mean(market), a = mean(asset), variance = market.reduce((s, x) => s + (x - m) ** 2, 0);
  if (variance <= 0) throw new Error("Zero market variance");
  const beta = market.reduce((s, x, i) => s + (x - m) * (asset[i] - a), 0) / variance;
  const intercept = a - beta * m;
  const residuals = asset.map((x, i) => x - intercept - beta * market[i]).slice(-12, -1);
  const avg = mean(residuals);
  const sd = Math.sqrt(mean(residuals.map(x => (x - avg) ** 2)));
  if (sd <= 0) throw new Error("Zero formation residual variance");
  return { residual: avg * residuals.length / sd, raw: asset.slice(-12, -1).reduce((p, x) => p * (1 + x), 1) - 1 };
}
const signals = months.map(m => ({ month: m.month, scores: sectors.map(s => ({ symbol: s, ...score(s, m.index) })) }));
const targets = (key: "residual" | "raw") => signals.map(s => {
  const top = [...s.scores].sort((a, b) => b[key] - a[key] || a.symbol.localeCompare(b.symbol)).slice(0, 3);
  return [0, .2, ...sectors.map(s => top.some(t => t.symbol === s) ? .1 : 0)];
});
const active = targets("residual"), rawMomentum = targets("raw");
const staticWeights = [.3, .2, ...sectors.map(() => 0)], equalWeights = [0, .2, ...sectors.map(() => .3 / sectors.length)];
const open = (i: number) => symbols.map(s => s === "AGG" ? bond[i - offset].o : prices[s][i].o);
const close = (i: number) => symbols.map(s => s === "AGG" ? bond[i - offset].c : prices[s][i].c);
const initial = 100_000;
function replay(weights: number[][], from: number, to: number, bps: number) {
  let cash = initial, holdings = symbols.map(() => 0), orders = 0, previous = initial;
  const monthly: { month: string; returnPct: number; equity: number; changed: boolean }[] = [], nav: number[] = [];
  const fee = bps / 10_000;
  const value = (marks: number[]) => cash + holdings.reduce((sum, quantity, j) => sum + quantity * marks[j], 0);
  for (let i = from; i < to; i++) {
    const m = months[i], opening = open(m.start), equity = value(opening);
    const prior = weights[i - from - 1], current = weights[i - from], targetQty = current.map((weight, j) => equity * weight / opening[j]);
    for (const side of [-1, 1]) for (let j = 0; j < symbols.length; j++) {
      const delta = targetQty[j] - holdings[j];
      if (Math.sign(delta) !== side || Math.abs(delta * opening[j]) < 1e-7) continue;
      cash -= delta * opening[j] + Math.abs(delta * opening[j]) * fee + 1;
      holdings[j] = targetQty[j]; orders++;
    }
    if (cash < 0) throw new Error("Unfunded allocation");
    const final = i === to - 1;
    for (let d = m.start; d < m.end - (final ? 1 : 0); d++) nav.push(value(close(d)));
    if (final) {
      const exit = open(m.end - 1);
      holdings.forEach((qty, j) => { if (qty > 0) { cash += qty * exit[j] * (1 - fee) - 1; orders++; } });
      holdings = symbols.map(() => 0); nav.push(cash);
    }
    const equityEnd = nav.at(-1)!;
    monthly.push({ month: m.month, returnPct: (equityEnd / previous - 1) * 100, equity: equityEnd,
      changed: !!prior && current.some((w, j) => w !== prior[j]) });
    previous = equityEnd;
  }
  const sum = (rows: typeof monthly) => rows.reduce((n, m) => n + m.returnPct, 0);
  const gains = monthly.filter(m => m.returnPct > 0), losses = monthly.filter(m => m.returnPct < 0);
  const blocks = [[2009, 2012], [2013, 2016], [2017, 2020], [2021, 2025], [2026, 2026]].flatMap(([a, b]) => {
    const rows = monthly.filter(m => +m.month.slice(0, 4) >= a && +m.month.slice(0, 4) <= b);
    if (!rows.length) return [];
    const first = monthly.indexOf(rows[0]);
    return [{ from: rows[0].month, through: rows.at(-1)!.month, months: rows.length,
      changes: rows.filter(m => m.changed).length, returnPct: (rows.at(-1)!.equity / (first ? monthly[first - 1].equity : initial) - 1) * 100 }];
  });
  return { ...dailyNavMetrics(nav, initial), monthlyCount: monthly.length, orders, changes: monthly.filter(m => m.changed).length,
    winRate: gains.length / monthly.length, profitFactor: losses.length ? sum(gains) / -sum(losses) : null,
    expectancy: sum(monthly) / monthly.length, positiveFolds: blocks.filter(b => b.returnPct > 0).length, blocks };
}
function spyBuyHold(from: number, to: number, bps: number) {
  const start = months[from].start, end = months[to - 1].end - 1, fee = bps / 10_000;
  const qty = (initial - 1) / (prices.SPY[start].o * (1 + fee));
  return dailyNavMetrics([...prices.SPY.slice(start, end).map(b => b.c * qty), prices.SPY[end].o * qty * (1 - fee) - 1], initial);
}
const constant = (w: number[], n: number) => Array.from({ length: n }, () => w);
const base = replay(active.slice(0, cut), 0, cut, 10), stress = replay(active.slice(0, cut), 0, cut, 20);
const holdout = replay(active.slice(cut), cut, months.length, 10), holdoutStress = replay(active.slice(cut), cut, months.length, 20);
const spy = spyBuyHold(0, cut, 10), staticBenchmark = replay(constant(staticWeights, cut), 0, cut, 10),
  equalSector = replay(constant(equalWeights, cut), 0, cut, 10), rawBenchmark = replay(rawMomentum.slice(0, cut), 0, cut, 10);
const published = months.findIndex(m => m.month === "2012-01"), postPublication = replay(active.slice(published, cut), published, cut, 10);
const historical = active.slice(0, cut);
const timing = historical.slice(1).map((_, i) => replay([...historical.slice(i + 1), ...historical.slice(0, i + 1)], 0, cut, 10));
let seed = 20261222;
const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const seen = new Set([sectors.map((_, j) => j).join(",")]);
const permutations: number[][] = [];
while (permutations.length < 256) {
  const p = sectors.map((_, j) => j);
  for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  const key = p.join(",");
  if (!seen.has(key)) { seen.add(key); permutations.push(p); }
}
const symbolControl = permutations.map(p => replay(historical.map(w => [w[0], w[1], ...p.map(j => w[j + 2])]), 0, cut, 10));
function summarize(controls: ReturnType<typeof replay>[]) {
  const pct = (key: "sharpe" | "profitFactor") => controls.map(r => r[key] ?? -Infinity).sort((a, b) => a - b)[Math.ceil(controls.length * .95) - 1];
  return { count: controls.length, sharpe: pct("sharpe"), profitFactor: pct("profitFactor"),
    upperTailSharpe: (1 + controls.filter(r => r.sharpe! >= base.sharpe!).length) / (1 + controls.length) };
}
const timingNull = summarize(timing), labelNull = summarize(symbolControl);
const gates = { sample: base.blocks.every(b => b.months >= 30), winRate: base.winRate >= .48, profitFactor: (base.profitFactor ?? 0) >= 1.20,
  expectancy: base.expectancy > 0 && base.totalReturnPct > 0, drawdown: base.drawdownPct <= 12, consistency: base.positiveFolds >= 3,
  benchmark: base.sharpe! > Math.max(spy.sharpe!, staticBenchmark.sharpe!, equalSector.sharpe!, rawBenchmark.sharpe!),
  matchedNull: base.sharpe! > Math.max(timingNull.sharpe, labelNull.sharpe) && (base.profitFactor ?? 0) > Math.max(timingNull.profitFactor, labelNull.profitFactor),
  published: postPublication.totalReturnPct > 0, stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
  holdout: holdout.totalReturnPct > 0 && holdoutStress.totalReturnPct > 0 && holdout.expectancy > 0,
  independentChanges: base.blocks.every(b => b.changes >= 30) };
const result = { sourceSha256: raw.map(r => createHash("sha256").update(r).digest("hex")), dates: dates.length, symbols, base, stress, holdout, holdoutStress,
  spy, staticBenchmark, equalSector, rawBenchmark, postPublication, timingNull, labelNull, gates, qualified: Object.values(gates).every(Boolean), signals };
writeFileSync(output, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result, signals: undefined }, null, 2));
