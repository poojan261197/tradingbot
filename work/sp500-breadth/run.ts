import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import { expectedSessionBars, CANONICAL_SIP_SOURCE, type RegularSession } from "../../server/research/intraday-session-repair";

const [universeFile, etfFile, bondFile, calendarFile, output] = process.argv.slice(2);
if (!output) throw new Error("Supply universe, ETF, bond, calendar and output paths");
const raw = [universeFile, etfFile, bondFile, calendarFile].map(f => readFileSync(f));
type Interval = { id: string; ticker: string; start: string; end: string; bars: [number, number, number][] };
const universe = JSON.parse(raw[0].toString()) as { dates: string[]; intervals: Interval[]; coverage: unknown };
const dates = universe.dates, start = dates.indexOf("2020-01-02"), cut = dates.indexOf("2026-01-02");
if (start < 50 || cut <= start || dates.at(-1) !== "2026-11-30") throw new Error("Unexpected evaluation calendar");
const sessions: RegularSession[] = JSON.parse(raw[3].toString()).sessions;
if (sessions.length !== dates.length - start || sessions.some((s, i) => s.date !== dates[start + i])) throw new Error("Calendar mismatch");
const source = JSON.parse(raw[1].toString()).bySymbol as Record<string, HistoricalBar[]>;
const agg = JSON.parse(raw[2].toString()).prices.AGG as HistoricalBar[];
function onCalendar(bars: HistoricalBar[]) {
  const map = new Map(bars.map(b => [b.t.slice(0, 10), b]));
  if (map.size !== bars.length) throw new Error("Duplicate ETF bars");
  return dates.map(d => {
    const b = map.get(d);
    if (!b || ![b.o, b.c, b.h, b.l, b.v].every(x => Number.isFinite(x) && x > 0)) throw new Error("Invalid ETF calendar " + d);
    return b;
  });
}
const qqq = onCalendar(source.QQQ), spy = onCalendar(source.SPY), bond = onCalendar(agg);
const members = Array.from({ length: dates.length }, () => new Set<string>());
const adN = dates.map(() => 0), ad = dates.map(() => 0), smaN = dates.map(() => 0), above = dates.map(() => 0);
for (const interval of universe.intervals) {
  const prices = dates.map(() => 0);
  for (const [i, o, c] of interval.bars) {
    if (i < 0 || i >= dates.length || prices[i] || ![o, c].every(x => Number.isFinite(x) && x > 0)) throw new Error("Invalid interval bar");
    prices[i] = c;
  }
  let rolling = 0, valid = 0;
  for (let i = 0; i < dates.length; i++) {
    rolling += prices[i]; if (prices[i]) valid++;
    if (i >= 50) { rolling -= prices[i - 50]; if (prices[i - 50]) valid--; }
    if (i < start || dates[i] < interval.start || (interval.end && dates[i] >= interval.end)) continue;
    if (members[i].has(interval.ticker)) throw new Error("Overlapping ticker intervals: " + interval.id);
    members[i].add(interval.ticker);
    if (prices[i] > 0 && prices[i - 1] > 0) {
      adN[i]++; ad[i] += Math.sign(prices[i] - prices[i - 1]);
    }
    if (valid === 50) { smaN[i]++; above[i] += Number(prices[i] > rolling / 50); }
  }
}
const breadth = dates.map((date, i) => {
  const n = members[i].size;
  if (i >= start && (n < 490 || n > 510)) throw new Error("Unexpected membership count " + date);
  return { date, members: n, adN: adN[i], smaN: smaN[i], ad: n && adN[i] / n >= .95 ? ad[i] / adN[i] : null,
    sma: n && smaN[i] / n >= .95 ? above[i] / smaN[i] : null };
});
const signal = (name: "ad5" | "sma50", execution: number) => {
  if (execution <= start) return null;
  if (name === "sma50") return breadth[execution - 1].sma === null ? null : breadth[execution - 1].sma! >= .5;
  if (execution - 5 < start) return null;
  const values = breadth.slice(execution - 5, execution).map(b => b.ad);
  return values.some(v => v === null) ? null : values.reduce<number>((a, v) => a + v!, 0) / 5 > 0;
};
const capital = 100_000;
type Trade = { entry: number; exit: number; net: number };
function replay(targets: (boolean | null)[], from: number, to: number, bps: number) {
  const fee = bps / 10_000;
  let cash = capital, qty = 0, entry = -1, cost = 0, held = 0;
  const nav: number[] = [], trades: Trade[] = [];
  for (let i = from; i < to; i++) {
    const active = targets[i - from] === true && i < to - 1, p = qqq[i].o;
    if (qty && !active) {
      const proceeds = qty * p * (1 - fee) - 1;
      cash += proceeds; trades.push({ entry, exit: i, net: proceeds - cost }); qty = 0;
    }
    if (!qty && active) {
      cost = cash * .3; qty = (cost - 1) / (p * (1 + fee)); cash -= cost; entry = i;
      if (cash < 0 || qty <= 0) throw new Error("Unfunded order");
    }
    held += Number(qty > 0);
    nav.push(cash + qty * qqq[i].c);
  }
  const pnl = trades.map(t => t.net), gains = pnl.filter(n => n > 0), losses = pnl.filter(n => n < 0);
  const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);
  const blocks = [[2020, 2021], [2022, 2023], [2024, 2025], [2026, 2026]].flatMap(([a, b]) => {
    const indices = nav.flatMap((_, j) => {
      const year = +dates[from + j].slice(0, 4); return year >= a && year <= b ? [j] : [];
    });
    if (!indices.length) return [];
    const f = indices[0], l = indices.at(-1)!;
    return { from: dates[from + f], through: dates[from + l], trades: trades.filter(t => t.exit - from >= f && t.exit - from <= l).length,
      returnPct: (nav[l] / (f ? nav[f - 1] : capital) - 1) * 100 };
  });
  return { ...dailyNavMetrics(nav, capital), trades: trades.length, targetDays: targets.filter(v => v === true).length, heldDays: held,
    unavailable: targets.filter(v => v === null).length, winRate: pnl.length ? gains.length / pnl.length : 0,
    profitFactor: losses.length ? sum(gains) / -sum(losses) : null, expectancy: pnl.length ? sum(pnl) / pnl.length : 0,
    positiveBlocks: blocks.filter(b => b.returnPct > 0).length, blocks, ledger: trades };
}
const compact = ({ ledger, ...rest }: ReturnType<typeof replay>) => rest;
function buyHold(prices: HistoricalBar[], from: number, to: number, weight = 1) {
  const qty = (capital * weight - 1) / (prices[from].o * 1.001), cash = capital * (1 - weight);
  return dailyNavMetrics([...prices.slice(from, to - 1).map(b => cash + qty * b.c),
    cash + qty * prices[to - 1].o * .999 - 1], capital);
}
function staticBenchmark(from: number, to: number) {
  const prices = [spy, bond], weights = [.3, .2], nav: number[] = [], holdings = [0, 0];
  let cash = capital;
  for (let i = from; i < to; i++) {
    if (i === to - 1) {
      for (let j = 0; j < 2; j++) if (holdings[j]) cash += holdings[j] * prices[j][i].o * .999 - 1;
      nav.push(cash); break;
    }
    if (i === from || dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7)) {
      const equity = cash + holdings.reduce((s, q, j) => s + q * prices[j][i].o, 0);
      const target = weights.map((w, j) => equity * w / prices[j][i].o);
      for (const side of [-1, 1]) for (let j = 0; j < 2; j++) {
        const delta = target[j] - holdings[j], notional = Math.abs(delta * prices[j][i].o);
        if (Math.sign(delta) !== side || notional < 1e-7) continue;
        cash -= delta * prices[j][i].o + notional * .001 + 1; holdings[j] = target[j];
      }
    }
    nav.push(cash + holdings.reduce((s, q, j) => s + q * prices[j][i].c, 0));
  }
  return dailyNavMetrics(nav, capital);
}
const benchmark = { qqq: buyHold(qqq, start, cut), spy: buyHold(spy, start, cut),
  exposure: buyHold(qqq, start, cut, .3), static: staticBenchmark(start, cut) };
