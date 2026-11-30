import "dotenv/config";
import { initStorage, storage } from "../storage";
import { backfillAlpacaResearchBars } from "../research/bar-backfill";
import { compareDailyCloses } from "../research/daily-bar-integrity";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const end = readArg(argv, "--end") ?? ymd(new Date());
  const start = readArg(argv, "--start") ?? "2010-01-01";
  const symbols = (readArg(argv, "--symbols") ?? "SPY,QQQ,IWM")
    .split(",").map((symbol) => symbol.trim().toUpperCase()).filter(Boolean);
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");

  await initStorage();
  const input = {
    userId,
    symbols,
    timeframe: "1Day",
    start,
    end,
    logger: (message: string) => console.log(message),
  } as const;
  const alpaca = await backfillAlpacaResearchBars(storage, { ...input, source: "alpaca" });
  const yahoo = await backfillAlpacaResearchBars(storage, { ...input, source: "yahoo", failFast: true });
  console.log(`Daily repair source results: alpaca fetched=${alpaca.totalFetched} failed=${alpaca.failed.length}; yahoo fetched=${yahoo.totalFetched} failed=${yahoo.failed.length}`);
  for (const failure of alpaca.failed) console.warn(`Alpaca ${failure.symbol}: ${failure.error}`);

  for (const symbol of symbols) {
    const [alpacaRows, yahooRows] = await Promise.all([
      storage.getResearchMarketBars(userId, { symbol, timeframe: "1Day", source: "alpaca", startIso: `${start}T00:00:00.000Z`, endIso: `${end}T23:59:59.999Z` }),
      storage.getResearchMarketBars(userId, { symbol, timeframe: "1Day", source: "yahoo", startIso: `${start}T00:00:00.000Z`, endIso: `${end}T23:59:59.999Z` }),
    ]);
    const comparison = compareDailyCloses(
      alpacaRows.map((bar) => ({ t: bar.timestamp, c: Number(bar.close) })),
      yahooRows.map((bar) => ({ t: bar.timestamp, c: Number(bar.close) })),
    );
    console.log(`${symbol}: alpaca=${alpacaRows.length} yahoo=${yahooRows.length} overlap=${comparison.overlappingDays} divergences_gt_0.5pct=${comparison.divergenceDays.length} max_diff_pct=${(comparison.maxDifferencePct * 100).toFixed(4)}`);
  }
  if (yahoo.failed.length > 0) throw new Error(`Yahoo daily repair failed: ${yahoo.failed.map((row) => `${row.symbol}: ${row.error}`).join("; ")}`);
}

void main().catch((error: unknown) => {
  console.error("[research:repair-daily-bars]", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
