import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

type Name = "momentum" | "reversal" | "low_beta" | "ml_ridge" | "high_proximity" | "low_idiosyncratic_volatility" | "low_short_flow" | "low_option_stock_volume" | "high_volume_shock" | "low_maximum_return" | "high_intraday_return" | "high_amihud";
type Bar = { open: number; close: number };
type Interval = { id: string; ticker: string; company: string; start: string; end: string; removal_reason: string; bars: [number, number, number][] };
type Security = Omit<Interval, "bars"> & { bars: Map<number, Bar> };
type Decision = { index: number; selected: string[]; pool: string[]; activeCount: number };
const [universeFile, benchmarkFile, output, family, terminalFile, extraTerminalFile] = process.argv.slice(2);
if (!output) throw new Error("Supply assembled universe, benchmark prices and output");
const raw = readFileSync(universeFile), benchmarkRaw = readFileSync(benchmarkFile);
const universe = JSON.parse(raw.toString()) as { coverage: { missing_jobs: string[]; membership_expected: number; membership_valid: number;
  intervals_cached: number; intervals_expected: number; snapshot_hash: string }; dates: string[]; intervals: Interval[] };
const dates = universe.dates, start = dates.indexOf(family === "ml_ridge" ? "2022-01-03" : "2020-01-02"), cut = dates.findIndex(d => d >= "2026-01-01");
if (start < (family === "high_proximity" ? 252 : 126) || cut < 0 || dates.at(-1) !== "2026-11-30") throw new Error("Unexpected date range");
const securities = new Map<string, Security>(universe.intervals.map(row => [row.id, { ...row, bars: new Map(row.bars.map(([i, o, c]) => [i, { open: o, close: c }])) }]));
const stockIds = [...securities.keys()];
const benchmarkPrices = JSON.parse(benchmarkRaw.toString()).prices as Record<string, HistoricalBar[]>;
for (const symbol of ["SPY", "AGG"]) {
  const byDate = new Map(benchmarkPrices[symbol].map(b => [b.t.slice(0, 10), b]));
  const bars = dates.map((d, i) => {
    const bar = byDate.get(d);
    if (!bar || ![bar.o, bar.c].every(x => Number.isFinite(x) && x > 0)) throw new Error("Missing ETF mark: " + symbol + " " + d);
    return [i, { open: bar.o, close: bar.c }] as const;
  });
  securities.set(symbol, { id: symbol, ticker: symbol, company: symbol, start: dates[0], end: "", removal_reason: "", bars: new Map(bars) });
}
const active = (s: Security, i: number) => s.start <= dates[i] && (!s.end || dates[i] < s.end);
const week = (day: string) => {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
};
const weeks = (from: number, to: number) => Array.from({ length: to - from - 1 }, (_, i) => i + from)
  .filter(i => i === from || week(dates[i]) !== week(dates[i - 1]));
const initial = 100_000, slots = 20, slotWeight = .3 / slots;
const mlRaw = family === "ml_ridge" && terminalFile ? readFileSync(terminalFile) : undefined;
type ModelDecision = Decision & { trainingLastExit: string; coefficients: number[] };
const ml = mlRaw ? JSON.parse(mlRaw.toString()) as { universeSha256: string; start: number; cut: number;
  decisions: ModelDecision[]; validLabels: number; missingLabels: number } : undefined;
if (family === "ml_ridge" && (!ml || ml.universeSha256 !== createHash("sha256").update(raw).digest("hex") || ml.start !== start || ml.cut !== cut)) {
  throw new Error("Missing or incompatible frozen learning decisions");
}

const externalRanks = family === "low_short_flow" || family === "low_option_stock_volume" || family === "high_volume_shock" || family === "high_amihud";
const shortFlowRaw = externalRanks && terminalFile ? readFileSync(terminalFile) : undefined;
type ShortFlowRow = { decisionDate: string; observedDate: string; members: number; scores: [string, number][] };
const shortFlow = shortFlowRaw ? JSON.parse(shortFlowRaw.toString()) as { universeSha256: string; rows: ShortFlowRow[] } : undefined;
const flowByDate = new Map(shortFlow?.rows.map(row => [row.decisionDate, row]));
if (externalRanks && (!shortFlow || shortFlow.universeSha256 !== createHash("sha256").update(raw).digest("hex") ||
  flowByDate.size !== shortFlow.rows.length)) throw Error("Missing or incompatible frozen external scores");