let seed = 20261222;
const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const years = [...new Set(dates.slice(start, cut).map(d => d.slice(0, 4)))].map(y =>
  dates.slice(start, cut).flatMap((d, j) => d.startsWith(y) ? [j] : []));
const results = (["ad5", "sma50"] as const).map(name => {
  const targets = dates.map((_, i) => signal(name, i));
  const hist = targets.slice(start, cut), fresh = targets.slice(cut);
  const base = replay(hist, start, cut, 10), stress = replay(hist, start, cut, 20);
  const holdout = replay(fresh, cut, dates.length, 10), holdoutStress = replay(fresh, cut, dates.length, 20);
  const controls = Array.from({ length: 1000 }, () => {
    const shifted = years.flatMap(y => {
      const values = y.map(i => hist[i]), offset = 1 + Math.floor(rand() * (values.length - 1));
      return [...values.slice(offset), ...values.slice(0, offset)];
    });
    return compact(replay(shifted, start, cut, 10));
  });
  const percentile = (key: "sharpe" | "profitFactor") => controls.map(c => c[key] ?? -Infinity).sort((a, b) => a - b)[974];
  const nullControl = { trials: controls.length, sharpe: percentile("sharpe"), profitFactor: percentile("profitFactor"),
    upperTailSharpe: (1 + controls.filter(c => c.sharpe! >= base.sharpe!).length) / 1001,
    minTrades: Math.min(...controls.map(c => c.trades)), maxTrades: Math.max(...controls.map(c => c.trades)) };
  const warmup = name === "ad5" ? 5 : 1;
  const coverage = hist.slice(warmup).every(x => x !== null) && fresh.every(x => x !== null);
  const post = dates.findIndex(d => d >= (name === "ad5" ? "2022-01-01" : "2025-01-01"));
  const postPublication = replay(targets.slice(post, cut), post, cut, 10);
  const gates = { coverage, sample: base.blocks.every(b => b.trades >= 30), winRate: base.winRate >= .48,
    profitFactor: (base.profitFactor ?? 0) >= 1.2, expectancy: base.expectancy > 0 && base.totalReturnPct > 0,
    drawdown: base.drawdownPct <= 12, consistency: base.positiveBlocks >= 2,
    benchmark: base.sharpe! > Math.max(...Object.values(benchmark).map(b => b.sharpe!)),
    matchedNull: base.sharpe! > nullControl.sharpe && (base.profitFactor ?? 0) > nullControl.profitFactor,
    stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
    holdout: holdout.trades >= 12 && holdout.totalReturnPct > 0 && holdoutStress.totalReturnPct > 0 &&
      (holdout.profitFactor ?? 0) >= 1.15 && (holdoutStress.profitFactor ?? 0) >= 1.15 };
  return { name, base, stress, holdout, holdoutStress, postPublication, nullControl, gates, qualified: Object.values(gates).every(Boolean) };
});
// Compare intraday open/close ratios on intended order days using canonical raw QQQ SIP.
const db = new Database("data/trading-agent.db", { readonly: true, fileMustExist: true });
const rows = db.prepare(`select timestamp,open,close,volume from research_market_bars
  where user_id=1 and symbol='QQQ' and timeframe='5Min' and source=? order by timestamp`).all(CANONICAL_SIP_SOURCE) as { timestamp: string; open: number; close: number; volume: number }[];
