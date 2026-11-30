import type { IStorage } from "../storage-types";
import {
  DEFAULT_RESEARCH_BACKFILL_SYMBOLS,
  DEFAULT_RESEARCH_STOCK_UNIVERSE,
} from "./research-universe";

export type ResearchPipelineStatus =
  | "waiting"
  | "ready"
  | "running"
  | "backtest_ok"
  | "backtest_fail"
  | "wf_ok"
  | "wf_fail"
  | "tournament"
  | "paper_queue"
  | "paper_active"
  | "suspended";

export interface ResearchPipelineStrategy {
  strategy: string;
  label: string;
  status: ResearchPipelineStatus;
  nextStep: string;
  blockers: string[];
}

type PipelineStorage = Pick<IStorage, "getResearchMarketBars" | "getResearchEvents">;

function daysAgoIso(days: number, now = new Date()): string {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString();
}

async function summarizeBars(params: {
  storage: PipelineStorage;
  userId: number;
  symbols: string[];
  timeframe: string;
  startIso: string;
  endIso: string;
}): Promise<{ rows: number; symbols: number }> {
  const results = await Promise.all(params.symbols.map(async (symbol) => {
    const rows = await params.storage.getResearchMarketBars(params.userId, {
      symbol,
      timeframe: params.timeframe,
      startIso: params.startIso,
      endIso: params.endIso,
    });
    return rows.length;
  }));
  return {
    rows: results.reduce((sum, count) => sum + count, 0),
    symbols: results.filter((count) => count > 0).length,
  };
}

function readyStrategy(
  strategy: string,
  label: string,
  ready: boolean,
  nextReadyStep: string,
  blocker: string,
): ResearchPipelineStrategy {
  return {
    strategy,
    label,
    status: ready ? "ready" : "waiting",
    nextStep: ready ? nextReadyStep : blocker,
    blockers: ready ? [] : [blocker],
  };
}

export async function buildResearchPipelineStatus(
  storage: PipelineStorage,
  userId: number,
  options: { now?: Date } = {},
): Promise<{
  ok: true;
  generatedAt: string;
  dataAvailability: {
    dailyBars: { rows: number; symbols: number; ready: boolean };
    thirtyMinuteBars: { rows: number; symbols: number; ready: boolean };
    fiveMinuteBars: { rows: number; symbols: number; ready: boolean };
    vixBars: { rows: number; ready: boolean };
    earningsEvents: { rows: number; ready: boolean };
  };
  strategies: ResearchPipelineStrategy[];
}> {
  const now = options.now ?? new Date();
  const generatedAt = now.toISOString();
  const dailyStartIso = daysAgoIso(365, now);
  const intraday90StartIso = daysAgoIso(90, now);
  const endIso = generatedAt;
  const dailyBars = await summarizeBars({
    storage,
    userId,
    symbols: DEFAULT_RESEARCH_STOCK_UNIVERSE,
    timeframe: "1Day",
    startIso: dailyStartIso,
    endIso,
  });
  const thirtyMinuteBars = await summarizeBars({
    storage,
    userId,
    symbols: DEFAULT_RESEARCH_BACKFILL_SYMBOLS,
    timeframe: "30Min",
    startIso: dailyStartIso,
    endIso,
  });
  const fiveMinuteBars = await summarizeBars({
    storage,
    userId,
    symbols: DEFAULT_RESEARCH_BACKFILL_SYMBOLS,
    timeframe: "5Min",
    startIso: intraday90StartIso,
    endIso,
  });
  const vixRows = await storage.getResearchMarketBars(userId, {
    symbol: "$VIX",
    timeframe: "1Day",
    source: "yahoo",
    startIso: dailyStartIso,
    endIso,
  });
  const earningsEvents = await storage.getResearchEvents(userId, {
    category: "earnings",
    startIso: dailyStartIso,
    endIso,
  });

  const dailyReady = dailyBars.symbols >= 30 && dailyBars.rows >= 6_000;
  const thirtyReady = thirtyMinuteBars.symbols >= 30 && thirtyMinuteBars.rows >= 50_000;
  const fiveReady = fiveMinuteBars.symbols >= 30 && fiveMinuteBars.rows >= 100_000;
  const vixReady = vixRows.length >= 250;
  const earningsReady = earningsEvents.length > 0;

  return {
    ok: true,
    generatedAt,
    dataAvailability: {
      dailyBars: { ...dailyBars, ready: dailyReady },
      thirtyMinuteBars: { ...thirtyMinuteBars, ready: thirtyReady },
      fiveMinuteBars: { ...fiveMinuteBars, ready: fiveReady },
      vixBars: { rows: vixRows.length, ready: vixReady },
      earningsEvents: { rows: earningsEvents.length, ready: earningsReady },
    },
    strategies: [
      readyStrategy("relative_strength_rotation", "Relative Strength Rotation", dailyReady, "Run backtest", "Need daily bars"),
      readyStrategy("opening_range_breakout", "Opening Range Breakout", thirtyReady, "Run backtest", "Need 30min"),
      readyStrategy("earnings_drift", "Earnings Drift", earningsReady, "Run backtest", "Need events"),
      readyStrategy("vix_mean_reversion", "VIX Mean Reversion", vixReady, "Run backtest", "Need VIX"),
      readyStrategy("statistical_pairs_trading", "Statistical Pairs Trading", dailyReady, "Run backtest", "Need daily bars"),
    ],
  };
}
