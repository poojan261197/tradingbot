import { createHash } from "node:crypto";
import type { IStorage } from "../storage-types";
import { getAccount,getPositions,getOrders,getOrder,getMarketClock,getEquityCalendar,getStockBarsRange,
  getPaperOrderByClientId,submitPaperBenchmarkOrder,type AlpacaOrder } from "../alpaca-client";

const category="alpaca_paper_research_benchmark";
const provider="static-30-spy-20-agg-50-cash-v1";
const symbols=["SPY","AGG"] as const;
type SymbolName=typeof symbols[number];
const targets={SPY:.3,AGG:.2};
const startingCapital=1000;
const terminal=new Set(["filled","canceled","expired","rejected","replaced","failed","done_for_day"]);
type Intent={id:string;symbol:SymbolName;side:"buy"|"sell";notional?:number;qty?:number;status:string;
  brokerId?:string;filledQty:number;filledPrice:number};
export type BenchmarkState={startedAt:string;lastRebalanceMonth:string;evidenceHash:string;classification:"paper_benchmark";
  orders:Intent[];cash:number;equity:number;owned:Record<SymbolName,number>;markedAt:string|null;status:string;error:string|null};
type Store=Pick<IStorage,"getUserById"|"getResearchEvents"|"upsertResearchEvents">;
const eastern=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"});
function localDate(now:Date){const p=Object.fromEntries(eastern.formatToParts(now).map(x=>[x.type,x.value]));return {date:`${p.year}-${p.month}-${p.day}`,hour:Number(p.hour)};}
const cents=(n:number)=>Math.floor((n+1e-9)*100)/100;

