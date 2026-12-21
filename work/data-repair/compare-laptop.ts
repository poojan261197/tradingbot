import { readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import { CANONICAL_SIP_SOURCE,expectedSessionBars,type RegularSession } from "../../server/research/intraday-session-repair";

const [calendarPath,laptopPath,output]=process.argv.slice(2);
if(!calendarPath||!laptopPath||!output)throw new Error("Supply calendar, laptop compact snapshot, output path");
const dates:RegularSession[]=JSON.parse(readFileSync(calendarPath,"utf8")).sessions.filter((s:RegularSession)=>s.date>="2022-01-01"&&s.date<="2025-12-31");
const laptop=JSON.parse(readFileSync(laptopPath,"utf8")) as {date:string;complete:boolean;marketOpen:number|null;close:number|null}[];
const map=new Map(laptop.map(d=>[d.date,d]));
const db=new Database("data/trading-agent.db",{readonly:true,fileMustExist:true});
const query=db.prepare("select open,close from research_market_bars where user_id=1 and symbol='SPY' and timeframe='5Min' and source=? and timestamp=?");
let laptopComplete=0,canonicalComplete=0,matched=0,openDifferences=0,closeDifferences=0;
const deviations:number[]=[];
for(const d of dates){
  const old=map.get(d.date),times=expectedSessionBars(d);
  const first=query.get(CANONICAL_SIP_SOURCE,times[0]) as {open:number}|undefined;
  const last=query.get(CANONICAL_SIP_SOURCE,times.at(-1)) as {close:number}|undefined;
  if(first&&last)canonicalComplete++;
  if(!old?.complete)continue;
  laptopComplete++;
  if(!first||!last||!old.marketOpen||!old.close)continue;
  matched++;
  const openBps=Math.abs(old.marketOpen/first.open-1)*10000;
  const closeBps=Math.abs(old.close/last.close-1)*10000;
  if(openBps>10)openDifferences++;
  if(closeBps>10)closeDifferences++;
  deviations.push(openBps,closeBps);
}
db.close();
deviations.sort((a,b)=>a-b);
const result={expectedSessions:dates.length,laptopComplete,canonicalComplete,matched,openDifferencesAbove10Bps:openDifferences,
  closeDifferencesAbove10Bps:closeDifferences,medianAbsPriceDifferenceBps:deviations[Math.floor(deviations.length/2)],
  note:"The laptop summary requires 78 bars and excludes half-days; canonical coverage includes validated early closes. Legacy feed and adjustment provenance may differ."};
writeFileSync(output,JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
