import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { HistoricalBar } from "../../server/backtest/types";
import { dailyNavMetrics } from "../../server/backtest/etf-distance-pairs";

const symbols = ["SPY", "QQQ", "IWM", "EFA", "EEM", "VNQ", "DBC", "GLD", "LQD", "TLT", "IEF", "AGG"];
const variants = [{ entry: 20, exit: 10 }, { entry: 55, exit: 20 }];
const initial = 100000;
type Block = { start: number; end: number };
type Trade = { entry: number; exit: number };
type Schedule = Trade[][][];
type Baseline = ReturnType<typeof dailyNavMetrics>;

function main() {
  const [snapshot, oldCalendar, recentCalendar, benchmarkEvidence, output] = process.argv.slice(2);
  if (!snapshot || !oldCalendar || !recentCalendar || !benchmarkEvidence || !output) {
    throw new Error("Supply snapshot, old calendar, recent calendar, benchmark evidence, output");
  }
  const raw = readFileSync(snapshot);
  const hash = createHash("sha256").update(raw).digest("hex");
  const data = JSON.parse(raw.toString()).prices as Record<string, HistoricalBar[]>;
  const prior = JSON.parse(readFileSync(benchmarkEvidence, "utf8")) as {
    snapshotSha256: string; spy: Baseline; spyHoldout: Baseline;
    staticBenchmark: Baseline; staticHoldout: Baseline;
  };
  if (prior.snapshotSha256 !== hash) throw new Error("Benchmark snapshot mismatch");
  const oldDates = JSON.parse(readFileSync(oldCalendar, "utf8")).sessions as string[];
  const recent = JSON.parse(readFileSync(recentCalendar, "utf8")).sessions as { date: string }[];
  const dates = [
    ...oldDates.filter(d => d >= "2007-05-01"),
    ...recent.filter(s => s.date > oldDates.at(-1)!).map(s => s.date),
  ];
  const prices = symbols.map(symbol => {
    const bars = data[symbol];
    if (!bars || bars.length !== dates.length || bars.some((b, i) => b.t.slice(0, 10) !== dates[i]
      || ![b.o, b.h, b.l, b.c].every(n => n > 0 && Number.isFinite(n))
      || b.h < Math.max(b.o, b.c) * 0.999999999 || b.l > Math.min(b.o, b.c) * 1.000000001)) {
      throw new Error("Invalid calendar/OHLC for " + symbol);
    }
    return bars;
  });
  const starts = ["2009", "2013", "2017", "2021", "2026"].map(y => dates.findIndex(d => d >= y));
  if (starts.some(i => i < 55)) throw new Error("Missing evaluation dates or warmup");
  const historical = starts.slice(0, -1).map((start, i) => ({ start, end: starts[i + 1] }));
  const holdout = [{ start: starts[4], end: dates.length }];

  function schedule(blocks: Block[], rule: typeof variants[number]): Schedule {
    return blocks.map(block => prices.map(bars => {
      const trades: Trade[] = [];
      let entry = -1;
      for (let day = block.start; day < block.end; day++) {
        const prev = day - 1;
        if (entry >= 0) {
          const low = Math.min(...bars.slice(prev - rule.exit, prev).map(b => b.l));
          if (bars[prev].c < low || day === block.end - 1) {
            trades.push({ entry, exit: day - block.start });
            entry = -1;
          }
        } else if (day < block.end - 1) {
          const high = Math.max(...bars.slice(prev - rule.entry, prev).map(b => b.h));
          if (bars[prev].c > high) entry = day - block.start;
        }
      }
      return trades;
    }));
  }

  function replay(blocks: Block[], orders: Schedule, bps: number) {
    let capital = initial;
    const nav: number[] = [], pnls: number[] = [];
    const folds = blocks.map((block, blockIndex) => {
      const length = block.end - block.start;
      const curve = new Array<number>(length).fill(0);
      const countBefore = pnls.length;
      for (let s = 0; s < prices.length; s++) {
        const bars = prices[s], trades = orders[blockIndex][s];
        let cash = capital / symbols.length, cursor = 0;
        for (const trade of trades) {
          if (trade.entry < cursor || trade.exit <= trade.entry || trade.exit >= length) {
            throw new Error("Overlapping or invalid trades");
          }
          while (cursor < trade.entry) curve[cursor++] += cash;
          const budget = cash;
          const fee = bps / 10000;
          const quantity = (budget - 1) / (bars[block.start + trade.entry].o * (1 + fee));
          if (quantity <= 0) throw new Error("Insufficient sleeve cash");
          while (cursor < trade.exit) {
            curve[cursor] += quantity * bars[block.start + cursor].c;
            cursor++;
          }
          cash = quantity * bars[block.start + trade.exit].o * (1 - fee) - 1;
          pnls.push(cash - budget);
        }
        while (cursor < length) curve[cursor++] += cash;
      }
      const blockMetrics = dailyNavMetrics(curve, capital);
      for (const value of curve) nav.push(value);
      capital = curve.at(-1)!;
      return {
        from: dates[block.start], through: dates[block.end - 1],
        trades: pnls.length - countBefore, ...blockMetrics,
      };
    });
    const profit = pnls.filter(p => p > 0).reduce((a, b) => a + b, 0);
    const loss = -pnls.filter(p => p < 0).reduce((a, b) => a + b, 0);
    return {
      ...dailyNavMetrics(nav, initial),
      tradeCount: pnls.length, winRate: pnls.filter(p => p > 0).length / Math.max(1, pnls.length),
      profitFactor: loss ? profit / loss : null,
      expectancy: (profit - loss) / Math.max(1, pnls.length),
      positiveFolds: folds.filter(f => f.totalReturnPct > 0).length, folds,
    };
  }

  // Precompute admissible circular offsets so every randomized trade has its
  // original duration and total holding time with no cross-boundary split.
  function admissibleOffsets(blocks: Block[], orders: Schedule) {
    return blocks.map((block, b) => orders[b].map(trades => {
      const period = block.end - block.start - 1;
      return Array.from({ length: period }, (_, offset) => offset).filter(offset =>
        trades.every(trade => (trade.entry + offset) % period + trade.exit - trade.entry <= period));
    }));
  }

  let seed = 20261222;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  const results = variants.map(rule => {
    const original = schedule(historical, rule);
    const base = replay(historical, original, 10), stress = replay(historical, original, 20);
    const forward = schedule(holdout, rule);
    const test = replay(holdout, forward, 10), testStress = replay(holdout, forward, 20);
    const offsets = admissibleOffsets(historical, original);
    const controls = Array.from({ length: 1000 }, () => {
      const shifted = original.map((block, b) => block.map((trades, s) => {
        const choices = offsets[b][s];
        const offset = choices[Math.floor(random() * choices.length)];
        const period = historical[b].end - historical[b].start - 1;
        return trades.map(t => {
          const entry = (t.entry + offset) % period;
          return { entry, exit: entry + t.exit - t.entry };
        }).sort((a, b) => a.entry - b.entry);
      }));
      const r = replay(historical, shifted, 10);
      return { sharpe: r.sharpe ?? -Infinity, profitFactor: r.profitFactor ?? 0 };
    });
    function percentile(key: keyof typeof controls[number]) {
      return controls.map(c => c[key]).sort((a, b) => a - b)[Math.ceil(controls.length * .975) - 1];
    }
    const control = {
      count: controls.length, sharpe: percentile("sharpe"), profitFactor: percentile("profitFactor"),
      minimumAdmissibleOffsets: Math.min(...offsets.flat(1).map(a => a.length)),
      empiricalSharpeP: (1 + controls.filter(c => c.sharpe >= (base.sharpe ?? -Infinity)).length) / 1001,
      empiricalPfP: (1 + controls.filter(c => c.profitFactor >= (base.profitFactor ?? 0)).length) / 1001,
    };
    const gates = {
      sample: base.folds.every(f => f.trades >= 30), winRate: base.winRate >= .48,
      profitFactor: (base.profitFactor ?? 0) >= 1.2,
      expectancy: base.expectancy > 0 && base.totalReturnPct > 0,
      drawdown: base.drawdownPct <= 12, consistency: base.positiveFolds >= 3,
      benchmark: (base.sharpe ?? -Infinity) > Math.max(prior.spy.sharpe ?? Infinity, prior.staticBenchmark.sharpe ?? Infinity),
      nullControl: (base.sharpe ?? -Infinity) > control.sharpe && (base.profitFactor ?? 0) > control.profitFactor,
      stress: stress.totalReturnPct > 0 && (stress.profitFactor ?? 0) >= 1.15,
      holdout: test.tradeCount >= 12 && test.totalReturnPct > 0 && testStress.totalReturnPct > 0
        && (test.profitFactor ?? 0) >= 1.15 && (testStress.profitFactor ?? 0) >= 1.15,
    };
    return { rule, base, stress, holdout: test, holdoutStress: testStress, control, gates,
      qualified: Object.values(gates).every(Boolean), original, forward };
  });
  const benchmarks = { spy: prior.spy, static: prior.staticBenchmark,
    spyHoldout: prior.spyHoldout, staticHoldout: prior.staticHoldout };
  const evidence = { snapshotSha256: hash, sessions: dates.length, symbols, benchmarks, results };
  writeFileSync(output, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ...evidence, results: results.map(({ original, forward, ...r }) => r) }, null, 2));
}

main();
