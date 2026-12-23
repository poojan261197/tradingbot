const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
require("dotenv").config({quiet:true});
const dest=process.argv[2];
fs.mkdirSync(dest,{recursive:true});
const key=process.env.FRED_API_KEY||process.env.ALFRED_API_KEY;
if(!key)throw Error("No FRED credential");
const windows=[
  ["2008-01-01","2016-12-31","2017-03-31"],
  ["2017-01-01","2021-12-31","2022-03-31"],
  ["2022-01-01","2026-11-30","2026-12-23"],
];
async function main(){
  const observations=[],requests=[];
  for(const [start,end,realtimeEnd] of windows){
    const publicParams={series_id:"BAA10Y",file_type:"json",observation_start:start,
      observation_end:end,realtime_start:start,realtime_end:realtimeEnd,
      output_type:"4",limit:"100000",sort_order:"asc"};
    const params=new URLSearchParams({...publicParams,api_key:key});
    const response=await fetch("https://api.stlouisfed.org/fred/series/observations?"+params,
      {signal:AbortSignal.timeout(60000)});
    if(!response.ok){const body=await response.json();throw Error("FRED HTTP "+response.status+": "+String(body.error_message??"").replaceAll(key,"[redacted]"));}
    const body=await response.json();
    if(!Array.isArray(body.observations)||body.observations.length!==body.count||body.offset!==0)
      throw Error("Incomplete observations");
    observations.push(...body.observations);
    requests.push({params:publicParams,count:body.count});
  }
  const result={requests,observations};
  const bytes=Buffer.from(JSON.stringify(result));
  const output=path.join(dest,"first-release.json");
  fs.writeFileSync(output,bytes);
  const first=observations[0],last=observations.at(-1);
  const manifest={sha256:crypto.createHash("sha256").update(bytes).digest("hex"),
    count:observations.length,requests:requests.map(r=>r.count),first:{date:first.date,realtime_start:first.realtime_start},
    last:{date:last.date,realtime_start:last.realtime_start}};
  fs.writeFileSync(path.join(dest,"manifest.json"),JSON.stringify(manifest));
  console.log(JSON.stringify(manifest));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
