import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";
import { CANONICAL_SIP_SOURCE, expectedSessionBars, type RegularSession } from "../../server/research/intraday-session-repair";

const [calendarFile, priceFile, output] = process.argv.slice(2);
if (!output) throw new Error("Supply SIP calendar, adjusted ETF snapshot, and output path");
const calendarRaw = readFileSync(calendarFile), priceRaw = readFileSync(priceFile);
const eventRaw = readFileSync(new URL("./scheduled-events.json", import.meta.url));
const sessions: RegularSession[] = JSON.parse(calendarRaw.toString()).sessions;
const dates = sessions.map(s => s.date);
const cut = dates.findIndex(d => d >= "2026-01-01");
const eventDates = (Object.values(JSON.parse(eventRaw.toString())) as string[][]).flat().filter(d => d <= dates.at(-1)!);
const events = eventDates.map(date => dates.indexOf(date));
if (events.some(i => i < 0) || new Set(events).size !== events.length) throw new Error("Invalid scheduled meeting date");

type Bar = { timestamp: string; open: number; high: number; low: number; close: number; volume: number;
  available_at: string; quality_flags_json: string };
const db = new Database("data/trading-agent.db", { readonly: true, fileMustExist: true });
const rows = db.prepare(`select timestamp,open,high,low,close,volume,available_at,quality_flags_json
  from research_market_bars where user_id=1 and symbol='SPY' and timeframe='5Min' and source=? order by timestamp`).all(CANONICAL_SIP_SOURCE) as Bar[];
db.close();
const byTimestamp = new Map(rows.map(b => [b.timestamp, b]));
const hash = createHash("sha256");
const daily = sessions.map(session => {
  const matched = expectedSessionBars(session).map(t => byTimestamp.get(t));
  if (matched.some(b => !b)) return null;
  const bars = matched as Bar[];
  for (const b of bars) {
    const flags = JSON.parse(b.quality_flags_json);
    if (flags.feed !== "sip" || flags.adjustment !== "raw" || flags.calendar !== "XNYS" ||
        Date.parse(b.available_at) !== Date.parse(b.timestamp) + 5 * 60_000 ||
        ![b.open, b.high, b.low, b.close, b.volume].every(x => Number.isFinite(x) && x > 0) ||
        b.low > Math.min(b.open, b.close, b.high) || b.high < Math.max(b.open, b.close, b.low)) throw new Error("Invalid SIP bar: " + b.timestamp);
  }
  hash.update(JSON.stringify(bars.map(b => [b.timestamp, b.open, b.high, b.low, b.close, b.volume])));
  return bars;
});
const missing = dates.filter((_, i) => !daily[i]);
if (missing.join(",") !== "2020-03-09,2020-03-12,2020-03-16,2020-03-18") throw new Error("Unexpected incomplete SIP calendar: " + missing.join(","));
const adjusted = JSON.parse(priceRaw.toString()).prices.SPY as HistoricalBar[];
const marks = adjusted.filter(b => b.t.slice(0, 10) >= dates[0] && b.t.slice(0, 10) <= dates.at(-1)!);
if (marks.length !== dates.length || marks.some((b, i) => b.t.slice(0, 10) !== dates[i] || ![b.o, b.c].every(x => Number.isFinite(x) && x > 0))) {
  throw new Error("SPY benchmark calendar mismatch");
}

const names = ["overnight", "morning"] as const;
type Name = typeof names[number];
const initial = 100_000;
const exitBar = 53; // 13:55 Eastern, five minutes before the scheduled statement.
const entryBar = (name: Name) => name === "overnight" ? 53 : 1;
const entryDay = (name: Name, day: number) => name === "overnight" ? day - 1 : day;
const eligible = (name: Name, day: number, start: number) => entryDay(name, day) >= start &&
  daily[day]?.length === 78 && daily[entryDay(name, day)]?.length === 78;

