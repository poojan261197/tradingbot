import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { initStorage } from "../../server/storage";
import { getStockBarsRange, type StockBar } from "../../server/alpaca-client";

type Terms = { security_id: string; effective_date: string; kind: string; cash_per_share: number;
  successors: { symbol: string; ratio: number }[]; contingent_right?: unknown; uncertainty: string };
type Interval = { id: string; ticker: string; bars: [number, number, number][] };
const [universeFile, output, termsFile] = process.argv.slice(2);
if (!output) throw new Error("Supply assembled universe and terminal evidence path");
const universeRaw = readFileSync(universeFile);
const universe = JSON.parse(universeRaw.toString()) as { dates: string[]; intervals: Interval[] };
const termsRaw = readFileSync(termsFile ?? new URL("./verified-held-events.json", import.meta.url));
const terms = JSON.parse(termsRaw.toString()).events as Terms[];
const byId = new Map(universe.intervals.map(row => [row.id, row]));
const dateIndex = new Map(universe.dates.map((day, i) => [day, i]));
const offset = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const executable = (bar: StockBar) => Number.isFinite(bar.o) && bar.o > 0 && Number.isFinite(bar.c) && bar.c > 0 && bar.v > 0 && bar.n > 0;
await initStorage();
const marks = [], failures = [];
for (const event of terms) {
  try {
    const interval = byId.get(event.security_id);
    if (!interval) throw new Error("No interval");
    const day = event.effective_date, i = dateIndex.get(day);
    if (i == null || i + 1 >= universe.dates.length) throw new Error("Event outside calendar");
    const sameDay = event.kind === "rename" || event.kind === "index_removal_continues_trading";
    const settle = universe.dates[i + (sameDay ? 0 : 1)]; // explicitly assumed availability, not broker-confirmed
    const rawBefore = (await getStockBarsRange([interval.ticker], "1Day", offset(day, -14) + "T00:00:00Z",
      offset(day, -1) + "T23:59:59Z", 1, { feed: "sip", adjustment: "raw", asof: offset(day, -1) }))
      .get(interval.ticker)?.filter(executable).at(-1);
    if (!rawBefore) throw new Error("No prior raw mark");
    const lastDate = rawBefore.t.slice(0, 10);
    const adjusted = interval.bars.find(([index]) => universe.dates[index] === lastDate)?.[2];
    if (!adjusted || !Number.isFinite(adjusted)) throw new Error("No corresponding adjusted mark");
    const successorMarks = [];
    for (const leg of event.successors) {
      const candidates = (await getStockBarsRange([leg.symbol], "1Day", settle + "T00:00:00Z",
        offset(settle, 10) + "T23:59:59Z", 1, { feed: "sip", adjustment: "raw", asof: settle }))
        .get(leg.symbol)?.filter(executable) ?? [];
      const bar = candidates.find(b => b.t.slice(0, 10) >= settle && dateIndex.has(b.t.slice(0, 10)));
      if (!bar) throw new Error("No executable successor mark: " + leg.symbol);
      successorMarks.push({ ...leg, date: bar.t.slice(0, 10), price: bar.o });
    }
    const available = [settle, ...successorMarks.map(s => s.date)].sort().at(-1)!;
    marks.push({ event, previousDate: lastDate, previousRawClose: rawBefore.c, previousAdjustedClose: adjusted,
      rawSharesPerAdjustedShare: adjusted / rawBefore.c, assumedSettlementDate: settle,
      availableDate: available, successorMarks });
  } catch (error) {
    failures.push({ id: event.security_id, reason: error instanceof Error ? error.message : String(error) });
  }
}
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const evidence = { universeSha256: hash(universeRaw), termsSha256: hash(termsRaw), marks, failures,
  assumption: "One regular session after transaction event for cash and stock mergers/spin-offs; same day for simple renames and ordinary index removal. The cash credit timing and corporate-action settlement are not broker verified." };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ marks: marks.length, failures, dates: marks.map(m => ({ id: m.event.security_id, prior: m.previousDate, available: m.availableDate })) }, null, 2));
