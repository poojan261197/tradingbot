const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
require("dotenv").config({ quiet: true });
const [source, target] = process.argv.slice(2);
if (!source || !target || !process.env.SEC_USER_AGENT)
  throw Error("Supply SEC pilot cache, destination and SEC_USER_AGENT");
fs.mkdirSync(target, { recursive: true });
const rawDir = path.join(target, "original-8k");
fs.mkdirSync(rawDir, { recursive: true });
const sha = (raw) => crypto.createHash("sha256").update(raw).digest("hex");
const read = (name) => JSON.parse(fs.readFileSync(path.join(source, name)));
const pilotRaw = fs.readFileSync(path.join(source, "filing-events.json"));
const pilot = JSON.parse(pilotRaw);
const rows = (columns) =>
  columns.form.map((form, i) => ({
    form,
    items: columns.items?.[i],
    accession: columns.accessionNumber[i],
    accepted: columns.acceptanceDateTime[i],
    filed: columns.filingDate[i],
    report: columns.reportDate[i],
    document: columns.primaryDocument[i],
  }));
const within = (m, f) =>
  f.filed >= "2020-01-02" &&
  f.filed <= "2026-11-30" &&
  (!m.end || f.filed < m.end);
const tasks = [],
  panel = [];
for (const item of pilot.results) {
  if (!item.identity) throw Error("Unverified pilot identity");
  const cik = item.identity.cik,
    m = item.member,
    sub = read(`${cik}-sub.json`);
  const history = [
    sub.filings.recent,
    ...(sub.filings.files || [])
      .filter((f) => f.filingTo >= "2020-01-02" && f.filingFrom <= "2026-11-30")
      .map((f) => read(f.name)),
  ];
  const releases = history.flatMap(rows).filter(
    (f) =>
      f.form === "8-K" &&
      within(m, f) &&
      f.items
        ?.split(",")
        .map((x) => x.trim())
        .includes("2.02"),
  );
  if (new Set(releases.map((f) => f.accession)).size !== releases.length)
    throw Error(`Duplicate release: ${m.ticker}`);
  panel.push({ member: m, cik, filings: item.filings });
  tasks.push(...releases.map((f) => ({ ...f, cik, id: m.id })));
}
tasks.sort((a, b) => a.accession.localeCompare(b.accession));
let nextSlot = 0;
async function throttle() {
  const now = Date.now(),
    slot = Math.max(now, nextSlot);
  nextSlot = slot + 220;
  await new Promise((resolve) => setTimeout(resolve, slot - now));
}
async function load(url, file) {
  if (fs.existsSync(file)) return fs.readFileSync(file);
  await throttle();
  const response = await fetch(url, {
    headers: { "User-Agent": process.env.SEC_USER_AGENT, Accept: "text/plain" },
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  if (+response.headers.get("content-length") > 25_000_000)
    throw Error("Submission exceeds bound");
  const raw = Buffer.from(await response.arrayBuffer());
  if (raw.length > 25_000_000) throw Error("Submission exceeds bound");
  fs.writeFileSync(file, raw);
  return raw;
}
const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const acceptanceStamp = (iso) => {
  const p = Object.fromEntries(
    eastern.formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return `${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
};
async function fetchOriginal(f) {
  const filename = `${f.accession}.txt`;
  const url = `https://www.sec.gov/Archives/edgar/data/${f.cik}/${f.accession.replaceAll("-", "")}/${filename}`;
  try {
    const raw = await load(url, path.join(rawDir, filename));
    const header = raw.toString("utf8", 0, Math.min(raw.length, 20000));
    const original = /ACCESSION NUMBER:\s*([\d-]+)/.exec(header)?.[1];
    const stamp = /<ACCEPTANCE-DATETIME>(\d{14})/.exec(header)?.[1];
    const form = /CONFORMED SUBMISSION TYPE:\s*([^\r\n]+)/
      .exec(header)?.[1]
      ?.trim();
    const cik = /CENTRAL INDEX KEY:\s*(\d+)/.exec(header)?.[1];
    if (
      original !== f.accession ||
      form !== "8-K" ||
      Number(cik) !== f.cik ||
      stamp !== acceptanceStamp(f.accepted)
    )
      throw Error(
        "Original accession, CIK, form or acceptance header mismatch",
      );
    return { ...f, url, sha256: sha(raw), bytes: raw.length, error: null };
  } catch (error) {
    return { ...f, url, error: String(error.message).slice(0, 180) };
  }
}
async function main() {
  console.log(
    `Fetching ${tasks.length} original Item 2.02 submissions for ${panel.length} verified identities`,
  );
  const results = new Array(tasks.length);
  let next = 0,
    finished = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await fetchOriginal(tasks[i]);
      finished++;
      if (finished % 50 === 0)
        console.log(`Completed ${finished}/${tasks.length}`);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  const artifact = {
    pilotSha256: sha(pilotRaw),
    universeHash: pilot.universeHash,
    panel,
    releases: results,
  };
  const evidence = Buffer.from(JSON.stringify(artifact));
  fs.writeFileSync(path.join(target, "releases.json"), evidence);
  console.log(
    JSON.stringify({
      panel: panel.length,
      releases: results.length,
      verified: results.filter((f) => !f.error).length,
      errors: results
        .filter((f) => f.error)
        .map((f) => ({ accession: f.accession, error: f.error })),
      sha256: sha(evidence),
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
