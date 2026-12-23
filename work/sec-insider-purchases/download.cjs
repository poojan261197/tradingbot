const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
require("dotenv").config({ quiet: true });
const destination = process.argv[2];
fs.mkdirSync(destination, { recursive: true });
const headers = { "User-Agent": process.env.SEC_USER_AGENT };
async function get(url) {
  await new Promise(resolve => setTimeout(resolve, 300));
  const response = await fetch(url, {headers, signal: AbortSignal.timeout(120000)});
  if (!response.ok) throw Error(`HTTP ${response.status}: ${url}`);
  return Buffer.from(await response.arrayBuffer());
}
async function main() {
  const host = "https://www.sec.gov";
  const page = await get(host + "/data-research/sec-markets-data/insider-transactions-data-sets");
  const links = [...page.toString().matchAll(/href="([^"]+_form345\.zip)"/g)]
    .map(m => m[1]).filter(url => /20(2[0-6])q/.test(url)).sort();
  if (links.length !== 27 || new Set(links).size !== 27) throw Error("Incomplete archive list");
  const manifest = [];
  for (const link of links) {
    const target = path.join(destination, path.basename(link));
    if (!fs.existsSync(target)) {
      const archive = await get(host + link);
      if (archive.subarray(0, 2).toString() !== "PK") throw Error("Invalid zip " + link);
      fs.writeFileSync(target + ".partial", archive);
      fs.renameSync(target + ".partial", target);
    }
    const archive = fs.readFileSync(target);
    manifest.push({file: path.basename(target), url: host + link, bytes: archive.length,
      sha256: crypto.createHash("sha256").update(archive).digest("hex")});
    console.log(path.basename(target), archive.length);
  }
  fs.writeFileSync(path.join(destination, "manifest.json"), JSON.stringify(manifest));
  console.log(JSON.stringify({archives: manifest.length, bytes: manifest.reduce((sum, m) => sum + m.bytes, 0)}));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