export function validateBenchmarkEvidence(raw:Buffer){
  const e=JSON.parse(raw.toString());
  const base=e.staticBenchmark,stress=e.staticStress,hold=e.staticHoldout,holdStress=e.staticHoldoutStress;
  if(!base||!stress||!hold||!holdStress||!e.spy||base.monthlyCount!==204||base.positiveFolds!==4
    ||![base.totalReturnPct,stress.totalReturnPct,hold.totalReturnPct,holdStress.totalReturnPct].every(x=>Number.isFinite(x)&&x>0)
    ||![base.profitFactor,stress.profitFactor,hold.profitFactor,holdStress.profitFactor].every(x=>Number.isFinite(x)&&x>=1.15)
    ||![base.drawdownPct,stress.drawdownPct].every(x=>Number.isFinite(x)&&x<=12)
    ||base.sharpe<=e.spy.sharpe||hold.monthlyCount!==11)throw new Error("Benchmark evidence failed the documented paper research admission checks");
  return createHash("sha256").update(raw).digest("hex");
}
export async function getPaperBenchmarkState(store:Store,userId:number):Promise<BenchmarkState|null>{
  const rows=await store.getResearchEvents(userId,{category,provider,subjectKey:"portfolio"});
  const row=rows.sort((a,b)=>b.eventTime.localeCompare(a.eventTime))[0];
  return row?JSON.parse(row.payloadJson):null;
}
async function persist(store:Store,userId:number,state:BenchmarkState){
  const now=new Date().toISOString();
  await store.upsertResearchEvents(userId,[{userId,category,provider,subjectKey:"portfolio",sourceId:provider,
    eventTime:state.startedAt,availableAt:now,fetchedAt:now,payloadJson:JSON.stringify(state),
    qualityFlagsJson:JSON.stringify({classification:"paper_benchmark",productionPromotion:false,broker:"alpaca_paper",initialCapital:startingCapital})}]);
}
function makeIntent(symbol:SymbolName,side:"buy"|"sell",amount:number,month:string):Intent{
  return {id:`pb60-${month.replace("-","")}-${symbol.toLowerCase()}-${side}`,symbol,side,
    ...(side==="buy"?{notional:amount}:{qty:amount}),status:"planned",filledQty:0,filledPrice:0};
}
function updateIntent(intent:Intent,order:AlpacaOrder){
  if(order.symbol!==intent.symbol||order.side!==intent.side||order.client_order_id!==intent.id)throw new Error("Paper order identity mismatch");
  intent.brokerId=order.id;intent.status=order.status;
  intent.filledQty=Number(order.filled_qty??0);intent.filledPrice=Number(order.filled_avg_price??0);
  if(!Number.isFinite(intent.filledQty)||!Number.isFinite(intent.filledPrice)||intent.filledQty<0||intent.filledPrice<0||
    (intent.filledQty>0&&intent.filledPrice<=0))throw new Error("Invalid paper fill");
}
function reconcile(state:BenchmarkState){
  const owned={SPY:0,AGG:0};let cash=startingCapital;
  for(const order of state.orders){
    const signed=order.side==="buy"?order.filledQty:-order.filledQty;
    owned[order.symbol]+=signed;cash-=signed*order.filledPrice;
  }
  if(Object.values(owned).some(x=>x<-.00000001)||cash<-.01)throw new Error("Benchmark ledger invariant failed");
  state.owned=owned;state.cash=cash;
}
export async function runPaperBenchmark(store:Store,userId:number,evidence?:Buffer,now=new Date()){
  const user=await store.getUserById(userId);
  if(!user?.alpacaPaper)throw new Error("Verified paper account required");
  let state=await getPaperBenchmarkState(store,userId);
  const local=localDate(now),month=local.date.slice(0,7);
  if(!state){
    if(!evidence)throw new Error("Explicit initial evidence is required to start the paper benchmark");
    const hash=validateBenchmarkEvidence(evidence);
    const [account,positions,open]=await Promise.all([getAccount(userId),getPositions(userId),getOrders("open",100,userId)]);
    if(account.status!=="ACTIVE"||account.trading_blocked||Number(account.cash)<startingCapital||
      positions.some(p=>symbols.includes(p.symbol as SymbolName))||open.some(o=>symbols.includes(o.symbol as SymbolName))){
      throw new Error("Paper benchmark preflight failed: insufficient free cash, account status, or existing target-symbol exposure");
    }
    state={startedAt:now.toISOString(),lastRebalanceMonth:"",evidenceHash:hash,classification:"paper_benchmark",
      orders:symbols.map(s=>makeIntent(s,"buy",startingCapital*targets[s],month+"-init")),cash:startingCapital,
      equity:startingCapital,owned:{SPY:0,AGG:0},markedAt:null,status:"planned",error:null};
    await persist(store,userId,state);
  }
  if(state.status==="halted")return state;
  try{
    // Refresh previously acknowledged orders before comparing broker positions.
    for(const intent of state.orders){
      if(terminal.has(intent.status))continue;
      const existing=await getPaperOrderByClientId(intent.id,userId);
      if(existing)updateIntent(intent,existing);
      else if(intent.status!=="planned")throw new Error("Previously acknowledged paper order disappeared");
    }
    reconcile(state);
    const [account,positions,open,clock]=await Promise.all([getAccount(userId),getPositions(userId),getOrders("open",100,userId),getMarketClock(userId)]);
    if(account.status!=="ACTIVE"||account.trading_blocked)throw new Error("Paper account is not trading-enabled");
    const ownedIds=new Set(state.orders.map(o=>o.id));
    if(open.some(o=>symbols.includes(o.symbol as SymbolName)&&!ownedIds.has(o.client_order_id)))throw new Error("Unrelated order in benchmark symbol");
    for(const symbol of symbols){
      const position=positions.find(p=>p.symbol===symbol);
      if(Math.abs(Number(position?.qty??0)-state.owned[symbol])>.000001)throw new Error("Broker quantity differs from benchmark ledger: "+symbol);
    }
    if(!clock.is_open&&!state.orders.some(o=>!terminal.has(o.status))&&local.hour>=17&&state.lastRebalanceMonth!==month){
      // Rebalances are generated on a completed last session, with no future prices.
      const nextMonth=new Date(Date.parse(local.date+"T12:00:00Z")+10*86400000).toISOString().slice(0,10);
      const cal=await getEquityCalendar(local.date,nextMonth,userId);
      if(cal[0]?.date===local.date&&cal[1]?.date.slice(0,7)!==month&&cal[1]){
        const marks=positions.reduce((map,p)=>({...map,[p.symbol]:Number(p.lastday_price||p.current_price)}),{} as Record<string,number>);
        // Broker positions are scoped and already reconcile. For a symbol with no holding,
        // use its completed historical daily close to compute a target dollar amount.
        for(const symbol of symbols){
          const bars=(await getStockBarsRange([symbol],"1Day",local.date+"T00:00:00Z",local.date+"T23:59:59Z",userId,{feed:"sip",adjustment:"raw"})).get(symbol)??[];
          const bar=bars.find(b=>b.t.slice(0,10)===local.date);
          if(!bar||!Number.isFinite(bar.c)||bar.c<=0)throw new Error("Missing benchmark closing mark");
          marks[symbol]=bar.c;
        }
        const equity=state.cash+symbols.reduce((sum,s)=>sum+state.owned[s]*marks[s],0);
        for(const symbol of symbols){
          const delta=equity*targets[symbol]-state.owned[symbol]*marks[symbol];
          if(delta>=1)state.orders.push(makeIntent(symbol,"buy",cents(delta),month));
          if(delta<=-1)state.orders.push(makeIntent(symbol,"sell",Math.floor(Math.min(state.owned[symbol],-delta/marks[symbol])*1e9)/1e9,month));
        }
        state.lastRebalanceMonth=month;
        await persist(store,userId,state);
      }
    }
    const planned=state.orders.filter(o=>o.status==="planned").sort((a,b)=>Number(a.side==="buy")-Number(b.side==="buy"));
    for(const intent of planned){
      if(intent.side==="buy"&&(state.cash<Number(intent.notional)||Number(account.cash)<Number(intent.notional)))throw new Error("Insufficient unlevered benchmark cash");
      if(intent.side==="sell"&&Number(intent.qty)>state.owned[intent.symbol]+.000000001)throw new Error("Sell would exceed benchmark-owned quantity");
      const order=await submitPaperBenchmarkOrder({symbol:intent.symbol,side:intent.side,notional:intent.notional,qty:intent.qty,clientOrderId:intent.id},userId);
      updateIntent(intent,order);
      reconcile(state);
      await persist(store,userId,state);
    }
    const markPositions=planned.some(o=>o.filledQty>0)?await getPositions(userId):positions;
    const mark=state.cash+markPositions.reduce((sum,p)=>symbols.includes(p.symbol as SymbolName)?
      sum+Number(p.market_value):sum,0);
    state.equity=mark;state.markedAt=now.toISOString();
    state.status=state.orders.some(o=>!terminal.has(o.status))?"orders_pending":"monitoring";
    if(state.orders.some(o=>["rejected","failed","expired","canceled","replaced"].includes(o.status)))throw new Error("A benchmark order terminated without normal fill; review required");
    state.error=null;
    await persist(store,userId,state);
    return state;
  }catch(error){
    state.error=error instanceof Error?error.message:String(error);
    // Ambiguous network/provider responses can be retried using the same persisted client IDs.
    // Ownership disagreements and rejected/expired orders instead require operator review.
    state.status=/HTTP (429|5\d\d)|Alpaca API error (429|5\d\d)|fetch failed|timeout|timed out|network/i.test(state.error)?"retrying":"halted";
    await persist(store,userId,state);
    throw error;
  }
}

