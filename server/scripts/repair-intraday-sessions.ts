import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { initStorage, storage } from "../storage";
import { getAlpacaCredentialsForUserOrThrow, getStockBarsRange } from "../alpaca-client";
import { repairRegularSessions, type RegularSession } from "../research/intraday-session-repair";

// Official exchange working-group report identifies these market-wide circuit-breaker sessions.
// No synthetic bars are created, and subsequent repair runs avoid retrying the known halts.
const documentedHaltDates=new Set(["2020-03-09","2020-03-12","2020-03-16","2020-03-18"]);
const haltSource="https://www.nyse.com/publicdocs/nyse/markets/nyse/Report_of_the_Market-Wide_Circuit_Breaker_Working_Group.pdf";

async function main() {
  const [calendarPath, reportPath, symbolsArg = "SPY,QQQ,IWM", from, through] = process.argv.slice(2);
  if (!calendarPath || !reportPath) throw new Error("Usage: tsx server/scripts/repair-intraday-sessions.ts calendar.json report.json [symbols] [from] [through]");
  const raw=readFileSync(calendarPath);
  const calendar=JSON.parse(raw.toString()) as { exchange:string; version:string; sessions:RegularSession[] };
  if (calendar.exchange !== "XNYS") throw new Error("Expected XNYS calendar");
  const sessions=calendar.sessions.filter(s=>(!from||s.date>=from)&&(!through||s.date<=through));
  const haltSessions=sessions.filter(s=>documentedHaltDates.has(s.date));
  const verifiable=sessions.filter(s=>!documentedHaltDates.has(s.date));
  if(!verifiable.length)throw new Error("No non-halt sessions to repair");
  const symbols=Array.from(new Set(symbolsArg.split(",").map(s=>s.trim().toUpperCase())));
  if (!symbols.length||symbols.some(s=>! /^[A-Z][A-Z0-9.]{0,9}$/.test(s))) throw new Error("Invalid symbols");
  await initStorage();
  await getAlpacaCredentialsForUserOrThrow(1);
  const results=await Promise.all(symbols.map(symbol=>repairRegularSessions({store:storage,userId:1,symbol,sessions:verifiable,
    fetchBars:async (ticker,start,end)=>{
      const response=await getStockBarsRange([ticker],"5Min",start,end,1,{feed:"sip",adjustment:"raw"});
      const bars=response.get(ticker)??[];
      console.log(`${ticker} ${start.slice(0,10)}..${end.slice(0,10)}: ${bars.length} returned`);
      return bars;
    }})));
  const report={calendarVersion:calendar.version,calendarSha256:createHash("sha256").update(raw).digest("hex"),
    from:sessions[0]?.date,through:sessions.at(-1)?.date,scheduledSessions:sessions.length,
    documentedHaltSessions:haltSessions.map(s=>s.date),haltSource,results};
  writeFileSync(reportPath,JSON.stringify(report,null,2));
  for(const result of results) console.log(JSON.stringify(result));
  if(results.some(r=>r.failed.length||r.missingAfter.length))process.exitCode=1;
}
void main().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