function replay(name: Name, chosen: number[], start: number, end: number, bps: number, detail = false) {
  let cash = initial, peak = initial, intradayDD = 0;
  const fee = bps / 10_000, pnl: number[] = [], nav: number[] = [];
  const ledger: { date: string; entry: number; exit: number; pnl: number }[] = [];
  const mark = (v: number) => { peak = Math.max(peak, v); intradayDD = Math.max(intradayDD, 1 - v / peak); };
  const values = new Map<number, number>();
  for (const day of [...chosen].sort((a, b) => a - b)) {
    const first = entryDay(name, day), entry = daily[first]![entryBar(name)].open, exit = daily[day]![exitBar].open;
    if (first < start || day >= end || values.has(first)) throw new Error("Invalid or overlapping trade");
    const qty = (cash - 1) / (entry * (1 + fee)), original = cash;
    if (qty <= 0) throw new Error("Insufficient cash");
    mark(qty * entry);
    if (detail) {
      for (let i = first; i <= day; i++) {
        const from = i === first ? entryBar(name) : 0, to = i === day ? exitBar : daily[i]!.length;
        for (let b = from; b < to; b++) { mark(qty * daily[i]![b].high); mark(qty * daily[i]![b].low); }
      }
    }
    if (first !== day) values.set(first, qty * daily[first]!.at(-1)!.close);
    cash = qty * exit * (1 - fee) - 1;
    mark(cash);
    values.set(day, cash);
    pnl.push(cash - original);
    ledger.push({ date: dates[day], entry, exit, pnl: cash - original });
  }
  let prev = initial;
  for (let i = start; i < end; i++) { prev = values.get(i) ?? prev; nav.push(prev); }
  const wins = pnl.filter(x => x > 0), losses = pnl.filter(x => x < 0);
  const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
  const blocks = [[2020, 2021], [2022, 2023], [2024, 2025], [2026, 2026]].flatMap(([a, b]) => {
    const indices = dates.slice(start, end).flatMap((d, i) => +d.slice(0, 4) >= a && +d.slice(0, 4) <= b ? [i] : []);
    if (!indices.length) return [];
    const first = indices[0], last = indices.at(-1)!;
    return [{ from: dates[start + first], to: dates[start + last],
      trades: chosen.filter(i => i >= start + first && i <= start + last).length,
      returnPct: (nav[last] / (first ? nav[first - 1] : initial) - 1) * 100 }];
  });
  return { ...dailyNavMetrics(nav, initial), intradayDrawdownPct: 100 * intradayDD, tradeCount: pnl.length,
    winRate: pnl.length ? wins.length / pnl.length : 0, profitFactor: losses.length ? sum(wins) / -sum(losses) : null,
    expectancy: pnl.length ? sum(pnl) / pnl.length : 0, positiveBlocks: blocks.filter(b => b.returnPct > 0).length, blocks, ledger };
}
function benchmark(start: number, end: number) {
  const qty = (initial - 1) / (marks[start].o * 1.001);
  return dailyNavMetrics(marks.slice(start, end).map((b, i) => qty * b.c * (i === end - start - 1 ? .999 : 1) -
    (i === end - start - 1 ? 1 : 0)), initial);
}
const spy = benchmark(0, cut), spyHoldout = benchmark(cut, dates.length);
const excluded = new Set(events.flatMap(i => [i - 1, i, i + 1]));
for (const d of ["2020-03-03", "2020-03-16", "2020-03-19", "2020-03-23", "2020-03-31"]) {
  const i = dates.indexOf(d);
  if (i >= 0) for (const offset of [-1, 0, 1]) excluded.add(i + offset);
}
const weekday = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();
let seed = 20261222;
function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; }
const compact = ({ ledger, ...rest }: ReturnType<typeof replay>) => rest;
const results = names.map(name => {
  const historical = events.filter(i => i < cut && eligible(name, i, 0));
  const fresh = events.filter(i => i >= cut && eligible(name, i, cut));
  const base = replay(name, historical, 0, cut, 10, true);
  const stress = replay(name, historical, 0, cut, 20, true);
  const holdout = replay(name, fresh, cut, dates.length, 10, true);
  const holdoutStress = replay(name, fresh, cut, dates.length, 20, true);
  const pools = historical.map(i => dates.flatMap((d, j) => j < cut && d.slice(0, 7) === dates[i].slice(0, 7) &&
    weekday(d) === weekday(dates[i]) && eligible(name, j, 0) && !excluded.has(j) && !excluded.has(entryDay(name, j)) ? [j] : []));
  if (pools.some(pool => !pool.length)) throw new Error("No eligible matched controls for " + name);
  const samples = Array.from({ length: 1000 }, () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const selected = pools.map(pool => pool[Math.floor(random() * pool.length)]).sort((a, b) => a - b);
      if (selected.every((d, i) => i === 0 || entryDay(name, d) > selected[i - 1])) {
        return compact(replay(name, selected, 0, cut, 10));
      }
    }
    throw new Error("Unable to construct nonoverlapping control");
  });
  const percentile = (key: "sharpe" | "profitFactor") => samples.map(s => s[key] ?? -Infinity).sort((a, b) => a - b)[974];
  const control = { count: samples.length, minPool: Math.min(...pools.map(p => p.length)),
    sharpe: percentile("sharpe"), profitFactor: percentile("profitFactor"),
    upperTailSharpe: (1 + samples.filter(s => (s.sharpe ?? -Infinity) >= (base.sharpe ?? -Infinity)).length) / 1001 };
  const gates = { sample: base.blocks.every(b => b.trades >= 30), winRate: base.winRate >= .48,
    profitFactor: (base.profitFactor ?? 0) >= 1.2, expectancy: base.expectancy > 0 && base.totalReturnPct > 0,
    drawdown: base.drawdownPct <= 12 && base.intradayDrawdownPct <= 12, consistency: base.positiveBlocks >= 2,
    benchmark: base.sharpe! > spy.sharpe!, matchedNull: base.sharpe! > control.sharpe && (base.profitFactor ?? 0) > control.profitFactor,
    stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
    holdout: holdout.tradeCount >= 12 && holdout.totalReturnPct > 0 && holdoutStress.totalReturnPct > 0 &&
      (holdout.profitFactor ?? 0) >= 1.15 && (holdoutStress.profitFactor ?? 0) >= 1.15 };
  return { name, base, stress, holdout, holdoutStress, control, gates, qualified: Object.values(gates).every(Boolean),
    excludedEvents: events.filter(i => !(historical.includes(i) || fresh.includes(i))).map(i => dates[i]) };
});
const sha = (input: Buffer) => createHash("sha256").update(input).digest("hex");
const evidence = { calendarSha256: sha(calendarRaw), pricesSha256: sha(priceRaw), scheduledEventsSha256: sha(eventRaw),
  sipSha256: hash.digest("hex"), completeSessions: dates.length - missing.length, missing, eventDates, spy, spyHoldout, results };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ ...evidence, eventDates: undefined,
  results: results.map(r => ({ ...r, base: compact(r.base), stress: compact(r.stress), holdout: compact(r.holdout), holdoutStress: compact(r.holdoutStress) })) }, null, 2));
