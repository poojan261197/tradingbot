import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { toast } from "@/hooks/use-toast";

type CouncilDecision = "reject" | "revise" | "backtest" | "paper_review";

interface CouncilReviewResult {
  strategyName: string;
  mode: "fast" | "deep";
  evidenceAsOf: string;
  generatedAt: string;
  decision: CouncilDecision;
  confidence: number;
  thesis: string;
  reasons: string[];
  requiredNextSteps: string[];
  proposedTests: string[];
  managerStatus: "available" | "unavailable";
  decisionSource: "research_manager" | "fail_closed_manager_unavailable";
  unavailableRoles: string[];
  executionAuthority: "none";
}

interface CouncilReview {
  reviewKey: string;
  evidenceHash: string;
  promptVersion: string;
  modelConfig: unknown;
  status: string;
  inputProvenance: unknown;
  input: unknown;
  result: CouncilReviewResult | null;
  providerOutcome: unknown;
  createdAt: string;
  completedAt: string | null;
}

interface CouncilStatus {
  promptVersion: string;
  modelConfig: Record<string, string>;
  provider: {
    enabled: boolean;
    api_key_set: boolean;
    last_successful_call: string | null;
    roles: Record<string, {
      key_count: number;
      available_keys: number;
      cooling_down_keys: number;
      requests_last_minute: number;
    }>;
    models: Record<string, string>;
  };
  executionAuthority: "none";
  latestReview: CouncilReview | null;
}

export interface CouncilTournamentEvidence {
  id: number;
  status: string;
  createdAt: string;
  completedAt: string | null;
  config: { sourceRunId?: number; sourceRunKind?: string } | null;
  report: {
    entries: Array<{
      strategy: string;
      promotionStatus: string;
      totalTrades: number;
      winRate: number;
      profitFactor: number;
      expectancy: number;
      maxDrawdownPct: number;
      positiveWalkForwardFolds: number;
      totalWalkForwardFolds: number;
      allowedMacroRegimes?: string[];
    }>;
  } | null;
}

interface CouncilReviewPanelProps {
  tournaments: CouncilTournamentEvidence[];
  isLoadingEvidence: boolean;
  evidenceError?: string | null;
}

function reviewList(payload: CouncilReview[] | { reviews?: CouncilReview[] }): CouncilReview[] {
  return Array.isArray(payload) ? payload : payload.reviews ?? [];
}

function reviewValue(payload: CouncilReview | { review?: CouncilReview } | null): CouncilReview | null {
  if (!payload) return null;
  return "reviewKey" in payload ? payload : payload.review ?? null;
}

function providerCapacity(status: CouncilStatus | undefined): string {
  if (!status) return "--";
  const capacities = Object.values(status.provider.roles);
  const configured = capacities.reduce((total, role) => total + role.key_count, 0);
  const available = capacities.reduce((total, role) => total + role.available_keys, 0);
  return `${available}/${configured} role-key slots available`;
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "--";
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? value : parsed.toLocaleString();
}

function decisionBadgeVariant(decision: CouncilDecision | undefined): "default" | "secondary" | "destructive" | "outline" {
  if (decision === "reject") return "destructive";
  if (decision === "paper_review") return "default";
  if (decision === "revise" || decision === "backtest") return "secondary";
  return "outline";
}