function beta(bars: Map<number, Bar>, prior: number) {
  const market = securities.get("SPY")!.bars;
  let x = 0, y = 0, xx = 0, xy = 0;
  for (let j = prior - 125; j <= prior; j++) {
    const marketReturn = market.get(j)!.close / market.get(j - 1)!.close - 1;
    const stockReturn = bars.get(j)!.close / bars.get(j - 1)!.close - 1;
    x += marketReturn; y += stockReturn; xx += marketReturn * marketReturn; xy += marketReturn * stockReturn;
  }
  const variance = xx - x * x / 126;
  if (variance <= 0) throw new Error("Invalid benchmark variance");
  return (xy - x * y / 126) / variance;
}

function residualVolatility(bars: Map<number, Bar>, prior: number) {
  const market = securities.get("SPY")!.bars;
  const coefficient = beta(bars, prior);
  const residuals: number[] = [];
  for (let j = prior - 125; j <= prior; j++) {
    const stockReturn = bars.get(j)!.close / bars.get(j - 1)!.close - 1;
    const marketReturn = market.get(j)!.close / market.get(j - 1)!.close - 1;
    residuals.push(stockReturn - coefficient * marketReturn);
  }
  const mean = residuals.reduce((sum, value) => sum + value, 0) / residuals.length;
  return Math.sqrt(residuals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (residuals.length - 1));
}

function decisions(name: Name, from: number, to: number): Decision[] {
  if (name === "ml_ridge") {
    const list = ml!.decisions.filter(d => d.index >= from && d.index < to - 1);
    const expected = weeks(from, to);
    if (list.length !== expected.length || list.some((d, i) => d.index !== expected[i] ||
        d.trainingLastExit >= dates[d.index] || d.selected.length !== slots || !d.selected.every(id => d.pool.includes(id) && securities.has(id)))) {
      throw new Error("Invalid learning schedule or label cutoff");
    }
    return list;
  }
  return weeks(from, to).map(index => {
    const prior = index - 1;
    const members = stockIds.filter(id => active(securities.get(id)!, prior));
    const external = name === "low_short_flow" || name === "low_option_stock_volume" || name === "high_volume_shock" || name === "high_amihud";
    const flow = external ? flowByDate.get(dates[index]) : undefined;
    const flowScores = new Map(flow?.scores);
    if (external && (!flow || flow.observedDate !== dates[prior] ||
      flow.members !== members.length || flowScores.size !== flow.scores.length ||
      (name === "low_short_flow" && flowScores.size / members.length < .98) ||
      flow.scores.some(([id, value]) => !members.includes(id) || !Number.isFinite(value) || value < 0 || (name === "low_short_flow" && value > 1)))) {
      throw Error("Invalid external decision source " + dates[index]);
    }
    const ranks = members.flatMap(id => {
      const bars = securities.get(id)!.bars;
      if (external) {
        const score = flowScores.get(id);
        return score !== undefined && bars.has(prior) ? [{ id, score }] : [];
      }
      const lookback = name === "high_proximity" ? 251 : name === "low_maximum_return" ? 21 : name === "high_intraday_return" ? 20 : 126;
      for (let j = prior - lookback; j <= prior; j++) if (!bars.has(j)) return [];
      if (name === "high_intraday_return") {
        let score = 0;
        for (let j = prior - lookback; j <= prior; j++) {
          const bar = bars.get(j)!;
          score += Math.log(bar.close / bar.open);
        }
        return [{ id, score }];
      }
      if (name === "low_maximum_return") {
        let maximum = -Infinity;
        for (let j = prior - lookback + 1; j <= prior; j++) {
          maximum = Math.max(maximum, bars.get(j)!.close / bars.get(j - 1)!.close - 1);
        }
        return [{ id, score: maximum }];
      }
      if (name === "low_idiosyncratic_volatility") return [{ id, score: residualVolatility(bars, prior) }];
      if (name === "high_proximity") {
        let high = 0;
        for (let j = prior - lookback; j <= prior; j++) high = Math.max(high, bars.get(j)!.close);
        return [{ id, score: bars.get(prior)!.close / high }];
      }
      const score = name === "momentum"
        ? bars.get(prior - 21)!.close / bars.get(prior - 126)!.close - 1
        : name === "low_beta" ? beta(bars, prior) : bars.get(prior)!.close / bars.get(prior - 5)!.close - 1;
      return [{ id, score }];
    });
    if (ranks.length < slots) throw new Error("Insufficient eligible stocks on " + dates[prior]);
    ranks.sort((a, b) => (name === "momentum" || name === "high_proximity" || name === "high_volume_shock" || name === "high_intraday_return" || name === "high_amihud" ? b.score - a.score : a.score - b.score) || a.id.localeCompare(b.id));
    return { index, selected: ranks.slice(0, slots).map(r => r.id), pool: ranks.map(r => r.id), activeCount: members.length };
  });
}

