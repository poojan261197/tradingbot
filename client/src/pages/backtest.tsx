import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TopNav } from "@/components/top-nav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest } from "@/lib/queryClient";
import { toast } from "@/hooks/use-toast";
import { ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, BarChart, Bar } from "recharts";

type StrategyKey = "momentum" | "mean_reversion" | "sentiment" | "options";

interface BacktestStatusPayload {
  runId: number;
  kind: "backtest" | "walk_forward";
  status: "queued" | "running" | "completed" | "failed";
  progress?: {
    phase: string;
    currentSymbol?: string | null;
    currentDate?: string | null;
    symbolsProcessed: number;
    totalSymbols: number;
    tradesGenerated: number;
    progressPct: number;
    message?: string;
  } | null;
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
}

interface BacktestTrade {
  symbol: string;
  strategy: StrategyKey;
  regime: string;
  netPnL: number;
  outcome: "win" | "loss";
  exitDate: string;
}

interface BacktestResultPayload {
  generatedAt: string;
  notes: string[];
  trades: BacktestTrade[];
  equityCurve: Array<{ timestamp: string; equity: number; drawdownPct: number }>;
  summary: {
    totalTrades: number;
    winRate: number;
    totalNetPnL: number;
    expectancy: number;
    profitFactor: number;
    maxDrawdown: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    byStrategy: Record<string, { tradeCount: number; winRate: number; totalNetPnL: number; expectancy: number; profitFactor: number }>;
    byRegime: Record<string, { tradeCount: number; winRate: number; totalNetPnL: number; expectancy: number; profitFactor: number }>;
    byMonth: Record<string, { month: string; tradeCount: number; totalNetPnL: number; winRate: number; expectancy: number }>;
  };
}

interface BacktestRunEnvelope {
  run: {
    id: number;
    status: string;
    trainingGeneratedAt: string | null;
    createdAt: string;
  } | null;
  summary: any;
  result: BacktestResultPayload | null;
}

interface WalkForwardResultPayload {
  generatedAt: string;
  consistency: {
    positiveFolds: number;
    totalFolds: number;
    avgTestExpectancy: number;
    worstFoldPnL: number;
    bestFoldPnL: number;
    stdDevExpectancy: number;
  };
  folds: Array<{
    foldNumber: number;
    trainStart: string;
    trainEnd: string;
    testStart: string;
    testEnd: string;
    modelTrainedOn: number;
    testResult: {
      summary: {
        totalTrades: number;
        totalNetPnL: number;
        expectancy: number;
        winRate: number;
        profitFactor: number;
      };
    };
    foldModel: {
      status: "trained" | "not_ready";
      sampleSize: number;
      trainSampleCount: number;
      holdoutSampleCount: number;
      holdoutAuc: number | null;
      holdoutBrier: number | null;
      deploymentReady: boolean;
      note?: string;
    };
  }>;
  notes: string[];
}

interface WalkForwardEnvelope {
  run: {
    id: number;
    status: string;
    createdAt: string;
  } | null;
  summary: any;
  result: WalkForwardResultPayload | null;
}

interface HistoryRow {
  id: number;
  kind: "backtest" | "walk_forward";
  status: string;
  createdAt: string;
  completedAt: string | null;
  trainingGeneratedAt: string | null;
  summary: any;
}

interface LiveReadinessReport {
  ready: boolean;
  gates: Array<{
    name: string;
    passed: boolean;
    current: number | string;
    required: number | string;
    description: string;
  }>;
  blockers: string[];
  recommendations: string[];
}

interface AutoBacktestStatus {
  enabled: boolean;
  running: boolean;
  status: "idle" | "running" | "completed" | "failed" | "skipped";
  currentStep: string | null;
  message: string | null;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastError: string | null;
  backtestRunId: number | null;
  walkForwardRunId: number | null;
  progress: BacktestStatusPayload["progress"] | null;
  config: {
    symbols: string[];
    startDate: string;
    endDate: string;
    strategies: StrategyKey[];
  } | null;
  training: { inserted: number; skipped: number } | null;
}

const STRATEGY_OPTIONS: StrategyKey[] = ["momentum", "mean_reversion", "sentiment", "options"];

function formatPct(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "--";
  return `${(value * 100).toFixed(2)}%`;
}

function formatCurrency(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "--";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || Number.isNaN(value)) return "--";
  return value.toFixed(digits);
}

