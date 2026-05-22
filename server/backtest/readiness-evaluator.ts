import { storage } from "../storage";
import { getUserEngine } from "../engine-manager";
import type { BacktestRunRow, Trade } from "@shared/schema";
import type { LiveReadinessReport, WalkForwardReport } from "./types";

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function winRate(trades: Trade[]): number {
  if (trades.length === 0) return 0;
  return round(trades.filter((trade) => (trade.pnl ?? 0) > 0).length / trades.length, 4);
}

function avgPnl(trades: Trade[]): number {
  if (trades.length === 0) return 0;
  return round(trades.reduce((sum, trade) => sum + Number(trade.pnl ?? 0), 0) / trades.length, 4);
}

function profitFactor(trades: Trade[]): number {
  const grossProfit = trades.filter((trade) => (trade.pnl ?? 0) > 0).reduce((sum, trade) => sum + Number(trade.pnl ?? 0), 0);
  const grossLoss = Math.abs(trades.filter((trade) => (trade.pnl ?? 0) < 0).reduce((sum, trade) => sum + Number(trade.pnl ?? 0), 0));
  if (grossLoss === 0) return grossProfit > 0 ? 999 : 0;
  return round(grossProfit / grossLoss, 4);
}

function parseWalkForward(resultJson: string | null | undefined): WalkForwardReport | null {
  if (!resultJson) return null;
  try {
    const parsed = JSON.parse(resultJson) as WalkForwardReport;
    return parsed?.kind === "walk_forward" ? parsed : null;
  } catch {
    return null;
  }
}

function daysSince(iso: string | null): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const parsed = new Date(iso).getTime();
  if (!Number.isFinite(parsed)) return 0;
  return (Date.now() - parsed) / (24 * 60 * 60 * 1000);
}

function findLastProfitableWalkForward(runs: BacktestRunRow[]): { completedAt: string | null; weeksSince: number | null } {
  for (const run of runs) {
    if (run.status !== "completed" || !run.resultJson) continue;
    try {
      const parsed = JSON.parse(run.resultJson) as WalkForwardReport;
      if (parsed?.kind !== "walk_forward") continue;
      const { positiveFolds, totalFolds } = parsed.consistency ?? {};
      if (totalFolds > 0 && positiveFolds / totalFolds >= 0.44 && parsed.aggregateTestResult?.summary?.expectancy > 0) {
        const completedAt = run.completedAt ?? null;
        const weeksSince = completedAt
          ? round((Date.now() - new Date(completedAt).getTime()) / (7 * 24 * 60 * 60 * 1000), 1)
          : null;
        return { completedAt, weeksSince };
      }
    } catch {
      // skip unparseable result
    }
  }
  return { completedAt: null, weeksSince: null };
}

export async function evaluateLiveReadiness(
  userId: number,
): Promise<LiveReadinessReport> {
  const [recent300, recent100, latestModel, latestWalkForwardRun, recentWalkForwardRuns] = await Promise.all([
    storage.getRecentClosedTrades(300, userId),
    storage.getRecentClosedTrades(100, userId),
    storage.getLatestMlModel(userId),
    storage.getLatestBacktestRun("walk_forward", userId),
    storage.listBacktestRuns(userId, { kind: "walk_forward", limit: 20 }),
  ]);
  const recent300Chronological = [...recent300].reverse();
  const recent100Chronological = [...recent100].reverse();
  const walkForward = parseWalkForward(latestWalkForwardRun?.resultJson);
  const engine = getUserEngine(userId);

  const strategyStats = new Map<string, Trade[]>();
  for (const trade of recent100Chronological) {
    const existing = strategyStats.get(trade.strategy) ?? [];
    existing.push(trade);
    strategyStats.set(trade.strategy, existing);
  }
  const negativeStrategies = Array.from(strategyStats.entries())
    .filter(([, trades]) => avgPnl(trades) < 0)
    .map(([strategy]) => strategy);

  const gates = [
    {
      name: "paper_expectancy_recent",
      description: "Last 300 paper trades positive expectancy",
      passed: avgPnl(recent300Chronological) > 0,
      current: avgPnl(recent300Chronological),
      required: "> 0",
    },
    {
      name: "win_rate_recent",
      description: "Last 300 paper trades win rate above 45%",
      passed: winRate(recent300Chronological) > 0.45,
      current: winRate(recent300Chronological),
      required: "> 0.45",
    },
    {
      name: "profit_factor",
      description: "Profit factor above 1.1 in last 300 trades",
      passed: profitFactor(recent300Chronological) > 1.1,
      current: profitFactor(recent300Chronological),
      required: "> 1.1",
    },
    {
      name: "exploration_rate",
      description: "Exploration trades under 5% of recent trades",
      passed: recent100Chronological.length > 0 &&
        recent100Chronological.filter((trade) => trade.explorationTrade).length / recent100Chronological.length < 0.05,
      current: recent100Chronological.length > 0
        ? round(recent100Chronological.filter((trade) => trade.explorationTrade).length / recent100Chronological.length, 4)
        : 1,
      required: "< 0.05",
    },
    {
      name: "no_negative_strategies",
      description: "No enabled strategy with negative expectancy in last 100 trades",
      passed: negativeStrategies.length === 0,
      current: negativeStrategies.length === 0 ? "all_positive" : negativeStrategies.join(", "),
      required: "all enabled strategies positive",
    },
    {
      name: "model_quality",
      description: "Live model holdout AUC above 0.55",
      passed: (latestModel?.holdoutAuc ?? 0) > 0.55,
      current: round(latestModel?.holdoutAuc ?? 0, 4),
      required: "> 0.55",
    },
    {
      name: "walkforward_consistency",
      description: "Walk-forward test shows > 60% positive folds",
      passed: walkForward != null &&
        walkForward.consistency.totalFolds > 0 &&
        walkForward.consistency.positiveFolds / walkForward.consistency.totalFolds > 0.6,
      current: walkForward != null && walkForward.consistency.totalFolds > 0
        ? round(walkForward.consistency.positiveFolds / walkForward.consistency.totalFolds, 4)
        : "missing",
      required: "> 0.60",
    },
    {
      name: "operational_stability",
      description: "No engine crashes for 14 days",
      passed: daysSince(engine.lastExitAt) >= 14,
      current: engine.lastExitAt ?? "none_seen",
      required: "14 days clean",
    },
  ];

  const blockers = gates.filter((gate) => !gate.passed).map((gate) => gate.description);
  const recommendations: string[] = [];
  if (negativeStrategies.length > 0) {
    recommendations.push(`Disable or quarantine losing strategies first: ${negativeStrategies.join(", ")}.`);
  }
  if ((latestModel?.holdoutAuc ?? 0) <= 0.55) {
    recommendations.push("Improve feature completeness and retrain the logistic model with more high-quality labels.");
  }
  if (!walkForward) {
    recommendations.push("Run a walk-forward backtest before considering live capital.");
  }
  if (recent100Chronological.filter((trade) => trade.explorationTrade).length > 0) {
    recommendations.push("Move the bot from exploration mode into a production-candidate paper mode before live rollout.");
  }
  if (daysSince(engine.lastExitAt) < 14) {
    recommendations.push("Let the engine run cleanly for two weeks after the silent-stop fix before considering a live switch.");
  }

  const { completedAt: lastProfitableAt, weeksSince } = findLastProfitableWalkForward(recentWalkForwardRuns);

  return {
    ready: blockers.length === 0,
    gates,
    blockers,
    recommendations,
    weeksSinceLastProfitableWalkForward: weeksSince,
    lastProfitableWalkForwardAt: lastProfitableAt,
  };
}
