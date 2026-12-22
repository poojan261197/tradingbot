import "dotenv/config";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { initStorage } from "../../server/storage";
import { getAlpacaCredentialsForUserOrThrow } from "../../server/alpaca-client";

type Job = { id: string; ticker: string; end_date: string };
const directory = process.argv[2];
if (!directory) throw new Error("Supply external membership evidence directory");
const planRaw = readFileSync(resolve(directory, "universe-plan.json"));
const planHash = createHash("sha256").update(planRaw).digest("hex");
const plan = JSON.parse(planRaw.toString()) as { end: string; jobs: Job[] };
const target = resolve(directory, "terminal-actions-" + planHash.slice(0, 12));
mkdirSync(target, { recursive: true });
const grouped = new Map<string, Job[]>();
for (const job of plan.jobs.filter(j => j.end_date && j.end_date <= plan.end)) {
  const month = job.end_date.slice(0, 7);
  grouped.set(month, [...(grouped.get(month) ?? []), job]);
}
const offset = (day: string, days: number) => new Date(Date.parse(day + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
await initStorage();
const { key, secret } = await getAlpacaCredentialsForUserOrThrow(1);
const headers = { "APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret };
let calls = 0, cached = 0, saved = 0;
const failures: string[] = [];
for (const [month, unsorted] of [...grouped].sort(([a],[b]) => a.localeCompare(b))) {
  const jobs = unsorted.sort((a,b) => a.id.localeCompare(b.id));
  for (let i = 0; i < jobs.length; i += 20) {
    const group = jobs.slice(i, i + 20), path = resolve(target, month + "-" + i + ".json");
    if (existsSync(path)) { cached++; continue; }
    const dates = group.map(j => j.end_date).sort();
    const params = new URLSearchParams({ symbols: [...new Set(group.map(j => j.ticker))].join(","),
      start: offset(dates[0], -60), end: offset(dates.at(-1)!, 90), limit: "1000", data_quality: "all" });
    const pages = [];
    try {
      let token: string | undefined;
      do {
        if (token) params.set("page_token", token);
        let response: Response | undefined;
        for (let attempt = 0; attempt < 4; attempt++) {
          await delay(550);
          calls++;
          response = await fetch("https://data.alpaca.markets/v1/corporate-actions?" + params, { headers, signal: AbortSignal.timeout(20_000) });
          if (response.ok || (response.status !== 429 && response.status < 500)) break;
          await delay(Math.min(30_000, 1000 * Math.max(2 ** attempt, Number(response.headers.get("retry-after") ?? 0))));
        }
        if (!response?.ok) throw new Error("HTTP " + response?.status);
        const body = await response.json();
        pages.push(body);
        token = body.next_page_token ?? undefined;
      } while (token);
      writeFileSync(path + ".tmp", JSON.stringify({ planHash, jobs: group, params: Object.fromEntries(params),
        fetchedAt: new Date().toISOString(), pages }));
      renameSync(path + ".tmp", path);
      saved++;
    } catch (error) {
      failures.push(month + "-" + i + ": " + (error instanceof Error ? error.message : String(error)));
    }
  }
}
const summary = { target, intervals: [...grouped.values()].reduce((sum, jobs) => sum + jobs.length, 0), calls, saved, cached, failures };
writeFileSync(resolve(target, "last-run.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
