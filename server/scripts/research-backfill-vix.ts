/**
 * Backfill VIX/SVXY/UVXY bars into the research market bar table.
 *
 * Run:
 *   npm run research:backfill-vix -- --lookback=365
 */
import "dotenv/config";
import { initStorage, storage } from "../storage";
import { fetchYahooVixDailyBars, mapVixBarsToResearchRows } from "../data/vix-feed";
import { backfillAlpacaResearchBars } from "../research/bar-backfill";

export interface BackfillVixInput {
  userId: number;
  start: string;
  end: string;
  lookbackDays?: number;
}

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function readPositiveIntArg(argv: string[], name: string): number | null {
  const raw = readArg(argv, name);
  if (raw == null) return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function utcYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function lookbackDateRange(lookbackDays: number, now: Date): { start: string; end: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - lookbackDays);
  return {
    start: utcYmd(start),
    end: utcYmd(end),
  };
}

export function parseBackfillVixArgs(argv = process.argv.slice(2), now = new Date()): BackfillVixInput {
  const lookbackDays = readPositiveIntArg(argv, "--lookback") ?? readPositiveIntArg(argv, "--lookback-days") ?? 365;
  const range = lookbackDateRange(lookbackDays, now);
  const start = readArg(argv, "--start") ?? range.start;
  const end = readArg(argv, "--end") ?? range.end;
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("--user-id must be a positive integer.");
  }
  return { userId, start, end, lookbackDays };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const input = parseBackfillVixArgs(argv);
  await initStorage();

  const fetchedAt = new Date().toISOString();
  const vixBars = await fetchYahooVixDailyBars({ symbol: "^VIX", start: input.start, end: input.end });
  const vixRows = mapVixBarsToResearchRows(input.userId, vixBars, fetchedAt, "$VIX");
  const vixUpserted = await storage.upsertResearchMarketBars(input.userId, vixRows);
  console.log(`Backfilled $VIX 1day: ${vixRows.length} bars (upserted=${vixUpserted})`);

  const alpacaReport = await backfillAlpacaResearchBars(storage, {
    userId: input.userId,
    symbols: ["SVXY", "UVXY"],
    timeframe: "1Day",
    start: input.start,
    end: input.end,
    source: "alpaca",
    logger: (message) => console.log(message),
  });

  const storedVixRows = await storage.getResearchMarketBars(input.userId, {
    symbol: "$VIX",
    timeframe: "1Day",
    source: "yahoo",
    startIso: `${input.start}T00:00:00.000Z`,
    endIso: `${input.end}T23:59:59.999Z`,
  });
  console.log(
    `VIX verification: rows=${storedVixRows.length} earliest=${storedVixRows[0]?.timestamp ?? "--"} ` +
    `latest=${storedVixRows[storedVixRows.length - 1]?.timestamp ?? "--"}`,
  );
  console.log(
    `Tradeable volatility ETFs: fetched=${alpacaReport.totalFetched} upserted=${alpacaReport.totalUpserted} ` +
    `failures=${alpacaReport.failed.length}`,
  );

  if (storedVixRows.length < 250) {
    throw new Error(`Expected at least 250 trading days of $VIX data, found ${storedVixRows.length}.`);
  }
  if (alpacaReport.failed.length > 0) {
    throw new Error(`Failed to backfill volatility ETFs: ${alpacaReport.failed.map((row) => `${row.symbol}: ${row.error}`).join("; ")}`);
  }
}
