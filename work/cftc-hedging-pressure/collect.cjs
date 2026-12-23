const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const dest = process.argv[2];
fs.mkdirSync(dest,{recursive:true});
const fields = ["market_and_exchange_names","report_date_as_yyyy_mm_dd","cftc_contract_market_code",
  "open_interest_all","comm_positions_long_all","comm_positions_short_all"];
const params = new URLSearchParams({"$select":fields.join(","),"$where":
  "cftc_contract_market_code in ('13874A','088691','043602') and report_date_as_yyyy_mm_dd between '2016-01-01T00:00:00' and '2026-11-30T23:59:59'",
  "$order":"report_date_as_yyyy_mm_dd,cftc_contract_market_code","$limit":"10000"});
const url = "https://publicreporting.cftc.gov/resource/6dca-aqww.json?" + params;
async function main(){
  const res=await fetch(url,{signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw Error("CFTC HTTP "+res.status);
  const raw=Buffer.from(await res.arrayBuffer());
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows)||rows.length===10000)throw Error("Invalid or truncated rows");
  fs.writeFileSync(path.join(dest,"legacy.json"),raw);
  const sha256=crypto.createHash("sha256").update(raw).digest("hex");
  const byCode={};
  for(const row of rows){
    const code=row.cftc_contract_market_code;
    const current=byCode[code]??={count:0,names:new Set(),first:row.report_date_as_yyyy_mm_dd,last:row.report_date_as_yyyy_mm_dd};
    current.count++;
    current.names.add(row.market_and_exchange_names);
    current.last=row.report_date_as_yyyy_mm_dd;
  }
  for(const entry of Object.values(byCode))entry.names=[...entry.names];
  const evidence={url,sha256,count:rows.length,byCode};
  fs.writeFileSync(path.join(dest,"manifest.json"),JSON.stringify(evidence));
  console.log(JSON.stringify(evidence));
}
main().catch(e=>{console.error(e);process.exitCode=1});