type Targets = { index: number; weights: Map<string, number> };
const candidateTargets = (list: Decision[]): Targets[] => list.map(d => ({
  index: d.index, weights: new Map([...d.selected.map(id => [id, slotWeight] as const), ["AGG", .2] as const]),
}));
const staticTargets = (from: number, to: number): Targets[] => weeks(from, to).map(index => ({ index,
  weights: new Map([["SPY", .3], ["AGG", .2]]) }));
type Lock = { id: string; date: string; reason: string; previousMark: number | null };
type Terminal = { event: { security_id: string; effective_date: string; kind: string; cash_per_share: number; contingent_right?: unknown };
  previousDate: string; rawSharesPerAdjustedShare: number; availableDate: string; successorMarks: { symbol: string; ratio: number; price: number; date: string }[] };
function replay(targets: Targets[], from: number, to: number, bps: number, terminal?: Map<string, Terminal>) {
  const dayTargets = new Map(targets.map(t => [t.index, t.weights]));
  const holdings = new Map<string, number>(), locked: Lock[] = [];
  let cash = initial, orders = 0, skipped = 0, previous = initial;
  const fee = bps / 10_000, nav: number[] = [], cycles: { date: string; change: number; equity: number }[] = [];
  const pending: { id: string; eventDate: string; availableDate: string; proceeds: number; successorOrders: number; rawShares: number; contingent: boolean }[] = [];
  const settlements: typeof pending = [];
  const lock = (security: Security, i: number, reason: string) => {
    const prior = security.bars.get(i - 1);
    locked.push({ id: security.id, date: dates[i], reason, previousMark: prior ? prior.close * holdings.get(security.id)! : null });
    holdings.delete(security.id); // no realized proceeds; unresolved asset has a zero diagnostic mark.
  };
  const sell = (id: string, quantity: number, price: number) => {
    cash += quantity * price * (1 - fee) - 1;
    const left = holdings.get(id)! - quantity;
    if (left < 1e-9) holdings.delete(id);
    else holdings.set(id, left);
    orders++;
  };
  const value = (i: number, key: "open" | "close") => cash + [...holdings].reduce((sum, [id, qty]) => sum + qty * securities.get(id)!.bars.get(i)![key], 0);
  const credit = (i: number) => {
    for (let n = pending.length - 1; n >= 0; n--) {
      const item = pending[n];
      if (item.availableDate > dates[i]) continue;
      cash += item.proceeds;
      orders += item.successorOrders;
      settlements.push(item);
      pending.splice(n, 1);
    }
  };
  for (let i = from; i < to; i++) {
    credit(i);
    for (const [id, qty] of [...holdings]) {
      const security = securities.get(id)!, bar = security.bars.get(i);
      const settlement = terminal?.get(id);
      if (settlement && settlement.event.effective_date <= dates[i]) {
        const rawShares = qty * settlement.rawSharesPerAdjustedShare;
        const proceeds = rawShares * settlement.event.cash_per_share + settlement.successorMarks.reduce((sum, leg) =>
          sum + rawShares * leg.ratio * leg.price * (1 - fee) - 1, 0);
        pending.push({ id, eventDate: dates[i], availableDate: settlement.availableDate, proceeds,
          successorOrders: settlement.successorMarks.length, rawShares, contingent: !!settlement.event.contingent_right });
        holdings.delete(id);
        continue;
      }
      if (!bar) { lock(security, i, "nonexecutable held session"); continue; }
      if (!active(security, i)) {
        if (security.removal_reason === "market cap") sell(id, qty, bar.open);
        else lock(security, i, "unresolved terminal identity or proceeds");
      }
    }
    credit(i);
    const last = i === to - 1, weights = dayTargets.get(i);
    if (last) {
      for (const [id, qty] of [...holdings]) sell(id, qty, securities.get(id)!.bars.get(i)!.open);
    } else if (weights) {
      const equity = value(i, "open"), desired = new Map<string, number>();
      for (const [id, weight] of weights) {
        const security = securities.get(id)!, bar = security.bars.get(i);
        const event = terminal?.get(id)?.event;
        if (!bar || !active(security, i) || (event && event.effective_date <= dates[i])) { skipped++; continue; }
        desired.set(id, weight * equity / bar.open);
      }
      const all = new Set([...holdings.keys(), ...desired.keys()]);
      for (const side of [-1, 1]) for (const id of all) {
        const price = securities.get(id)!.bars.get(i)!.open, delta = (desired.get(id) ?? 0) - (holdings.get(id) ?? 0);
        if (Math.sign(delta) !== side || Math.abs(delta * price) < 1) continue;
        if (delta < 0) sell(id, -delta, price);
        else {
          cash -= delta * price * (1 + fee) + 1;
          holdings.set(id, desired.get(id)!);
          orders++;
        }
      }
      if (cash < -.01) throw new Error("Cash invariant failed");
    }
    const equity = value(i, "close");
    nav.push(equity);
    if (last || dayTargets.has(i + 1)) {
      cycles.push({ date: dates[i], change: equity / previous - 1, equity });
      previous = equity;
    }
  }
  const wins = cycles.filter(c => c.change > 0), losses = cycles.filter(c => c.change < 0);
  const sum = (rows: typeof cycles) => rows.reduce((n, r) => n + r.change, 0);
  const blocks = [[2020, 2021], [2022, 2023], [2024, 2025], [2026, 2026]].flatMap(([a,b]) => {
    const rows = cycles.filter(c => +c.date.slice(0, 4) >= a && +c.date.slice(0, 4) <= b);
    if (!rows.length) return [];
    const first = cycles.indexOf(rows[0]);
    return [{ from: rows[0].date, through: rows.at(-1)!.date, weeks: rows.length,
      returnPct: (rows.at(-1)!.equity / (first ? cycles[first - 1].equity : initial) - 1) * 100 }];
  });
  return { ...dailyNavMetrics(nav, initial), weeklyCount: cycles.length, orders, skipped, locked,
    winRate: wins.length / cycles.length, profitFactor: losses.length ? sum(wins) / -sum(losses) : null,
    expectancy: sum(cycles) / cycles.length, positiveBlocks: blocks.filter(b => b.returnPct > 0).length, blocks,
    ...(terminal ? { settlements, pending } : {}) };
}
function buyHold(from: number, to: number) {
  const bars = securities.get("SPY")!.bars, quantity = (initial - 1) / (bars.get(from)!.open * 1.001);
  return dailyNavMetrics(Array.from({ length: to - from }, (_, j) => j === to - from - 1
    ? quantity * bars.get(from + j)!.open * .999 - 1 : quantity * bars.get(from + j)!.close), initial);
}
const spy = buyHold(start, cut), staticBenchmark = replay(staticTargets(start, cut), start, cut, 10);
const holdoutSpy = buyHold(cut, dates.length), holdoutStatic = replay(staticTargets(cut, dates.length), cut, dates.length, 10);
const retained = (a: string[], b: string[]) => a.filter(id => b.includes(id)).length;
const changedWeeks = (list: Decision[], low: number, high: number) => list.filter((d, i) => i > 0 &&
  +dates[d.index].slice(0, 4) >= low && +dates[d.index].slice(0, 4) <= high &&
  retained(d.selected, list[i - 1].selected) < slots).length;
