const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
require("dotenv").config({ quiet: true });
const root = process.argv[2],
  dest = process.argv[3];
const offset = Number(process.argv[4] ?? 0), count = Number(process.argv[5] ?? 24);
if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 1) throw Error("Invalid panel slice");
fs.mkdirSync(dest, { recursive: true });
const sha = (x) => crypto.createHash("sha256").update(x).digest("hex");
const json = (name, value) =>
  fs.writeFileSync(path.join(dest, name), JSON.stringify(value));
const cache = async (url, name) => {
  const file = path.join(dest, name);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  await new Promise((r) => setTimeout(r, 250));
  const res = await fetch(url, {
    headers: { "User-Agent": process.env.SEC_USER_AGENT, Accept: "*/*" },
    signal: AbortSignal.timeout(40000),
  });
  if (!res.ok) throw Error(`HTTP ${res.status}: ${url}`);
  const raw = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file, raw);
  return raw;
};
const parse = (raw) => JSON.parse(raw.toString("utf8"));
const norm = (s) =>
  s
    .toUpperCase()
    .replace(/&AMP;/g, " AND ")
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(
      /\b(INC|CORP|CORPORATION|CO|COMPANY|PLC|LTD|LIMITED|GROUP|HOLDINGS|THE)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
const pad = (c) => String(c).padStart(10, "0");
function rows(columns) {
  return (columns.form || []).map((form, i) => ({
    form,
    accession: columns.accessionNumber[i],
    accepted: columns.acceptanceDateTime[i],
    filed: columns.filingDate[i],
    report: columns.reportDate[i],
    document: columns.primaryDocument[i],
  }));
}
function tags(html, tag) {
  const re = new RegExp(
    `<ix:nonnumeric\\b[^>]*\\bname\\s*=\\s*["']dei:${tag}["'][^>]*>([\\s\\S]*?)<\\/ix:nonnumeric>`,
    "gi",
  );
  return [...html.matchAll(re)].map((m) =>
    m[1]
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .trim(),
  );
}
const dayDiff = (a, b) => (Date.parse(a) - Date.parse(b)) / 86400000;
function eps(facts, filing) {
  const q = (
    facts?.facts?.["us-gaap"]?.EarningsPerShareDiluted?.units?.["USD/shares"] ||
    []
  ).filter(
    (f) =>
      f.accn === filing.accession &&
      f.form === "10-Q" &&
      f.filed === filing.filed &&
      f.start &&
      Number.isFinite(f.val) &&
      dayDiff(f.end, f.start) >= 75 &&
      dayDiff(f.end, f.start) <= 100,
  );
  const current = q.filter((f) => f.end === filing.report),
    prior = q.filter(
      (f) =>
        dayDiff(filing.report, f.end) >= 350 &&
        dayDiff(filing.report, f.end) <= 380,
    );
  const distinct = (a) => new Set(a.map((f) => `${f.start}|${f.end}|${f.val}`));
  return distinct(current).size === 1 && distinct(prior).size === 1
    ? { current: current[0], prior: prior[0] }
    : null;
}
(async () => {
  if (!process.env.SEC_USER_AGENT) throw Error("SEC_USER_AGENT missing");
  const u = parse(fs.readFileSync(path.join(root, "universe-bars.json")));
  const panel = u.intervals
    .filter((r) => r.start <= "2020-01-02" && (!r.end || r.end > "2020-01-02"))
    .sort((a, b) =>
      sha("sec-filing-pilot-v1|" + a.id).localeCompare(
        sha("sec-filing-pilot-v1|" + b.id),
      ),
    )
    .slice(offset, offset + count)
    .map(({ bars, ...r }) => r);
  const tickers = parse(
    await cache(
      "https://www.sec.gov/files/company_tickers_exchange.json",
      "ticker-leads.json",
    ),
  ).data;
  const master = (
    await cache(
      "https://www.sec.gov/Archives/edgar/full-index/2020/QTR1/master.idx",
      "master-2020q1.idx",
    )
  )
    .toString("latin1")
    .split(/\r?\n/)
    .map((l) => l.split("|"))
    .filter(
      (a) =>
        a.length === 5 && /^\d+$/.test(a[0]) && ["10-Q", "10-K"].includes(a[2]),
    );
  const results = [];
  for (const member of panel) {
    const item = { member, identity: null, filings: [], errors: [] };
    results.push(item);
    const candidates = new Map();
    for (const [c, name, t] of tickers)
      if (t === member.ticker) candidates.set(c, name);
    for (const [c, name] of master)
      if (norm(name) === norm(member.company)) candidates.set(Number(c), name);
    try {
      for (const [cik, lead] of candidates) {
        try {
          const sub = parse(
            await cache(
              `https://data.sec.gov/submissions/CIK${pad(cik)}.json`,
              `${cik}-sub.json`,
            ),
          );
          let filings = rows(sub.filings.recent);
          for (const file of sub.filings.files || [])
            if (
              file.filingTo >= "2020-01-02" &&
              file.filingFrom <= "2026-11-30"
            )
              filings.push(
                ...rows(
                  parse(
                    await cache(
                      `https://data.sec.gov/submissions/${file.name}`,
                      file.name,
                    ),
                  ),
                ),
              );
          filings = filings
            .filter(
              (f) =>
                f.form === "10-Q" &&
                f.filed >= "2020-01-02" && f.filed >= member.start &&
                f.filed <= "2026-11-30" &&
                (!member.end || f.filed < member.end),
            )
            .sort((a, b) => a.filed.localeCompare(b.filed));
          if (!filings.length) throw Error("no original 10-Q during interval");
          const checks = [];
          for (const f of [
            ...new Map(
              [filings[0], filings.at(-1)].map((f) => [f.accession, f]),
            ).values(),
          ]) {
            const url = `https://www.sec.gov/Archives/edgar/data/${cik}/${f.accession.replaceAll("-", "")}/${f.document}`;
            const raw = await cache(url, `${f.accession}-cover.htm`);
            const html = raw.toString("utf8");
            const symbols = tags(html, "TradingSymbol"),
              ciks = tags(html, "EntityCentralIndexKey"),
              names = tags(html, "EntityRegistrantName");
            checks.push({
              accession: f.accession,
              url,
              sha256: sha(raw),
              symbols,
              ciks,
              names,
            });
            if (
              !symbols.includes(member.ticker) ||
              !ciks.some((c) => Number(c) === cik)
            )
              throw Error(
                `cover identity not verified: ${JSON.stringify(checks.at(-1))}`,
              );
          }
          const raw = await cache(
            `https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(cik)}.json`,
            `${cik}-facts.json`,
          );
          const facts = parse(raw);
          if (Number(facts.cik) !== cik) throw Error("CIK mismatch");
          item.identity = {
            cik,
            lead,
            secName: sub.name,
            checks,
            factsSha256: sha(raw),
          };
          item.filings = filings.map((f) => ({ ...f, eps: eps(facts, f) }));
          break;
        } catch (e) {
          item.errors.push(String(e.message).slice(0, 500));
        }
      }
    } catch (e) {
      item.errors.push(String(e.message).slice(0, 500));
    }
    if (!candidates.size) item.errors.push("no historical or current CIK lead");
    console.log(
      `${member.ticker}: ${item.identity?.cik ?? "unresolved"}, ${item.filings.length} filings, ${item.filings.filter((f) => f.eps).length} exact pairs`,
    );
    json("filing-events.json", {
      universeHash: u.coverage.snapshot_hash,
      panel,
      results,
    });
  }
  console.log(
    JSON.stringify({
      panel: panel.length,
      verified: results.filter((r) => r.identity).length,
      filings: results.reduce((n, r) => n + r.filings.length, 0),
      pairs: results.reduce(
        (n, r) => n + r.filings.filter((f) => f.eps).length,
        0,
      ),
      unresolved: results
        .filter((r) => !r.identity)
        .map((r) => ({ ticker: r.member.ticker, errors: r.errors })),
      sha256: sha(fs.readFileSync(path.join(dest, "filing-events.json"))),
    }),
  );
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
