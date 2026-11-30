/**
 * Backfill earnings events for the research universe.
 *
 * Run:
 *   npm run research:backfill-earnings -- --lookback=365
 */
import "dotenv/config";
import { initStorage, storage } from "../storage";
import {
  fetchAlphaVantageEarningsCalendar,
  mapEarningsRecordsToResearchEvents,
  type EarningsCalendarRecord,
} from "../data/earnings-calendar";
import { DEFAULT_RESEARCH_BACKFILL_SYMBOLS } from "./research-backfill-universe";

export interface BackfillEarningsInput {
  userId: number;
  symbols: string[];
  start: string;
  end: string;
  lookbackDays?: number;
}

const NON_EARNINGS_SYMBOLS = new Set([
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "XLK",
  "XLF",
  "XLE",
  "XLI",
  "XLV",
  "XLY",
  "XLP",
  "SMH",
  "SOXL",
  "SVXY",
  "UVXY",
  "$VIX",
]);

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

function normalizeSymbols(raw: string | null): string[] {
  const source = raw
    ? raw.split(",").map((symbol) => symbol.trim()).filter(Boolean)
    : DEFAULT_RESEARCH_BACKFILL_SYMBOLS.slice(0, 50);
  return Array.from(new Set(source.map((symbol) => symbol.toUpperCase())))
    .filter((symbol) => !NON_EARNINGS_SYMBOLS.has(symbol));
}

function inRange(record: EarningsCalendarRecord, start: string, end: string): boolean {
  return record.reportedDate >= start && record.reportedDate <= end;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitMessage(message: string): boolean {
  return /rate limit|standard api call frequency|thank you for using alpha vantage|too many requests|(^|\D)429(\D|$)/i.test(message);
}

async function fetchWithBackoff(symbol: string): Promise<EarningsCalendarRecord[]> {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fetchAlphaVantageEarningsCalendar(symbol);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!isRateLimitMessage(message) || attempt === maxAttempts) throw error;
      const delayMs = Math.min(60_000, 15_000 * attempt);
      console.log(`Alpha Vantage rate limit while fetching ${symbol}; retrying in ${Math.round(delayMs / 1000)}s`);
      await sleep(delayMs);
    }
  }
  return [];
}

export function parseBackfillEarningsArgs(argv = process.argv.slice(2), now = new Date()): BackfillEarningsInput {
  const lookbackDays = readPositiveIntArg(argv, "--lookback") ?? readPositiveIntArg(argv, "--lookback-days") ?? 365;
  const range = lookbackDateRange(lookbackDays, now);
  const start = readArg(argv, "--start") ?? range.start;
  const end = readArg(argv, "--end") ?? range.end;
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("--user-id must be a positive integer.");
  }
  return {
    userId,
    symbols: normalizeSymbols(readArg(argv, "--symbols")),
    start,
    end,
    lookbackDays,
  };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const input = parseBackfillEarningsArgs(argv);
  await initStorage();

  const fetchedAt = new Date().toISOString();
  const allRecords: EarningsCalendarRecord[] = [];
  const failures: Array<{ symbol: string; error: string }> = [];

  for (const symbol of input.symbols) {
    try {
      const records = (await fetchWithBackoff(symbol)).filter((record) => inRange(record, input.start, input.end));
      allRecords.push(...records);
      console.log(`Backfilled ${symbol} earnings: ${records.length} events`);
      for (const record of records) {
        if (record.guidance === "unknown") {
          console.log(`Unknown guidance for ${record.symbol} ${record.reportedDate}; excluded from PEAD validation until classified`);
        }
      }
    } catch (error) {
      failures.push({ symbol, error: error instanceof Error ? error.message : String(error) });
      console.log(`Failed ${symbol} earnings: ${failures[failures.length - 1]!.error}`);
    }
  }

  const rows = mapEarningsRecordsToResearchEvents(input.userId, allRecords, fetchedAt);
  const upserted = rows.length > 0 ? await storage.upsertResearchEvents(input.userId, rows) : 0;
  const unknownGuidance = allRecords.filter((record) => record.guidance === "unknown").length;

  console.log(
    `Earnings backfill complete: symbols=${input.symbols.length} events=${allRecords.length} ` +
    `upserted=${upserted} unknownGuidance=${unknownGuidance} failures=${failures.length}`,
  );
  if (failures.length > 0) {
    console.log("Failures:");
    for (const failure of failures) {
      console.log(`${failure.symbol}: ${failure.error}`);
    }
  }
  if (allRecords.length === 0) {
    throw new Error("No earnings events were fetched. Check ALPHA_VANTAGE_API_KEY and provider limits.");
  }
}
