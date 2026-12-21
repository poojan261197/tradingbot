import { createHash } from "node:crypto";
import type { IStorage } from "../storage-types";
import { getEquityCalendar, getStockBarsRange } from "../alpaca-client";
import { fetchYahooAdjustedDailyBars } from "../data/yahoo-market-bars";
import { buildRaynerIndicatorBars, isRaynerEntrySignal, raynerExitSignal, type RaynerIndicatorBar } from "../backtest/rayner-rsi-pullback";
import { CANONICAL_SIP_SOURCE, expectedSessionBars, repairRegularSessions, type RegularSession } from "./intraday-session-repair";
import { RAYNER_FORWARD_VARIANT } from "./rayner-forward-observer";

export const PAPER_SANDBOX_CATEGORY="research_paper_sandbox";
const config={variant:RAYNER_FORWARD_VARIANT.name,initialCash:10_000,quantity:1,
  symbols:[...RAYNER_FORWARD_VARIANT.symbols],slippagePct:.001,commissionPerFill:.5,
  entryRsi:30,exitRsi:40,maxHoldDays:10,source:CANONICAL_SIP_SOURCE,signalData:"yahoo_adjusted",
  executionAuthority:"internal_simulation_only",dividendTreatment:"omitted",splitTreatment:"halt_on_split_or_unexplained_raw_price_jump"};
const configHash=createHash("sha256").update(JSON.stringify(config)).digest("hex");
const provider="rayner-paper-sandbox/"+configHash;
type SymbolName=typeof RAYNER_FORWARD_VARIANT.symbols[number];
type Pending={symbol:SymbolName;side:"buy"|"sell";signalSession:string;executeSession:string;reason:string};
type Position={symbol:SymbolName;entrySession:string;entryPrice:number;lastMark:number};
type Fill={symbol:SymbolName;side:"buy"|"sell";session:string;price:number;commission:number;reason:string};
export interface PaperSandboxSnapshot {
  configHash:string; session:string; observedAt:string; cash:number; equity:number;
  positions:Position[]; pending:Pending[]; fills:Fill[]; closedTrades:number; realizedPnl:number;
  signals:Array<{symbol:SymbolName;rsi:number|null;sma200:number|null;close:number;entry:boolean}>;
  executionAuthority:"internal_simulation_only"; brokerOrderAllowed:false;
}
type Store=Pick<IStorage,"getResearchEvents"|"upsertResearchEvents"|"getResearchMarketBars"|"upsertResearchMarketBars">;
type SessionPrice={open:number;close:number};
type Inputs={session:string;nextSession:string;calendarDates:string[];observedAt:string;
  indicators:Record<SymbolName,RaynerIndicatorBar>;prices:Record<string,Partial<Record<SymbolName,SessionPrice>>>};
const money=(x:number)=>Math.round(x*10000)/10000;

