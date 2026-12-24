import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [universeFile, sourceFile, rawDirectory, output, replayFile] = process.argv.slice(2);
if (!output) throw Error("Supply universe, aggregate source, FINRA raw directory and output");
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const universeRaw = readFileSync(universeFile), sourceRaw = readFileSync(sourceFile);
const universe = JSON.parse(universeRaw.toString()) as {
  dates: string[]; intervals: { id: string; ticker: string; start: string; end: string; bars: [number, number, number][] }[];
};
const source = JSON.parse(sourceRaw.toString()) as {
  membershipSha256: string; failures: unknown[];
  observations: { decisionDate: string; observedDate: string; members: number; matched: number;
    shortVolume: number; totalVolume: number; fileSha256: string }[];
};
if (source.membershipSha256 !== hash(universeRaw) || source.failures.length) throw Error("Source hash or coverage mismatch");
const aliases: Record<string, string> = { "BF.B": "BF/B", "BRK.B": "BRK/B" };
const rows = source.observations.filter(row => row.decisionDate >= "2020-01-02").map(row => {
  const day = row.observedDate.replaceAll("-", "");
  const raw = readFileSync(join(rawDirectory, "CNMSshvol" + day + ".txt"));
  if (hash(raw) !== row.fileSha256) throw Error("Raw hash mismatch " + day);
  const members = new Map(universe.intervals
    .filter(s => s.start <= row.observedDate && (!s.end || row.observedDate < s.end))
    .map(s => [aliases[s.ticker] ?? s.ticker, s.id]));
  const lines = raw.toString().trim().split(/\r?\n/);
  if (lines[0] !== "Date|Symbol|ShortVolume|ShortExemptVolume|TotalVolume|Market" ||
    lines.length - 2 !== Number(lines.at(-1))) throw Error("Layout mismatch " + day);
  const scores = new Map<string, number>();
  let shortSum = 0, totalSum = 0;
  for (const line of lines.slice(1, -1)) {
    const [date, symbol, short, exempt, total] = line.split("|");
    if (date !== day) throw Error("Trade-date mismatch");
    const id = members.get(symbol);
    if (!id) continue;
    const sv = Number(short), ev = Number(exempt), tv = Number(total);
    if (scores.has(id) || ![sv, ev, tv].every(Number.isFinite) ||
      !(sv >= 0 && ev >= 0 && ev <= sv && sv <= tv && tv > 0)) throw Error("Invalid member volume " + symbol);
    scores.set(id, sv / tv);
    shortSum += sv;
    totalSum += tv;
  }
  if (row.members !== members.size || row.matched !== scores.size || row.shortVolume !== shortSum ||
    row.totalVolume !== totalSum || scores.size / members.size < .98) throw Error("Aggregate source mismatch " + day);
  return { decisionDate: row.decisionDate, observedDate: row.observedDate, members: members.size,
    scores: [...scores], fileSha256: row.fileSha256 };
});
let checkedDecisions = 0;
if (replayFile) {
  const replay = JSON.parse(readFileSync(replayFile, "utf8")) as {
    results: { decisions: { date: string; selected: string[]; eligible: number }[] }[];
  };
  const decisions = replay.results[0].decisions;
  const byDate = new Map(rows.map(row => [row.decisionDate, row]));
  const indices = new Map(universe.dates.map((day, i) => [day, i]));
  const marks = new Map(universe.intervals.map(s => [s.id, new Set(s.bars.map(bar => bar[0]))]));
  for (const decision of decisions) {
    const row = byDate.get(decision.date);
    if (!row) throw Error("Missing decision source " + decision.date);
    const prior = indices.get(row.observedDate)!;
    const eligible = row.scores.filter(([id]) => marks.get(id)?.has(prior));
    const sorted = eligible.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    if (decision.eligible !== eligible.length ||
      JSON.stringify(decision.selected) !== JSON.stringify(sorted.slice(0, 20).map(row => row[0]))) {
      throw Error("Selection mismatch " + decision.date);
    }
    checkedDecisions++;
  }
}
const evidence = { universeSha256: hash(universeRaw), sourceSha256: hash(sourceRaw), rows };
writeFileSync(output, JSON.stringify(evidence));
console.log(JSON.stringify({ dates: rows.length, scores: rows.reduce((sum, row) => sum + row.scores.length, 0),
  minCoverage: Math.min(...rows.map(row => row.scores.length / row.members)), checkedDecisions }));
