/**
 * Backfill source-aware research events for earnings and macro catalyst slicing.
 *
 * Run:
 *   npm.cmd run research:backfill-events -- --start 2022-01-01 --end 2026-05-17 --symbols AAPL,MSFT
 */
import "dotenv/config";
import { fileURLToPath } from "url";
import { initStorage, storage } from "../storage";
import { backfillResearchEvents, type BackfillEventsInput } from "../research/event-backfill";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

export function parseEventBackfillArgs(argv = process.argv.slice(2)): BackfillEventsInput {
  const start = readArg(argv, "--start");
  const end = readArg(argv, "--end");
  if (!start || !end) throw new Error("Missing required --start and --end dates.");
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  const symbolsRaw = readArg(argv, "--symbols");
  const sourcesRaw = readArg(argv, "--sources");
  const sources = sourcesRaw?.split(",").map((source) => source.trim()).filter(Boolean) ?? undefined;
  const allowedSources = new Set(["finnhub", "fmp", "manual"]);
  for (const source of sources ?? []) {
    if (!allowedSources.has(source)) {
      throw new Error(`Unsupported --sources value: ${source}. Use finnhub, fmp, or manual.`);
    }
  }
  return {
    userId,
    start,
    end,
    symbols: symbolsRaw?.split(",").map((symbol) => symbol.trim()).filter(Boolean) ?? [],
    sources: sources as BackfillEventsInput["sources"],
  };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const input = parseEventBackfillArgs(argv);
  await initStorage();
  const report = await backfillResearchEvents(storage, input);
  console.log(
    `Event backfill complete: upserted=${report.upserted} rowsBuilt=${report.rowsBuilt} providers=${report.attemptedProviders.join(",") || "none"}`,
  );
  for (const error of report.errors) {
    console.log(`provider error ${error.provider}: ${error.message}`);
  }
}

const invokedPath = process.argv[1] ? fileURLToPath(import.meta.url) === process.argv[1] : false;
if (invokedPath) {
  main().catch((error) => {
    console.error("[research:backfill-events]", error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