export function advancePaperSandbox(previous:PaperSandboxSnapshot|null,input:Inputs):PaperSandboxSnapshot {
  if(previous&&previous.session>=input.session)return previous;
  const state:PaperSandboxSnapshot={configHash,session:input.session,observedAt:input.observedAt,
    cash:previous?.cash??config.initialCash,equity:previous?.equity??config.initialCash,
    positions:structuredClone(previous?.positions??[]),pending:structuredClone(previous?.pending??[]),
    fills:[],closedTrades:previous?.closedTrades??0,realizedPnl:previous?.realizedPnl??0,signals:[],
    executionAuthority:"internal_simulation_only",brokerOrderAllowed:false};
  // Previously recorded orders may be marked after a PC outage, using only their scheduled open.
  // No signals or orders are created retrospectively for sessions missed while the PC was off.
  const due=state.pending.filter(p=>p.executeSession<=input.session)
    .sort((a,b)=>a.executeSession.localeCompare(b.executeSession)||Number(a.side==="buy")-Number(b.side==="buy"));
  for(const p of due){
    const raw=input.prices[p.executeSession]?.[p.symbol]?.open;
    if(!raw||!Number.isFinite(raw))throw new Error("Missing scheduled paper fill: "+p.symbol+" "+p.executeSession);
    const price=money(raw*(p.side==="buy"?1+config.slippagePct:1-config.slippagePct));
    const position=state.positions.find(x=>x.symbol===p.symbol);
    if(p.side==="buy"){
      if(position||state.cash<price+config.commissionPerFill)throw new Error("Paper cash/position invariant failed");
      state.cash=money(state.cash-price-config.commissionPerFill);
      state.positions.push({symbol:p.symbol,entrySession:p.executeSession,entryPrice:price,lastMark:raw});
    } else {
      if(!position)throw new Error("Paper exit without position");
      if(Math.abs(raw/position.lastMark-1)>.35)throw new Error("Possible split or abnormal raw price jump");
      state.cash=money(state.cash+price-config.commissionPerFill);
      state.realizedPnl=money(state.realizedPnl+price-position.entryPrice-2*config.commissionPerFill);
      state.closedTrades++;
      state.positions=state.positions.filter(x=>x.symbol!==p.symbol);
    }
    state.fills.push({symbol:p.symbol,side:p.side,session:p.executeSession,price,commission:config.commissionPerFill,reason:p.reason});
  }
  state.pending=state.pending.filter(p=>p.executeSession>input.session);
  for(const symbol of RAYNER_FORWARD_VARIANT.symbols){
    const indicator=input.indicators[symbol], raw=input.prices[input.session]?.[symbol]?.close;
    if(!raw||!Number.isFinite(raw)||indicator.t.slice(0,10)!==input.session)throw new Error("Missing completed-session market evidence: "+symbol);
    const entry=isRaynerEntrySignal(indicator,config.entryRsi);
    state.signals.push({symbol,rsi:indicator.rsi,sma200:indicator.sma200,close:indicator.c,entry});
    const position=state.positions.find(p=>p.symbol===symbol);
    if(position){
      if(Math.abs(raw/position.lastMark-1)>.35)throw new Error("Possible split or abnormal raw price jump");
      position.lastMark=raw;
      const held=input.calendarDates.filter(d=>d>=position.entrySession&&d<=input.session).length;
      const reason=raynerExitSignal(indicator,held,config);
      if(reason&&!state.pending.some(p=>p.symbol===symbol))state.pending.push({symbol,side:"sell",signalSession:input.session,
        executeSession:input.nextSession,reason});
    } else if(entry&&!state.pending.some(p=>p.symbol===symbol)){
      state.pending.push({symbol,side:"buy",signalSession:input.session,executeSession:input.nextSession,reason:"rsi_pullback"});
    }
  }
  state.equity=money(state.cash+state.positions.reduce((sum,p)=>sum+p.lastMark,0));
  return state;
}

export async function getLatestPaperSandbox(store:Store,userId:number):Promise<PaperSandboxSnapshot|null>{
  const rows=await store.getResearchEvents(userId,{category:PAPER_SANDBOX_CATEGORY,provider});
  const latest=rows.sort((a,b)=>b.eventTime.localeCompare(a.eventTime))[0];
  if(!latest)return null;
  const snapshot=JSON.parse(latest.payloadJson) as PaperSandboxSnapshot;
  if(snapshot.configHash!==configHash||snapshot.brokerOrderAllowed!==false)throw new Error("Invalid persisted sandbox state");
  return snapshot;
}

const eastern=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function easternDate(now:Date){return Object.fromEntries(eastern.formatToParts(now).map(p=>[p.type,p.value]));}
const dayOffset=(date:string,days:number)=>new Date(Date.parse(date+"T12:00:00Z")+days*86400000).toISOString().slice(0,10);
function easternIso(date:string,time:string){
  const offset=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",timeZoneName:"longOffset"})
    .formatToParts(new Date(date+"T12:00:00Z")).find(p=>p.type==="timeZoneName")?.value.slice(3);
  if(!offset||!/^[-+]\d{2}:\d{2}$/.test(offset))throw new Error("Missing market timezone offset");
  return new Date(date+"T"+time.slice(0,5)+":00"+offset).toISOString();
}

