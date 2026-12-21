import type { HistoricalBar } from "./types";

export const ETF_UNIVERSE = ["IWM", "QQQ", "SPY", "XLF", "XLK"] as const;
export type Etf = typeof ETF_UNIVERSE[number];
export type Bars = Record<Etf, HistoricalBar[]>;

export const BASE_RULES = Object.freeze({
  formation: 252, window: 126, entryZ: 2, stopZ: 4, maxHold: 20,
});
export const BASE_COSTS = Object.freeze({
  capital: 100_000, bps: 10, commission: 1, annualBorrow: 0.01,
});
export type Rules = { [K in keyof typeof BASE_RULES]: number };
export type Costs = { [K in keyof typeof BASE_COSTS]: number };

export function validateBars(bars: Bars, sessions: string[]) {
  if (!sessions.length) throw new Error("Expected exchange sessions");
  for (let i = 0; i < sessions.length; i++) {
    const day = sessions[i];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (i > 0 && day <= sessions[i - 1])) {
      throw new Error("Invalid exchange calendar at " + day);
    }
  }
  const counts: Partial<Record<Etf, number>> = {};
  for (const symbol of ETF_UNIVERSE) {
    const rows = bars[symbol];
    if (rows?.length !== sessions.length) throw new Error(symbol + " session count mismatch");
    for (let i = 0; i < rows.length; i++) {
      const { t, o, h, l, c, v } = rows[i];
      if (t.slice(0, 10) !== sessions[i]) throw new Error(symbol + " date mismatch at " + sessions[i]);
      if (![o, h, l, c, v].every(x => Number.isFinite(x) && x > 0)
          || o > h * (1 + 1e-10) || c > h * (1 + 1e-10)
          || o < l * (1 - 1e-10) || c < l * (1 - 1e-10) || l > h) {
        throw new Error(symbol + " invalid OHLCV at " + sessions[i]);
      }
    }
    counts[symbol] = rows.length;
  }
  return counts;
}

interface Model {
  left: Etf;
  right: Etf;
  leftBase: number;
  rightBase: number;
  distance: number;
  mean: number;
  deviation: number;
}

export function selectDistancePair(bars: Bars, first: number, endExclusive: number): Model | null {
  const n = endExclusive - first;
  if (first < 0 || n < 2) throw new Error("Insufficient formation history");
  let best: Model | null = null;
  for (let a = 0; a < ETF_UNIVERSE.length; a++) {
    for (const right of ETF_UNIVERSE.slice(a + 1)) {
      const left = ETF_UNIVERSE[a];
      const leftBase = bars[left][first].c;
      const rightBase = bars[right][first].c;
      const spreads = [];
      let sum = 0;
      let distance = 0;
      for (let i = first; i < endExclusive; i++) {
        const spread = bars[left][i].c / leftBase - bars[right][i].c / rightBase;
        spreads.push(spread);
        distance += spread ** 2;
        sum += spread;
      }
      const mean = sum / n;
      const deviation = Math.sqrt(spreads.reduce((ss, x) => ss + (x - mean) ** 2, 0) / (n - 1));
      if (deviation > 1e-12 && (!best || distance < best.distance)) {
        best = { left, right, leftBase, rightBase, distance, mean, deviation };
      }
    }
  }
  return best;
}

interface Fold {
  start: number;
  end: number;
  formationStart: number;
  formationEnd: number;
  pair: Model | null;
}
type Exit = "convergence" | "stop" | "time" | "window";
export interface PairOrder {
  entry: number;
  exit: number;
  long: Etf;
  short: Etf;
  reason: Exit;
  entrySignalZ: number;
}

function score(bars: Bars, m: Model, i: number) {
  const spread = bars[m.left][i].c / m.leftBase - bars[m.right][i].c / m.rightBase;
  return (spread - m.mean) / m.deviation;
}

export function schedulePairs(bars: Bars, firstTest: number, rules: Rules = BASE_RULES) {
  if (![rules.formation, rules.window, rules.maxHold, firstTest].every(Number.isInteger)
      || rules.formation < 2 || rules.window < 2 || rules.maxHold < 1
      || firstTest < rules.formation || firstTest >= bars.SPY.length
      || ![rules.entryZ, rules.stopZ].every(Number.isFinite)
      || rules.entryZ <= 0 || rules.stopZ <= rules.entryZ) throw new Error("Invalid research rules or test start");
  const folds: Fold[] = [];
  const orders: PairOrder[] = [];
  for (let start = firstTest; start < bars.SPY.length; start += rules.window) {
    const end = Math.min(start + rules.window - 1, bars.SPY.length - 1);
    const pair = selectDistancePair(bars, start - rules.formation, start);
    folds.push({ start, end, formationStart: start - rules.formation, formationEnd: start - 1, pair });
    if (!pair) continue;
    let position: Omit<PairOrder, "exit" | "reason"> | null = null;
    let previous = score(bars, pair, start - 1);
    for (let i = start; i < end; i++) {
      const z = score(bars, pair, i);
      if (position) {
        const oriented = position.short === pair.left ? z : -z;
        let reason: Exit | undefined;
        if (oriented <= 0) reason = "convergence";
        else if (oriented >= rules.stopZ) reason = "stop";
        else if (i + 1 - position.entry >= rules.maxHold) reason = "time";
        else if (i + 1 === end) reason = "window";
        if (reason) {
          orders.push({ ...position, exit: i + 1, reason });
          position = null;
        }
      } else if (i + 1 < end && Math.abs(z) < rules.stopZ) {
        const crossedUp = previous < rules.entryZ && z >= rules.entryZ;
        const crossedDown = previous > -rules.entryZ && z <= -rules.entryZ;
        if (crossedUp || crossedDown) position = {
          entry: i + 1, long: crossedUp ? pair.right : pair.left,
          short: crossedUp ? pair.left : pair.right, entrySignalZ: z,
        };
      }
      previous = z;
    }
  }
  return { folds, orders };
}