export function NimCouncilReviewPanel({ tournaments, isLoadingEvidence, evidenceError }: CouncilReviewPanelProps) {
  const queryClient = useQueryClient();
  const availableTournaments = useMemo(
    () => tournaments.filter((row) => row.report?.entries.length && row.config?.sourceRunId),
    [tournaments],
  );
  const [selectedTournamentId, setSelectedTournamentId] = useState<number | null>(null);
  const [selectedStrategy, setSelectedStrategy] = useState("");
  const [lastSubmission, setLastSubmission] = useState<{ reviewKey: string; reused: boolean } | null>(null);

  const selectedTournament = availableTournaments.find((row) => row.id === selectedTournamentId) ?? null;
  const selectedEntry = selectedTournament?.report?.entries.find((entry) => entry.strategy === selectedStrategy) ?? null;
  const linkedBacktestRunId = selectedTournament?.config?.sourceRunId ?? null;
  const canRun = Boolean(selectedTournament && selectedEntry && linkedBacktestRunId);

  useEffect(() => {
    if (availableTournaments.length === 0) {
      setSelectedTournamentId(null);
      return;
    }
    if (!availableTournaments.some((row) => row.id === selectedTournamentId)) {
      setSelectedTournamentId(availableTournaments[0]!.id);
    }
  }, [availableTournaments, selectedTournamentId]);

  useEffect(() => {
    const entries = selectedTournament?.report?.entries ?? [];
    if (!entries.some((entry) => entry.strategy === selectedStrategy)) {
      setSelectedStrategy(entries[0]?.strategy ?? "");
    }
  }, [selectedStrategy, selectedTournament]);

  const statusQuery = useQuery<CouncilStatus>({
    queryKey: ["/api/research/nim-council/status"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/nim-council/status");
      return res.json();
    },
    refetchInterval: 60_000,
  });

  const latestQuery = useQuery<CouncilReview | null>({
    queryKey: ["/api/research/nim-council/reviews/latest", selectedStrategy],
    queryFn: async () => {
      const res = await fetch(`/api/research/nim-council/reviews/latest?strategyName=${encodeURIComponent(selectedStrategy)}`, {
        credentials: "same-origin",
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error((await res.text()) || `Council latest request failed (${res.status}).`);
      return reviewValue(await res.json());
    },
    enabled: Boolean(selectedStrategy),
  });

  const historyQuery = useQuery<CouncilReview[]>({
    queryKey: ["/api/research/nim-council/reviews", selectedStrategy],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/research/nim-council/reviews?strategyName=${encodeURIComponent(selectedStrategy)}&limit=6`,
      );
      return reviewList(await res.json());
    },
    enabled: Boolean(selectedStrategy),
  });

  const runReview = useMutation<{ review: CouncilReview; reused: boolean }>({
    mutationFn: async () => {
      if (!selectedTournament || !selectedEntry || !linkedBacktestRunId) {
        throw new Error("Select persisted tournament evidence with a linked source run first.");
      }
      const totalFolds = selectedEntry.totalWalkForwardFolds;
      const walkForwardPassed = totalFolds > 0 && selectedEntry.positiveWalkForwardFolds / totalFolds >= 0.5;
      const tournamentPassed = ["paper_candidate", "paper_active", "live_candidate"].includes(selectedEntry.promotionStatus);
      const res = await apiRequest("POST", "/api/research/nim-council/reviews", {
        input: {
          strategyName: selectedEntry.strategy,
          hypothesis: `Research-only review of persisted tournament #${selectedTournament.id} and linked source run #${linkedBacktestRunId}.`,
          mode: "fast",
          evidenceAsOf: selectedTournament.completedAt ?? selectedTournament.createdAt,
          metrics: {
            totalTrades: selectedEntry.totalTrades,
            winRate: selectedEntry.winRate,
            profitFactor: selectedEntry.profitFactor,
            expectancy: selectedEntry.expectancy,
            maxDrawdownPct: selectedEntry.maxDrawdownPct,
            positiveWalkForwardFolds: selectedEntry.positiveWalkForwardFolds,
            totalWalkForwardFolds: selectedEntry.totalWalkForwardFolds,
          },
          gates: {
            dataQualityPassed: false,
            walkForwardPassed,
            tournamentPassed,
            paperValidationPassed: false,
          },
          context: {
            symbols: [],
            marketRegimes: selectedEntry.allowedMacroRegimes ?? [],
            dataQualitySummary: "Use canonical persisted evidence linked by ID; client values are display context only.",
          },
        },
        evidence: {
          tournamentRunId: selectedTournament.id,
          backtestRunId: linkedBacktestRunId,
        },
      });
      return res.json();
    },
    onSuccess: (data) => {
      setLastSubmission({ reviewKey: data.review.reviewKey, reused: data.reused });
      toast({
        title: data.reused ? "Council review reused" : "Council review completed",
        description: data.reused
          ? "The stored evidence hash matched an existing review."
          : "A new research-only review was persisted.",
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/nim-council/reviews"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/nim-council/reviews/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/nim-council/status"] });
    },
    onError: (error: Error) => {
      toast({ title: "Council review failed", description: error.message, variant: "destructive" });
    },
  });

  const latest = latestQuery.data ?? null;
  const result = latest?.result ?? null;
  const latestReuse = latest && lastSubmission?.reviewKey === latest.reviewKey ? lastSubmission.reused : null;
  const provider = "NVIDIA NIM";
  const providerAvailable = statusQuery.data
    ? statusQuery.data.provider.enabled && statusQuery.data.provider.api_key_set
    : undefined;
  const authority = result?.executionAuthority ?? statusQuery.data?.executionAuthority ?? "none";

  return (
    <section className="space-y-4 rounded-lg border border-cyan-500/30 bg-cyan-500/[0.04] p-4" aria-label="NVIDIA research council reviews">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">NVIDIA Research Council</h3>
            <Badge variant="outline" className="border-cyan-500/50 text-cyan-300">research only</Badge>
            <Badge variant="destructive" className="uppercase tracking-wide">executionAuthority: {authority}</Badge>
          </div>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
            Reviews are immutable research evidence. This panel cannot activate a strategy, change a gate, or place an order.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <div className="rounded-md border border-border/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Provider</div>
            <div className="mt-1 font-medium">{provider}</div>
          </div>
          <div className="rounded-md border border-border/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Key capacity</div>
            <div className="mt-1 font-medium">{statusQuery.isLoading ? "Loading..." : providerCapacity(statusQuery.data)}</div>
          </div>
          <div className="rounded-md border border-border/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Provider status</div>
            <div className={providerAvailable === false ? "mt-1 font-medium text-amber-400" : "mt-1 font-medium text-green-400"}>
              {statusQuery.isError ? "unavailable" : providerAvailable === false ? "not configured" : "available"}
            </div>
          </div>
        </div>
      </div>

      {statusQuery.data ? (
        <div className="flex flex-wrap gap-2 text-xs">
          {Object.entries(statusQuery.data.provider.roles).map(([role, capacity]) => (
            <Badge key={role} variant="outline" className="font-normal">
              {role}: {capacity.available_keys}/{capacity.key_count} available
              {capacity.cooling_down_keys ? ` · ${capacity.cooling_down_keys} cooling` : ""}
              {` · ${capacity.requests_last_minute}/min`}
            </Badge>
          ))}
          <span className="self-center text-muted-foreground">
            Last successful call: {formatTimestamp(statusQuery.data.provider.last_successful_call)}
          </span>
        </div>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-[minmax(220px,0.8fr)_minmax(220px,0.8fr)_auto]">
        <label className="space-y-1 text-xs">
          <span className="uppercase tracking-[0.16em] text-muted-foreground">Stored tournament evidence</span>
          <select
            value={selectedTournamentId ?? ""}
            onChange={(event) => setSelectedTournamentId(event.target.value ? Number(event.target.value) : null)}
            className="h-10 w-full rounded-md border border-border/60 bg-background px-3 text-sm"
            disabled={isLoadingEvidence || availableTournaments.length === 0}
          >
            <option value="">Select persisted evidence</option>
            {availableTournaments.map((row) => (
              <option key={row.id} value={row.id}>
                tournament #{row.id} · source #{row.config?.sourceRunId} ({row.config?.sourceRunKind ?? "research run"})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="uppercase tracking-[0.16em] text-muted-foreground">Strategy in evidence</span>
          <select
            value={selectedStrategy}
            onChange={(event) => setSelectedStrategy(event.target.value)}
            className="h-10 w-full rounded-md border border-border/60 bg-background px-3 text-sm"
            disabled={!selectedTournament}
          >
            <option value="">Select strategy</option>
            {selectedTournament?.report?.entries.map((entry) => (
              <option key={entry.strategy} value={entry.strategy}>{entry.strategy}</option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <Button
            onClick={() => runReview.mutate()}
            disabled={!canRun || runReview.isPending}
            title={canRun ? "Run or reuse a review for the selected persisted evidence." : "Persisted tournament and linked source-run IDs are required."}
          >
            {runReview.isPending ? "Reviewing..." : "Run research review"}
          </Button>
        </div>
      </div>

      {evidenceError ? <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">Evidence failed to load: {evidenceError}</div> : null}
      {!isLoadingEvidence && !evidenceError && availableTournaments.length === 0 ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
          Run a strategy tournament from a completed stored research run before requesting a council review.
        </div>
      ) : null}
      {statusQuery.isError ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
          Provider capacity is unavailable: {(statusQuery.error as Error).message}
        </div>
      ) : null}
      {latestQuery.isError || historyQuery.isError ? (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          Reviews failed to load: {((latestQuery.error ?? historyQuery.error) as Error).message}
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
        <div className="rounded-md border border-border/60 bg-background/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Latest persisted decision</div>
            <div className="flex flex-wrap items-center gap-2">
              {latestReuse != null ? <Badge variant={latestReuse ? "secondary" : "default"}>{latestReuse ? "reused" : "new"}</Badge> : null}
              {latest ? <Badge variant="outline">{latest.status}</Badge> : null}
              {result ? <Badge variant={decisionBadgeVariant(result.decision)}>{result.decision.replace("_", " ")}</Badge> : null}
            </div>
          </div>
          {latestQuery.isLoading ? (
            <div className="mt-3 text-sm text-muted-foreground">Loading latest review...</div>
          ) : result && latest ? (
            <div className="mt-3 space-y-3">
              <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div><span className="text-muted-foreground">Evidence hash:</span> <span className="font-mono">{latest.evidenceHash.slice(0, 12)}</span></div>
                <div><span className="text-muted-foreground">Confidence:</span> {(result.confidence * 100).toFixed(0)}%</div>
                <div><span className="text-muted-foreground">Manager:</span> {result.managerStatus}</div>
                <div><span className="text-muted-foreground">Completed:</span> {formatTimestamp(latest.completedAt)}</div>
              </div>
              <p className="text-sm">{result.thesis}</p>
              {result.unavailableRoles.length ? (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted-foreground">Unavailable roles:</span>
                  {result.unavailableRoles.map((role) => <Badge key={role} variant="destructive">{role}</Badge>)}
                </div>
              ) : null}
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Reasons</div>
                  <ul className="mt-2 space-y-1 text-xs">
                    {result.reasons.slice(0, 5).map((reason) => <li key={reason}>• {reason}</li>)}
                  </ul>
                </div>
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Required next steps</div>
                  {result.requiredNextSteps.length ? (
                    <ul className="mt-2 space-y-1 text-xs">
                      {result.requiredNextSteps.slice(0, 5).map((step) => <li key={step}>• {step}</li>)}
                    </ul>
                  ) : <p className="mt-2 text-xs text-muted-foreground">No next steps returned.</p>}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 text-sm text-muted-foreground">No persisted council review for this strategy yet.</div>
          )}
        </div>

        <div className="rounded-md border border-border/60 bg-background/40 p-3">
          <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Recent review history</div>
          {historyQuery.isLoading ? (
            <div className="mt-3 text-sm text-muted-foreground">Loading history...</div>
          ) : historyQuery.data?.length ? (
            <div className="mt-3 space-y-2">
              {historyQuery.data.map((review) => (
                <div key={review.reviewKey} className="rounded border border-border/50 px-2 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{review.result?.decision?.replace("_", " ") ?? review.status}</span>
                    <span className="font-mono text-muted-foreground">{review.evidenceHash.slice(0, 10)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-muted-foreground">
                    <span>{review.result?.managerStatus ?? "manager pending"}</span>
                    <span>{formatTimestamp(review.completedAt ?? review.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 text-sm text-muted-foreground">No review history.</div>
          )}
        </div>
      </div>
    </section>
  );
}