export async function runRaynerPaperSandbox(store:Store,userId:number,now=new Date()){
  const local=easternDate(now),today=`${local.year}-${local.month}-${local.day}`;
  // Once after regular close, before the next session's open, even on half-days.
  if(+local.hour<17||[0,6].includes(new Date(today+"T12:00:00Z").getUTCDay()))return {status:"waiting_for_close",snapshot:await getLatestPaperSandbox(store,userId)};
  const previous=await getLatestPaperSandbox(store,userId);
  if(previous?.session===today)return {status:"reused",snapshot:previous};
  const start=dayOffset(today,-500),end=dayOffset(today,14);
  const calendar=await getEquityCalendar(start,end,userId);
  const index=calendar.findIndex(d=>d.date===today);
  if(index<0)return {status:"market_holiday",snapshot:previous};
  if(!calendar[index+1]||index<220)throw new Error("Incomplete equity calendar");
  const dates=calendar.slice(0,index+1).map(d=>d.date);
  const needed=new Set([today,...(previous?.pending??[]).filter(p=>p.executeSession<=today).map(p=>p.executeSession)]);
  const regular:RegularSession[]=calendar.filter(d=>needed.has(d.date)).map(d=>({date:d.date,open:easternIso(d.date,d.open),close:easternIso(d.date,d.close)}));
  if(regular.length!==needed.size)throw new Error("Scheduled fill calendar is unavailable");
  const prices:Inputs["prices"]={};
  const indicators={} as Inputs["indicators"];
  for(const symbol of RAYNER_FORWARD_VARIANT.symbols){
    const adjusted=await fetchYahooAdjustedDailyBars({symbol,start,end:today});
    const clean=adjusted.filter(b=>b.t.slice(0,10)<=today);
    if(clean.length!==dates.length||clean.some((b,i)=>b.t.slice(0,10)!==dates[i]||!Number.isFinite(b.c)||b.c<=0))throw new Error("Adjusted daily calendar mismatch: "+symbol);
    indicators[symbol]=buildRaynerIndicatorBars(clean).at(-1)!;
    const repair=await repairRegularSessions({store,userId,symbol,sessions:regular,now:now.toISOString(),
      fetchBars:async(ticker,from,to)=>(await getStockBarsRange([ticker],"5Min",from,to,userId,{feed:"sip",adjustment:"raw"})).get(ticker)??[]});
    if(repair.missingAfter.length)throw new Error("Incomplete raw SIP paper marks: "+symbol);
    for(const session of regular){
      const times=expectedSessionBars(session);
      const bars=await store.getResearchMarketBars(userId,{symbol,timeframe:"5Min",source:CANONICAL_SIP_SOURCE,startIso:times[0],endIso:times.at(-1)!});
      if(bars.length!==times.length||bars.some((b,i)=>b.timestamp!==times[i]))throw new Error("Wrong raw session marks");
      (prices[session.date]??={})[symbol]={open:bars[0].open,close:bars.at(-1)!.close};
    }
  }
  const snapshot=advancePaperSandbox(previous,{session:today,nextSession:calendar[index+1].date,calendarDates:dates,
    observedAt:now.toISOString(),indicators,prices});
  await store.upsertResearchEvents(userId,[{userId,category:PAPER_SANDBOX_CATEGORY,provider,subjectKey:config.variant,
    sourceId:configHash+":"+today,eventTime:today+"T23:59:59.000Z",availableAt:now.toISOString(),fetchedAt:now.toISOString(),
    payloadJson:JSON.stringify(snapshot),qualityFlagsJson:JSON.stringify({researchOnly:true,brokerOrderAllowed:false,config})}]);
  return {status:"recorded",snapshot};
}

export function startRaynerPaperSandbox(store:Store,log:(message:string,source?:string)=>void){
  if(process.env.RESEARCH_RAYNER_PAPER_SANDBOX_ENABLED!=="1")return;
  let active=false;
  const run=async()=>{
    if(active)return;
    active=true;
    try {const result=await runRaynerPaperSandbox(store,1);if(result.status==="recorded")log("Recorded local Rayner paper portfolio for "+result.snapshot?.session,"research");}
    catch(error){log("Rayner paper sandbox: "+(error instanceof Error?error.message:String(error)),"research");}
    finally{active=false;}
  };
  log("Rayner local paper sandbox armed (no broker execution).","research");
  void run();
  const timer=setInterval(()=>void run(),60*60_000);
  timer.unref();
}
