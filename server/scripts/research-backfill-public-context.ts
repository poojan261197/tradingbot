/** Backfill SEC, ALFRED, GDELT, BLS/BEA, and CFTC point-in-time context. */
import "dotenv/config";
import { fileURLToPath } from "url";
import { initStorage, storage } from "../storage";
import { backfillPublicContext, PUBLIC_CONTEXT_SOURCES, type PublicContextBackfillInput } from "../research/public-context-backfill";

function arg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((value) => value.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function list(value: string | null): string[] | undefined {
  return value?.split(",").map((item) => item.trim()).filter(Boolean);
}

export function parseArgs(argv = process.argv.slice(2)): PublicContextBackfillInput {
  const start = arg(argv, "--start"); const end = arg(argv, "--end");
  if (!start || !end) throw new Error("Missing required --start and --end dates.");
  const userId = Number(arg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  const sources = list(arg(argv, "--sources"));
  for (const source of sources ?? []) if (!(PUBLIC_CONTEXT_SOURCES as readonly string[]).includes(source)) {
    throw new Error(`Unsupported source ${source}. Use ${PUBLIC_CONTEXT_SOURCES.join(",")}.`);
  }
  return { userId, start, end, sources: sources as PublicContextBackfillInput["sources"], symbols: list(arg(argv, "--symbols")),
    gdeltQuery: arg(argv, "--gdelt-query") ?? undefined, alfredSeries: list(arg(argv, "--alfred-series")),
    cftcMarkets: list(arg(argv, "--cftc-markets")) };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  await initStorage();
  const report = await backfillPublicContext(storage, parseArgs(argv));
  console.log(`Public context complete: upserted=${report.upserted} built=${report.rowsBuilt} providers=${report.attemptedProviders.join(",")} counts=${JSON.stringify(report.sourceCounts)}`);
  for (const error of report.errors) console.log(`provider error ${error.provider}: ${error.message}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => { console.error("[research:backfill-public-context]", error instanceof Error ? error.message : String(error)); process.exit(1); });
}