/** Explicitly reconcile a verified full external exit before restoring the isolated paper position. */
export async function restorePaperBenchmarkAfterExternalExit(store:Store,userId:number,externalOrderId:string,now=new Date()){
  const user=await store.getUserById(userId);
  if(!user?.alpacaPaper)throw new Error("Verified paper account required");
  const state=await getPaperBenchmarkState(store,userId);
  if(!state)throw new Error("No paper benchmark to restore");
  if(state.orders.some(o=>o.brokerId===externalOrderId))return runPaperBenchmark(store,userId,undefined,now);
  if(state.status!=="halted"||!state.error?.startsWith("Broker quantity differs from benchmark ledger:"))throw new Error("Benchmark is not halted on ownership discrepancy");
  const order=await getOrder(externalOrderId,userId);
  const symbol=order.symbol as SymbolName;
  if(!symbols.includes(symbol)||order.side!=="sell"||order.status!=="filled"||!order.filled_at||
    order.filled_at<=state.startedAt||Math.abs(Number(order.filled_qty)-state.owned[symbol])>.000000001
    ||state.error!=="Broker quantity differs from benchmark ledger: "+symbol
    ||state.orders.some(o=>!terminal.has(o.status)))throw new Error("External order does not reconcile the exact benchmark position");
  const [positions,open]=await Promise.all([getPositions(userId),getOrders("open",100,userId)]);
  if(open.some(o=>symbols.includes(o.symbol as SymbolName)))throw new Error("Cannot restore while target-symbol orders are open");
  if(positions.some(p=>p.symbol===symbol&&Math.abs(Number(p.qty))>.000001))throw new Error("Externally closed position is not flat");
  for(const other of symbols.filter(s=>s!==symbol)){
    if(Math.abs(Number(positions.find(p=>p.symbol===other)?.qty??0)-state.owned[other])>.000001)throw new Error("Other benchmark position disagrees");
  }
  const external:Intent={id:order.client_order_id,symbol,side:"sell",qty:Number(order.filled_qty),status:"filled",filledQty:0,filledPrice:0};
  updateIntent(external,order);
  state.orders.push(external);
  reconcile(state);
  const equity=state.cash+positions.reduce((sum,p)=>symbols.includes(p.symbol as SymbolName)?sum+Number(p.market_value):sum,0);
  const restoreAmount=cents(Math.min(startingCapital*targets[symbol],equity*targets[symbol]));
  state.orders.push(makeIntent(symbol,"buy",restoreAmount,localDate(now).date.slice(0,7)+"-restore"));
  state.status="planned";state.error=null;
  await persist(store,userId,state);
  return runPaperBenchmark(store,userId,undefined,now);
}
export function startPaperBenchmarkMonitor(store:Store,log:(message:string,source?:string)=>void){
  if(process.env.RESEARCH_ALPACA_PAPER_BENCHMARK_ENABLED!=="1")return;
  let running=false;
  const tick=async()=>{
    if(running)return;running=true;
    try{await runPaperBenchmark(store,1);}catch(error){log("Alpaca paper benchmark: "+(error instanceof Error?error.message:String(error)),"research");}
    finally{running=false;}
  };
  log("Alpaca paper benchmark monitor armed; isolated from the trading engine.","research");
  void tick();
  const timer=setInterval(()=>void tick(),15*60_000);
  timer.unref();
}
