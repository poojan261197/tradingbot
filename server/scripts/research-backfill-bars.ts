/**
 * Backfill Alpaca OHLCV bars into the source-aware research data layer.
 *
 * Run:
 *   npm run research:backfill-bars -- --symbols AAPL,MSFT,NVDA,SPY --timeframe 5Min --start 2024-01-01 --end 2026-05-17 --source alpaca
 */
import "dotenv/config";
import { fileURLToPath } from "url";
import { initStorage, storage } from "../storage";
import {
  backfillAlpacaResearchBars,
  RESEARCH_BAR_TIMEFRAMES,
  type BackfillBarsInput,
} from "../research/bar-backfill";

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

export function parseBackfillBarsArgs(argv = process.argv.slice(2)): BackfillBarsInput {
  const symbolsRaw = readArg(argv, "--symbols");
  if (!symbolsRaw) {
    throw new Error("Missing required --symbols AAPL,MSFT,...");
  }
  const symbols = symbolsRaw.split(",").map((symbol) => symbol.trim()).filter(Boolean);

  const timeframe = readArg(argv, "--timeframe") ?? "5Min";
  if (!(RESEARCH_BAR_TIMEFRAMES as readonly string[]).includes(timeframe)) {
    throw new Error(`--timeframe must be one of: ${RESEARCH_BAR_TIMEFRAMES.join(", ")}`);
  }

  const start = readArg(argv, "--start");
  const end = readArg(argv, "--end");
  if (!start || !end) {
    throw new Error("Missing required --start and --end dates.");
  }

  const source = readArg(argv, "--source") ?? "alpaca";
  if (source !== "alpaca") {
    throw new Error("Only --source alpaca is supported for this backfill command.");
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
  const report = await backfillAlpacaResearchBars(storage, input);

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

const invokedPath = process.argv[1] ? fileURLToPath(import.meta.url) === process.argv[1] : false;
if (invokedPath) {
  main().catch((error) => {
    console.error("[research:backfill-bars]", error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
