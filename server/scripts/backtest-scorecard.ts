import "dotenv/config";
import Database from "better-sqlite3";
import path from "node:path";

type TradeRow = {
  id: number;
  user_id: number;
  symbol: string;
  side: string;
  type: string;
  strategy: string;
  quantity: number;
  entry_price: number;
  exit_price: number | null;
  pnl: number | null;
  status: string;
  confidence: number | null;
  ml_probability: number | null;
  ml_decision: string | null;
  ml_model: string | null;
  exploration_trade: number | null;
  timestamp: string;
  closed_at: string | null;
};

type MetricSet = {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  totalPnl: number;
  avgPnl: number;
  avgWin: number;
  avgLossAbs: number;
  profitFactor: number;
  expectancy: number;
  payoffRatio: number;
  sharpeProxy: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  positiveFolds: number;
  foldCount: number;
  foldProfitFactorMin: number;
  foldSharpeMin: number;
  score: number;
  grade: "live_candidate" | "paper_candidate" | "watch" | "reject";
};

type StrategyScore = MetricSet & {
  strategy: string;
};

type CandidateRule = {
  name: string;
  predicate: (trade: TradeRow) => boolean;
  notes?: string;
};

const DEFAULT_INITIAL_CAPITAL = 100_000;

function parseArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

