import { createHash, randomUUID } from "node:crypto";
import { existsSync, linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  BASE_COSTS, BASE_RULES, ETF_UNIVERSE, dailyNavMetrics, matchedRandomControls, replayPairs,
  schedulePairs, spyCalendarNav, validateBars, type Bars, type Costs, type Rules,
} from "../../server/backtest/etf-distance-pairs";
import { fetchYahooAdjustedDailyBars } from "../../server/data/yahoo-market-bars";

async function main() {
  const directory = process.argv[2];
  if (!directory) throw new Error("Usage: npx tsx work/etf-pairs/run.ts <snapshot-directory>");
  const file = (name: string) => resolve(directory, name);
  const hash = (source: string | Buffer) => createHash("sha256").update(source).digest("hex");
  const calendar = JSON.parse(readFileSync(file("xnys.json"), "utf8"));
  const sessions = calendar.sessions as string[];
  const calendarHash = hash(sessions.join("\n"));
  if (calendar.exchange !== "XNYS" || calendarHash !== "377551b51d2c9c3a13d5d3a0b95c0da4f06207b93637d7febef433168598df02") {
    throw new Error("Unexpected XNYS calendar, check calendar version and dates");
  }
  const snapshot = file("yahoo-adjusted-2005-2025.json");
  if (!existsSync(snapshot)) {
    const prices = {} as Bars;
    for (const symbol of ETF_UNIVERSE) prices[symbol] = await fetchYahooAdjustedDailyBars({
      symbol, start: "2005-01-01", end: "2025-12-31",
    });
    validateBars(prices, sessions);
    const temporary = file("prices-" + randomUUID() + ".tmp");
    writeFileSync(temporary, JSON.stringify({ fetchedAt: new Date().toISOString(), prices }));
    try {
      linkSync(temporary, snapshot);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    } finally {
      unlinkSync(temporary);
    }
  }
  const bytes = readFileSync(snapshot);
  const { prices, fetchedAt } = JSON.parse(bytes.toString("utf8")) as { prices: Bars; fetchedAt: string };
  const counts = validateBars(prices, sessions);
  const first = sessions.findIndex(day => day >= "2007-01-01");

  function run(rules: Rules, costs: Costs) {
    const { folds, orders } = schedulePairs(prices, first, rules);
    const { nav, trades } = replayPairs(prices, orders, first, costs);
    const net = trades.map(trade => trade.netPnl);
    const wins = net.filter(pnl => pnl > 0);
    const grossWins = wins.reduce((s, p) => s + p, 0);
    const grossLosses = -net.reduce((s, p) => s + Math.min(0, p), 0);
    const windows = folds.map(fold => {
      const begin = fold.start - first;
      const end = fold.end - first;
      const inWindow = trades.filter(t => t.entry >= fold.start && t.exit <= fold.end);
      return {
        start: sessions[fold.start], end: sessions[fold.end],
        formationStart: sessions[fold.formationStart], formationEnd: sessions[fold.formationEnd],
        pair: fold.pair && [fold.pair.left, fold.pair.right], trades: inWindow.length,
        ...dailyNavMetrics(nav.slice(begin, end + 1), begin === 0 ? costs.capital : nav[begin - 1]),
      };
    });
    const stats = {
      ...dailyNavMetrics(nav, costs.capital), tradeCount: trades.length,
      positiveFolds: windows.filter(w => w.totalReturnPct > 0).length, totalFolds: windows.length,
      winRatePct: net.length ? wins.length / net.length * 100 : null,
      profitFactor: grossLosses > 0 ? grossWins / grossLosses : null,
      expectancyUsd: net.length ? (grossWins - grossLosses) / net.length : null,
      feesUsd: trades.reduce((s, t) => s + t.fees, 0), borrowUsd: trades.reduce((s, t) => s + t.borrow, 0),
      grossPnlUsd: trades.reduce((s, t) => s + t.grossPnl, 0),
      investedClosePct: trades.reduce((s, t) => s + t.exit - t.entry, 0) / nav.length * 100,
    };
    return { stats, windows, orders, nav, trades };
  }

  const base = run(BASE_RULES, BASE_COSTS);
  const stressedCosts = { ...BASE_COSTS, bps: 20 };
  const stress = run(BASE_RULES, stressedCosts);
  const spyNav = spyCalendarNav(prices, first);
  const spyStats = dailyNavMetrics(spyNav, BASE_COSTS.capital);
  const controls = matchedRandomControls(prices, base.orders, BASE_COSTS, base.stats.totalReturnPct);
  const sensitivity = [
    { formation: 126 }, { formation: 378 }, { entryZ: 1.5 }, { entryZ: 2.5 }, { maxHold: 10 }, { maxHold: 40 },
  ].map(change => ({ change, ...run({ ...BASE_RULES, ...change }, BASE_COSTS).stats }));
  const s = base.stats;
  const gates = {
    tradeCount: s.tradeCount >= 30, winRate: (s.winRatePct ?? 0) >= 48,
    profitFactor: s.profitFactor !== null && s.profitFactor >= 1.15, expectancy: (s.expectancyUsd ?? 0) > 0,
    drawdown: s.drawdownPct <= 12, foldConsistency: s.positiveFolds >= .6 * s.totalFolds,
    stress: stress.stats.totalReturnPct > 0, randomControl: s.totalReturnPct > controls.p95,
  };
  const result = {
    outcome: Object.values(gates).every(Boolean) ? "further research" : "reject",
    gates, rules: BASE_RULES, costs: BASE_COSTS, stressedCosts, data: {
      source: "Yahoo Finance adjusted daily OHLCV", fetchedAt, sha256: hash(bytes), counts,
      calendar: calendar.exchange, calendarVersion: calendar.version, calendarSha256: calendarHash,
      from: sessions[0], through: sessions.at(-1), testFrom: sessions[first], testSessions: base.nav.length,
    },
    base: s, stress: stress.stats, spy: spyStats, cashReturnPct: 0, controls, sensitivity,
    windows: base.windows, ledger: base.trades, daily: base.nav.map((equity, i) => ({
      date: sessions[first + i], equity, stress: stress.nav[i], spy: spyNav[i],
    })),
  };
  writeFileSync(file("evidence.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ outcome: result.outcome, gates, base: s, stress: stress.stats, spy: spyStats,
    controls, data: result.data, sensitivity }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
