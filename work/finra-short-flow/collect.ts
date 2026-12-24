import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [universeFile, cache, output] = process.argv.slice(2);
if (!output) throw Error("Supply historical membership snapshot, raw file cache and output");
const raw = readFileSync(universeFile);
const universe = JSON.parse(raw.toString()) as { dates: string[]; intervals: { ticker: string; start: string; end: string }[] };
const { dates, intervals } = universe;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function monday(day: string) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}
const indices = dates.flatMap((day, i) => day >= "2019-07-01" &&
  (day === "2020-01-02" || day === "2026-01-02" || monday(day) !== monday(dates[i - 1])) ? [i] : []);
mkdirSync(cache, { recursive: true });
const aliases: Record<string, string> = { "BF.B": "BF/B", "BRK.B": "BRK/B" };
const observations = [], failures = [];
for (const i of indices) {
  const decisionDate = dates[i], observedDate = dates[i - 1];
  const tradeDate = observedDate.replaceAll("-", "");
  const file = join(cache, "CNMSshvol" + tradeDate + ".txt");
  try {
    if (!existsSync(file)) {
      const response = await fetch("https://cdn.finra.org/equity/regsho/daily/CNMSshvol" + tradeDate + ".txt");
      if (!response.ok) throw Error("HTTP " + response.status);
      const bytes = Buffer.from(await response.arrayBuffer());
      writeFileSync(file, bytes);
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const bytes = readFileSync(file);
    const lines = bytes.toString().trim().split(/\r?\n/);
    if (lines[0] !== "Date|Symbol|ShortVolume|ShortExemptVolume|TotalVolume|Market" ||
      Number(lines.at(-1)) !== lines.length - 2) throw Error("File layout or trailer mismatch");
    const members = new Set(intervals.filter(row => row.start <= observedDate && (!row.end || observedDate < row.end))
      .map(row => aliases[row.ticker] ?? row.ticker));
    let shortVolume = 0, totalVolume = 0;
    const present = new Set<string>();
    for (const line of lines.slice(1, -1)) {
      const [day, symbol, short, exempt, total] = line.split("|");
      if (day !== tradeDate) throw Error("Trade-date mismatch");
      if (!members.has(symbol)) continue;
      const sv = Number(short), ev = Number(exempt), tv = Number(total);
      if (present.has(symbol) || ![sv, ev, tv].every(Number.isFinite) ||
        !(sv >= 0 && ev >= 0 && ev <= sv && sv <= tv && tv > 0)) throw Error("Invalid member volume " + symbol);
      present.add(symbol);
      shortVolume += sv;
      totalVolume += tv;
    }
    if (!members.size || totalVolume <= 0) throw Error("Empty membership or volume");
    observations.push({ decisionDate, observedDate, shortVolume, totalVolume, members: members.size,
      matched: present.size, missing: [...members].filter(symbol => !present.has(symbol)), fileSha256: hash(bytes) });
  } catch (error) {
    failures.push({ decisionDate, observedDate, reason: error instanceof Error ? error.message : String(error) });
  }
  if ((observations.length + failures.length) % 50 === 0) console.log("Processed " + (observations.length + failures.length) + " / " + indices.length);
}
const evidence = { membershipSha256: hash(raw), expected: indices.length, observations, failures };
writeFileSync(output, JSON.stringify(evidence));
console.log(JSON.stringify({ expected: indices.length, observations: observations.length, failures,
  minCoverage: Math.min(...observations.map(o => o.matched / o.members)),
  under98: observations.filter(o => o.matched / o.members < .98).length }));