function validateCosts(costs: Costs) {
  if (!Object.values(costs).every(x => Number.isFinite(x) && x >= 0)
      || costs.capital <= 2 * costs.commission) throw new Error("Invalid research costs");
}

// One dollar per leg. Scaling happens only after the entry equity is known.
function priceOrder(bars: Bars, order: PairOrder, costs: Costs) {
  const { entry, exit } = order;
  const longs = bars[order.long];
  const shorts = bars[order.short];
  const longOpen = longs[entry].o;
  const shortOpen = shorts[entry].o;
  const proportional = costs.bps / 10_000;
  let borrow = 0;
  const marks: number[] = [];
  for (let i = entry; i <= exit; i++) {
    if (i > entry) {
      const days = (Date.parse(longs[i].t.slice(0, 10)) - Date.parse(longs[i - 1].t.slice(0, 10))) / 86_400_000;
      borrow += shorts[i - 1].c / shortOpen * costs.annualBorrow * days / 365;
    }
    if (i < exit) marks.push(longs[i].c / longOpen - shorts[i].c / shortOpen - 2 * proportional - borrow);
  }
  const longExit = longs[exit].o / longOpen;
  const shortExit = shorts[exit].o / shortOpen;
  const gross = longExit - shortExit;
  const fees = (2 + longExit + shortExit) * proportional;
  return { gross, fees, borrow, marks, net: gross - fees - borrow };
}

function legNotional(equity: number, costs: Costs) {
  const amount = (equity - 2 * costs.commission) / (2 * (1 + costs.bps / 10_000));
  if (amount <= 0) throw new Error("Insufficient equity for both pair legs");
  return amount;
}

export function replayPairs(bars: Bars, orders: PairOrder[], firstTest: number, costs: Costs = BASE_COSTS) {
  validateCosts(costs);
  const nav: number[] = [];
  const trades = [];
  let equity = costs.capital;
  let cursor = firstTest;
  for (const order of orders) {
    if (order.entry < cursor || order.exit <= order.entry || order.exit >= bars.SPY.length
        || order.long === order.short) throw new Error("Overlapping or invalid pair order");
    while (cursor < order.entry) { nav.push(equity); cursor++; }
    const priced = priceOrder(bars, order, costs);
    const leg = legNotional(equity, costs);
    for (const mark of priced.marks) nav.push(equity + leg * mark - 2 * costs.commission);
    const netPnl = leg * priced.net - 4 * costs.commission;
    trades.push({
      ...order, entryDate: bars.SPY[order.entry].t.slice(0, 10),
      exitDate: bars.SPY[order.exit].t.slice(0, 10), legNotional: leg,
      grossPnl: leg * priced.gross, fees: leg * priced.fees + 4 * costs.commission,
      borrow: leg * priced.borrow, netPnl,
    });
    equity += netPnl;
    nav.push(equity);
    cursor = order.exit + 1;
  }
  while (cursor < bars.SPY.length) { nav.push(equity); cursor++; }
  return { nav, trades };
}

export function spyCalendarNav(bars: Bars, first: number, costs: Costs = BASE_COSTS) {
  validateCosts(costs);
  const bps = costs.bps / 10_000;
  const shares = (costs.capital - costs.commission) / (bars.SPY[first].o * (1 + bps));
  return bars.SPY.slice(first).map((bar, i) => {
    const mark = shares * bar.c;
    return first + i === bars.SPY.length - 1 ? mark * (1 - bps) - costs.commission : mark;
  });
}

export function matchedRandomControls(
  bars: Bars, orders: PairOrder[], costs: Costs, observedReturnPct: number, count = 5000, seed = 20261130,
) {
  validateCosts(costs);
  if (!Number.isInteger(count) || count < 1) throw new Error("Invalid control count");
  const legs = orders.map(order => [
    priceOrder(bars, order, costs).net,
    priceOrder(bars, { ...order, long: order.short, short: order.long }, costs).net,
  ]);
  let state = seed >>> 0;
  const returns: number[] = [];
  for (let k = 0; k < count; k++) {
    let equity = costs.capital;
    for (const outcomes of legs) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const variation = outcomes[state >>> 31];
      equity += legNotional(equity, costs) * variation - 4 * costs.commission;
    }
    returns.push((equity / costs.capital - 1) * 100);
  }
  returns.sort((a, b) => a - b);
  const percentile = (q: number) => returns[Math.ceil(q * count) - 1];
  const exceedances = returns.filter(r => r >= observedReturnPct).length;
  return { count, seed, p05: percentile(.05), median: percentile(.5), p95: percentile(.95),
    upperTailFraction: (1 + exceedances) / (1 + count) };
}

export function dailyNavMetrics(nav: number[], initial: number) {
  if (!nav.length || initial <= 0 || !Number.isFinite(initial)) throw new Error("Invalid initial NAV or empty curve");
  let peak = initial;
  let drawdown = 0;
  let previous = initial;
  const returns = nav.map(value => {
    if (!Number.isFinite(value) || value <= 0) throw new Error("Invalid daily NAV");
    peak = Math.max(peak, value);
    drawdown = Math.max(drawdown, 1 - value / peak);
    const daily = value / previous - 1;
    previous = value;
    return daily;
  });
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, returns.length - 1);
  return {
    totalReturnPct: (previous / initial - 1) * 100,
    annualizedReturnPct: ((previous / initial) ** (252 / returns.length) - 1) * 100,
    drawdownPct: drawdown * 100, sharpe: variance > 0 ? Math.sqrt(252 / variance) * mean : null,
  };
}
