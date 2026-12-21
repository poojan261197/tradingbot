import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import { CANONICAL_SIP_SOURCE, expectedSessionBars, repairRegularSessions } from "./intraday-session-repair";

const regular={date:"2025-11-26",open:"2025-11-26T14:30:00Z",close:"2025-11-26T21:00:00Z"};
const half={date:"2025-11-28",open:"2025-11-28T14:30:00Z",close:"2025-11-28T18:00:00Z"};
const next={date:"2025-12-01",open:"2025-12-01T14:30:00Z",close:"2025-12-01T21:00:00Z"};
const bars=(session:typeof regular)=>expectedSessionBars(session).map(t=>({t,o:100,h:102,l:99,c:101,v:10,n:1,vw:100}));
const now="2025-12-02T00:00:00Z";

describe("canonical regular-session SIP repair",()=>{
  it("recognizes exchange half-days and fills an entirely missing interior session, idempotently",async()=>{
    const store=new MemStorage();
    expect(expectedSessionBars(regular)).toHaveLength(78);
    expect(expectedSessionBars(half)).toHaveLength(42);
    const first=await repairRegularSessions({store,userId:1,symbol:"SPY",sessions:[regular,next],now,
      fetchBars:async(_,from)=>from.startsWith(regular.date)?bars(regular):bars(next)});
    expect(first.completeAfter).toBe(2);
    const fetchBars=vi.fn(async()=>bars(half));
    const second=await repairRegularSessions({store,userId:1,symbol:"SPY",sessions:[regular,half,next],now,fetchBars});
    expect(second.completeBefore).toBe(2);
    expect(second.completeAfter).toBe(3);
    expect(second.upserted).toBe(42);
    expect(fetchBars).toHaveBeenCalledWith("SPY","2025-11-28T14:30:00.000Z","2025-11-28T17:55:00.000Z");
    const rows=await store.getResearchMarketBars(1,{symbol:"SPY",timeframe:"5Min",source:CANONICAL_SIP_SOURCE,
      startIso:"2025-11-28T00:00:00Z",endIso:"2025-11-28T23:59:59Z"});
    expect(rows[0].availableAt).toBe("2025-11-28T14:35:00.000Z");
    const third=await repairRegularSessions({store,userId:1,symbol:"SPY",sessions:[regular,half,next],now,fetchBars});
    expect(third.upserted).toBe(0);
    expect(fetchBars).toHaveBeenCalledTimes(1);
  });
  it("rejects missing or duplicate bars without publishing incomplete sessions",async()=>{
    const store=new MemStorage();
    const broken=bars(regular);
    broken.splice(1,1);
    const report=await repairRegularSessions({store,userId:1,symbol:"SPY",sessions:[regular,half],now,
      fetchBars:async()=>[...broken,...bars(half),bars(half)[0]]});
    expect(report.completeAfter).toBe(0);
    expect(report.upserted).toBe(0);
    expect(report.missingAfter).toEqual([regular.date,half.date]);
  });
});
