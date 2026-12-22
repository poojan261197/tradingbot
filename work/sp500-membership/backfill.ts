import "dotenv/config";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { initStorage } from "../../server/storage";
import { getStockBarsRange, type StockBar } from "../../server/alpaca-client";

type Job = { id: string; ticker: string; company: string; start_date: string; end_date: string;
  asof: string; query_start: string; query_end: string; membership_dates: string[] };
type Plan = { source_commit: string; jobs: Job[]; batches: { asof: string; start: string; end: string; ids: string[] }[] };
type Snapshot = { planHash: string; job: Job; fetchedAt: string; feed: "sip"; adjustment: "all"; bars: StockBar[] };
const [directory, maxBatchesArg] = process.argv.slice(2);
if (!directory) throw new Error("Supply the external membership evidence directory");
const maxBatches = maxBatchesArg ? Number(maxBatchesArg) : Infinity;
if (!(maxBatches > 0)) throw new Error("Invalid batch limit");
const planRaw = readFileSync(resolve(directory, "universe-plan.json"));
const plan = JSON.parse(planRaw.toString()) as Plan;
const planHash = createHash("sha256").update(planRaw).digest("hex");
const target = resolve(directory, "daily-adjusted-" + planHash.slice(0, 12));
mkdirSync(target, { recursive: true });
const jobs = new Map(plan.jobs.map(job => [job.id, job]));
const filename = (id: string) => resolve(target, encodeURIComponent(id) + ".json");
const completed = (job: Job) => {
  if (!existsSync(filename(job.id))) return false;
  const existing = JSON.parse(readFileSync(filename(job.id), "utf8")) as Snapshot;
  if (existing.planHash !== planHash || existing.job.id !== job.id || !Array.isArray(existing.bars)) throw new Error("Incompatible cache: " + job.id);
  return true;
};
const save = (path: string, value: unknown) => {
  writeFileSync(path + ".tmp", JSON.stringify(value));
  renameSync(path + ".tmp", path);
};
await initStorage();
let attempts = 0, saved = 0;
const failures: { id: string; error: string }[] = [];
for (const batch of plan.batches) {
  const missing = batch.ids.map(id => jobs.get(id)!).filter(job => !completed(job));
  if (!missing.length) continue;
  if (attempts >= maxBatches) break;
  attempts++;
  try {
    const symbols = missing.map(job => job.ticker);
    if (new Set(symbols).size !== symbols.length) throw new Error("Duplicate symbol within same anchor batch");
    const bars = await getStockBarsRange(symbols, "1Day", batch.start + "T00:00:00Z",
      batch.end + "T23:59:59Z", 1, { feed: "sip", adjustment: "all", asof: batch.asof });
    for (const job of missing) {
      const rows = bars.get(job.ticker) ?? [];
      if (!rows.length) { failures.push({ id: job.id, error: "No data returned" }); continue; }
      const snapshot: Snapshot = { planHash, job, fetchedAt: new Date().toISOString(), feed: "sip", adjustment: "all", bars: rows };
      save(filename(job.id), snapshot);
      saved++;
    }
  } catch (error) {
    for (const job of missing.filter(j => !completed(j))) failures.push({ id: job.id, error: error instanceof Error ? error.message : String(error) });
  }
  if (attempts % 10 === 0) console.log(JSON.stringify({ attempts, saved, failures: failures.length }));
}
save(resolve(target, "last-run.json"), { planHash, attempts, saved, failures });
console.log(JSON.stringify({ target, attempts, saved, cached: plan.jobs.filter(completed).length, intervals: plan.jobs.length, failures }, null, 2));
