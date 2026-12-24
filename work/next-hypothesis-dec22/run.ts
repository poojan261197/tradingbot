import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

const [sectorFile, bondFile, oldCalendar, newCalendar, output, family] = process.argv.slice(2);
if (!output) throw new Error("Supply sector and bond snapshots, both calendars, and evidence path");
const raw = [sectorFile, bondFile, oldCalendar, newCalendar].map(f => readFileSync(f));
const covariance = family === "minimum_variance";
const sectors = covariance ? ["QQQ", "IWM", "EFA", "EEM", "VNQ", "DBC", "GLD", "TLT"] : ["XLF", "XLK", "XLE", "XLI", "XLV", "XLY", "XLP", "XLU"];
const symbols = ["SPY", "AGG", ...sectors];
const prices = (covariance ? JSON.parse(raw[0].toString()).prices : JSON.parse(raw[0].toString()).bySymbol) as Record<string, HistoricalBar[]>;
const bond = JSON.parse(raw[1].toString()).prices.AGG as HistoricalBar[];
const oldDates: string[] = JSON.parse(raw[2].toString()).sessions;
const recent: { date: string }[] = JSON.parse(raw[3].toString()).sessions;
const dates = [...oldDates, ...recent.filter(s => s.date > oldDates.at(-1)!).map(s => s.date)];
const offset = dates.indexOf("2007-05-01");
const priceOffset = covariance ? offset : 0;
function assertBars(symbol: string, bars: HistoricalBar[], expected: string[]) {
  if (bars.length !== expected.length || bars.some((b, i) => b.t.slice(0, 10) !== expected[i] ||
    ![b.o, b.c, b.h, b.l, b.v].every(x => Number.isFinite(x) && x > 0))) throw new Error("Calendar or price mismatch: " + symbol);
}
for (const s of ["SPY", ...sectors]) assertBars(s, prices[s], dates.slice(priceOffset));
assertBars("AGG", bond, dates.slice(offset));
const monday = (date: string) => {
  const stamp = new Date(date + "T12:00:00Z");
  stamp.setUTCDate(stamp.getUTCDate() - ((stamp.getUTCDay() + 6) % 7));
  return stamp.toISOString().slice(0, 10);
};
const first = dates.indexOf("2009-01-02"), hold = dates.indexOf("2026-01-02");
if (first < 0 || hold < 0) throw new Error("Missing evaluation boundary");
const starts = dates.flatMap((d, i) => i >= first && (i === first || i === hold || monday(d) !== monday(dates[i - 1])) ? [i] : []);
const weeks = starts.map((start, i) => ({ date: dates[start], start, end: starts[i + 1] ?? dates.length }));
const cut = starts.indexOf(hold);
const opens = dates.map((_, i) => i >= offset ? symbols.map(s => s === "AGG" ? bond[i - offset].o : prices[s][i - priceOffset].o) : []);
const closes = dates.map((_, i) => i >= offset ? symbols.map(s => s === "AGG" ? bond[i - offset].c : prices[s][i - priceOffset].c) : []);
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const signals = weeks.map(w => {
  if (covariance) {
    const assetReturns = Object.fromEntries(sectors.map(s => [s, Array.from({ length: 63 }, (_, j) => {
      const i = w.start - 63 + j - priceOffset;
      return prices[s][i].c / prices[s][i - 1].c - 1;
    })]));
    const bondReturns = Array.from({ length: 63 }, (_, j) => {
      const i = w.start - 63 + j - offset;
      return bond[i].c / bond[i - 1].c - 1;
    });
    const combinations = sectors.flatMap((a, i) => sectors.slice(i + 1).flatMap((b, j) =>
      sectors.slice(i + j + 2).map(c => [a, b, c].sort())));
    const scores = combinations.map(triplet => {
      const returns = bondReturns.map((r, i) => .2 * r + .1 * triplet.reduce((sum, s) => sum + assetReturns[s][i], 0));
      const avg = mean(returns);
      return { triplet, variance: mean(returns.map(r => (r - avg) ** 2)) };
    }).sort((a, b) => a.variance - b.variance || a.triplet.join(",").localeCompare(b.triplet.join(",")));
    return { date: w.date, scores, weights: [0, .2, ...sectors.map(s => scores[0].triplet.includes(s) ? .1 : 0)] };
  }
  const scores = sectors.map(s => {
    const rets = Array.from({ length: 63 }, (_, j) => {
      const i = w.start - 63 + j;
      return prices[s][i - priceOffset].c / prices[s][i - priceOffset - 1].c - 1;
    });
    const avg = mean(rets);
    return { symbol: s, vol: Math.sqrt(mean(rets.map(r => (r - avg) ** 2))) };
  }).sort((a, b) => a.vol - b.vol || a.symbol.localeCompare(b.symbol));
  return { date: w.date, scores, weights: [0, .2, ...sectors.map(s => scores.slice(0, 3).some(t => t.symbol === s) ? .1 : 0)] };
});
const active = signals.map(s => s.weights), staticWeights = [.3, .2, ...sectors.map(() => 0)],
  equalWeights = [0, .2, ...sectors.map(() => .3 / sectors.length)];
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
  const blocks = [[2009, 2012], [2013, 2016], [2017, 2020], [2021, 2025], [2026, 2026]].flatMap(([a, b]) => {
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
  const qty = (initial - 1) / (prices.SPY[start - priceOffset].o * (1 + fee));
  return dailyNavMetrics([...prices.SPY.slice(start - priceOffset, end - priceOffset).map(b => qty * b.c), qty * prices.SPY[end - priceOffset].o * (1 - fee) - 1], initial);
}
const constant = (w: number[], n: number) => Array.from({ length: n }, () => w);
const base = replay(active.slice(0, cut), 0, cut, 10), stress = replay(active.slice(0, cut), 0, cut, 20);
const holdout = replay(active.slice(cut), cut, weeks.length, 10), holdoutStress = replay(active.slice(cut), cut, weeks.length, 20);
const spy = spyBuyHold(0, cut, 10), monthlyStatic = replay(constant(staticWeights, cut), 0, cut, 10, true),
  weeklyStatic = replay(constant(staticWeights, cut), 0, cut, 10), equalSector = replay(constant(equalWeights, cut), 0, cut, 10);
const published = weeks.findIndex(w => w.date >= "2012-01-01");
const postPublication = replay(active.slice(published, cut), published, cut, 10);
const historical = active.slice(0, cut);
const timing = historical.slice(1).map((_, i) => replay([...historical.slice(i + 1), ...historical.slice(0, i + 1)], 0, cut, 10));
let seed = 20261222;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const seen = new Set([sectors.map((_, i) => i).join(",")]), permutations: number[][] = [];
while (permutations.length < 256) {
  const p = sectors.map((_, i) => i);
  for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  if (!seen.has(p.join(","))) { seen.add(p.join(",")); permutations.push(p); }
}
const labels = permutations.map(p => replay(historical.map(w => [w[0], w[1], ...p.map(j => w[j + 2])]), 0, cut, 10));
function summarize(controls: ReturnType<typeof replay>[]) {
  const pct = (key: "sharpe" | "profitFactor") => controls.map(c => c[key] ?? -Infinity).sort((a, b) => a - b)[Math.ceil(controls.length * (covariance ? .975 : .95)) - 1];
  return { count: controls.length, sharpe: pct("sharpe"), profitFactor: pct("profitFactor"),
    upperTailSharpe: (1 + controls.filter(c => c.sharpe! >= base.sharpe!).length) / (1 + controls.length) };
}
const timingNull = summarize(timing), labelNull = summarize(labels);
const gates = { ...(covariance ? { rawExecution: false, prospective: false } : {}), sample: base.blocks.every(b => b.cycles >= 30 && b.changes >= 30), winRate: base.winRate >= .48,
  profitFactor: (base.profitFactor ?? 0) >= 1.2, expectancy: base.expectancy > 0 && base.totalReturnPct > 0,
  drawdown: base.drawdownPct <= 12, consistency: base.positiveFolds >= 3,
  benchmark: base.sharpe! > Math.max(spy.sharpe!, monthlyStatic.sharpe!, weeklyStatic.sharpe!, equalSector.sharpe!),
  matchedNull: base.sharpe! > Math.max(timingNull.sharpe, labelNull.sharpe) &&
    (base.profitFactor ?? 0) > Math.max(timingNull.profitFactor, labelNull.profitFactor),
  published: postPublication.totalReturnPct > 0, stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
  holdout: holdout.totalReturnPct > 0 && holdoutStress.totalReturnPct > 0 && holdout.expectancy > 0 &&
    (holdout.profitFactor ?? 0) >= 1.15 && (holdoutStress.profitFactor ?? 0) >= 1.15 && holdout.changes >= 12 };
const evidence = { ...(covariance ? { family: "minimum_variance" } : {}), sourceSha256: raw.map(x => createHash("sha256").update(x).digest("hex")), dates: dates.length, symbols,
  base, stress, holdout, holdoutStress, spy, monthlyStatic, weeklyStatic, equalSector, postPublication,
  timingNull, labelNull, gates, qualified: Object.values(gates).every(Boolean), signals };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ ...evidence, signals: undefined }, null, 2));
