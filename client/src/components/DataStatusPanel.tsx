import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface ResearchDataStatusRow {
  label: string;
  rows: number;
  symbols: number | null;
  ready: boolean;
}

export interface ResearchBackfillJob {
  id: string;
  type: "30min" | "vix" | "earnings";
  status: "running" | "completed" | "failed";
  startedAt: string;
  completedAt: string | null;
  lastMessage: string | null;
  logs: string[];
}

interface DataStatusPanelProps {
  generatedAt: string | null;
  rows: ResearchDataStatusRow[];
  jobs: {
    "30min": ResearchBackfillJob | null;
    vix: ResearchBackfillJob | null;
    earnings: ResearchBackfillJob | null;
  };
  isBackfillPending: boolean;
  onBackfill: (type: "30min" | "vix" | "earnings") => void;
  formatTimestampAge: (timestamp: string | null) => string;
}

function statusClass(ready: boolean): string {
  return ready
    ? "border-green-500/30 bg-green-500/10 text-green-500"
    : "border-red-500/30 bg-red-500/10 text-red-500";
}

function jobLabel(job: ResearchBackfillJob | null): string {
  if (!job) return "Idle";
  if (job.status === "running") return "Running";
  if (job.status === "completed") return "Complete";
  return "Failed";
}

export function DataStatusPanel({
  generatedAt,
  rows,
  jobs,
  isBackfillPending,
  onBackfill,
  formatTimestampAge,
}: DataStatusPanelProps) {
  const unlocked = [
    { label: "30Min", strategy: "Opening Range Breakout", job: jobs["30min"] },
    { label: "VIX", strategy: "VIX Mean Reversion", job: jobs.vix },
    { label: "Earnings", strategy: "Earnings Drift (PEAD)", job: jobs.earnings },
  ];

  return (
    <Card className="border-border/50" data-testid="research-data-status-panel">
      <CardHeader className="py-3 px-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm font-medium">Research Data Status</CardTitle>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Data readiness for candidate strategy research.
            </p>
          </div>
          <span className="text-[10px] text-muted-foreground">Updated {formatTimestampAge(generatedAt)}</span>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.label} className="grid grid-cols-[120px_1fr_auto] items-center gap-3 rounded-lg border border-border/50 bg-muted/10 px-3 py-2 text-xs">
              <span className="font-medium">{row.label}</span>
              <span className="text-muted-foreground tabular-nums">
                {row.rows.toLocaleString()} rows{row.symbols == null ? "" : ` - ${row.symbols.toLocaleString()} symbols`}
              </span>
              <Badge variant="outline" className={`text-[10px] ${statusClass(row.ready)}`}>
                {row.ready ? "READY" : "MISSING"}
              </Badge>
            </div>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={isBackfillPending || jobs["30min"]?.status === "running"} onClick={() => onBackfill("30min")}>
            Backfill 30Min
          </Button>
          <Button size="sm" variant="outline" disabled={isBackfillPending || jobs.vix?.status === "running"} onClick={() => onBackfill("vix")}>
            Backfill VIX
          </Button>
          <Button size="sm" variant="outline" disabled={isBackfillPending || jobs.earnings?.status === "running"} onClick={() => onBackfill("earnings")}>
            Backfill Earnings
          </Button>
        </div>

        <div className="mt-3 grid gap-2 text-[11px] md:grid-cols-3">
          {unlocked.map((item) => (
            <div key={item.label} className="rounded-lg border border-border/50 bg-background/40 p-3">
              <p className="font-medium">{item.label}</p>
              <p className="mt-1 text-muted-foreground">{item.strategy}</p>
              <p className="mt-2 text-[10px] text-muted-foreground">
                Job: {jobLabel(item.job)}
                {item.job?.lastMessage ? ` - ${item.job.lastMessage}` : ""}
              </p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
