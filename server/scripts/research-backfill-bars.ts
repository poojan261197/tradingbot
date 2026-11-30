/**
 * Backfill Alpaca OHLCV bars into the source-aware research data layer.
 *
 * Run:
 *   npm run research:backfill-bars -- --symbols AAPL,MSFT,NVDA,SPY --timeframe 5Min --start 2024-01-01 --end 2026-05-17 --source alpaca
 *   npm run research:backfill-bars -- --symbols SPY,QQQ,AAPL,MSFT,NVDA --interval 30min --start 2024-01-01 --end 2026-05-17 --source alpaca
 */
import "dotenv/config";
import { initStorage, storage } from "../storage";
import {
  backfillAlpacaResearchBars,
  normalizeResearchBarTimeframeInput,
  RESEARCH_BAR_TIMEFRAMES,
  type BackfillBarsInput,
} from "../research/bar-backfill";
import { DEFAULT_RESEARCH_BACKFILL_SYMBOLS } from "./research-backfill-universe";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function readBooleanArg(argv: string[], name: string, fallback: boolean): boolean {
  const raw = readArg(argv, name);
  if (raw == null) return fallback;
  return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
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

export function parseBackfillBarsArgs(argv = process.argv.slice(2), now = new Date()): BackfillBarsInput {
  const symbolsRaw = readArg(argv, "--symbols");
  const symbols = symbolsRaw
    ? symbolsRaw.split(",").map((symbol) => symbol.trim()).filter(Boolean)
    : DEFAULT_RESEARCH_BACKFILL_SYMBOLS;

  const timeframe = normalizeResearchBarTimeframeInput(
    readArg(argv, "--timeframe") ?? readArg(argv, "--interval") ?? "5Min",
  );
  if (!(RESEARCH_BAR_TIMEFRAMES as readonly string[]).includes(timeframe)) {
    throw new Error(`--timeframe must be one of: ${RESEARCH_BAR_TIMEFRAMES.join(", ")}`);
  }

  const lookbackDays = readPositiveIntArg(argv, "--lookback") ?? readPositiveIntArg(argv, "--lookback-days");
  const range = lookbackDays == null ? null : lookbackDateRange(lookbackDays, now);
  const start = readArg(argv, "--start") ?? range?.start ?? null;
  const end = readArg(argv, "--end") ?? range?.end ?? null;
  if (!start || !end) {
    throw new Error("Missing required --start/--end dates or --lookback days.");
  }

  const source = readArg(argv, "--source") ?? "alpaca";
  if (source !== "alpaca" && source !== "yahoo") {
    throw new Error("--source must be alpaca or yahoo.");
  }
  if (source === "yahoo" && timeframe !== "1Day") {
    throw new Error("Yahoo backfill supports --interval=1Day only.");
  }

  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("--user-id must be a positive integer.");
  }

  return {
    userId,
    symbols,
    timeframe,
    start,
    end,
    source,
    failFast: readBooleanArg(argv, "--fail-fast", false),
  };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const input = parseBackfillBarsArgs(argv);
  await initStorage();
  const report = await backfillAlpacaResearchBars(storage, {
    ...input,
    logger: (message) => console.log(message),
  });

  console.log(
    `Research bar backfill complete: source=${report.source} timeframe=${report.timeframe} ` +
    `symbols=${report.requestedSymbols.length} fetched=${report.totalFetched} upserted=${report.totalUpserted}`,
  );
  for (const row of report.succeeded) {
    console.log(
      [
        row.symbol.padEnd(12),
        row.assetType.padEnd(6),
        `fetched=${row.fetched}`,
        `upserted=${row.upserted}`,
        `first=${row.firstTimestamp ?? "--"}`,
        `last=${row.lastTimestamp ?? "--"}`,
      ].join(" | "),
    );
  }
  if (report.failed.length > 0) {
    console.log("");
    console.log("Failures:");
    for (const failure of report.failed) {
      console.log(`${failure.symbol}: ${failure.error}`);
    }
  }
}