let seed = 20261222;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
function sample(pool: string[], n: number) {
  const list = [...pool];
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(random() * (list.length - i));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, n);
}
function randomized(list: Decision[]) {
  let last: string[] = [], mismatches = 0;
  const randomTargets = list.map((d, i) => {
    const pool = new Set(d.pool), desired = i === 0 ? 0 : retained(d.selected, list[i - 1].selected);
    const eligibleRetained = last.filter(id => pool.has(id));
    const retain = Math.min(desired, eligibleRetained.length);
    if (retain !== desired) mismatches++;
    const selected = [...sample(eligibleRetained, retain), ...sample(d.pool.filter(id => !last.includes(id)), slots - retain)];
    last = selected;
    return { ...d, selected };
  });
  return { randomTargets, mismatches };
}
const sensitivity = family === "terminal_sensitivity" || ((family === "low_idiosyncratic_volatility" || family === "low_maximum_return" || family === "high_intraday_return") && !!terminalFile) || (externalRanks && !!extraTerminalFile);
const terminalSource = externalRanks ? extraTerminalFile : terminalFile;
const terminalRaw = sensitivity && terminalSource ? readFileSync(terminalSource) : undefined;
if (sensitivity && !terminalRaw) throw new Error("Supply verified terminal mark file");
const terminalEvidence = terminalRaw ? JSON.parse(terminalRaw.toString()) as { universeSha256: string; marks: Terminal[] } : undefined;
if (terminalEvidence && terminalEvidence.universeSha256 !== createHash("sha256").update(raw).digest("hex")) throw new Error("Terminal marks source mismatch");
const terminal = terminalEvidence ? new Map(terminalEvidence.marks.map(mark => [mark.event.security_id, mark])) : undefined;
const candidates: Name[] = family === "high_amihud" ? ["high_amihud"] : family === "high_intraday_return" ? ["high_intraday_return"] : family === "low_maximum_return" ? ["low_maximum_return"] : family === "high_volume_shock" ? ["high_volume_shock"] : family === "low_option_stock_volume" ? ["low_option_stock_volume"] : family === "low_short_flow" ? ["low_short_flow"] : family === "low_idiosyncratic_volatility" ? ["low_idiosyncratic_volatility"] : sensitivity ? ["momentum", "reversal", "low_beta"] : family === "low_beta" ? ["low_beta"] : family === "ml_ridge" ? ["ml_ridge"] : family === "high_proximity" ? ["high_proximity"] : ["momentum", "reversal"];
const results = candidates.map(name => {
  const historical = decisions(name, start, cut), fresh = decisions(name, cut, dates.length);
  const base = replay(candidateTargets(historical), start, cut, 10, terminal);
  const stress = replay(candidateTargets(historical), start, cut, 20, terminal);
  const holdout = replay(candidateTargets(fresh), cut, dates.length, 10, terminal);
  const holdoutStress = replay(candidateTargets(fresh), cut, dates.length, 20, terminal);
  const changes = (name === "ml_ridge" ? [[2022,2023],[2024,2025]] : [[2020,2021],[2022,2023],[2024,2025]]).map(([a,b]) => changedWeeks(historical, a, b));
  const holdoutChanges = changedWeeks(fresh, 2026, 2026);
  if (sensitivity) return { name, base, stress, holdout, holdoutStress, changes, holdoutChanges, qualified: false,
    diagnosticOnly: true, decisions: [] };
  const controls = Array.from({ length: 256 }, () => {
    const { randomTargets, mismatches } = randomized(historical);
    const result = replay(candidateTargets(randomTargets), start, cut, 10);
    return { sharpe: result.sharpe, profitFactor: result.profitFactor, locked: result.locked.length, mismatches };
  });
  const threshold = name === "high_amihud" ? 1 - .05 / 12 : name === "high_intraday_return" ? 1 - .05 / 11 : name === "low_maximum_return" ? 1 - .05 / 10 : name === "high_volume_shock" ? 1 - .05 / 9 : name === "low_option_stock_volume" ? 1 - .05 / 8 : name === "low_short_flow" ? 1 - .05 / 7 : name === "low_idiosyncratic_volatility" ? 1 - .05 / 6 : name === "high_proximity" ? .99 : name === "ml_ridge" ? .9875 : name === "low_beta" ? .9833 : .975;
  const percentile = (key: "sharpe" | "profitFactor") => controls.map(c => c[key] ?? -Infinity).sort((a,b) => a-b)[Math.ceil(controls.length * threshold) - 1];
  const control = { count: controls.length, sharpe: percentile("sharpe"), profitFactor: percentile("profitFactor"),
    maxRetentionMismatch: Math.max(...controls.map(c => c.mismatches)), maxLocked: Math.max(...controls.map(c => c.locked)) };
  const dataComplete = universe.coverage.intervals_cached === universe.coverage.intervals_expected &&
    universe.coverage.membership_valid === universe.coverage.membership_expected;
  const gates = {
    dataComplete, executable: [base, stress, holdout, holdoutStress].every(r => !r.skipped && !r.locked.length),
    sample: base.blocks.every(b => b.weeks >= 30) && changes.every(n => n >= 30),
    winRate: base.winRate >= .48, profitFactor: (base.profitFactor ?? 0) >= 1.2,
    expectancy: base.expectancy > 0 && base.totalReturnPct > 0, drawdown: base.drawdownPct <= 12, consistency: base.positiveBlocks >= 2,
    benchmark: base.sharpe! > Math.max(spy.sharpe!, staticBenchmark.sharpe!),
    matchedNull: base.sharpe! > control.sharpe && (base.profitFactor ?? 0) > control.profitFactor,
    stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
    holdout: holdoutChanges >= 12 && holdout.totalReturnPct > 0 && holdoutStress.totalReturnPct > 0 &&
      (holdout.profitFactor ?? 0) >= 1.15 && (holdoutStress.profitFactor ?? 0) >= 1.15,
    prospective: false,
    ...(name === "ml_ridge" ? { completeTrainingLabels: ml!.missingLabels === 0 } : {}),
  };
  return { name, base, stress, holdout, holdoutStress, changes, holdoutChanges, control,
    minEligible: Math.min(...historical.map(d => d.pool.length)),
    minEligibleFraction: Math.min(...historical.map(d => d.pool.length / d.activeCount)), gates,
    qualified: Object.values(gates).every(Boolean),
    decisions: [...historical, ...fresh].map(d => ({ date: dates[d.index], selected: d.selected, eligible: d.pool.length, active: d.activeCount })) };
});
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const evidence = { universeSha256: sha(raw), benchmarkSha256: sha(benchmarkRaw), coverage: universe.coverage,
  spy, staticBenchmark, holdoutSpy, holdoutStatic, results,
  ...(terminalRaw ? { terminalSha256: sha(terminalRaw), diagnosticOnly: true } : {}),
  ...(shortFlowRaw ? (family === "high_amihud" ? { amihudSha256: sha(shortFlowRaw) } : family === "high_volume_shock" ? { volumeShockSha256: sha(shortFlowRaw) } : family === "low_option_stock_volume" ? { optionStockVolumeSha256: sha(shortFlowRaw) } : { shortFlowSha256: sha(shortFlowRaw) }) : {}),
  ...(mlRaw ? { learningSha256: sha(mlRaw), validLabels: ml!.validLabels, missingLabels: ml!.missingLabels } : {}) };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ ...evidence, coverage: { ...universe.coverage, missing_membership_details: undefined },
  results: results.map(({ decisions, ...rest }) => rest) }, null, 2));
