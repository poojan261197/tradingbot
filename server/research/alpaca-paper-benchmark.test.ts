import { describe,expect,it,vi } from "vitest";
import { validateBenchmarkEvidence,restorePaperBenchmarkAfterExternalExit,type BenchmarkState } from "./alpaca-paper-benchmark";

const broker=vi.hoisted(()=>({
  getAccount:vi.fn(),getPositions:vi.fn(),getOrders:vi.fn(),getOrder:vi.fn(),getMarketClock:vi.fn(),
  getEquityCalendar:vi.fn(),getStockBarsRange:vi.fn(),getPaperOrderByClientId:vi.fn(),submitPaperBenchmarkOrder:vi.fn(),
}));
vi.mock("../alpaca-client",()=>broker);
function evidence(overrides:Record<string,unknown>={}){
  const base={monthlyCount:204,positiveFolds:4,totalReturnPct:100,profitFactor:1.8,drawdownPct:10,sharpe:.9,...overrides};
  const hold={monthlyCount:11,totalReturnPct:3,profitFactor:1.3};
  return Buffer.from(JSON.stringify({staticBenchmark:base,staticStress:{...base,profitFactor:1.5},staticHoldout:hold,
    staticHoldoutStress:hold,spy:{sharpe:.8}}));
}
describe("actual paper benchmark evidence admission",()=>{
  it("accepts validated positive static benchmark and pins its complete artifact hash",()=>{
    expect(validateBenchmarkEvidence(evidence())).toMatch(/^[a-f0-9]{64}$/);
    expect(validateBenchmarkEvidence(evidence())).not.toBe(validateBenchmarkEvidence(evidence({totalReturnPct:101})));
  });
  it("rejects failed base, stress, holdout, drawdown, or benchmark evidence",()=>{
    for(const change of [{profitFactor:1.1},{totalReturnPct:-1},{drawdownPct:13},{sharpe:.7},{positiveFolds:3}]){
      expect(()=>validateBenchmarkEvidence(evidence(change))).toThrow("Benchmark evidence failed");
    }
    const failed=JSON.parse(evidence().toString());
    failed.staticHoldoutStress.totalReturnPct=-1;
    expect(()=>validateBenchmarkEvidence(Buffer.from(JSON.stringify(failed)))).toThrow("Benchmark evidence failed");
  });
  it("reconciles one verified external full sale and never repeats the replacement order",async()=>{
    const state:BenchmarkState={startedAt:"2026-01-02T15:00:00Z",lastRebalanceMonth:"",evidenceHash:"test",classification:"paper_benchmark",
      orders:[
        {id:"pb60-202601-init-spy-buy",symbol:"SPY",side:"buy",notional:300,status:"filled",brokerId:"first",filledQty:3,filledPrice:100},
        {id:"pb60-202601-init-agg-buy",symbol:"AGG",side:"buy",notional:200,status:"filled",brokerId:"second",filledQty:2,filledPrice:100},
      ],cash:500,equity:1000,owned:{SPY:3,AGG:2},markedAt:null,status:"halted",error:"Broker quantity differs from benchmark ledger: SPY"};
    let payload=JSON.stringify(state);
    const store={getUserById:async()=>({alpacaPaper:true}),getResearchEvents:async()=>[{eventTime:state.startedAt,payloadJson:payload}],
      upsertResearchEvents:async(_user:number,rows:Array<{payloadJson:string}>)=>{payload=rows[0].payloadJson;return 1;}} as any;
    broker.getOrder.mockResolvedValue({id:"external",client_order_id:"other-client",symbol:"SPY",side:"sell",status:"filled",
      filled_qty:"3",filled_avg_price:"99",filled_at:"2026-01-05T14:45:00Z"});
    broker.getPositions.mockResolvedValue([{symbol:"AGG",qty:"2",market_value:"200"}]);
    broker.getOrders.mockResolvedValue([]);
    broker.getAccount.mockResolvedValue({status:"ACTIVE",cash:"5000",trading_blocked:false});
    broker.getMarketClock.mockResolvedValue({is_open:true});
    let replacement:any=null;
    broker.getPaperOrderByClientId.mockImplementation(async(id)=>replacement?.client_order_id===id?replacement:null);
    broker.submitPaperBenchmarkOrder.mockImplementation(async(p)=>{
      replacement={id:"replacement",client_order_id:p.clientOrderId,symbol:p.symbol,side:p.side,status:"accepted",filled_qty:"0",filled_avg_price:null};
      return replacement;
    });
    const now=new Date("2026-01-05T15:00:00Z");
    const result=await restorePaperBenchmarkAfterExternalExit(store,1,"external",now);
    expect(result.orders).toHaveLength(4);
    expect(result.owned.SPY).toBe(0);
    expect(result.cash).toBe(797);
    expect(result.orders[3].notional).toBeCloseTo(299.1);
    expect(broker.submitPaperBenchmarkOrder).toHaveBeenCalledTimes(1);
    const again=await restorePaperBenchmarkAfterExternalExit(store,1,"external",now);
    expect(again.orders).toHaveLength(4);
    expect(broker.submitPaperBenchmarkOrder).toHaveBeenCalledTimes(1);
  });
});
