import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";

type State={status:string;cash:number;equity:number;owned:{SPY:number;AGG:number};markedAt:string|null;error:string|null;
  orders:Array<{symbol:string;side:string;status:string;notional?:number;qty?:number;filledQty:number;filledPrice:number;brokerId?:string}>};
const usd=(value:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(value);
export function AlpacaPaperBenchmarkPanel(){
  const query=useQuery<{enabled:boolean;state:State|null}>({queryKey:["/api/research/alpaca-paper-benchmark"],
    queryFn:async()=> (await apiRequest("GET","/api/research/alpaca-paper-benchmark")).json(),refetchInterval:60_000});
  const state=query.data?.state;
  const lastOrders=state?.orders.slice(-4)??[];
  return <section className="rounded-lg border border-emerald-500/30 bg-card p-4 space-y-3">
    <div className="flex justify-between items-center gap-3 flex-wrap">
      <h3 className="font-semibold">Alpaca paper benchmark</h3>
      <Badge variant={state?.status==="halted"?"destructive":"outline"}>{state?.status.replaceAll("_"," ")??(query.isLoading?"Loading":"Not started")}</Badge>
    </div>
    <p className="text-xs text-muted-foreground">Actual Alpaca paper account. Target allocation 30% SPY, 20% AGG, 50% cash within a $1,000 research portfolio.</p>
    {state&&<>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div><p className="text-xs text-muted-foreground">Equity</p>{usd(state.equity)}</div>
        <div><p className="text-xs text-muted-foreground">Cash before pending fills</p>{usd(state.cash)}</div>
        <div><p className="text-xs text-muted-foreground">SPY shares</p>{state.owned.SPY.toFixed(6)}</div>
        <div><p className="text-xs text-muted-foreground">AGG shares</p>{state.owned.AGG.toFixed(6)}</div>
      </div>
      <div className="space-y-1 text-xs">
        {lastOrders.map((order,index)=><div className="flex justify-between gap-3 rounded border border-border p-2" key={(order.brokerId??order.symbol)+index}>
          <span>{order.side.toUpperCase()} {order.symbol} · {order.notional!=null?usd(order.notional):`${order.qty?.toFixed(6)} shares`}</span>
          <span>{order.status}{order.filledQty>0?` · ${order.filledQty.toFixed(6)} filled`:""}</span>
        </div>)}
      </div>
      {state.error&&<p className="text-sm text-red-400">{state.error}</p>}
      <p className="text-xs text-muted-foreground">{query.data?.enabled?"Monitor enabled":"Monitor disabled"} · Last checked {state.markedAt?new Date(state.markedAt).toLocaleString():"—"}</p>
    </>}
    {query.isError&&<p className="text-sm text-red-400">Unable to load broker paper benchmark.</p>}
  </section>;
}
