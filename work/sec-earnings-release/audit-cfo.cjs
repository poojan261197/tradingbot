const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
require("dotenv").config({ quiet: true });
const [pilotDir, target] = process.argv.slice(2);
const pilot = JSON.parse(
  fs.readFileSync(path.join(pilotDir, "filing-events.json")),
);
const audit = JSON.parse(
  fs.readFileSync(path.join(target, "disclosure-audit.json")),
);
const dir = path.join(target, "original-10q");
fs.mkdirSync(dir, { recursive: true });
async function main() {
  const checks = [];
  for (const link of audit.links.filter((l) => l.reason === "eligible")) {
    const member = pilot.results.find((p) => p.member.id === link.id);
    const filing = member.filings.find((f) => f.accession === link.accession);
    const cik = member.identity.cik;
    const url = `https://www.sec.gov/Archives/edgar/data/${cik}/${link.accession.replaceAll("-", "")}/${filing.document}`;
    const existing = path.join(pilotDir, `${link.accession}-cover.htm`);
    const local = path.join(dir, `${link.accession}.htm`);
    try {
      if (!fs.existsSync(local)) {
        if (fs.existsSync(existing)) fs.copyFileSync(existing, local);
        else {
          await new Promise((r) => setTimeout(r, 200));
          const res = await fetch(url, {
            headers: { "User-Agent": process.env.SEC_USER_AGENT },
            signal: AbortSignal.timeout(45000),
          });
          if (!res.ok) throw Error(`HTTP ${res.status}`);
          fs.writeFileSync(local, Buffer.from(await res.arrayBuffer()));
        }
      }
      const raw = fs.readFileSync(local);
      checks.push({
        accession: link.accession,
        cik,
        url,
        sha256: crypto.createHash("sha256").update(raw).digest("hex"),
        error: null,
      });
    } catch (error) {
      checks.push({
        accession: link.accession,
        cik,
        url,
        error: String(error.message).slice(0, 160),
      });
    }
  }
  fs.writeFileSync(
    path.join(target, "cfo-primary-sources.json"),
    JSON.stringify(checks),
  );
  console.log(
    JSON.stringify({
      attempted: checks.length,
      downloaded: checks.filter((c) => !c.error).length,
      errors: checks.filter((c) => c.error),
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
