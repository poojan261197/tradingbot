import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export type ResearchPipelineStatus =
  | "waiting"
  | "ready"
  | "queued"
  | "running"
  | "backtest_ok"
  | "backtest_fail"
  | "wf_ok"
  | "wf_fail"
  | "tournament"
  | "paper_queue"
  | "paper_active"
  | "suspended"
  | "blocked";

export interface ResearchPipelineStrategy {
  strategyName: string;
  label: string;
  status: ResearchPipelineStatus;
  missingData: string[];
  blockingReason: string | null;
  nextActionRequired: string;
}

interface ResearchPipelinePanelProps {
  generatedAt: string | null;
  strategies: ResearchPipelineStrategy[];
  missingData: string[];
  strategyColors: Record<string, string>;
  isRunPending: boolean;
  onRunBacktest: (strategyName: string) => void;
  formatTimestampAge: (timestamp: string | null) => string;
}

function statusMeta(status: ResearchPipelineStatus): { label: string; className: string } {
  if (status === "waiting") return { label: "WAITING", className: "border-slate-500/30 bg-slate-500/10 text-slate-500" };
  if (status === "ready") return { label: "READY", className: "border-blue-500/30 bg-blue-500/10 text-blue-500" };
  if (status === "queued") return { label: "QUEUED", className: "border-blue-500/30 bg-blue-500/10 text-blue-500" };
  if (status === "running") return { label: "RUNNING", className: "border-blue-500/30 bg-blue-500/10 text-blue-500" };
  if (status === "backtest_ok") return { label: "BACKTEST OK", className: "border-green-500/30 bg-green-500/10 text-green-500" };
  if (status === "backtest_fail") return { label: "BACKTEST FAIL", className: "border-red-500/30 bg-red-500/10 text-red-500" };
  if (status === "wf_ok") return { label: "WF OK", className: "border-green-500/30 bg-green-500/10 text-green-500" };
  if (status === "wf_fail") return { label: "WF FAIL", className: "border-red-500/30 bg-red-500/10 text-red-500" };
  if (status === "tournament") return { label: "TOURNAMENT", className: "border-purple-500/30 bg-purple-500/10 text-purple-500" };
  if (status === "paper_queue") return { label: "PAPER QUEUE", className: "border-cyan-500/30 bg-cyan-500/10 text-cyan-500" };
  if (status === "paper_active") return { label: "PAPER ACTIVE", className: "border-green-500/30 bg-green-500/10 text-green-500" };
  if (status === "blocked") return { label: "BLOCKED", className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500" };
  return { label: "SUSPENDED", className: "border-red-500/30 bg-red-500/10 text-red-500" };
}

export function ResearchPipelinePanel({
  generatedAt,
  strategies,
  missingData,
  strategyColors,
  isRunPending,
  onRunBacktest,
  formatTimestampAge,
}: ResearchPipelinePanelProps) {
  return (
    <Card className="border-border/50" data-testid="research-pipeline-panel">
      <CardHeader className="py-3 px-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm font-medium">Strategy Research Pipeline</CardTitle>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Data readiness and next validation step for candidate strategies.
            </p>
          </div>
          <span className="text-[10px] text-muted-foreground">Updated {formatTimestampAge(generatedAt)}</span>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="overflow-x-auto rounded-lg border border-border/50">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border/50 bg-muted/20">
                <th className="p-3 text-left font-medium text-muted-foreground">Strategy</th>
                <th className="p-3 text-left font-medium text-muted-foreground">Status</th>
                <th className="p-3 text-left font-medium text-muted-foreground">Next Step</th>
                <th className="p-3 text-right font-medium text-muted-foreground">Action</th>
              </tr>
            </thead>
            <tbody>
              {strategies.map((row) => {
                const meta = statusMeta(row.status);
                return (
                  <tr key={row.strategyName} className="border-b border-border/30 last:border-b-0">
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: strategyColors[row.strategyName] ?? "#6b7280" }} />
                        <span className="font-medium">{row.label}</span>
                      </div>
                    </td>
                    <td className="p-3">
                      <Badge variant="outline" className={`text-[10px] ${meta.className}`}>
                        {meta.label}
                      </Badge>
                    </td>
                    <td className="p-3 text-muted-foreground">
                      <div className="flex flex-col gap-1">
                        <span>{row.nextActionRequired}</span>
                        {row.blockingReason ? <span className="text-[10px] text-amber-600 dark:text-amber-500">{row.blockingReason}</span> : null}
                      </div>
                    </td>
                    <td className="p-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isRunPending || row.status === "queued" || row.status === "running"}
                        onClick={() => onRunBacktest(row.strategyName)}
                      >
                        {isRunPending ? "Starting" : "Run"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => { window.location.href = "/backtest"; }}>
            Run Backtest
          </Button>
          <Button size="sm" variant="outline" onClick={() => { window.location.href = "/backtest"; }}>
            Run Walk-Forward
          </Button>
          <Button size="sm" variant="outline" onClick={() => { window.location.href = "/backtest"; }}>
            View Results
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-muted-foreground">
          {missingData.length > 0 ? (
            <span>Missing data: {missingData.join(", ")}</span>
          ) : (
            <span>All tracked candidate data requirements are currently satisfied.</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
