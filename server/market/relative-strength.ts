import * as alpaca from "../alpaca-client";

const CACHE_TTL_MS = 5 * 60 * 1000;

export interface RelativeStrengthRanking {
  symbol: string;
  intradayChangePct: number;
  vsSpyDelta: number;
  percentileRank: number;
  tier: "leader" | "neutral" | "laggard";
  updatedAt: string;
}

const rankingsCache = new Map<
  string,
  { timestamp: number; rankings: Map<string, RelativeStrengthRanking> }
>();

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export async function getRSRankings(
  symbols: string[],
  userId: number,
): Promise<Map<string, RelativeStrengthRanking>> {
  const stockSymbols = Array.from(
    new Set(
      symbols
        .map((symbol) => symbol.trim().toUpperCase())
        .filter((symbol) => symbol.length > 0 && !symbol.includes("/")),
    ),
  );
  if (stockSymbols.length === 0) {
    return new Map();
  }

  const cacheKey = `${userId}:${stockSymbols.slice().sort().join(",")}`;
  const now = Date.now();
  const cached = rankingsCache.get(cacheKey);
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return new Map(cached.rankings);
  }

  const snapshots = await alpaca.getStockSnapshots(Array.from(new Set([...stockSymbols, "SPY"])), userId);
  const spySnapshot = snapshots.SPY;
  const spyCurrent = spySnapshot?.latestTrade?.p ?? spySnapshot?.dailyBar?.c ?? 0;
  const spyPrev = spySnapshot?.prevDailyBar?.c ?? spySnapshot?.dailyBar?.o ?? spyCurrent;
  const spyChangePct = spyPrev > 0 ? ((spyCurrent - spyPrev) / spyPrev) * 100 : 0;
  const updatedAt = new Date().toISOString();

  const rankings = stockSymbols
    .map((symbol) => {
      const snapshot = snapshots[symbol];
      const current = snapshot?.latestTrade?.p ?? snapshot?.dailyBar?.c ?? 0;
      const prev = snapshot?.prevDailyBar?.c ?? snapshot?.dailyBar?.o ?? current;
      const intradayChangePct = prev > 0 ? ((current - prev) / prev) * 100 : 0;
      return {
        symbol,
        intradayChangePct,
        vsSpyDelta: intradayChangePct - spyChangePct,
      };
    })
    .sort((a, b) => b.vsSpyDelta - a.vsSpyDelta);

  const rankedMap = new Map<string, RelativeStrengthRanking>();
  const lastIndex = Math.max(rankings.length - 1, 1);
  rankings.forEach((row, index) => {
    const percentileRank = rankings.length === 1 ? 50 : round(((lastIndex - index) / lastIndex) * 100);
    const tier =
      percentileRank >= 80 ? "leader" : percentileRank <= 20 ? "laggard" : "neutral";
    rankedMap.set(row.symbol, {
      symbol: row.symbol,
      intradayChangePct: round(row.intradayChangePct),
      vsSpyDelta: round(row.vsSpyDelta),
      percentileRank,
      tier,
      updatedAt,
    });
  });

  rankingsCache.set(cacheKey, { timestamp: now, rankings: rankedMap });
  return new Map(rankedMap);
}
