const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
(async () => {
  const p = process.argv[2];
  const url =
    "https://raw.githubusercontent.com/nickderobertis/pysentiment/65bd802bda5059035069e5d462ebe722de4e52a4/pysentiment2/static/LM.csv";
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw Error("HTTP " + r.status);
  const raw = Buffer.from(await r.arrayBuffer()),
    sha256 = crypto.createHash("sha256").update(raw).digest("hex");
  const first = raw.toString("utf8", 0, 400);
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, "dictionary.csv"), raw);
  fs.writeFileSync(
    path.join(p, "dictionary-source.json"),
    JSON.stringify({ url, sha256 }),
  );
  console.log(JSON.stringify({ url, sha256, bytes: raw.length, first }));
})();
