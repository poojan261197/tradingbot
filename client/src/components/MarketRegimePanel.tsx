import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface CurrentResearchRegimePanelData {
  trend: "bull" | "bear" | "sideways" | "unknown";
  volatility?: "low" | "normal" | "elevated" | "crisis";
  breadth?: "expanding" | "contracting" | "neutral";
  vix?: number | null;
  spyAbove20MA?: boolean | null;
  spyAbove50MA?: boolean | null;
  breadthPct?: number | null;
  recommendedStrategies?: string[];
  avoidStrategies?: string[];
  computedAt: string;
  dataQuality: "full" | "partial" | "insufficient";
  missingData?: string[];
  message?: string;
}

interface MarketRegimePanelProps {
  regime: CurrentResearchRegimePanelData | undefined;
  formatTimestampAge: (timestamp: string | null) => string;
  formatStrategy: (strategy: string) => string;
}

function tone(kind: "trend" | "volatility" | "breadth", value: string | undefined): string {
  if (value === "bull" || value === "expanding") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (value === "bear" || value === "contracting" || value === "crisis") return "border-red-500/40 bg-red-500/10 text-red-500";
  if (value === "sideways" || value === "neutral" || value === "normal") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  if (kind === "volatility" && value === "elevated") return "border-orange-500/30 bg-orange-500/10 text-orange-500";
  if (kind === "volatility" && value === "low") return "border-sky-500/30 bg-sky-500/10 text-sky-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function panelClass(regime: CurrentResearchRegimePanelData | undefined): string {
  if (regime?.volatility === "crisis") return "border-red-500/60 bg-red-500/5 animate-pulse";
  if (regime?.trend === "unknown" || regime?.dataQuality === "insufficient") return "border-border/50 bg-muted/10";
  return "border-border/50";
}

function formatPct(value: number | null | undefined): string {
  if (value == null) return "-";
  return `${Math.round(value * 100)}%`;
}

export function MarketRegimePanel({ regime, formatTimestampAge, formatStrategy }: MarketRegimePanelProps) {
  return (
    <Card className={panelClass(regime)} data-testid="market-regime-panel">
      <CardHeader className="py-3 px-4">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="text-sm font-medium">Market Regime</CardTitle>
          <Badge variant="outline" className="text-[10px] uppercase">
            {regime?.dataQuality ?? "loading"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        {!regime ? (
          <div className="rounded-lg border border-border/50 bg-muted/20 p-4 text-sm text-muted-foreground">
            Loading regime inputs...
          </div>
        ) : regime.dataQuality === "insufficient" || regime.trend === "unknown" ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-border/50 bg-muted/20 p-4">
              <div className="flex items-center gap-2">
                <Badge variant="outline" className={tone("trend", "unknown")}>DATA NEEDED</Badge>
                <span className="text-sm font-medium">Regime unknown</span>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {regime.message ?? "Run backfill scripts before regime detection is reliable"}
              </p>
            </div>
            {regime.missingData && regime.missingData.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {regime.missingData.map((item) => (
                  <Badge key={item} variant="outline" className="text-[10px] text-muted-foreground">
                    {item.replace(/_/g, " ")}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Trend</p>
                <Badge variant="outline" className={`mt-2 text-[10px] ${tone("trend", regime.trend)}`}>
                  {regime.trend.toUpperCase()}
                </Badge>
                <p className="mt-2 text-[10px] text-muted-foreground">
                  20MA {regime.spyAbove20MA ? "above" : "below"} / 50MA {regime.spyAbove50MA ? "above" : "below"}
                </p>
              </div>
              <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Volatility</p>
                <Badge variant="outline" className={`mt-2 text-[10px] ${tone("volatility", regime.volatility)}`}>
                  {(regime.volatility ?? "unknown").toUpperCase()}
                </Badge>
                <p className="mt-2 text-[10px] text-muted-foreground">
                  VIX {regime.vix == null ? "-" : regime.vix.toFixed(1)}
                </p>
              </div>
              <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Breadth</p>
                <Badge variant="outline" className={`mt-2 text-[10px] ${tone("breadth", regime.breadth)}`}>
                  {(regime.breadth ?? "unknown").toUpperCase()}
                </Badge>
                <p className="mt-2 text-[10px] text-muted-foreground">{formatPct(regime.breadthPct)} above MA</p>
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Active For</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(regime.recommendedStrategies ?? []).length === 0 ? (
                    <span className="text-xs text-muted-foreground">Cash only</span>
                  ) : (
                    (regime.recommendedStrategies ?? []).map((strategy) => (
                      <Badge key={strategy} variant="outline" className="text-[10px] border-green-500/30 bg-green-500/10 text-green-500">
                        {formatStrategy(strategy)}
                      </Badge>
                    ))
                  )}
                </div>
              </div>
              <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Avoid</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(regime.avoidStrategies ?? []).length === 0 ? (
                    <span className="text-xs text-muted-foreground">No explicit avoids</span>
                  ) : (
                    (regime.avoidStrategies ?? []).map((strategy) => (
                      <Badge key={strategy} variant="outline" className="text-[10px] border-red-500/30 bg-red-500/10 text-red-500">
                        {formatStrategy(strategy)}
                      </Badge>
                    ))
                  )}
                </div>
              </div>
            </div>
            <p className="text-[10px] text-muted-foreground">Updated {formatTimestampAge(regime.computedAt)}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