function parseNumberArg(name: string, fallback: number): number {
  const parsed = Number(parseArg(name));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function resolveSqlitePath(): string {
  const raw = process.env.SQLITE_PATH?.trim().replace(/^file:/, "") || path.join("data", "trading-agent.db");
  return path.isAbsolute(raw) ? raw : path.join(process.cwd(), raw);
}

function round(value: number, digits = 4): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function mean(values: number[]): number {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function maxDrawdownFromPnl(pnls: number[], initialCapital: number): { maxDrawdown: number; maxDrawdownPct: number } {
  let equity = initialCapital;
  let peak = initialCapital;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;

  for (const pnl of pnls) {
    equity += pnl;
    peak = Math.max(peak, equity);
    const drawdown = peak - equity;
    maxDrawdown = Math.max(maxDrawdown, drawdown);
    maxDrawdownPct = Math.max(maxDrawdownPct, peak > 0 ? drawdown / peak : 0);
  }

  return { maxDrawdown, maxDrawdownPct };
}

function chunkFolds<T>(rows: T[], foldCount: number): T[][] {
  if (rows.length === 0) return [];
  const normalized = Math.max(1, Math.min(foldCount, rows.length));
  const folds: T[][] = [];
  for (let index = 0; index < normalized; index += 1) {
    const start = Math.floor((index * rows.length) / normalized);
    const end = Math.floor(((index + 1) * rows.length) / normalized);
    folds.push(rows.slice(start, end));
  }
  return folds.filter((fold) => fold.length > 0);
}

function classify(metrics: Omit<MetricSet, "grade">): MetricSet["grade"] {
  if (
    metrics.trades >= 100 &&
    metrics.profitFactor >= 1.4 &&
    metrics.expectancy > 0 &&
    metrics.maxDrawdownPct <= 0.1 &&
    metrics.positiveFolds / Math.max(1, metrics.foldCount) >= 0.8 &&
    metrics.foldProfitFactorMin >= 1.05
  ) {
    return "live_candidate";
  }
  if (
    metrics.trades >= 50 &&
    metrics.profitFactor >= 1.2 &&
    metrics.expectancy > 0 &&
    metrics.positiveFolds / Math.max(1, metrics.foldCount) >= 0.6
  ) {
    return "paper_candidate";
  }
  if (metrics.trades >= 20 && metrics.profitFactor >= 1.0) return "watch";
  return "reject";
}

function scoreTrades(trades: TradeRow[], foldCount: number, initialCapital: number): MetricSet {
  const ordered = [...trades].sort((a, b) => (a.closed_at ?? a.timestamp).localeCompare(b.closed_at ?? b.timestamp));
  const pnls = ordered.map((trade) => Number(trade.pnl ?? 0));
  const wins = pnls.filter((pnl) => pnl > 0);
  const losses = pnls.filter((pnl) => pnl < 0);
  const breakeven = pnls.filter((pnl) => pnl === 0);
  const avgPnl = mean(pnls);
  const avgWin = mean(wins);
  const avgLossAbs = Math.abs(mean(losses));
  const profitFactor = losses.length > 0
    ? wins.reduce((sum, pnl) => sum + pnl, 0) / Math.abs(losses.reduce((sum, pnl) => sum + pnl, 0))
    : wins.length > 0
      ? 999
      : 0;
  const { maxDrawdown, maxDrawdownPct } = maxDrawdownFromPnl(pnls, initialCapital);
  const folds = chunkFolds(ordered, foldCount);
  const foldMetrics = folds.map((fold) => scoreTradesNoFolds(fold, initialCapital));
  const positiveFolds = foldMetrics.filter((fold) => fold.totalPnl > 0).length;
  const foldProfitFactorMin = foldMetrics.length > 0 ? Math.min(...foldMetrics.map((fold) => fold.profitFactor)) : 0;
  const foldSharpeMin = foldMetrics.length > 0 ? Math.min(...foldMetrics.map((fold) => fold.sharpeProxy)) : 0;
  const sharpeProxy = stdDev(pnls) > 0 ? avgPnl / stdDev(pnls) : 0;
  const score =
    Math.min(35, Math.max(0, (profitFactor - 1) * 35)) +
    Math.min(20, Math.max(0, avgPnl)) +
    Math.min(15, (wins.length / Math.max(1, pnls.length)) * 15) +
    Math.min(15, (positiveFolds / Math.max(1, folds.length)) * 15) +
    Math.min(15, Math.max(0, (0.12 - maxDrawdownPct) / 0.12) * 15);

  const base = {
    trades: ordered.length,
    wins: wins.length,
    losses: losses.length,
    breakeven: breakeven.length,
    winRate: wins.length / Math.max(1, ordered.length),
    totalPnl: pnls.reduce((sum, pnl) => sum + pnl, 0),
    avgPnl,
    avgWin,
    avgLossAbs,
    profitFactor,
    expectancy: avgPnl,
    payoffRatio: avgLossAbs > 0 ? avgWin / avgLossAbs : wins.length > 0 ? 999 : 0,
    sharpeProxy,
    maxDrawdown,
    maxDrawdownPct,
    positiveFolds,
    foldCount: folds.length,
    foldProfitFactorMin,
    foldSharpeMin,
    score,
  };

  return {
    ...base,
    grade: classify(base),
  };
}

function scoreTradesNoFolds(trades: TradeRow[], initialCapital: number) {
  const pnls = trades.map((trade) => Number(trade.pnl ?? 0));
  const wins = pnls.filter((pnl) => pnl > 0);
  const losses = pnls.filter((pnl) => pnl < 0);
  const avgPnl = mean(pnls);
  const profitFactor = losses.length > 0
    ? wins.reduce((sum, pnl) => sum + pnl, 0) / Math.abs(losses.reduce((sum, pnl) => sum + pnl, 0))
    : wins.length > 0
      ? 999
      : 0;
  return {
    totalPnl: pnls.reduce((sum, pnl) => sum + pnl, 0),
    profitFactor,
    sharpeProxy: stdDev(pnls) > 0 ? avgPnl / stdDev(pnls) : 0,
    ...maxDrawdownFromPnl(pnls, initialCapital),
  };
}

function formatMetrics(metrics: MetricSet) {
  return {
    grade: metrics.grade,
    score: round(metrics.score, 1),
    trades: metrics.trades,
    pnl: round(metrics.totalPnl, 2),
    avg: round(metrics.avgPnl, 2),
    winRate: `${round(metrics.winRate * 100, 1)}%`,
    pf: round(metrics.profitFactor, 2),
    payoff: round(metrics.payoffRatio, 2),
    sharpeProxy: round(metrics.sharpeProxy, 3),
    maxDD: round(metrics.maxDrawdown, 2),
    maxDDPct: `${round(metrics.maxDrawdownPct * 100, 2)}%`,
    folds: `${metrics.positiveFolds}/${metrics.foldCount}`,
    foldPfMin: round(metrics.foldProfitFactorMin, 2),
  };
}

function splitTrainTest<T>(rows: T[], trainRatio = 0.7): { train: T[]; test: T[] } {
  if (rows.length < 2) return { train: rows, test: [] };
  const splitAt = Math.max(1, Math.min(rows.length - 1, Math.floor(rows.length * trainRatio)));
  return {
    train: rows.slice(0, splitAt),
    test: rows.slice(splitAt),
  };
}

function buildCandidateRules(trades: TradeRow[]): CandidateRule[] {
  const strategies = Array.from(new Set(trades.map((trade) => trade.strategy))).sort();
  const sides = Array.from(new Set(trades.map((trade) => trade.side))).sort();
  const rules: CandidateRule[] = [
    { name: "all_trades", predicate: () => true },
  ];

  for (const side of sides) {
    rules.push({
      name: `side=${side}`,
      predicate: (trade) => trade.side === side,
    });
  }

  for (const strategy of strategies) {
    rules.push({
      name: `strategy=${strategy}`,
      predicate: (trade) => trade.strategy === strategy,
    });
    for (const side of sides) {
      rules.push({
        name: `strategy=${strategy} side=${side}`,
        predicate: (trade) => trade.strategy === strategy && trade.side === side,
      });
    }
  }

  for (const threshold of [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8]) {
    rules.push({
      name: `ml_probability>=${threshold.toFixed(2)}`,
      predicate: (trade) => Number(trade.ml_probability ?? -1) >= threshold,
    });
    for (const side of sides) {
      rules.push({
        name: `ml_probability>=${threshold.toFixed(2)} side=${side}`,
        predicate: (trade) => Number(trade.ml_probability ?? -1) >= threshold && trade.side === side,
      });
    }
  }

  for (const decision of ["allow", "block"]) {
    rules.push({
      name: `ml_decision=${decision}`,
      predicate: (trade) => trade.ml_decision === decision,
      notes: decision === "block"
        ? "Diagnostic only: these were trades the ML layer said to block, so a positive result means the gate needs audit, not promotion."
        : undefined,
    });
  }

  rules.push({
    name: "non_exploration_only",
    predicate: (trade) => !trade.exploration_trade,
  });
  rules.push({
    name: "exploration_only",
    predicate: (trade) => Boolean(trade.exploration_trade),
    notes: "Diagnostic only: exploration trades should not become the main live policy without a separate policy change.",
  });

  return rules;
}

function candidateScoreRows(trades: TradeRow[], foldCount: number, initialCapital: number) {
  const ordered = [...trades].sort((a, b) => (a.closed_at ?? a.timestamp).localeCompare(b.closed_at ?? b.timestamp));
  const { train, test } = splitTrainTest(ordered);
  return buildCandidateRules(ordered)
    .map((rule) => {
      const trainTrades = train.filter(rule.predicate);
      const testTrades = test.filter(rule.predicate);
      if (trainTrades.length < 50 || testTrades.length < 20) return null;
      const trainMetrics = scoreTrades(trainTrades, foldCount, initialCapital);
      const testMetrics = scoreTrades(testTrades, foldCount, initialCapital);
      return {
        rule: rule.name,
        trainGrade: trainMetrics.grade,
        trainScore: round(trainMetrics.score, 1),
        trainTrades: trainMetrics.trades,
        trainPnl: round(trainMetrics.totalPnl, 2),
        trainPf: round(trainMetrics.profitFactor, 2),
        trainFolds: `${trainMetrics.positiveFolds}/${trainMetrics.foldCount}`,
        testGrade: testMetrics.grade,
        testScore: round(testMetrics.score, 1),
        testTrades: testMetrics.trades,
        testPnl: round(testMetrics.totalPnl, 2),
        testPf: round(testMetrics.profitFactor, 2),
        testAvg: round(testMetrics.avgPnl, 2),
        testFolds: `${testMetrics.positiveFolds}/${testMetrics.foldCount}`,
        note: rule.notes ?? "",
        sortScore: testMetrics.grade === "live_candidate" ? testMetrics.score + 300
          : testMetrics.grade === "paper_candidate" ? testMetrics.score + 200
            : testMetrics.grade === "watch" ? testMetrics.score + 100
              : testMetrics.score,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.sortScore - a.sortScore || b.testPnl - a.testPnl)
    .slice(0, 15)
    .map(({ sortScore: _sortScore, ...row }) => row);
}

function main() {
  const userId = parseNumberArg("user", 1);
  const days = parseNumberArg("days", 0);
  const foldCount = parseNumberArg("folds", 5);
  const initialCapital = parseNumberArg("capital", DEFAULT_INITIAL_CAPITAL);
  const sqlitePath = resolveSqlitePath();
  const db = new Database(sqlitePath, { readonly: true });
  const cutoff = days > 0 ? new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString() : null;

  const trades = db.prepare(`
    select * from trades
    where user_id = ?
      and status = 'closed'
      and pnl is not null
      ${cutoff ? "and coalesce(closed_at, timestamp) >= ?" : ""}
    order by coalesce(closed_at, timestamp) asc, id asc
  `).all(cutoff ? [userId, cutoff] : [userId]) as TradeRow[];

  const latestReconciliation = db.prepare(`
    select status, divergence_count, checked_at, error_message
    from reconciliation_log
    where user_id = ?
    order by checked_at desc, id desc
    limit 1
  `).get(userId) as { status: string; divergence_count: number; checked_at: string; error_message: string | null } | undefined;

  const openTrades = db.prepare("select count(*) as count from trades where user_id = ? and status = 'open'").get(userId) as { count: number };
  const ensembleCoverage = db.prepare(`
    select
      count(*) as total,
      sum(case when outcome is not null then 1 else 0 end) as resolved,
      sum(case when outcome = 'win' then 1 else 0 end) as wins,
      sum(case when outcome = 'loss' then 1 else 0 end) as losses
    from ensemble_predictions
    where user_id = ?
  `).get(userId) as { total: number; resolved: number | null; wins: number | null; losses: number | null };

  const signalCoverage = db.prepare(`
    select
      count(*) as total,
      sum(case when outcome_resolved_at is not null then 1 else 0 end) as resolved,
      sum(case when status = 'executed' then 1 else 0 end) as executed
    from signals
    where user_id = ?
  `).get(userId) as { total: number; resolved: number | null; executed: number | null };

  const modelRows = db.prepare(`
    select version, train_sample_count, holdout_sample_count, train_auc, holdout_auc, train_brier, holdout_brier, trained_at
    from ml_models
    where user_id = ?
    order by trained_at desc, id desc
    limit 3
  `).all(userId);

  const overall = scoreTrades(trades, foldCount, initialCapital);
  const strategies: StrategyScore[] = Array.from(new Set(trades.map((trade) => trade.strategy)))
    .map((strategy) => ({
      strategy,
      ...scoreTrades(trades.filter((trade) => trade.strategy === strategy), foldCount, initialCapital),
    }))
    .sort((a, b) => b.score - a.score || b.totalPnl - a.totalPnl);

  const blockers: string[] = [];
  if (overall.grade !== "live_candidate") blockers.push(`Overall grade is ${overall.grade}, not live_candidate.`);
  if (!latestReconciliation || latestReconciliation.status !== "clean" || latestReconciliation.divergence_count > 0) {
    blockers.push("Latest broker/DB reconciliation is not clean.");
  }
  if (openTrades.count > 0) blockers.push(`${openTrades.count} open trade(s) exist; closed-trade score excludes live risk.`);
  if ((ensembleCoverage.resolved ?? 0) < 100) blockers.push("Ensemble prediction outcomes are still under 100 resolved examples.");
  if (strategies.filter((strategy) => strategy.grade === "live_candidate").length === 0) {
    blockers.push("No individual strategy currently passes live_candidate gates.");
  }

  console.log("\n=== TradeBot Backtest Scorecard ===");
  console.log(`DB: ${sqlitePath}`);
  console.log(`User: ${userId} | Window: ${days > 0 ? `${days} days` : "all closed trades"} | Folds: ${foldCount} | Capital basis: $${initialCapital}`);
  console.table([formatMetrics(overall)]);

  console.log("\n=== Strategy Ranking ===");
  console.table(strategies.map((strategy) => ({ strategy: strategy.strategy, ...formatMetrics(strategy) })));

  console.log("\n=== Candidate Filter Sweep (70% Train / 30% Test) ===");
  console.table(candidateScoreRows(trades, foldCount, initialCapital));

  console.log("\n=== Prediction/Training Coverage ===");
  console.table([{
    ensembleTotal: ensembleCoverage.total,
    ensembleResolved: ensembleCoverage.resolved ?? 0,
    ensembleWinRate: `${round(((ensembleCoverage.wins ?? 0) / Math.max(1, ensembleCoverage.resolved ?? 0)) * 100, 1)}%`,
    signalTotal: signalCoverage.total,
    signalResolved: signalCoverage.resolved ?? 0,
    signalExecuted: signalCoverage.executed ?? 0,
    latestReconciliation: latestReconciliation?.status ?? "missing",
    reconciliationDivergence: latestReconciliation?.divergence_count ?? null,
    openTrades: openTrades.count,
  }]);

  console.log("\n=== Latest Logistic Models ===");
  console.table(modelRows.map((row) => {
    const model = row as Record<string, unknown>;
    return {
      version: model.version,
      train: model.train_sample_count,
      holdout: model.holdout_sample_count,
      trainAuc: model.train_auc,
      holdoutAuc: model.holdout_auc,
      trainBrier: model.train_brier,
      holdoutBrier: model.holdout_brier,
      trainedAt: model.trained_at,
    };
  }));

  console.log("\n=== Real-Trading Readiness ===");
  if (blockers.length === 0) {
    console.log("PASS: Backtest gates support a controlled paper-to-live promotion review.");
  } else {
    console.log("NOT READY FOR REAL TRADING. Blockers:");
    blockers.forEach((blocker, index) => console.log(`${index + 1}. ${blocker}`));
  }
}

main();
