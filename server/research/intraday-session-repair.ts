import type { InsertResearchMarketBar, ResearchMarketBarRow } from "@shared/schema";
import type { StockBar } from "../alpaca-client";
import type { IStorage } from "../storage-types";

export const CANONICAL_SIP_SOURCE = "alpaca_sip_raw";
const interval = 5 * 60_000;

export interface RegularSession { date: string; open: string; close: string }
type Store = Pick<IStorage, "getResearchMarketBars" | "upsertResearchMarketBars">;
type FetchBars = (symbol: string, start: string, end: string) => Promise<StockBar[]>;

function validPrices(o: number, h: number, l: number, c: number, v: number): boolean {
  return [o,h,l,c,v].every(value => Number.isFinite(value) && value > 0) && h >= Math.max(o,c,l) && l <= Math.min(o,c,h);
}

export function expectedSessionBars(session: RegularSession): string[] {
  const open = Date.parse(session.open), close = Date.parse(session.close);
  const count = (close-open)/interval;
  if (!Number.isInteger(count) || count <= 0 || count > 78 || session.date !== new Date(open).toISOString().slice(0,10)) {
    throw new Error("Invalid regular session: " + session.date);
  }
  return Array.from({length: count}, (_,i) => new Date(open + i*interval).toISOString());
}

function validStored(row: ResearchMarketBarRow): boolean {
  let flags: { feed?: string; adjustment?: string; calendar?: string };
  try { flags = JSON.parse(row.qualityFlagsJson ?? "{}") ?? {}; } catch { return false; }
  return flags.feed === "sip" && flags.adjustment === "raw" && flags.calendar === "XNYS"
    && Date.parse(row.availableAt) >= Date.parse(row.timestamp) + interval
    && validPrices(row.open,row.high,row.low,row.close,row.volume);
}

export async function repairRegularSessions(params: {
  store: Store; userId: number; symbol: string; sessions: RegularSession[]; fetchBars: FetchBars;
  now?: string;
}) {
  const {store,userId,symbol,sessions,fetchBars} = params;
  if (!sessions.length || sessions.some((s,i) => i > 0 && s.date <= sessions[i-1].date)) {
    throw new Error("Expected nonempty, ordered exchange sessions");
  }
  const asOf=params.now ?? new Date().toISOString();
  if (Date.parse(sessions.at(-1)!.close) > Date.parse(asOf)-15*60_000) {
    throw new Error("SIP repair requires completed sessions at least 15 minutes old");
  }
  const range = {symbol,timeframe:"5Min",source:CANONICAL_SIP_SOURCE,
    startIso:expectedSessionBars(sessions[0])[0],endIso:expectedSessionBars(sessions.at(-1)!).at(-1)!};
  const existing = await store.getResearchMarketBars(userId,range);
  const verified = new Set(existing.filter(validStored).map(row=>new Date(row.timestamp).toISOString()));
  const required = new Map(sessions.map(session=>[session.date,expectedSessionBars(session)]));
  const missingBefore = sessions.filter(s=>required.get(s.date)!.some(t=>!verified.has(t)));
  // Re-fetch a missing calendar month as one bounded request, including its interior holes.
  const months = new Map<string, RegularSession[]>();
  for (const session of missingBefore) {
    const key=session.date.slice(0,7);
    if (!months.has(key)) months.set(key,[]);
    months.get(key)!.push(session);
  }
  const failed: Array<{month:string; error:string}> = [];
  let fetched=0,upserted=0;
  for (const [month, pending] of Array.from(months.entries())) {
    try {
      const wanted=new Set(pending.flatMap(s=>required.get(s.date)!));
      const from=required.get(pending[0].date)![0];
      const through=required.get(pending.at(-1)!.date)!.at(-1)!;
      const bars=await fetchBars(symbol,from,through);
      fetched+=bars.length;
      const valid=new Map<string, StockBar>();
      const duplicates=new Set<string>(), seen=new Set<string>();
      for (const bar of bars) {
        if (!Number.isFinite(Date.parse(bar.t))) continue;
        const t=new Date(bar.t).toISOString();
        if (!wanted.has(t)) continue;
        if (seen.has(t)) duplicates.add(t);
        seen.add(t);
        if (validPrices(bar.o,bar.h,bar.l,bar.c,bar.v)) valid.set(t,bar);
      }
      const rows:InsertResearchMarketBar[]=[];
      for (const date of pending.map(s=>s.date)) {
        const times=required.get(date)!;
        // Only publish entire newly validated sessions, so a provider failure cannot
        // silently create a seemingly complete day from mixed or invalid inputs.
        if (!times.every(t=>valid.has(t)&&!duplicates.has(t))) continue;
        for (const timestamp of times) {
          const bar=valid.get(timestamp)!;
          rows.push({userId,symbol,assetType:"stock",timeframe:"5Min",source:CANONICAL_SIP_SOURCE,timestamp,
            open:bar.o,high:bar.h,low:bar.l,close:bar.c,volume:bar.v,vwap:Number.isFinite(bar.vw)?bar.vw:null,
            tradeCount:Number.isFinite(bar.n)?bar.n:null,availableAt:new Date(Date.parse(timestamp)+interval).toISOString(),
            fetchedAt:asOf,qualityFlagsJson:JSON.stringify({provider:"alpaca",feed:"sip",adjustment:"raw",calendar:"XNYS",
              session:date,availability:"end_of_bar",regularSession:true})});
        }
      }
      if (rows.length) {
        upserted+=await store.upsertResearchMarketBars(userId,rows);
        for (const row of rows) verified.add(row.timestamp);
      }
    } catch (error) {
      failed.push({month,error:error instanceof Error?error.message:String(error)});
    }
  }
  const missingAfter=sessions.filter(s=>required.get(s.date)!.some(t=>!verified.has(t))).map(s=>s.date);
  return {symbol,source:CANONICAL_SIP_SOURCE,expectedSessions:sessions.length,
    completeBefore:sessions.length-missingBefore.length,completeAfter:sessions.length-missingAfter.length,
    expectedBars:Array.from(required.values()).reduce((sum,items)=>sum+items.length,0),fetched,upserted,missingAfter,failed};
}