export default function BacktestPage() {
  const queryClient = useQueryClient();
  const [symbols, setSymbols] = useState("AAPL,MSFT,NVDA,SPY,QQQ");
  const [startDate, setStartDate] = useState("2026-01-01");
  const [endDate, setEndDate] = useState("2026-04-24");
  const [slippagePct, setSlippagePct] = useState("0.001");
  const [mlThreshold, setMlThreshold] = useState("0.75");
  const [minSignalStrength, setMinSignalStrength] = useState("0.5");
  const [commissionPerTrade, setCommissionPerTrade] = useState("0");
  const [initialCapital, setInitialCapital] = useState("100000");
  const [maxOpenTrades, setMaxOpenTrades] = useState("3");
  const [stopLossPct, setStopLossPct] = useState("0.02");
  const [takeProfitPct, setTakeProfitPct] = useState("0.03");
  const [marketHoursOnly, setMarketHoursOnly] = useState(true);
  const [avoidOpenCloseMinutes, setAvoidOpenCloseMinutes] = useState("5");
  const [minBarDollarVolume, setMinBarDollarVolume] = useState("100000");
  const [minAverageDailyDollarVolume, setMinAverageDailyDollarVolume] = useState("5000000");
  const [maxParticipationPct, setMaxParticipationPct] = useState("0.02");
  const [volumeSlippageFactor, setVolumeSlippageFactor] = useState("0.002");
  const [excludeHighVolatilityRegimes, setExcludeHighVolatilityRegimes] = useState(true);
  const [excludeBearishRegimes, setExcludeBearishRegimes] = useState(true);
  const [requireBullishNormalRegime, setRequireBullishNormalRegime] = useState(true);
  const [strategies, setStrategies] = useState<Record<StrategyKey, boolean>>({
    momentum: true,
    mean_reversion: false,
    sentiment: false,
    options: false,
  });

  const backtestStatusQuery = useQuery<BacktestStatusPayload | null>({
    queryKey: ["/api/backtest/status?kind=backtest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/status?kind=backtest");
      return res.json();
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.status === "queued" || data?.status === "running" ? 3000 : false;
    },
  });

  const walkForwardStatusQuery = useQuery<BacktestStatusPayload | null>({
    queryKey: ["/api/backtest/status?kind=walk_forward"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/status?kind=walk_forward");
      return res.json();
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.status === "queued" || data?.status === "running" ? 3000 : false;
    },
  });

  const latestBacktestQuery = useQuery<BacktestRunEnvelope>({
    queryKey: ["/api/backtest/results"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/results");
      return res.json();
    },
  });

  const latestWalkForwardQuery = useQuery<WalkForwardEnvelope>({
    queryKey: ["/api/backtest/walk-forward/results"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/walk-forward/results");
      return res.json();
    },
  });

  const historyQuery = useQuery<HistoryRow[]>({
    queryKey: ["/api/backtest/history"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/history?limit=12");
      return res.json();
    },
  });

  const readinessQuery = useQuery<LiveReadinessReport>({
    queryKey: ["/api/backtest/readiness"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/readiness");
      return res.json();
    },
  });

  const autoStatusQuery = useQuery<AutoBacktestStatus>({
    queryKey: ["/api/backtest/auto/status"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/auto/status");
      return res.json();
    },
    refetchInterval: (query) => (query.state.data?.running ? 3000 : false),
  });

  const buildBacktestPayload = () => ({
    symbols: symbols
      .split(/[,\n]/)
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean),
    startDate,
    endDate,
    strategies: STRATEGY_OPTIONS.filter((strategy) => strategies[strategy]),
    mlThreshold: Number(mlThreshold),
    minSignalStrength: Number(minSignalStrength),
    slippagePct: Number(slippagePct),
    commissionPerTrade: Number(commissionPerTrade),
    initialCapital: Number(initialCapital),
    maxOpenTrades: Number(maxOpenTrades),
    stopLossPct: Number(stopLossPct),
    takeProfitPct: Number(takeProfitPct),
    marketHoursOnly,
    avoidOpenCloseMinutes: Number(avoidOpenCloseMinutes),
    minBarDollarVolume: Number(minBarDollarVolume),
    minAverageDailyDollarVolume: Number(minAverageDailyDollarVolume),
    maxParticipationPct: Number(maxParticipationPct),
    volumeSlippageFactor: Number(volumeSlippageFactor),
    excludeHighVolatilityRegimes,
    excludeBearishRegimes,
    allowedRegimeTrends: requireBullishNormalRegime ? ["bullish"] : undefined,
    allowedRegimeVolatilities: requireBullishNormalRegime ? ["normal"] : undefined,
  });

  const runBacktest = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/backtest/run", buildBacktestPayload());
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Backtest queued", description: "History fetch and replay are running in the background." });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=backtest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Backtest failed to start", description: error.message, variant: "destructive" });
    },
  });

  const runWalkForward = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/backtest/walk-forward", {
        backtestConfig: buildBacktestPayload(),
        walkForwardConfig: {
          totalStartDate: startDate,
          totalEndDate: endDate,
          trainWindowDays: 60,
          testWindowDays: 20,
          stepDays: 20,
        },
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Walk-forward queued", description: "Fold analysis is running in the background." });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=walk_forward"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Walk-forward failed to start", description: error.message, variant: "destructive" });
    },
  });

  const generateTrainingData = useMutation({
    mutationFn: async () => {
      const runId = latestBacktestQuery.data?.run?.id;
      if (!runId) {
        throw new Error("Run a backtest first.");
      }
      const res = await apiRequest("POST", "/api/backtest/generate-training-data", {
        runId,
        opts: {
          source: "backtest",
          markAsBackfill: true,
          minHoldBars: 5,
          qualityThreshold: "medium",
        },
      });
      return res.json();
    },
    onSuccess: (data: { inserted: number; skipped: number }) => {
      toast({
        title: "Training examples generated",
        description: `${data.inserted} inserted, ${data.skipped} skipped.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/results"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Training generation failed", description: error.message, variant: "destructive" });
    },
  });

  const startAutoPipeline = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/backtest/auto/start", { force: true });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Auto pipeline queued", description: "Backtest, training examples, and walk-forward will run in sequence." });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/auto/status"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=backtest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=walk_forward"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Auto pipeline failed to start", description: error.message, variant: "destructive" });
    },
  });

  const latestBacktest = latestBacktestQuery.data?.result;
  const latestWalkForward = latestWalkForwardQuery.data?.result;
  const autoStatus = autoStatusQuery.data;

  useEffect(() => {
    if (autoStatus?.status !== "completed") return;
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/results"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/walk-forward/results"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/readiness"] });
  }, [autoStatus?.lastCompletedAt, autoStatus?.status, queryClient]);

  const monthlyRows = latestBacktest
    ? Object.values(latestBacktest.summary.byMonth).sort((left, right) => left.month.localeCompare(right.month))
    : [];
  const regimeRows = latestBacktest
    ? Object.entries(latestBacktest.summary.byRegime)
    : [];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopNav title="TradeBot AI" subtitle="Historical Replay, Walk-Forward, and Live Readiness" />

      <main className="mx-auto flex max-w-[1600px] flex-col gap-6 px-4 py-6">
        <Card className="border-border/60 bg-card/70">
          <CardHeader>
            <CardTitle>Backtest Automation</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    autoStatus?.status === "completed"
                      ? "default"
                      : autoStatus?.status === "failed"
                        ? "destructive"
                        : "secondary"
                  }
                >
                  {autoStatus?.status ?? "idle"}
                </Badge>
                <span className="text-sm text-muted-foreground">{autoStatus?.currentStep ?? "ready"}</span>
              </div>
              <div className="text-sm text-muted-foreground">
                {autoStatus?.message ?? "No automatic run has started in this server session."}
              </div>
              {autoStatus?.config ? (
                <div className="text-xs text-muted-foreground">
                  {autoStatus.config.startDate} to {autoStatus.config.endDate} | {autoStatus.config.symbols.length} symbols | {autoStatus.config.strategies.join(", ")}
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <MiniStat label="Backtest Run" value={autoStatus?.backtestRunId ? `#${autoStatus.backtestRunId}` : "--"} />
              <MiniStat label="Walk-Forward" value={autoStatus?.walkForwardRunId ? `#${autoStatus.walkForwardRunId}` : "--"} />
              <MiniStat label="Training Rows" value={autoStatus?.training ? String(autoStatus.training.inserted) : "--"} />
              <Button onClick={() => startAutoPipeline.mutate()} disabled={autoStatus?.running || startAutoPipeline.isPending}>
                {autoStatus?.running ? "Running" : "Run Auto Pipeline"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
          <Card className="border-border/60 bg-card/70">
            <CardHeader>
              <CardTitle>Backtest Config</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="symbols">Symbols</Label>
                <Textarea
                  id="symbols"
                  value={symbols}
                  onChange={(event) => setSymbols(event.target.value)}
                  className="min-h-24"
                />
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="startDate">Start Date</Label>
                  <Input id="startDate" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="endDate">End Date</Label>
                  <Input id="endDate" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="slippagePct">Slippage %</Label>
                  <Input id="slippagePct" value={slippagePct} onChange={(event) => setSlippagePct(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mlThreshold">ML Threshold</Label>
                  <Input id="mlThreshold" value={mlThreshold} onChange={(event) => setMlThreshold(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="minSignalStrength">Min Signal</Label>
                  <Input id="minSignalStrength" value={minSignalStrength} onChange={(event) => setMinSignalStrength(event.target.value)} />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="commissionPerTrade">Commission</Label>
                  <Input id="commissionPerTrade" value={commissionPerTrade} onChange={(event) => setCommissionPerTrade(event.target.value)} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2">
                  <Label htmlFor="excludeHighVolatilityRegimes">Skip High Volatility</Label>
                  <Checkbox
                    id="excludeHighVolatilityRegimes"
                    checked={excludeHighVolatilityRegimes}
                    onCheckedChange={(checked) => setExcludeHighVolatilityRegimes(checked === true)}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 md:col-span-2">
                  <Label htmlFor="excludeBearishRegimes">Skip Bearish Regimes</Label>
                  <Checkbox
                    id="excludeBearishRegimes"
                    checked={excludeBearishRegimes}
                    onCheckedChange={(checked) => setExcludeBearishRegimes(checked === true)}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 md:col-span-2">
                  <Label htmlFor="requireBullishNormalRegime">Bullish Normal Only</Label>
                  <Checkbox
                    id="requireBullishNormalRegime"
                    checked={requireBullishNormalRegime}
                    onCheckedChange={(checked) => setRequireBullishNormalRegime(checked === true)}
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="initialCapital">Initial Capital</Label>
                  <Input id="initialCapital" value={initialCapital} onChange={(event) => setInitialCapital(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="maxOpenTrades">Max Open Trades</Label>
                  <Input id="maxOpenTrades" value={maxOpenTrades} onChange={(event) => setMaxOpenTrades(event.target.value)} />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="stopLossPct">Stop Loss %</Label>
                  <Input id="stopLossPct" value={stopLossPct} onChange={(event) => setStopLossPct(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="takeProfitPct">Take Profit %</Label>
                  <Input id="takeProfitPct" value={takeProfitPct} onChange={(event) => setTakeProfitPct(event.target.value)} />
                </div>
              </div>

              <div className="space-y-3 rounded-md border border-border/60 p-3">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="marketHoursOnly">Market Hours</Label>
                  <Checkbox
                    id="marketHoursOnly"
                    checked={marketHoursOnly}
                    onCheckedChange={(checked) => setMarketHoursOnly(checked === true)}
                  />
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="avoidOpenCloseMinutes">Open/Close Buffer</Label>
                    <Input
                      id="avoidOpenCloseMinutes"
                      value={avoidOpenCloseMinutes}
                      onChange={(event) => setAvoidOpenCloseMinutes(event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="volumeSlippageFactor">Impact Slippage</Label>
                    <Input
                      id="volumeSlippageFactor"
                      value={volumeSlippageFactor}
                      onChange={(event) => setVolumeSlippageFactor(event.target.value)}
                    />
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="minBarDollarVolume">Min Bar $ Volume</Label>
                    <Input
                      id="minBarDollarVolume"
                      value={minBarDollarVolume}
                      onChange={(event) => setMinBarDollarVolume(event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="minAverageDailyDollarVolume">Min Avg Daily $ Volume</Label>
                    <Input
                      id="minAverageDailyDollarVolume"
                      value={minAverageDailyDollarVolume}
                      onChange={(event) => setMinAverageDailyDollarVolume(event.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="maxParticipationPct">Max Participation %</Label>
                  <Input
                    id="maxParticipationPct"
                    value={maxParticipationPct}
                    onChange={(event) => setMaxParticipationPct(event.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Strategies</Label>
                <div className="grid gap-3 md:grid-cols-2">
                  {STRATEGY_OPTIONS.map((strategy) => (
                    <label key={strategy} className="flex items-center gap-3 rounded-md border border-border/60 px-3 py-2 text-sm">
                      <Checkbox
                        checked={strategies[strategy]}
                        onCheckedChange={(checked) =>
                          setStrategies((current) => ({
                            ...current,
                            [strategy]: checked === true,
                          }))
                        }
                      />
                      <span>{strategy}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <Button onClick={() => runBacktest.mutate()} disabled={runBacktest.isPending}>
                  Run Backtest
                </Button>
                <Button variant="outline" onClick={() => runWalkForward.mutate()} disabled={runWalkForward.isPending}>
                  Run Walk-Forward
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => generateTrainingData.mutate()}
                  disabled={generateTrainingData.isPending || !latestBacktestQuery.data?.run?.id}
                >
                  Generate Training Data
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <div className="grid gap-4 md:grid-cols-2">
              {[backtestStatusQuery.data, walkForwardStatusQuery.data].map((status, index) => (
                <Card key={index} className="border-border/60 bg-card/70">
                  <CardHeader>
                    <CardTitle>{index === 0 ? "Backtest Status" : "Walk-Forward Status"}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <div className="flex items-center gap-2">
                      <Badge variant={status?.status === "completed" ? "default" : status?.status === "failed" ? "destructive" : "secondary"}>
                        {status?.status ?? "idle"}
                      </Badge>
                      {status?.progress?.message ? <span className="text-muted-foreground">{status.progress.message}</span> : null}
                    </div>
                    <div className="text-muted-foreground">
                      Progress: {formatNumber(status?.progress?.progressPct ?? 0, 1)}%
                    </div>
                    <div className="text-muted-foreground">
                      Trades generated: {status?.progress?.tradesGenerated ?? 0}
                    </div>
                    <div className="text-muted-foreground">
                      Current symbol: {status?.progress?.currentSymbol ?? "--"}
                    </div>
                    <div className="text-muted-foreground">
                      Current date: {status?.progress?.currentDate ?? "--"}
                    </div>
                    {status?.errorMessage ? (
                      <div className="text-sm text-red-400">{status.errorMessage}</div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-5">
              <MetricCard label="Trades" value={String(latestBacktest?.summary.totalTrades ?? 0)} />
              <MetricCard label="Net P&L" value={formatCurrency(latestBacktest?.summary.totalNetPnL)} />
              <MetricCard label="Win Rate" value={formatPct(latestBacktest?.summary.winRate)} />
              <MetricCard label="Profit Factor" value={formatNumber(latestBacktest?.summary.profitFactor, 2)} />
              <MetricCard label="Max Drawdown" value={formatCurrency(latestBacktest?.summary.maxDrawdown)} />
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Equity Curve</CardTitle>
                </CardHeader>
                <CardContent className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={latestBacktest?.equityCurve ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.3)" />
                      <XAxis dataKey="timestamp" hide />
                      <YAxis tickFormatter={(value) => `$${Math.round(value / 1000)}k`} />
                      <Tooltip formatter={(value: number) => formatCurrency(value)} />
                      <Line type="monotone" dataKey="equity" stroke="hsl(var(--primary))" dot={false} strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Monthly P&amp;L</CardTitle>
                </CardHeader>
                <CardContent className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={monthlyRows}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.3)" />
                      <XAxis dataKey="month" />
                      <YAxis tickFormatter={(value) => `$${Math.round(value)}`} />
                      <Tooltip formatter={(value: number) => formatCurrency(value)} />
                      <Bar dataKey="totalNetPnL" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Strategy Breakdown</CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Strategy</TableHead>
                        <TableHead>Trades</TableHead>
                        <TableHead>Win Rate</TableHead>
                        <TableHead>Net P&amp;L</TableHead>
                        <TableHead>Expectancy</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {latestBacktest ? Object.entries(latestBacktest.summary.byStrategy).map(([strategy, row]) => (
                        <TableRow key={strategy}>
                          <TableCell>{strategy}</TableCell>
                          <TableCell>{row.tradeCount}</TableCell>
                          <TableCell>{formatPct(row.winRate)}</TableCell>
                          <TableCell>{formatCurrency(row.totalNetPnL)}</TableCell>
                          <TableCell>{formatCurrency(row.expectancy)}</TableCell>
                        </TableRow>
                      )) : null}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Strategy × Regime</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {regimeRows.length === 0 ? (
                    <div className="text-sm text-muted-foreground">Run a backtest to populate regime performance.</div>
                  ) : (
                    regimeRows.map(([regime, row]) => (
                      <div key={regime} className="flex items-center justify-between rounded-md border border-border/50 px-3 py-2 text-sm">
                        <span className="max-w-[60%] truncate">{regime}</span>
                        <div className="flex items-center gap-4">
                          <span>{row.tradeCount} trades</span>
                          <span>{formatPct(row.winRate)}</span>
                          <span>{formatCurrency(row.totalNetPnL)}</span>
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-6 xl:grid-cols-[1.4fr_minmax(0,1fr)]">
              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Walk-Forward Report</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-4">
                    <MetricCard compact label="Positive Folds" value={`${latestWalkForward?.consistency.positiveFolds ?? 0}/${latestWalkForward?.consistency.totalFolds ?? 0}`} />
                    <MetricCard compact label="Avg Expectancy" value={formatCurrency(latestWalkForward?.consistency.avgTestExpectancy)} />
                    <MetricCard compact label="Best Fold" value={formatCurrency(latestWalkForward?.consistency.bestFoldPnL)} />
                    <MetricCard compact label="Worst Fold" value={formatCurrency(latestWalkForward?.consistency.worstFoldPnL)} />
                  </div>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fold</TableHead>
                        <TableHead>Train Window</TableHead>
                        <TableHead>Test Window</TableHead>
                        <TableHead>Trades</TableHead>
                        <TableHead>Model</TableHead>
                        <TableHead>AUC</TableHead>
                        <TableHead>Net P&amp;L</TableHead>
                        <TableHead>Expectancy</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {latestWalkForward?.folds.map((fold) => (
                        <TableRow key={fold.foldNumber}>
                          <TableCell>{fold.foldNumber}</TableCell>
                          <TableCell>{fold.trainStart} to {fold.trainEnd}</TableCell>
                          <TableCell>{fold.testStart} to {fold.testEnd}</TableCell>
                          <TableCell>{fold.testResult.summary.totalTrades}</TableCell>
                          <TableCell>
                            <Badge variant={fold.foldModel.status === "trained" ? "default" : "secondary"}>
                              {fold.foldModel.status === "trained"
                                ? `${fold.foldModel.trainSampleCount}/${fold.foldModel.holdoutSampleCount}`
                                : "fallback"}
                            </Badge>
                          </TableCell>
                          <TableCell>{fold.foldModel.holdoutAuc == null ? "--" : formatNumber(fold.foldModel.holdoutAuc, 3)}</TableCell>
                          <TableCell>{formatCurrency(fold.testResult.summary.totalNetPnL)}</TableCell>
                          <TableCell>{formatCurrency(fold.testResult.summary.expectancy)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Live Readiness</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Badge variant={readinessQuery.data?.ready ? "default" : "destructive"}>
                      {readinessQuery.data?.ready ? "READY FOR MICRO-LIVE" : "NOT READY"}
                    </Badge>
                  </div>
                  {readinessQuery.data?.gates.map((gate) => (
                    <div key={gate.name} className="rounded-md border border-border/50 px-3 py-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="text-sm font-medium">{gate.description}</div>
                        <Badge variant={gate.passed ? "default" : "destructive"}>
                          {gate.passed ? "Pass" : "Fail"}
                        </Badge>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        Current: {String(gate.current)} | Required: {String(gate.required)}
                      </div>
                    </div>
                  ))}
                  {readinessQuery.data?.recommendations.length ? (
                    <div className="space-y-2 pt-2 text-sm text-muted-foreground">
                      {readinessQuery.data.recommendations.map((item) => (
                        <div key={item}>{item}</div>
                      ))}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </div>

            <Card className="border-border/60 bg-card/70">
              <CardHeader>
                <CardTitle>Run History</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead>Completed</TableHead>
                      <TableHead>Training</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyQuery.data?.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{row.id}</TableCell>
                        <TableCell>{row.kind}</TableCell>
                        <TableCell>{row.status}</TableCell>
                        <TableCell>{row.createdAt.replace("T", " ").slice(0, 16)}</TableCell>
                        <TableCell>{row.completedAt ? row.completedAt.replace("T", " ").slice(0, 16) : "--"}</TableCell>
                        <TableCell>{row.trainingGeneratedAt ? "generated" : "--"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}

function MetricCard(props: { label: string; value: string; compact?: boolean }) {
  return (
    <Card className="border-border/60 bg-card/70">
      <CardContent className={props.compact ? "p-4" : "p-5"}>
        <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{props.label}</div>
        <div className="mt-2 text-xl font-semibold">{props.value}</div>
      </CardContent>
    </Card>
  );
}

function MiniStat(props: { label: string; value: string }) {
  return (
    <div className="min-w-32 rounded-md border border-border/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{props.label}</div>
      <div className="mt-1 text-sm font-semibold">{props.value}</div>
    </div>
  );
}
