import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const DISABLED_STRATEGY_AUDIT = [
  { strategy: "mean_reversion", label: "mean_reversion", trades: 337, winRate: 0.251, pnl: -12314, status: "DISABLED" },
  { strategy: "momentum", label: "momentum", trades: 739, winRate: 0.337, pnl: -2254, status: "DISABLED" },
  { strategy: "options", label: "options", trades: 226, winRate: 0.195, pnl: -2871, status: "SUSPENDED" },
  { strategy: "sentiment", label: "sentiment", trades: 284, winRate: 0.13, pnl: -2049, status: "DISABLED" },
];

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function DisabledStrategiesPanel() {
  return (
    <Card className="border-border/50" data-testid="disabled-strategies-audit-panel">
      <CardHeader className="py-3 px-4">
        <CardTitle className="text-sm font-medium">Disabled Strategies</CardTitle>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Historical evidence behind the current kill switches.
        </p>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="overflow-x-auto rounded-lg border border-border/50">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border/50 bg-muted/20">
                <th className="p-3 text-left font-medium text-muted-foreground">Strategy</th>
                <th className="p-3 text-right font-medium text-muted-foreground">Trades</th>
                <th className="p-3 text-right font-medium text-muted-foreground">Win%</th>
                <th className="p-3 text-right font-medium text-muted-foreground">P&amp;L</th>
                <th className="p-3 text-left font-medium text-muted-foreground">Status</th>
              </tr>
            </thead>
            <tbody>
              {DISABLED_STRATEGY_AUDIT.map((row) => (
                <tr key={row.strategy} className="border-b border-border/30 last:border-b-0">
                  <td className="p-3 font-medium">{row.label}</td>
                  <td className="p-3 text-right tabular-nums">{row.trades.toLocaleString()}</td>
                  <td className="p-3 text-right tabular-nums">{formatPct(row.winRate)}</td>
                  <td className="p-3 text-right tabular-nums text-loss">{formatCurrency(row.pnl)}</td>
                  <td className="p-3">
                    <Badge
                      variant="outline"
                      className={`text-[10px] ${row.status === "SUSPENDED" ? "border-amber-500/30 text-amber-600 dark:text-amber-500" : "border-red-500/30 text-red-500"}`}
                    >
                      {row.status}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 rounded-lg border border-border/50 bg-muted/10 p-3 text-xs">
          <p className="font-medium text-foreground">Options: Suspended - no validated native strategy</p>
          <p className="mt-1 text-muted-foreground">Re-enable: only via validated walk-forward result and paper activation gate.</p>
        </div>
      </CardContent>
    </Card>
  );
}
