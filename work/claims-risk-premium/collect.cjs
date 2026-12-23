const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
require("dotenv").config({ quiet: true });
const dest = process.argv[2];
fs.mkdirSync(dest, { recursive: true });
const key = process.env.FRED_API_KEY || process.env.ALFRED_API_KEY;
if (!key) throw Error("No FRED credential");
const windows = [
  ["2006-01-01", "2016-12-31", "2017-03-31"],
  ["2017-01-01", "2021-12-31", "2022-03-31"],
  ["2022-01-01", "2026-11-30", "2026-12-23"],
];
async function main() {
  const requests = [], series = {};
  for (const id of ["ICSA", "USPRIV"]) {
    series[id] = [];
    for (const [start, end, realtimeEnd] of windows) {
      const publicParams = {series_id:id,file_type:"json",observation_start:start,
        observation_end:end,realtime_start:start,realtime_end:realtimeEnd,
        output_type:"4",limit:"100000",sort_order:"asc"};
      const response = await fetch("https://api.stlouisfed.org/fred/series/observations?" +
        new URLSearchParams({...publicParams,api_key:key}), {signal:AbortSignal.timeout(60000)});
      const body = await response.json();
      if (!response.ok) throw Error("FRED HTTP "+response.status+": "+String(body.error_message??"").replaceAll(key,"[redacted]"));
      if (!Array.isArray(body.observations) || body.observations.length!==body.count || body.offset!==0)
        throw Error("Incomplete observations for "+id);
      series[id].push(...body.observations);
      requests.push({params:publicParams,count:body.count});
    }
  }
  const result = {requests,series};
  const bytes = Buffer.from(JSON.stringify(result));
  fs.writeFileSync(path.join(dest,"first-release.json"),bytes);
  const manifest = {sha256:crypto.createHash("sha256").update(bytes).digest("hex"),
    series:Object.fromEntries(Object.entries(series).map(([id,rows])=>[id,{
      count:rows.length,first:rows[0],last:rows.at(-1),
    }]))};
  fs.writeFileSync(path.join(dest,"manifest.json"),JSON.stringify(manifest));
  console.log(JSON.stringify(manifest));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
