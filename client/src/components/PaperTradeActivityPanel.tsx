import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface PaperTradeActivityData {
  ok: true;
  calendarDay: string;
  generatedAt: string;
  events: Array<{
    id: string;
    tradeId: number;
    timestamp: string;
    symbol: string;
    action: string;
    quantity: number;
    price: number;
    strategy: string;
    status: string;
    pnl: number | null;
  }>;
  summary: {
    todayPnl: number;
    openPositions: number;
    openPaperPositions: number;
    activeStrategies: string[];
    activeStrategyPnl: number;
    closedTradesToday: number;
    expectation: {
      status: "no_active_paper_strategy" | "collecting" | "on_track" | "watch" | "behind";
      label: string;
      detail: string;
    };
  };
}

interface PaperTradeActivityPanelProps {
  activity: PaperTradeActivityData | undefined;
  calendarDay: string;
  strategyColors: Record<string, string>;
  strategyLabels: Record<string, string>;
  formatTime: (timestamp: string) => string;
  formatQuantity: (quantity: number) => string;
  formatCurrency: (value: number) => string;
}

function expectationClass(status: PaperTradeActivityData["summary"]["expectation"]["status"]): string {
  if (status === "on_track") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (status === "watch" || status === "collecting") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  if (status === "behind") return "border-red-500/30 bg-red-500/10 text-red-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

export function PaperTradeActivityPanel({
  activity,
  calendarDay,
  strategyColors,
  strategyLabels,
  formatTime,
  formatQuantity,
  formatCurrency,
}: PaperTradeActivityPanelProps) {
  const expectationStatus = activity?.summary.expectation.status ?? "no_active_paper_strategy";

  return (
    <Card className="border-border/50" data-testid="paper-trade-activity-panel">
      <CardHeader className="py-3 px-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm font-medium">Paper Trade Activity</CardTitle>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Entries and exits from the paper trade ledger for {calendarDay}.
            </p>
          </div>
          <Badge variant="outline" className={`text-[10px] ${expectationClass(expectationStatus)}`}>
            {activity?.summary.expectation.label ?? "LOADING"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        {!activity ? (
          <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
            Loading paper trade activity...
          </div>
        ) : activity.events.length === 0 ? (
          <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
            No paper trade activity for this day yet. Once a validated strategy is activated, entries and exits will appear here.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border/50">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border/50 bg-muted/20">
                  <th className="p-3 text-left font-medium text-muted-foreground">Time</th>
                  <th className="p-3 text-left font-medium text-muted-foreground">Symbol</th>
                  <th className="p-3 text-left font-medium text-muted-foreground">Action</th>
                  <th className="p-3 text-right font-medium text-muted-foreground">Qty</th>
                  <th className="p-3 text-right font-medium text-muted-foreground">Price</th>
                  <th className="p-3 text-left font-medium text-muted-foreground">Strategy</th>
                  <th className="p-3 text-right font-medium text-muted-foreground">P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {activity.events.map((event) => (
                  <tr key={event.id} className="border-b border-border/30 last:border-b-0">
                    <td className="p-3 text-muted-foreground tabular-nums">{formatTime(event.timestamp)}</td>
                    <td className="p-3 font-medium">{event.symbol}</td>
                    <td className="p-3">
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${event.action.startsWith("BUY") ? "border-green-500/30 text-green-500" : "border-red-500/30 text-red-500"}`}
                      >
                        {event.action}
                      </Badge>
                    </td>
                    <td className="p-3 text-right tabular-nums">{formatQuantity(event.quantity)}</td>
                    <td className="p-3 text-right tabular-nums">{formatCurrency(event.price)}</td>
                    <td className="p-3">
                      <Badge variant="secondary" className="text-[10px]" style={{ color: strategyColors[event.strategy] }}>
                        {strategyLabels[event.strategy] ?? event.strategy}
                      </Badge>
                    </td>
                    <td className={`p-3 text-right tabular-nums ${event.pnl == null ? "text-muted-foreground" : event.pnl >= 0 ? "text-profit" : "text-loss"}`}>
                      {event.pnl == null ? "-" : formatCurrency(event.pnl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-border/50 bg-muted/10 p-3 text-[11px]">
            <p className="text-muted-foreground">Today</p>
            <p className={`mt-1 text-lg font-semibold tabular-nums ${(activity?.summary.todayPnl ?? 0) >= 0 ? "text-profit" : "text-loss"}`}>
              {formatCurrency(activity?.summary.todayPnl ?? 0)}
            </p>
          </div>
          <div className="rounded-lg border border-border/50 bg-muted/10 p-3 text-[11px]">
            <p className="text-muted-foreground">Open Positions</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{activity?.summary.openPaperPositions ?? 0}</p>
          </div>
          <div className="rounded-lg border border-border/50 bg-muted/10 p-3 text-[11px]">
            <p className="text-muted-foreground">Strategy P&amp;L vs Walk-Forward</p>
            <p className="mt-1 text-sm font-medium">{activity?.summary.expectation.label ?? "Loading"}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">{activity?.summary.expectation.detail ?? ""}</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
