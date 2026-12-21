import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";

type Snapshot = {
  session:string; cash:number; equity:number; realizedPnl:number; closedTrades:number;
  positions:Array<{symbol:string;entryPrice:number;lastMark:number}>;
  pending:Array<{symbol:string;side:string;executeSession:string}>;
  signals:Array<{symbol:string;rsi:number|null;entry:boolean}>;
};
const usd=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n);

export function PaperSandboxPanel(){
  const query=useQuery<{enabled:boolean;snapshot:Snapshot|null}>({
    queryKey:["/api/research/paper-sandbox"],
    queryFn:async()=> (await apiRequest("GET","/api/research/paper-sandbox")).json(),
    refetchInterval:60_000,
  });
  const snapshot=query.data?.snapshot;
  return <section className="rounded-lg border border-border bg-card p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Rayner forward paper portfolio</h3>
      <Badge variant="outline">{query.isLoading?"Loading":query.data?.enabled?"Local simulator enabled":"Disabled"}</Badge>
    </div>
    <p className="text-xs text-muted-foreground">Research portfolio, one simulated share per symbol. Broker-paper activation is separately gated.</p>
    {query.isError?<p className="text-sm text-red-400">Unable to load the paper portfolio.</p>:null}
    {snapshot ? <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-sm">
        <div><p className="text-muted-foreground text-xs">Equity</p><p>{usd(snapshot.equity)}</p></div>
        <div><p className="text-muted-foreground text-xs">Cash</p><p>{usd(snapshot.cash)}</p></div>
        <div><p className="text-muted-foreground text-xs">Realized P&L</p><p>{usd(snapshot.realizedPnl)}</p></div>
        <div><p className="text-muted-foreground text-xs">Closed trades</p><p>{snapshot.closedTrades}</p></div>
      </div>
      <div className="grid gap-2 sm:grid-cols-3 text-xs">
        {snapshot.signals.map(signal=>{
          const position=snapshot.positions.find(p=>p.symbol===signal.symbol);
          const pending=snapshot.pending.find(p=>p.symbol===signal.symbol);
          return <div className="rounded border border-border p-2" key={signal.symbol}>
            <div className="font-medium">{signal.symbol}</div>
            <div>RSI {signal.rsi?.toFixed(1)??"—"}</div>
            <div>{pending?`${pending.side.toUpperCase()} scheduled ${pending.executeSession}`:position?`Open at ${usd(position.entryPrice)}`:"No position"}</div>
          </div>;
        })}
      </div>
      <p className="text-xs text-muted-foreground">Last completed session {snapshot.session}</p>
    </>:<p className="text-sm text-muted-foreground">Waiting for the first verified market close.</p>}
  </section>;
}
