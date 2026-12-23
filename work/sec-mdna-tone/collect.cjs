const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
require("dotenv").config({ quiet: true });
const [pilotDir, releaseDir, target] = process.argv.slice(2);
const pilotRaw = fs.readFileSync(path.join(pilotDir, "filing-events.json"));
const pilot = JSON.parse(pilotRaw);
const root = path.join(target, "original-10q");
fs.mkdirSync(root, { recursive: true });
const sha = (raw) => crypto.createHash("sha256").update(raw).digest("hex");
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
function stamp(iso) {
  const p = Object.fromEntries(
    eastern.formatToParts(new Date(iso)).map((v) => [v.type, v.value]),
  );
  return `${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
}
let nextSlot = 0;
async function download(url, location) {
  if (fs.existsSync(location)) return fs.readFileSync(location);
  const now = Date.now(),
    slot = Math.max(now, nextSlot);
  nextSlot = slot + 220;
  await new Promise((r) => setTimeout(r, slot - now));
  const res = await fetch(url, {
    headers: { "User-Agent": process.env.SEC_USER_AGENT },
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw Error(`HTTP ${res.status}: ${url}`);
  if (+res.headers.get("content-length") > 25000000)
    throw Error("Document too large");
  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.length > 25000000) throw Error("Document too large");
  fs.writeFileSync(location, raw);
  return raw;
}
function rows(c) {
  return c.form.map((form, i) => ({
    form,
    accession: c.accessionNumber[i],
    accepted: c.acceptanceDateTime[i],
    filed: c.filingDate[i],
    report: c.reportDate[i],
    document: c.primaryDocument[i],
  }));
}
async function main() {
  const tasks = [];
  for (const member of pilot.results) {
    const cik = member.identity.cik,
      sub = JSON.parse(fs.readFileSync(path.join(pilotDir, `${cik}-sub.json`)));
    let filings = rows(sub.filings.recent);
    for (const file of sub.filings.files || [])
      if (file.filingTo >= "2019-01-01" && file.filingFrom <= "2026-11-30") {
        const old = path.join(pilotDir, file.name);
        const raw = fs.existsSync(old)
          ? fs.readFileSync(old)
          : await download(
              `https://data.sec.gov/submissions/${file.name}`,
              path.join(target, file.name),
            );
        filings.push(...rows(JSON.parse(raw)));
      }
    const references = filings.filter(
      (f) =>
        f.form === "10-Q" && f.report >= "2019-01-01" && f.filed < "2020-01-02",
    );
    const selected = [...references, ...member.filings];
    const unique = new Map(selected.map((f) => [f.accession, f]));
    for (const filing of unique.values())
      tasks.push({
        id: member.member.id,
        cik,
        ...filing,
        reference: filing.filed < "2020-01-02",
      });
  }
  const results = new Array(tasks.length);
  let next = 0,
    finished = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++,
        f = tasks[i];
      const url = `https://www.sec.gov/Archives/edgar/data/${f.cik}/${f.accession.replaceAll("-", "")}/${f.document}`;
      const file = `${f.accession}.htm`;
      try {
        const cached = path.join(releaseDir, "original-10q", file),
          cover = path.join(pilotDir, `${f.accession}-cover.htm`),
          local = path.join(root, file);
        let raw, cache;
        if (fs.existsSync(cached)) {
          raw = fs.readFileSync(cached);
          cache = "release";
        } else if (fs.existsSync(cover)) {
          raw = fs.readFileSync(cover);
          cache = "pilot";
        } else {
          raw = await download(url, local);
          cache = "mdna";
        }
        const html = raw.toString("utf8");
        const ciks = [
          ...html.matchAll(
            /<ix:nonnumeric\b[^>]*\bname\s*=\s*["']dei:EntityCentralIndexKey["'][^>]*>([\s\S]*?)<\/ix:nonnumeric>/gi,
          ),
        ].map((m) => Number(m[1].replace(/<[^>]+>/g, "").trim()));
        let headerSha256;
        if (!ciks.includes(f.cik)) {
          const fullUrl = `https://www.sec.gov/Archives/edgar/data/${f.cik}/${f.accession.replaceAll("-", "")}/${f.accession}.txt`;
          const full = await download(
            fullUrl,
            path.join(root, `${f.accession}.txt`),
          );
          const text = full.toString("utf8");
          const head = text.slice(0, 20000);
          const accession = /ACCESSION NUMBER:\s*([\d-]+)/.exec(head)?.[1];
          const cik = Number(/CENTRAL INDEX KEY:\s*(\d+)/.exec(head)?.[1]);
          const form = /CONFORMED SUBMISSION TYPE:\s*([^\r\n]+)/
            .exec(head)?.[1]
            ?.trim();
          const report = /CONFORMED PERIOD OF REPORT:\s*(\d+)/.exec(head)?.[1];
          const accepted = /<ACCEPTANCE-DATETIME>(\d{14})/.exec(head)?.[1];
          const primary =
            /<DOCUMENT>\s*<TYPE>10-Q\s*<SEQUENCE>[^\r\n]+\s*<FILENAME>([^\r\n]+)/i
              .exec(text)?.[1]
              ?.trim();
          if (
            accession !== f.accession ||
            cik !== f.cik ||
            form !== "10-Q" ||
            report !== f.report.replaceAll("-", "") ||
            primary !== f.document ||
            accepted !== stamp(f.accepted)
          )
            throw Error("Original submission header identity unverified");
          headerSha256 = sha(full);
        }
        results[i] = {
          ...f,
          url,
          cache,
          sha256: sha(raw),
          ...(headerSha256 ? { headerSha256 } : {}),
          error: null,
        };
      } catch (e) {
        results[i] = { ...f, url, error: String(e.message).slice(0, 180) };
      }
      if (++finished % 50 === 0)
        console.log(`Completed ${finished}/${tasks.length}`);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  const raw = Buffer.from(
    JSON.stringify({
      pilotSha256: sha(pilotRaw),
      universeHash: pilot.universeHash,
      panel: pilot.panel,
      filings: results,
    }),
  );
  fs.writeFileSync(path.join(target, "filings.json"), raw);
  console.log(
    JSON.stringify({
      attempted: results.length,
      verified: results.filter((f) => !f.error).length,
      references: results.filter((f) => f.reference && !f.error).length,
      errors: results
        .filter((f) => f.error)
        .map((f) => ({ accession: f.accession, error: f.error })),
      sha256: sha(raw),
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