db.close();
const byTimestamp = new Map(rows.map(row => [row.timestamp, row]));
const rawMarks = sessions.map(s => {
  const bars = expectedSessionBars(s).map(t => byTimestamp.get(t));
  if (bars.some(b => !b || ![b.open, b.close, b.volume].every(x => Number.isFinite(x) && x > 0))) return null;
  return { o: bars[0]!.open, c: bars.at(-1)!.close };
});
const diagnostic = results.map(r => {
  const orderDays = [...new Set([...r.base.ledger, ...r.holdout.ledger].flatMap(t => [t.entry, t.exit]))];
  const differences = orderDays.flatMap(i => {
    const p = rawMarks[i - start]; return p ? [Math.abs((p.o / p.c) / (qqq[i].o / qqq[i].c) - 1) * 10000] : [];
  });
  return { name: r.name, orderDays: orderDays.length, complete: differences.length,
    missing: orderDays.filter(i => !rawMarks[i - start]).map(i => dates[i]),
    meanAbsoluteOpenCloseRatioBps: differences.reduce((s, x) => s + x, 0) / differences.length };
});
const evidence = { inputSha256: raw.map(r => createHash("sha256").update(r).digest("hex")), universeCoverage: universe.coverage,
  breadth: breadth.slice(start), benchmark, results, diagnostic };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ ...evidence, breadth: undefined, universeCoverage: undefined,
  results: results.map(r => ({ ...r, base: compact(r.base), stress: compact(r.stress), holdout: compact(r.holdout),
    holdoutStress: compact(r.holdoutStress), postPublication: compact(r.postPublication) })) }, null, 2));
