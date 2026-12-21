import { describe, expect, it } from "vitest";
import { advancePaperSandbox } from "./rayner-paper-sandbox";
import type { RaynerIndicatorBar } from "../backtest/rayner-rsi-pullback";

function input(session:string,nextSession:string,rsi:number,open=100,close=101){
  const indicator:RaynerIndicatorBar={t:session+"T14:30:00Z",o:open,h:102,l:99,c:close,v:100,n:1,vw:100,sma200:90,rsi};
  return {session,nextSession,calendarDates:["2026-01-05","2026-01-06","2026-01-07"],observedAt:session+"T22:00:00Z",
    indicators:{SPY:indicator,QQQ:indicator,IWM:indicator},prices:{[session]:{
      SPY:{open,close},QQQ:{open,close},IWM:{open,close}}}};
}
describe("prospective local Rayner paper portfolio",()=>{
  it("schedules before the next session, records each fill once, marks cash/equity and realizes costed P&L",()=>{
    const first=advancePaperSandbox(null,input("2026-01-05","2026-01-06",25));
    expect(first.cash).toBe(10000);
    expect(first.pending).toHaveLength(3);
    expect(first.positions).toHaveLength(0);
    expect(first.brokerOrderAllowed).toBe(false);
    const secondInput=input("2026-01-06","2026-01-07",45,100,101);
    const second=advancePaperSandbox(first,secondInput);
    expect(second.cash).toBeCloseTo(9698.2);
    expect(second.equity).toBeCloseTo(10001.2);
    expect(second.positions).toHaveLength(3);
    expect(second.pending.every(p=>p.side==="sell")).toBe(true);
    expect(advancePaperSandbox(second,secondInput)).toEqual(second);
    const last=advancePaperSandbox(second,input("2026-01-07","2026-01-08",45,103,104));
    expect(last.positions).toHaveLength(0);
    expect(last.closedTrades).toBe(3);
    expect(last.realizedPnl).toBeCloseTo(5.391);
    expect(last.equity).toBeCloseTo(10005.391);
  });
  it("fails without mutating prior state when a scheduled opening print is unavailable",()=>{
    const first=advancePaperSandbox(null,input("2026-01-05","2026-01-06",25));
    const next=input("2026-01-07","2026-01-08",45);
    expect(()=>advancePaperSandbox(first,next)).toThrow("Missing scheduled paper fill");
    expect(first.pending).toHaveLength(3);
    expect(first.cash).toBe(10000);
  });
});
