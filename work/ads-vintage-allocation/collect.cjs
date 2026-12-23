const fs=require("node:fs");
const crypto=require("node:crypto");
const path=require("node:path");
const destination=process.argv[2];
fs.mkdirSync(destination,{recursive:true});
const url="https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/ads/ADS_All_Vintages-zip.zip?hash=4E6B77E5055CA510D1E653F4DD7395C2&la=en&sc_lang=en";
async function main() {
  const response=await fetch(url,{signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Error("HTTP "+response.status);
  const raw=Buffer.from(await response.arrayBuffer());
  if(raw.subarray(0,2).toString()!=="PK")throw Error("Wrong archive format");
  const manifest={url,sha256:crypto.createHash("sha256").update(raw).digest("hex"),bytes:raw.length};
  const zip=path.join(destination,"all-vintages.zip");
  if(fs.existsSync(zip)) throw Error("Preserve existing archive; use a new destination for later vintages");
  fs.writeFileSync(zip+".tmp",raw);
  fs.renameSync(zip+".tmp",zip);
  fs.writeFileSync(path.join(destination,"manifest.json"),JSON.stringify(manifest));
  console.log(JSON.stringify(manifest));
}
main().catch(e=>{console.error(e);process.exitCode=1});
