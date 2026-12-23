import "dotenv/config";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { initStorage } from "../../server/storage";
import { getAlpacaCredentialsForUserOrThrow } from "../../server/alpaca-client";

const [evidence, destination] = process.argv.slice(2);
if (!evidence || !destination) throw Error("Provide frozen issuer manifest and external destination");
const raw = readFileSync(evidence);
const cohort = JSON.parse(raw.toString());
const members = cohort.results.filter((item: { identity: unknown }) => item.identity)
  .map((item: { member: { id: string; ticker: string } }) => item.member);
if (members.length !== 45) throw Error("Unexpected development cohort");
const symbols = [...new Set<string>(members.map((member: { ticker: string }) => member.ticker))].sort();
mkdirSync(destination, {recursive: true});
await initStorage();
const {key, secret} = await getAlpacaCredentialsForUserOrThrow(1);
const headers = {"APCA-API-KEY-ID":key, "APCA-API-SECRET-KEY":secret};
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve,ms));
const cohortSha256 = createHash("sha256").update(raw).digest("hex");
let calls = 0;
const files = [];
for (let year = 2019; year <= 2026; year++) {
  for (let i=0; i<symbols.length; i+=15) {
    const batch = symbols.slice(i,i+15);
    const file = resolve(destination, year + "-" + i + ".json");
    if (!existsSync(file)) {
      const params = new URLSearchParams({ symbols:batch.join(","),start:year+"-01-01",
        end:year===2026?"2026-11-30":year+"-12-31",limit:"1000",data_quality:"all",
        types:"cash_dividend,forward_split,reverse_split" });
      const pages = [];
      const tokens = new Set<string>();
      let token: string | undefined;
      do {
        if (token) params.set("page_token",token);
        let response: Response | undefined;
        for (let attempt=0; attempt<4; attempt++) {
          await delay(600);
          calls++;
          response = await fetch("https://data.alpaca.markets/v1/corporate-actions?"+params,
            {headers,signal:AbortSignal.timeout(20000)});
          if (response.ok || (response.status!==429 && response.status<500)) break;
          await delay(Math.min(30000,1000*Math.max(2**attempt,Number(response.headers.get("retry-after")??0))));
        }
        if (!response?.ok) throw Error("HTTP "+response?.status+" for "+year+" batch "+i);
        const body = await response.json();
        pages.push(body);
        token = body.next_page_token ?? undefined;
        if (token && tokens.has(token)) throw Error("Repeated pagination token");
        if (token) tokens.add(token);
      } while (token);
      writeFileSync(file+".tmp",JSON.stringify({ cohortSha256,year,batch,pages }));
      renameSync(file+".tmp",file);
    }
    const bytes = readFileSync(file);
    if (JSON.parse(bytes.toString()).cohortSha256 !== cohortSha256) throw Error("Unexpected cohort cache");
    files.push({file:year+"-"+i+".json",sha256:createHash("sha256").update(bytes).digest("hex")});
  }
}
writeFileSync(resolve(destination,"manifest.json"),JSON.stringify({cohortSha256,files}));
console.log(JSON.stringify({symbols:symbols.length,files:files.length,calls,cohortSha256}));
