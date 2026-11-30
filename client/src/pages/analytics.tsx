import type { ReactNode } from "react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DISPLAY_TIMEZONE } from "@shared/toronto-time";
import { cn } from "@/lib/utils";
import { TopNav } from "@/components/top-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Filter,
  LineChart as LineChartIcon,
  ScanSearch,
} from "lucide-react";

type RangeOption = "30" | "90" | "365" | "all";
type TradeSortBy = "entryTime" | "profitLoss" | "holdMinutes";
type TradeSortDir = "asc" | "desc";
type TradeOutcomeFilter = "all" | "win" | "loss" | "breakeven";
type SignalActionKind = "backfill" | "train";

interface PerformanceSummary {
  totalTrades: number;
  totalPnL: number;
  winRate: number;
  avgPnL: number;
  avgWin: number;
  avgLoss: number;
  expectancy: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  avgHoldMinutes: number;
  bestDay: { date: string; pnl: number };
  worstDay: { date: string; pnl: number };
  bestTrade: { symbol: string; pnl: number };
  worstTrade: { symbol: string; pnl: number };
  currentStreak: { type: "win" | "loss"; count: number };
}

interface DailyPnL {
  date: string;
  totalPnL: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  cumulativePnL: number;
  bestTrade: number;
  worstTrade: number;
}

interface StrategyBreakdown {
  strategy: string;
  tradeCount: number;
  winRate: number;
  avgPnL: number;
  totalPnL: number;
  avgHoldMinutes: number;
  expectancy: number;
  bestTrade: number;
  worstTrade: number;
  sharpeProxy: number;
}

interface WinRateTimeSeries {
  date: string;
  rollingWinRate: number;
  tradeCount: number;
}

interface TradeLogEntry {
  id: number;
  symbol: string;
  strategy: string;
  side: string;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  profitLoss: number;
  profitLossPct: number;
  holdMinutes: number;
  regime: string;
  mlProbability: number | null;
  outcome: "win" | "loss" | "breakeven";
  featureSnapshot: Record<string, unknown> | null;
  signalStrength: number | null;
  signalDirection: "bullish" | "bearish" | "neutral";
  circuitBreaker: {
    date: string;
    status: string;
    tripReason: string | null;
    tripTime: string | null;
    resumeTime: string | null;
  } | null;
  shadowEvaluation: {
    liveModel: string;
    liveProbability: number;
    liveDecision: string;
    heuristicProbability: number;
    heuristicDecision: string;
    logisticProbability: number | null;
    logisticDecision: string | null;
    agreedOnDecision: boolean;
    outcome: string | null;
  } | null;
}

interface TradeLogResponse {
  trades: TradeLogEntry[];
  total: number;
  page: number;
}

type SignalVerdictFilter = "all" | "correct" | "incorrect" | "mixed" | "neutral";

interface SignalLearningSummary {
  primaryHorizon: string;
  totalSignals: number;
  resolvedSignals: number;
  clearSignals: number;
  correctSignals: number;
  incorrectSignals: number;
  mixedSignals: number;
  neutralSignals: number;
  correctRate: number | null;
  latestModel: {
    version: string;
    trainedAt: string;
    holdoutAuc: number | null;
    holdoutBrier: number | null;
    sampleSize: number;
    clearSignals: number;
  } | null;
}

interface SignalReplayRow {
  id: number;
  symbol: string;
  baseSymbol: string;
  assetType: string;
  strategy: string;
  direction: "bullish" | "bearish" | "neutral";
  status: string;
  strength: number;
  timestamp: string;
  referencePrice: number | null;
  mlProbability: number | null;
  mlConfidence: number | null;
  mlModel: string | null;
  primaryOutcome: {
    verdict: SignalVerdictFilter | null;
    forwardReturnPct: number | null;
    directionalReturnPct: number | null;
    maxFavorableExcursionPct: number | null;
    maxAdverseExcursionPct: number | null;
  };
  shadowSnapshot: {
    liveModel: string;
    liveProbability: number;
    liveDecision: string;
    heuristicProbability: number;
    heuristicDecision: string;
    logisticProbability: number | null;
    logisticDecision: string | null;
    agreedOnDecision: boolean;
    opportunityModel?: string | null;
    opportunityProbability?: number | null;
    opportunityConfidence?: number | null;
    opportunityDecision?: "promising" | "weak" | null;
    opportunityThreshold?: number | null;
    opportunitySummary?: string | null;
    kronos?: {
      status: "agree" | "disagree" | "neutral" | "unavailable" | "insufficient_context" | "disabled";
      gateAction: "allow" | "block" | "rank_boost" | "rank_penalty" | "execution_blocked";
      model: string | null;
      timeframe: "5Min" | "1Day" | null;
      predLen: number | null;
      forecastReturnPct: number | null;
      directionalReturnPct: number | null;
      edgeAtr: number | null;
      confidence: "low" | "medium" | "high" | null;
      reason: string;
      latencyMs: number | null;
    } | null;
    bypassReason?: string;
  } | null;
}

interface SignalReplayPage {
  signals: SignalReplayRow[];
  total: number;
  page: number;
  limit: number;
}

interface SignalReplayDetail extends SignalReplayRow {
  reason: string;
  outcomes: Array<{
    horizon: "5m" | "15m" | "30m" | "60m" | "eod";
    minutes: number | null;
    targetTime: string;
    endPrice: number;
    forwardReturnPct: number;
    directionalReturnPct: number;
    maxFavorableExcursionPct: number;
    maxAdverseExcursionPct: number;
    verdict: SignalVerdictFilter;
  }>;
  featureSnapshot: Record<string, unknown> | null;
  chart: Array<{
    timestamp: string;
    price: number;
    relativeReturnPct: number;
  }>;
  chartWindow: {
    start: string;
    end: string;
  };
}

interface SignalOutcomeBackfillResponse {
  scanned: number;
  resolved: number;
}

interface SignalOpportunityTrainingReport {
  status: "not_ready" | "trained";
  model: string | null;
  primaryHorizon: string;
  sampleSize: number;
  clearSignals: number;
  mixedSignals: number;
  neutralSignals: number;
  trainSampleCount: number;
  holdoutSampleCount: number;
  baselineHitRate: number | null;
  candidateAuc: number | null;
  candidateBrier: number | null;
  candidateAccuracy: number | null;
  featureCoefficients: Array<{
    feature: string;
    coefficient: number | null;
    status: "used" | "dropped";
    note?: string;
  }>;
  droppedFeatures: string[];
  trainedAt: string | null;
  note?: string;
}

interface CumulativeTradePoint {
  tradeNumber: number;
  cumulativePnL: number;
}

interface DrawdownSegment {
  start: number;
  end: number;
}

const RANGE_LABELS: Record<RangeOption, string> = {
  "30": "30D",
  "90": "90D",
  "365": "1Y",
  all: "All",
};

const STRATEGY_OPTIONS = ["all", "momentum", "sentiment", "mean_reversion", "options"] as const;
const OUTCOME_OPTIONS: TradeOutcomeFilter[] = ["all", "win", "loss", "breakeven"];
const SIGNAL_VERDICT_OPTIONS: SignalVerdictFilter[] = ["all", "correct", "incorrect", "mixed", "neutral"];

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.json() as Promise<T>;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.json() as Promise<T>;
}

function formatCurrency(value: number, digits = 2): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function formatSignedCurrency(value: number, digits = 2): string {
  const formatted = formatCurrency(Math.abs(value), digits);
  return value >= 0 ? `+${formatted}` : `-${formatted}`;
}

function formatRatioPct(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

function formatSignedPct(value: number, digits = 1): string {
  const formatted = `${Math.abs(value).toFixed(digits)}%`;
  return value >= 0 ? `+${formatted}` : `-${formatted}`;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "-";
  return date.toLocaleString("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatDateLabel(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    month: "short",
    day: "numeric",
  });
}

function formatStrategyLabel(strategy: string): string {
  if (strategy === "mean_reversion") return "Mean Reversion";
  if (strategy === "momentum") return "Momentum";
  if (strategy === "sentiment") return "Sentiment";
  if (strategy === "options") return "Options";
  return strategy;
}

function formatHoldMinutes(value: number): string {
  const rounded = Math.round(value);
  if (rounded >= 60) {
    const hours = Math.floor(rounded / 60);
    const minutes = rounded % 60;
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
  }
  return `${rounded}m`;
}

function formatVerdictLabel(verdict: SignalVerdictFilter | null | undefined): string {
  if (!verdict) return "pending";
  return verdict.replace("_", " ");
}

function formatMinutesAgo(value: string | null | undefined): string {
  if (!value) return "-";
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "-";
  const diffMinutes = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
  if (diffMinutes < 1) return "<1m ago";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const hours = Math.floor(diffMinutes / 60);
  const minutes = diffMinutes % 60;
  return minutes === 0 ? `${hours}h ago` : `${hours}h ${minutes}m ago`;
}

function getDateFromRange(range: RangeOption): string | null {
  if (range === "all") return null;
  const date = new Date();
  date.setDate(date.getDate() - (Number(range) - 1));
  return date.toISOString().slice(0, 10);
}

function buildQueryString(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value == null || value === "") continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

function buildCumulativeTrades(trades: TradeLogEntry[]): CumulativeTradePoint[] {
  let cumulativePnL = 0;
  return trades.map((trade, index) => {
    cumulativePnL += trade.profitLoss;
    return {
      tradeNumber: index + 1,
      cumulativePnL: Math.round(cumulativePnL * 100) / 100,
    };
  });
}

function buildDrawdownSegments(points: CumulativeTradePoint[]): DrawdownSegment[] {
  const segments: DrawdownSegment[] = [];
  let peak = Number.NEGATIVE_INFINITY;
  let activeStart: number | null = null;

  for (const point of points) {
    if (point.cumulativePnL >= peak) {
      peak = point.cumulativePnL;
      if (activeStart != null) {
        segments.push({ start: activeStart, end: point.tradeNumber });
        activeStart = null;
      }
      continue;
    }

    if (activeStart == null) {
      activeStart = point.tradeNumber > 1 ? point.tradeNumber - 1 : point.tradeNumber;
    }
  }

  if (activeStart != null && points.length > 0) {
    segments.push({ start: activeStart, end: points[points.length - 1]!.tradeNumber });
  }

  return segments;
}

function getWinRateTone(winRate: number): string {
  if (winRate > 0.55) return "text-emerald-400";
  if (winRate < 0.45) return "text-rose-400";
  return "text-amber-300";
}

function getMetricTone(value: number): string {
  return value >= 0 ? "text-emerald-400" : "text-rose-400";
}

const TRADINGVIEW_FEATURE_KEYS = [
  "qqeBias",
  "qqePrimaryDelta",
  "qqeSecondaryDelta",
  "qqeUpSignal",
  "qqeDownSignal",
  "sslBaselineBias",
  "sslContinuationBias",
  "sslExitBias",
  "sslRiskHigh",
  "sslRiskLow",
  "sslEntryExtended",
  "sslEntryFar",
  "tvConfluenceBias",
  "tvConfluenceScore",
] as const;

function prioritizeFeatureEntries(
  snapshot: Record<string, unknown> | null,
  limit: number,
): Array<[string, unknown]> {
  if (!snapshot) return [];
  const entries = Object.entries(snapshot);
  return entries
    .sort(([leftKey], [rightKey]) => {
      const leftIndex = TRADINGVIEW_FEATURE_KEYS.indexOf(leftKey as (typeof TRADINGVIEW_FEATURE_KEYS)[number]);
      const rightIndex = TRADINGVIEW_FEATURE_KEYS.indexOf(rightKey as (typeof TRADINGVIEW_FEATURE_KEYS)[number]);
      const normalizedLeft = leftIndex === -1 ? Number.MAX_SAFE_INTEGER : leftIndex;
      const normalizedRight = rightIndex === -1 ? Number.MAX_SAFE_INTEGER : rightIndex;
      if (normalizedLeft !== normalizedRight) return normalizedLeft - normalizedRight;
      return leftKey.localeCompare(rightKey);
    })
    .slice(0, limit);
}

function getOutcomeRowTone(outcome: TradeLogEntry["outcome"]): string {
  if (outcome === "win") return "bg-emerald-500/[0.04]";
  if (outcome === "loss") return "bg-rose-500/[0.04]";
  return "bg-transparent";
}

function getRegimeTone(regime: string): string {
  if (regime === "trending") return "border-emerald-500/25 text-emerald-300";
  if (regime === "ranging") return "border-amber-500/25 text-amber-300";
  if (regime === "volatile") return "border-rose-500/25 text-rose-300";
  return "border-slate-700 text-slate-300";
}

function getStrategyColor(strategy: string): string {
  if (strategy === "momentum") return "#3b82f6";
  if (strategy === "mean_reversion") return "#8b5cf6";
  if (strategy === "sentiment") return "#f59e0b";
  if (strategy === "options") return "#10b981";
  return "#94a3b8";
}

function getSignalVerdictTone(verdict: SignalVerdictFilter | null | undefined): string {
  if (verdict === "correct") return "border-emerald-500/25 text-emerald-300";
  if (verdict === "incorrect") return "border-rose-500/25 text-rose-300";
  if (verdict === "mixed") return "border-amber-500/25 text-amber-300";
  if (verdict === "neutral") return "border-slate-700 text-slate-300";
  return "border-slate-800 text-slate-500";
}

function getSignalVerdictTextTone(verdict: SignalVerdictFilter | null | undefined): string {
  if (verdict === "correct") return "text-emerald-300";
  if (verdict === "incorrect") return "text-rose-300";
  if (verdict === "mixed") return "text-amber-300";
  if (verdict === "neutral") return "text-slate-300";
  return "text-slate-500";
}

function getSignalDirectionTone(direction: SignalReplayRow["direction"]): string {
  if (direction === "bullish") return "border-emerald-500/25 text-emerald-300";
  if (direction === "bearish") return "border-rose-500/25 text-rose-300";
  return "border-slate-700 text-slate-300";
}

function SectionTitle(props: {
  kicker: string;
  title: string;
  description?: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <div className="text-[10px] uppercase tracking-[0.24em] text-slate-500">{props.kicker}</div>
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-slate-100">{props.title}</h2>
          {props.description ? (
            <p className="mt-1 text-[11px] leading-5 text-slate-400">{props.description}</p>
          ) : null}
        </div>
      </div>
      {props.right}
    </div>
  );
}

function TerminalPanel(props: {
  className?: string;
  header?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className={cn("border-slate-800 bg-slate-950/70 shadow-[0_0_0_1px_rgba(15,23,42,0.2)]", props.className)}>
      {props.header}
      <CardContent className="p-3">{props.children}</CardContent>
    </Card>
  );
}

function RangePills(props: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950/70 p-1">
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => props.onChange(option.value)}
          className={cn(
            "rounded px-2 py-1 text-[10px] font-medium uppercase tracking-[0.16em] transition-colors",
            props.value === option.value
              ? "bg-slate-800 text-slate-100"
              : "text-slate-500 hover:text-slate-200",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SummaryTapeCell(props: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="min-w-[130px] border-r border-slate-900 px-4 py-3 last:border-r-0">
      <div className="text-[10px] uppercase tracking-[0.22em] text-slate-500">{props.label}</div>
      <div className={cn("mt-2 font-mono text-base font-semibold tracking-tight text-slate-100", props.tone)}>
        {props.value}
      </div>
      {props.sub ? <div className="mt-1 text-[10px] text-slate-500">{props.sub}</div> : null}
    </div>
  );
}

function SortButton(props: {
  label: string;
  sortKey: TradeSortBy;
  currentSortBy: TradeSortBy;
  currentSortDir: TradeSortDir;
  onToggle: (sortKey: TradeSortBy) => void;
}) {
  const active = props.currentSortBy === props.sortKey;
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-left transition-colors hover:text-slate-100"
      onClick={() => props.onToggle(props.sortKey)}
    >
      <span>{props.label}</span>
      {active ? (
        props.currentSortDir === "asc" ? (
          <ArrowUp className="h-3 w-3" />
        ) : (
          <ArrowDown className="h-3 w-3" />
        )
      ) : (
        <ArrowUpDown className="h-3 w-3 opacity-60" />
      )}
    </button>
  );
}
function StatBlock(props: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="rounded-md border border-slate-900 bg-slate-950/70 px-3 py-2">
      <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">{props.label}</div>
      <div className={cn("mt-1 font-mono text-sm text-slate-100", props.tone)}>{props.value}</div>
    </div>
  );
}

function DetailPanel(props: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-md border border-slate-900 bg-slate-950/70 p-3">
      <div className="mb-2 text-[10px] uppercase tracking-[0.18em] text-slate-500">{props.title}</div>
      {props.children}
    </div>
  );
}

export default function AnalyticsPage() {
  const [dailyRange, setDailyRange] = useState<RangeOption>("all");
  const [strategyRange, setStrategyRange] = useState<RangeOption>("90");
  const [winRateWindow, setWinRateWindow] = useState("10");
  const [page, setPage] = useState(1);
  const [strategyFilter, setStrategyFilter] = useState<string>("all");
  const [outcomeFilter, setOutcomeFilter] = useState<TradeOutcomeFilter>("all");
  const [symbolFilter, setSymbolFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortBy, setSortBy] = useState<TradeSortBy>("entryTime");
  const [sortDir, setSortDir] = useState<TradeSortDir>("desc");
  const [expandedTradeId, setExpandedTradeId] = useState<number | null>(null);
  const [signalPage, setSignalPage] = useState(1);
  const [signalStrategyFilter, setSignalStrategyFilter] = useState<string>("all");
  const [signalVerdictFilter, setSignalVerdictFilter] = useState<SignalVerdictFilter>("all");
  const [signalSymbolFilter, setSignalSymbolFilter] = useState("");
  const [signalDayFilter, setSignalDayFilter] = useState("");
  const [selectedSignalId, setSelectedSignalId] = useState<number | null>(null);
  const [signalActionBusy, setSignalActionBusy] = useState<SignalActionKind | null>(null);
  const [signalActionFeedback, setSignalActionFeedback] = useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ["performance-summary"],
    queryFn: () => fetchJson<PerformanceSummary>("/api/analytics/performance/summary"),
  });

  const dailyQuery = useQuery({
    queryKey: ["performance-daily", dailyRange],
    queryFn: () =>
      fetchJson<DailyPnL[]>(
        `/api/analytics/performance/daily${buildQueryString({ days: dailyRange })}`,
      ),
  });

  const winRateQuery = useQuery({
    queryKey: ["performance-winrate", winRateWindow],
    queryFn: () =>
      fetchJson<WinRateTimeSeries[]>(
        `/api/analytics/performance/winrate${buildQueryString({ window: winRateWindow })}`,
      ),
  });

  const strategyQuery = useQuery({
    queryKey: ["performance-strategies", strategyRange],
    queryFn: () =>
      fetchJson<StrategyBreakdown[]>(
        `/api/analytics/performance/strategies${buildQueryString({ days: strategyRange })}`,
      ),
  });

  const cumulativeTradesQuery = useQuery({
    queryKey: ["performance-trades-chart", dailyRange],
    queryFn: () =>
      fetchJson<TradeLogResponse>(
        `/api/analytics/performance/trades${buildQueryString({
          page: 1,
          limit: 1000,
          sortBy: "entryTime",
          sortDir: "asc",
          dateFrom: getDateFromRange(dailyRange),
        })}`,
      ),
  });

  const tradeLogQuery = useQuery({
    queryKey: [
      "performance-trades",
      page,
      strategyFilter,
      outcomeFilter,
      symbolFilter,
      dateFrom,
      dateTo,
      sortBy,
      sortDir,
    ],
    queryFn: () =>
      fetchJson<TradeLogResponse>(
        `/api/analytics/performance/trades${buildQueryString({
          page,
          limit: 50,
          strategy: strategyFilter === "all" ? null : strategyFilter,
          outcome: outcomeFilter === "all" ? null : outcomeFilter,
          symbol: symbolFilter || null,
          dateFrom: dateFrom || null,
          dateTo: dateTo || null,
          sortBy,
          sortDir,
        })}`,
      ),
  });

  const signalSummaryQuery = useQuery({
    queryKey: ["signal-learning-summary"],
    queryFn: () => fetchJson<SignalLearningSummary>("/api/analytics/signal-learning/summary"),
  });

  const signalReplayQuery = useQuery({
    queryKey: [
      "signal-replay",
      signalPage,
      signalStrategyFilter,
      signalVerdictFilter,
      signalSymbolFilter,
      signalDayFilter,
    ],
    queryFn: () =>
      fetchJson<SignalReplayPage>(
        `/api/analytics/signal-replay${buildQueryString({
          page: signalPage,
          limit: 25,
          strategy: signalStrategyFilter === "all" ? null : signalStrategyFilter,
          verdict: signalVerdictFilter === "all" ? null : signalVerdictFilter,
          symbol: signalSymbolFilter || null,
          day: signalDayFilter || null,
        })}`,
      ),
  });

  const signalDetailQuery = useQuery({
    queryKey: ["signal-replay-detail", selectedSignalId],
    enabled: selectedSignalId != null,
    queryFn: () => fetchJson<SignalReplayDetail>(`/api/analytics/signal-replay/${selectedSignalId}`),
  });

  const summary = summaryQuery.data;
  const dailyRows = dailyQuery.data ?? [];
  const strategyRows = strategyQuery.data ?? [];
  const tradeRows = tradeLogQuery.data?.trades ?? [];
  const totalTrades = tradeLogQuery.data?.total ?? 0;
  const totalTradePages = Math.max(1, Math.ceil(totalTrades / 50));
  const signalLearningSummary = signalSummaryQuery.data;
  const signalRows = signalReplayQuery.data?.signals ?? [];
  const totalSignals = signalReplayQuery.data?.total ?? 0;
  const totalSignalPages = Math.max(1, Math.ceil(totalSignals / (signalReplayQuery.data?.limit ?? 25)));
  const selectedSignal = signalDetailQuery.data ?? null;

  const cumulativeRows = useMemo(
    () => buildCumulativeTrades(cumulativeTradesQuery.data?.trades ?? []),
    [cumulativeTradesQuery.data?.trades],
  );
  const drawdownSegments = useMemo(
    () => buildDrawdownSegments(cumulativeRows),
    [cumulativeRows],
  );

  const strategyChartRows = useMemo(
    () =>
      strategyRows.map((row) => ({
        strategy: formatStrategyLabel(row.strategy),
        winRatePct: Math.round(row.winRate * 1000) / 10,
        avgPnL: row.avgPnL,
        expectancy: row.expectancy,
      })),
    [strategyRows],
  );

  const bestStrategyValues = useMemo(
    () => ({
      winRate: Math.max(0, ...strategyRows.map((row) => row.winRate)),
      avgPnL: Math.max(Number.NEGATIVE_INFINITY, ...strategyRows.map((row) => row.avgPnL)),
      totalPnL: Math.max(Number.NEGATIVE_INFINITY, ...strategyRows.map((row) => row.totalPnL)),
      expectancy: Math.max(Number.NEGATIVE_INFINITY, ...strategyRows.map((row) => row.expectancy)),
      sharpeProxy: Math.max(Number.NEGATIVE_INFINITY, ...strategyRows.map((row) => row.sharpeProxy)),
    }),
    [strategyRows],
  );

  const toggleSort = (nextSortBy: TradeSortBy) => {
    if (sortBy === nextSortBy) {
      setSortDir((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSortBy(nextSortBy);
    setSortDir(nextSortBy === "entryTime" ? "desc" : "asc");
  };

  useEffect(() => {
    if (!signalRows.length) {
      setSelectedSignalId(null);
      return;
    }
    if (selectedSignalId == null || !signalRows.some((row) => row.id === selectedSignalId)) {
      setSelectedSignalId(signalRows[0]!.id);
    }
  }, [signalRows, selectedSignalId]);

  async function runSignalAction(kind: SignalActionKind) {
    setSignalActionBusy(kind);
    setSignalActionFeedback(null);
    try {
      if (kind === "backfill") {
        const result = await postJson<SignalOutcomeBackfillResponse>("/api/admin/ml/backfill-signal-outcomes", {});
        setSignalActionFeedback(`Resolved ${result.resolved} of ${result.scanned} pending signals.`);
      } else {
        const result = await postJson<SignalOpportunityTrainingReport>("/api/admin/ml/train-signal-model", {});
        const modelLabel = result.model ?? "not-ready";
        setSignalActionFeedback(
          result.status === "trained"
            ? `Trained ${modelLabel} on ${result.clearSignals} clear signals.`
            : result.note ?? `Signal model ${modelLabel} is not ready yet.`,
        );
      }
      await Promise.all([
        signalSummaryQuery.refetch(),
        signalReplayQuery.refetch(),
        selectedSignalId != null ? signalDetailQuery.refetch() : Promise.resolve(),
      ]);
    } catch (error) {
      setSignalActionFeedback(error instanceof Error ? error.message : "Signal action failed.");
    } finally {
      setSignalActionBusy(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#050816] text-slate-100">
      <TopNav
        title="Analytics"
        subtitle="Dense closed-trade performance, drawdown, attribution, and trade inspection"
      >
        <Badge
          variant="outline"
          className="border-sky-900 bg-sky-950/40 font-mono text-[10px] uppercase tracking-[0.18em] text-sky-300"
        >
          Replay + Training
        </Badge>
      </TopNav>

      <main className="mx-auto flex max-w-[1700px] flex-col gap-4 px-4 py-4">
        <Card className="overflow-hidden border-slate-800 bg-slate-950/80">
          <CardContent className="overflow-x-auto p-0">
            <div className="flex min-w-max">
              <SummaryTapeCell
                label="Total P&L"
                value={summary ? formatSignedCurrency(summary.totalPnL, 0) : "-"}
                sub={summary ? `${summary.totalTrades} closed trades` : undefined}
                tone={summary ? getMetricTone(summary.totalPnL) : undefined}
              />
              <SummaryTapeCell
                label="Win Rate"
                value={summary ? formatRatioPct(summary.winRate, 1) : "-"}
                sub={summary ? `${Math.round(summary.winRate * summary.totalTrades)} wins` : undefined}
                tone={summary ? getWinRateTone(summary.winRate) : undefined}
              />
              <SummaryTapeCell
                label="Profit Factor"
                value={summary ? `${summary.profitFactor.toFixed(2)}x` : "-"}
                sub="gross wins / losses"
              />
              <SummaryTapeCell
                label="Expectancy"
                value={summary ? formatSignedCurrency(summary.expectancy) : "-"}
                sub="per trade"
                tone={summary ? getMetricTone(summary.expectancy) : undefined}
              />
              <SummaryTapeCell
                label="Max Drawdown"
                value={summary ? formatSignedCurrency(-summary.maxDrawdown, 0) : "-"}
                sub={summary ? formatRatioPct(summary.maxDrawdownPct, 1) : undefined}
                tone="text-rose-400"
              />
              <SummaryTapeCell
                label="Avg Hold"
                value={summary ? formatHoldMinutes(summary.avgHoldMinutes) : "-"}
                sub={summary ? `Avg win ${formatSignedCurrency(summary.avgWin)}` : undefined}
              />
              <SummaryTapeCell
                label="Current Streak"
                value={
                  summary
                    ? `${summary.currentStreak.count}${summary.currentStreak.type === "win" ? "W" : "L"}`
                    : "-"
                }
                sub={summary ? `Avg loss ${formatSignedCurrency(summary.avgLoss)}` : undefined}
                tone={summary ? (summary.currentStreak.type === "win" ? "text-emerald-400" : "text-rose-400") : undefined}
              />
              <SummaryTapeCell
                label="Best / Worst Day"
                value={
                  summary
                    ? `${formatSignedCurrency(summary.bestDay.pnl, 0)} / ${formatSignedCurrency(summary.worstDay.pnl, 0)}`
                    : "-"
                }
                sub={summary ? `${formatDateLabel(summary.bestDay.date)} / ${formatDateLabel(summary.worstDay.date)}` : undefined}
              />
              <SummaryTapeCell
                label="Best / Worst Trade"
                value={summary ? `${summary.bestTrade.symbol} / ${summary.worstTrade.symbol}` : "-"}
                sub={
                  summary
                    ? `${formatSignedCurrency(summary.bestTrade.pnl, 0)} / ${formatSignedCurrency(summary.worstTrade.pnl, 0)}`
                    : undefined
                }
              />
            </div>
          </CardContent>
        </Card>

        <section className="grid gap-4 xl:grid-cols-[1.05fr_0.95fr]">
          <TerminalPanel
            header={
              <CardHeader className="border-b border-slate-900 px-3 py-3">
                <SectionTitle
                  kicker="Performance Surface"
                  title="Daily Realized P&L"
                  description="Compact day-by-day realized outcome view with win-rate and trade-count context."
                  right={
                    <RangePills
                      value={dailyRange}
                      onChange={(value) => setDailyRange(value as RangeOption)}
                      options={Object.entries(RANGE_LABELS).map(([value, label]) => ({ value, label }))}
                    />
                  }
                />
              </CardHeader>
            }
          >
            <div className="mb-3 grid gap-2 sm:grid-cols-3">
              <StatBlock label="Days" value={String(dailyRows.length)} />
              <StatBlock
                label="Best Day"
                value={dailyRows.length ? formatSignedCurrency(Math.max(...dailyRows.map((row) => row.totalPnL)), 0) : "-"}
                tone="text-emerald-400"
              />
              <StatBlock
                label="Worst Day"
                value={dailyRows.length ? formatSignedCurrency(Math.min(...dailyRows.map((row) => row.totalPnL)), 0) : "-"}
                tone="text-rose-400"
              />
            </div>
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyRows} barCategoryGap="22%">
                  <CartesianGrid strokeDasharray="2 6" vertical={false} stroke="rgba(148,163,184,0.12)" />
                  <XAxis dataKey="date" tickFormatter={formatDateLabel} minTickGap={24} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(value) => formatCurrency(Number(value), 0)} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} width={70} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#020617", borderColor: "rgba(51,65,85,0.8)", borderRadius: "8px", fontSize: "11px" }}
                    formatter={(value: number, _name, item) => [
                      formatSignedCurrency(Number(value)),
                      `P&L · ${item.payload.tradeCount} trades · ${formatRatioPct(item.payload.winRate)}`,
                    ]}
                    labelFormatter={(label) => `Toronto ${formatDateLabel(label)}`}
                  />
                  <ReferenceLine y={0} stroke="rgba(148,163,184,0.18)" />
                  <Bar dataKey="totalPnL" radius={[3, 3, 0, 0]}>
                    {dailyRows.map((row) => (
                      <Cell key={row.date} fill={row.totalPnL >= 0 ? "rgba(34,197,94,0.78)" : "rgba(239,68,68,0.8)"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </TerminalPanel>

          <TerminalPanel
            header={
              <CardHeader className="border-b border-slate-900 px-3 py-3">
                <SectionTitle
                  kicker="Equity Curve"
                  title="Cumulative Closed-Trade P&L"
                  description="Trade-indexed equity curve with drawdown shading to remove calendar gaps."
                />
              </CardHeader>
            }
          >
            <div className="mb-3 grid gap-2 sm:grid-cols-3">
              <StatBlock label="Trades" value={String(cumulativeRows.length)} />
              <StatBlock label="Drawdown Zones" value={String(drawdownSegments.length)} tone="text-rose-300" />
              <StatBlock label="Latest Equity" value={summary ? formatSignedCurrency(summary.totalPnL, 0) : "-"} tone={summary ? getMetricTone(summary.totalPnL) : undefined} />
            </div>

            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={cumulativeRows}>
                  <defs>
                    <linearGradient id="analytics-cumulative-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(16,185,129,0.34)" />
                      <stop offset="100%" stopColor="rgba(16,185,129,0.02)" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="2 6" vertical={false} stroke="rgba(148,163,184,0.12)" />
                  <XAxis dataKey="tradeNumber" tickFormatter={(value) => `#${value}`} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(value) => formatCurrency(Number(value), 0)} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} width={70} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#020617", borderColor: "rgba(51,65,85,0.8)", borderRadius: "8px", fontSize: "11px" }}
                    formatter={(value: number) => [formatSignedCurrency(Number(value)), "Cumulative P&L"]}
                    labelFormatter={(label) => `Trade #${label}`}
                  />
                  <ReferenceLine y={0} stroke="rgba(148,163,184,0.18)" />
                  {drawdownSegments.map((segment) => (
                    <ReferenceArea key={`${segment.start}-${segment.end}`} x1={segment.start} x2={segment.end} fill="rgba(239,68,68,0.07)" strokeOpacity={0} />
                  ))}
                  <Area type="monotone" dataKey="cumulativePnL" stroke="rgba(16,185,129,0.95)" strokeWidth={1.8} fill="url(#analytics-cumulative-fill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </TerminalPanel>
        </section>

        <TerminalPanel
          header={
            <CardHeader className="border-b border-slate-900 px-3 py-3">
              <SectionTitle
                kicker="Consistency"
                title="Rolling Win Rate"
                description="Trade-sequence win-rate drift with a 50% reference line for quick breakeven comparison."
                right={
                  <RangePills
                    value={winRateWindow}
                    onChange={setWinRateWindow}
                    options={[
                      { value: "5", label: "5" },
                      { value: "10", label: "10" },
                      { value: "20", label: "20" },
                    ]}
                  />
                }
              />
            </CardHeader>
          }
        >
          <div className="h-[180px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={winRateQuery.data ?? []}>
                <CartesianGrid strokeDasharray="2 6" vertical={false} stroke="rgba(148,163,184,0.12)" />
                <XAxis dataKey="tradeCount" tickFormatter={(value) => `#${value}`} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 1]} tickFormatter={(value) => `${Math.round(Number(value) * 100)}%`} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} width={48} />
                <Tooltip
                  contentStyle={{ backgroundColor: "#020617", borderColor: "rgba(51,65,85,0.8)", borderRadius: "8px", fontSize: "11px" }}
                  formatter={(value: number) => [formatRatioPct(Number(value), 1), "Rolling win rate"]}
                  labelFormatter={(label) => `Trade #${label}`}
                />
                <ReferenceLine y={0.5} stroke="rgba(245,158,11,0.75)" strokeDasharray="5 5" />
                <Line type="monotone" dataKey="rollingWinRate" stroke="rgba(96,165,250,0.98)" strokeWidth={1.8} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </TerminalPanel>

        <section className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <TerminalPanel
            header={
              <CardHeader className="border-b border-slate-900 px-3 py-3">
                <SectionTitle
                  kicker="Attribution"
                  title="Strategy Breakdown"
                  description="Closed-trade performance by strategy with best-in-column highlighting for fast ranking."
                  right={
                    <RangePills
                      value={strategyRange}
                      onChange={(value) => setStrategyRange(value as RangeOption)}
                      options={Object.entries(RANGE_LABELS).map(([value, label]) => ({ value, label }))}
                    />
                  }
                />
              </CardHeader>
            }
          >
            <Table>
              <TableHeader>
                <TableRow className="border-slate-900 hover:bg-transparent">
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Strategy</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Trades</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Win %</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Avg P&L</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Total P&L</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Expect.</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Sharpe</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.2em] text-slate-500">Hold</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {strategyRows.map((row) => (
                  <TableRow key={row.strategy} className="border-slate-900/80 hover:bg-slate-900/50">
                    <TableCell className="py-2">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: getStrategyColor(row.strategy) }} />
                        <span className="font-medium text-slate-100">{formatStrategyLabel(row.strategy)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="py-2 font-mono text-xs text-slate-300">{row.tradeCount}</TableCell>
                    <TableCell className={cn("py-2 font-mono text-xs", row.winRate === bestStrategyValues.winRate ? "text-emerald-300" : getWinRateTone(row.winRate))}>{formatRatioPct(row.winRate, 1)}</TableCell>
                    <TableCell className={cn("py-2 font-mono text-xs", row.avgPnL === bestStrategyValues.avgPnL ? "text-emerald-300" : getMetricTone(row.avgPnL))}>{formatSignedCurrency(row.avgPnL)}</TableCell>
                    <TableCell className={cn("py-2 font-mono text-xs", row.totalPnL === bestStrategyValues.totalPnL ? "text-emerald-300" : getMetricTone(row.totalPnL))}>{formatSignedCurrency(row.totalPnL)}</TableCell>
                    <TableCell className={cn("py-2 font-mono text-xs", row.expectancy === bestStrategyValues.expectancy ? "text-emerald-300" : getMetricTone(row.expectancy))}>{formatSignedCurrency(row.expectancy)}</TableCell>
                    <TableCell className={cn("py-2 font-mono text-xs", row.sharpeProxy === bestStrategyValues.sharpeProxy ? "text-emerald-300" : "text-slate-300")}>{row.sharpeProxy.toFixed(2)}</TableCell>
                    <TableCell className="py-2 font-mono text-xs text-slate-400">{formatHoldMinutes(row.avgHoldMinutes)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TerminalPanel>
          <TerminalPanel
            header={
              <CardHeader className="border-b border-slate-900 px-3 py-3">
                <SectionTitle
                  kicker="Matrix"
                  title="Strategy Comparison"
                  description="Win rate, average P&L, and expectancy in one compact comparative frame."
                />
              </CardHeader>
            }
          >
            <div className="mb-3 grid gap-2 sm:grid-cols-3">
              <StatBlock label="Strategies" value={String(strategyRows.length)} />
              <StatBlock label="Best Win %" value={strategyRows.length ? formatRatioPct(bestStrategyValues.winRate, 1) : "-"} tone="text-emerald-400" />
              <StatBlock label="Best Sharpe" value={strategyRows.length ? bestStrategyValues.sharpeProxy.toFixed(2) : "-"} />
            </div>
            <div className="h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={strategyChartRows}>
                  <CartesianGrid strokeDasharray="2 6" vertical={false} stroke="rgba(148,163,184,0.12)" />
                  <XAxis dataKey="strategy" tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="percent" orientation="left" tickFormatter={(value) => `${value}%`} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} width={46} />
                  <YAxis yAxisId="money" orientation="right" tickFormatter={(value) => formatCurrency(Number(value), 0)} tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false} width={70} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#020617", borderColor: "rgba(51,65,85,0.8)", borderRadius: "8px", fontSize: "11px" }}
                    formatter={(value: number, name: string) => {
                      if (name === "Win Rate") return [`${Number(value).toFixed(1)}%`, name];
                      return [formatSignedCurrency(Number(value)), name];
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Bar yAxisId="percent" dataKey="winRatePct" name="Win Rate" fill="rgba(16,185,129,0.85)" radius={[3, 3, 0, 0]} />
                  <Bar yAxisId="money" dataKey="avgPnL" name="Avg P&L" fill="rgba(59,130,246,0.85)" radius={[3, 3, 0, 0]} />
                  <Bar yAxisId="money" dataKey="expectancy" name="Expectancy" fill="rgba(245,158,11,0.82)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </TerminalPanel>
        </section>

        <section className="grid gap-4 xl:grid-cols-[0.92fr_1.08fr]">
          <TerminalPanel
            header={
              <CardHeader className="border-b border-slate-900 px-3 py-3">
                <SectionTitle
                  kicker="Opportunity Model"
                  title="Signal Replay"
                  description="Every labeled signal, what the model thought at the time, and how the underlying moved after the call."
                  right={
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={signalActionBusy != null}
                        className="border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900"
                        onClick={() => runSignalAction("backfill")}
                      >
                        {signalActionBusy === "backfill" ? "Resolving..." : "Resolve labels"}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={signalActionBusy != null}
                        className="border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900"
                        onClick={() => runSignalAction("train")}
                      >
                        {signalActionBusy === "train" ? "Training..." : "Train model"}
                      </Button>
                    </div>
                  }
                />
              </CardHeader>
            }
          >
            <div className="mb-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <StatBlock
                label="Signals"
                value={signalLearningSummary ? String(signalLearningSummary.totalSignals) : "-"}
                tone="text-slate-100"
              />
              <StatBlock
                label="Resolved"
                value={
                  signalLearningSummary
                    ? `${signalLearningSummary.resolvedSignals} / ${signalLearningSummary.totalSignals}`
                    : "-"
                }
              />
              <StatBlock
                label="Correct Rate"
                value={
                  signalLearningSummary?.correctRate != null
                    ? formatRatioPct(signalLearningSummary.correctRate, 1)
                    : "-"
                }
                tone={
                  signalLearningSummary?.correctRate != null
                    ? getWinRateTone(signalLearningSummary.correctRate)
                    : undefined
                }
              />
              <StatBlock
                label="Latest Model"
                value={signalLearningSummary?.latestModel?.version ?? "-"}
                tone="text-sky-300"
              />
            </div>

            {signalLearningSummary?.latestModel ? (
              <div className="mb-3 rounded-md border border-slate-900 bg-slate-950/70 p-3 text-[11px] text-slate-400">
                <div className="flex flex-wrap items-center gap-3">
                  <span>Trained {formatMinutesAgo(signalLearningSummary.latestModel.trainedAt)}</span>
                  <span>AUC {signalLearningSummary.latestModel.holdoutAuc?.toFixed(3) ?? "-"}</span>
                  <span>Brier {signalLearningSummary.latestModel.holdoutBrier?.toFixed(3) ?? "-"}</span>
                  <span>{signalLearningSummary.latestModel.clearSignals} clear signals</span>
                </div>
              </div>
            ) : null}

            {signalActionFeedback ? (
              <div className="mb-3 rounded-md border border-slate-900 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-300">
                {signalActionFeedback}
              </div>
            ) : null}

            <div className="mb-3 rounded-md border border-slate-900 bg-slate-950/70 p-3">
              <div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-slate-500">
                <Filter className="h-3.5 w-3.5" />
                Replay filters
              </div>
              <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
                <Select
                  value={signalStrategyFilter}
                  onValueChange={(value) => {
                    setSignalStrategyFilter(value);
                    setSignalPage(1);
                  }}
                >
                  <SelectTrigger className="h-8 border-slate-800 bg-slate-950 text-xs">
                    <SelectValue placeholder="Strategy" />
                  </SelectTrigger>
                  <SelectContent>
                    {STRATEGY_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option === "all" ? "All strategies" : formatStrategyLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={signalVerdictFilter}
                  onValueChange={(value) => {
                    setSignalVerdictFilter(value as SignalVerdictFilter);
                    setSignalPage(1);
                  }}
                >
                  <SelectTrigger className="h-8 border-slate-800 bg-slate-950 text-xs">
                    <SelectValue placeholder="Verdict" />
                  </SelectTrigger>
                  <SelectContent>
                    {SIGNAL_VERDICT_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option === "all" ? "All verdicts" : formatVerdictLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Input
                  value={signalSymbolFilter}
                  onChange={(event) => {
                    setSignalSymbolFilter(event.target.value.toUpperCase());
                    setSignalPage(1);
                  }}
                  placeholder="Symbol"
                  className="h-8 border-slate-800 bg-slate-950 text-xs placeholder:text-slate-600"
                />
                <Input
                  type="date"
                  value={signalDayFilter}
                  onChange={(event) => {
                    setSignalDayFilter(event.target.value);
                    setSignalPage(1);
                  }}
                  className="h-8 border-slate-800 bg-slate-950 text-xs"
                />
                <Button
                  variant="outline"
                  className="h-8 border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900"
                  onClick={() => {
                    setSignalStrategyFilter("all");
                    setSignalVerdictFilter("all");
                    setSignalSymbolFilter("");
                    setSignalDayFilter("");
                    setSignalPage(1);
                  }}
                >
                  Reset filters
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-md border border-slate-900">
              <Table>
                <TableHeader>
                  <TableRow className="border-slate-900 bg-slate-950/80 hover:bg-slate-950/80">
                    <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Time</TableHead>
                    <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Symbol</TableHead>
                    <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Strategy</TableHead>
                    <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Direction</TableHead>
                    <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Live ML</TableHead>
                    <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">30m Verdict</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {signalRows.length ? (
                    signalRows.map((signal) => {
                      const selected = signal.id === selectedSignalId;
                      return (
                        <TableRow
                          key={signal.id}
                          className={cn(
                            "cursor-pointer border-slate-900/80 hover:bg-slate-900/55",
                            selected ? "bg-slate-900/70" : "bg-transparent",
                          )}
                          onClick={() => setSelectedSignalId(signal.id)}
                        >
                          <TableCell className="py-2 font-mono text-[11px] text-slate-300">
                            {formatDateTime(signal.timestamp)}
                          </TableCell>
                          <TableCell className="py-2 font-medium text-slate-100">
                            <div>{signal.symbol}</div>
                            <div className="text-[10px] uppercase tracking-[0.14em] text-slate-500">
                              {signal.assetType}
                            </div>
                          </TableCell>
                          <TableCell className="py-2 text-[11px] text-slate-300">
                            {formatStrategyLabel(signal.strategy)}
                          </TableCell>
                          <TableCell className="py-2">
                            <Badge
                              variant="outline"
                              className={cn("font-mono text-[10px] uppercase tracking-[0.16em]", getSignalDirectionTone(signal.direction))}
                            >
                              {signal.direction}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-2 font-mono text-[11px] text-slate-300">
                            {signal.shadowSnapshot ? (
                              <div className="space-y-0.5">
                                <div>{signal.shadowSnapshot.liveModel} · {formatRatioPct(signal.shadowSnapshot.liveProbability, 1)}</div>
                                {signal.shadowSnapshot.opportunityProbability != null ? (
                                  <div className="text-[10px] text-sky-300">
                                    Opp {formatRatioPct(signal.shadowSnapshot.opportunityProbability, 1)}
                                  </div>
                                ) : null}
                              </div>
                            ) : signal.mlProbability != null ? (
                              formatRatioPct(signal.mlProbability, 1)
                            ) : (
                              "-"
                            )}
                          </TableCell>
                          <TableCell className="py-2">
                            <Badge
                              variant="outline"
                              className={cn("font-mono text-[10px] uppercase tracking-[0.16em]", getSignalVerdictTone(signal.primaryOutcome.verdict))}
                            >
                              {formatVerdictLabel(signal.primaryOutcome.verdict)}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableRow className="border-slate-900">
                      <TableCell colSpan={6} className="py-10 text-center text-sm text-slate-500">
                        No labeled signals match the current filters.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-900 pt-3">
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <ScanSearch className="h-4 w-4" />
                Page {signalReplayQuery.data?.page ?? signalPage} of {totalSignalPages} · {totalSignals} resolved signals
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={signalPage <= 1}
                  className="border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900"
                  onClick={() => setSignalPage((current) => Math.max(1, current - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={signalPage >= totalSignalPages}
                  className="border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900"
                  onClick={() => setSignalPage((current) => Math.min(totalSignalPages, current + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </TerminalPanel>

          <TerminalPanel
            header={
              <CardHeader className="border-b border-slate-900 px-3 py-3">
                <SectionTitle
                  kicker="Replay Detail"
                  title={selectedSignal ? `${selectedSignal.symbol} · ${formatStrategyLabel(selectedSignal.strategy)}` : "Select a signal"}
                  description={
                    selectedSignal
                      ? `${formatDateTime(selectedSignal.timestamp)} · ${selectedSignal.baseSymbol} · ${formatMinutesAgo(selectedSignal.timestamp)}`
                      : "Choose a replay row to inspect the model thought, price path, and outcome labels."
                  }
                />
              </CardHeader>
            }
          >
            {selectedSignal ? (
              <>
                <div className="mb-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                  <StatBlock
                    label="30m Verdict"
                    value={formatVerdictLabel(selectedSignal.primaryOutcome.verdict)}
                    tone={getSignalVerdictTextTone(selectedSignal.primaryOutcome.verdict)}
                  />
                  <StatBlock
                    label="30m Return"
                    value={
                      selectedSignal.primaryOutcome.forwardReturnPct != null
                        ? formatSignedPct(selectedSignal.primaryOutcome.forwardReturnPct, 2)
                        : "-"
                    }
                    tone={
                      selectedSignal.primaryOutcome.forwardReturnPct != null
                        ? getMetricTone(selectedSignal.primaryOutcome.forwardReturnPct)
                        : undefined
                    }
                  />
                  <StatBlock
                    label="Directional"
                    value={
                      selectedSignal.primaryOutcome.directionalReturnPct != null
                        ? formatSignedPct(selectedSignal.primaryOutcome.directionalReturnPct, 2)
                        : "-"
                    }
                    tone={
                      selectedSignal.primaryOutcome.directionalReturnPct != null
                        ? getMetricTone(selectedSignal.primaryOutcome.directionalReturnPct)
                        : undefined
                    }
                  />
                  <StatBlock
                    label="MFE / MAE"
                    value={
                      selectedSignal.primaryOutcome.maxFavorableExcursionPct != null &&
                      selectedSignal.primaryOutcome.maxAdverseExcursionPct != null
                        ? `${formatSignedPct(selectedSignal.primaryOutcome.maxFavorableExcursionPct, 2)} / ${formatSignedPct(selectedSignal.primaryOutcome.maxAdverseExcursionPct, 2)}`
                        : "-"
                    }
                  />
                  <StatBlock
                    label="Reference"
                    value={selectedSignal.referencePrice != null ? `$${selectedSignal.referencePrice.toFixed(2)}` : "-"}
                  />
                </div>

                <div className="mb-3 rounded-md border border-slate-900 bg-slate-950/70 p-3">
                  <div className="mb-2 text-[10px] uppercase tracking-[0.18em] text-slate-500">
                    Price path vs signal reference
                  </div>
                  <div className="h-[260px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={selectedSignal.chart}>
                        <defs>
                          <linearGradient id="signal-replay-fill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="rgba(96,165,250,0.26)" />
                            <stop offset="100%" stopColor="rgba(96,165,250,0.02)" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="2 6" vertical={false} stroke="rgba(148,163,184,0.12)" />
                        <XAxis
                          dataKey="timestamp"
                          minTickGap={32}
                          tick={{ fill: "#64748b", fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(value) =>
                            new Date(value).toLocaleTimeString("en-CA", {
                              timeZone: DISPLAY_TIMEZONE,
                              hour: "2-digit",
                              minute: "2-digit",
                              hour12: false,
                            })
                          }
                        />
                        <YAxis
                          tick={{ fill: "#64748b", fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                          width={60}
                          tickFormatter={(value) => `${Number(value * 100).toFixed(1)}%`}
                        />
                        <Tooltip
                          contentStyle={{ backgroundColor: "#020617", borderColor: "rgba(51,65,85,0.8)", borderRadius: "8px", fontSize: "11px" }}
                          labelFormatter={(label) => formatDateTime(String(label))}
                          formatter={(value: number, _name, item) => [
                            `${(Number(value) * 100).toFixed(2)}%`,
                            `Return · price $${Number(item.payload.price).toFixed(2)}`,
                          ]}
                        />
                        <ReferenceLine y={0} stroke="rgba(148,163,184,0.18)" />
                        <Area
                          type="monotone"
                          dataKey="relativeReturnPct"
                          stroke="rgba(96,165,250,0.95)"
                          strokeWidth={1.8}
                          fill="url(#signal-replay-fill)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-2 text-[11px] text-slate-500">
                    Window {formatDateTime(selectedSignal.chartWindow.start)} to {formatDateTime(selectedSignal.chartWindow.end)}
                  </div>
                </div>

                <div className="mb-3 grid gap-3 xl:grid-cols-[0.95fr_1.05fr]">
                  <DetailPanel title="Decision Snapshot">
                    <div className="space-y-1 text-[11px] text-slate-300">
                      <div>Reason: <span className="font-medium text-slate-100">{selectedSignal.reason}</span></div>
                      <div>Direction: <span className="font-medium text-slate-100">{selectedSignal.direction}</span></div>
                      <div>Strength: <span className="font-medium text-slate-100">{formatRatioPct(selectedSignal.strength, 1)}</span></div>
                      <div>Status: <span className="font-medium text-slate-100">{selectedSignal.status}</span></div>
                    </div>

                    {selectedSignal.shadowSnapshot ? (
                      <div className="mt-3 space-y-1 border-t border-slate-900 pt-3 text-[11px] text-slate-300">
                        <div>Live: <span className="font-medium text-slate-100">{selectedSignal.shadowSnapshot.liveModel} · {formatRatioPct(selectedSignal.shadowSnapshot.liveProbability, 1)} / {selectedSignal.shadowSnapshot.liveDecision}</span></div>
                        <div>Heuristic: <span className="font-medium text-slate-100">{formatRatioPct(selectedSignal.shadowSnapshot.heuristicProbability, 1)} / {selectedSignal.shadowSnapshot.heuristicDecision}</span></div>
                        <div>Logistic: <span className="font-medium text-slate-100">{selectedSignal.shadowSnapshot.logisticProbability == null ? "-" : `${formatRatioPct(selectedSignal.shadowSnapshot.logisticProbability, 1)} / ${selectedSignal.shadowSnapshot.logisticDecision}`}</span></div>
                        <div>Opportunity: <span className="font-medium text-slate-100">{selectedSignal.shadowSnapshot.opportunityProbability == null ? "-" : `${selectedSignal.shadowSnapshot.opportunityModel ?? "signal-model"} · ${formatRatioPct(selectedSignal.shadowSnapshot.opportunityProbability, 1)} / ${selectedSignal.shadowSnapshot.opportunityDecision ?? "n/a"}`}</span></div>
                        {selectedSignal.shadowSnapshot.opportunitySummary ? (
                          <div>Opportunity note: <span className="font-medium text-slate-100">{selectedSignal.shadowSnapshot.opportunitySummary}</span></div>
                        ) : null}
                        {selectedSignal.shadowSnapshot.kronos ? (
                          <div>
                            Kronos:{" "}
                            <span className="font-medium text-slate-100">
                              {selectedSignal.shadowSnapshot.kronos.status} / {selectedSignal.shadowSnapshot.kronos.gateAction}
                              {selectedSignal.shadowSnapshot.kronos.directionalReturnPct == null
                                ? ""
                                : ` · ${formatSignedPct(selectedSignal.shadowSnapshot.kronos.directionalReturnPct, 2)}`}
                              {selectedSignal.shadowSnapshot.kronos.edgeAtr == null
                                ? ""
                                : ` · ${selectedSignal.shadowSnapshot.kronos.edgeAtr.toFixed(2)} ATR`}
                            </span>
                          </div>
                        ) : null}
                        <div>Agreement: <span className="font-medium text-slate-100">{selectedSignal.shadowSnapshot.agreedOnDecision ? "Yes" : "No"}</span></div>
                        {selectedSignal.shadowSnapshot.bypassReason ? (
                          <div>Bypass: <span className="font-medium text-slate-100">{selectedSignal.shadowSnapshot.bypassReason}</span></div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="mt-3 border-t border-slate-900 pt-3 text-[11px] text-slate-500">
                        No shadow snapshot stored for this signal.
                      </div>
                    )}
                  </DetailPanel>

                  <DetailPanel title="Feature Snapshot">
                    {selectedSignal.featureSnapshot ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {prioritizeFeatureEntries(selectedSignal.featureSnapshot, 18).map(([key, value]) => (
                          <div key={key} className="rounded border border-slate-900 bg-[#030712] px-2 py-2">
                            <div className="text-[10px] uppercase tracking-[0.14em] text-slate-500">{key}</div>
                            <div className="mt-1 font-mono text-[11px] text-slate-200">
                              {typeof value === "number" ? value.toFixed(4) : String(value)}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        No feature snapshot was stored for this signal.
                      </div>
                    )}
                  </DetailPanel>
                </div>

                <DetailPanel title="Outcome Ladder">
                  <Table>
                    <TableHeader>
                      <TableRow className="border-slate-900 hover:bg-transparent">
                        <TableHead className="h-9 text-[10px] uppercase tracking-[0.16em] text-slate-500">Horizon</TableHead>
                        <TableHead className="h-9 text-[10px] uppercase tracking-[0.16em] text-slate-500">Target</TableHead>
                        <TableHead className="h-9 text-[10px] uppercase tracking-[0.16em] text-slate-500">Price</TableHead>
                        <TableHead className="h-9 text-[10px] uppercase tracking-[0.16em] text-slate-500">Forward</TableHead>
                        <TableHead className="h-9 text-[10px] uppercase tracking-[0.16em] text-slate-500">Directional</TableHead>
                        <TableHead className="h-9 text-[10px] uppercase tracking-[0.16em] text-slate-500">MFE / MAE</TableHead>
                        <TableHead className="h-9 text-[10px] uppercase tracking-[0.16em] text-slate-500">Verdict</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedSignal.outcomes.map((outcome) => (
                        <TableRow key={outcome.horizon} className="border-slate-900/80 hover:bg-slate-900/40">
                          <TableCell className="py-2 font-mono text-[11px] text-slate-300">{outcome.horizon}</TableCell>
                          <TableCell className="py-2 font-mono text-[11px] text-slate-400">{formatDateTime(outcome.targetTime)}</TableCell>
                          <TableCell className="py-2 font-mono text-[11px] text-slate-400">${outcome.endPrice.toFixed(2)}</TableCell>
                          <TableCell className={cn("py-2 font-mono text-[11px]", getMetricTone(outcome.forwardReturnPct))}>{formatSignedPct(outcome.forwardReturnPct, 2)}</TableCell>
                          <TableCell className={cn("py-2 font-mono text-[11px]", getMetricTone(outcome.directionalReturnPct))}>{formatSignedPct(outcome.directionalReturnPct, 2)}</TableCell>
                          <TableCell className="py-2 font-mono text-[11px] text-slate-300">
                            {formatSignedPct(outcome.maxFavorableExcursionPct, 2)} / {formatSignedPct(outcome.maxAdverseExcursionPct, 2)}
                          </TableCell>
                          <TableCell className="py-2">
                            <Badge
                              variant="outline"
                              className={cn("font-mono text-[10px] uppercase tracking-[0.16em]", getSignalVerdictTone(outcome.verdict))}
                            >
                              {formatVerdictLabel(outcome.verdict)}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </DetailPanel>
              </>
            ) : (
              <div className="py-16 text-center text-sm text-slate-500">
                No signal selected yet. Pick a row from the replay table once resolved signals are available.
              </div>
            )}
          </TerminalPanel>
        </section>

        <TerminalPanel
          header={
            <CardHeader className="border-b border-slate-900 px-3 py-3">
              <SectionTitle
                kicker="Inspection Layer"
                title="Trade Log"
                description="Closed-trade drilldown with feature snapshot, breaker state, and shadow-model context."
                right={
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <ScanSearch className="h-4 w-4" />
                    {totalTrades} trades
                  </div>
                }
              />
            </CardHeader>
          }
        >
          <div className="mb-3 rounded-md border border-slate-900 bg-slate-950/70 p-3">
            <div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-slate-500">
              <Filter className="h-3.5 w-3.5" />
              Filters
            </div>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-6">
              <Select value={strategyFilter} onValueChange={(value) => { setStrategyFilter(value); setPage(1); }}>
                <SelectTrigger className="h-8 border-slate-800 bg-slate-950 text-xs">
                  <SelectValue placeholder="Strategy" />
                </SelectTrigger>
                <SelectContent>
                  {STRATEGY_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option === "all" ? "All strategies" : formatStrategyLabel(option)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={outcomeFilter} onValueChange={(value) => { setOutcomeFilter(value as TradeOutcomeFilter); setPage(1); }}>
                <SelectTrigger className="h-8 border-slate-800 bg-slate-950 text-xs">
                  <SelectValue placeholder="Outcome" />
                </SelectTrigger>
                <SelectContent>
                  {OUTCOME_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option === "all" ? "All outcomes" : option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Input value={symbolFilter} onChange={(event) => { setSymbolFilter(event.target.value.toUpperCase()); setPage(1); }} placeholder="Symbol" className="h-8 border-slate-800 bg-slate-950 text-xs placeholder:text-slate-600" />
              <Input type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} className="h-8 border-slate-800 bg-slate-950 text-xs" />
              <Input type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} className="h-8 border-slate-800 bg-slate-950 text-xs" />
              <Button
                variant="outline"
                className="h-8 border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900"
                onClick={() => {
                  setStrategyFilter("all");
                  setOutcomeFilter("all");
                  setSymbolFilter("");
                  setDateFrom("");
                  setDateTo("");
                  setSortBy("entryTime");
                  setSortDir("desc");
                  setPage(1);
                }}
              >
                Reset filters
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-md border border-slate-900">
            <Table>
              <TableHeader>
                <TableRow className="border-slate-900 bg-slate-950/80 hover:bg-slate-950/80">
                  <TableHead className="w-9 text-[10px] uppercase tracking-[0.18em] text-slate-500" />
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">
                    <SortButton label="Entry" sortKey="entryTime" currentSortBy={sortBy} currentSortDir={sortDir} onToggle={toggleSort} />
                  </TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Symbol</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Strategy</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Side</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Entry $</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Exit $</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Qty</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">
                    <SortButton label="P&L" sortKey="profitLoss" currentSortBy={sortBy} currentSortDir={sortDir} onToggle={toggleSort} />
                  </TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">P&L %</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">
                    <SortButton label="Hold" sortKey="holdMinutes" currentSortBy={sortBy} currentSortDir={sortDir} onToggle={toggleSort} />
                  </TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">Regime</TableHead>
                  <TableHead className="h-9 text-[10px] uppercase tracking-[0.18em] text-slate-500">ML</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tradeRows.length ? tradeRows.map((trade) => {
                  const expanded = expandedTradeId === trade.id;
                  return (
                    <Fragment key={trade.id}>
                      <TableRow className={cn("border-slate-900/80 hover:bg-slate-900/55", getOutcomeRowTone(trade.outcome))}>
                        <TableCell className="py-2">
                          <button type="button" className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-900 hover:text-slate-100" onClick={() => setExpandedTradeId(expanded ? null : trade.id)}>
                            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                        </TableCell>
                        <TableCell className="py-2 font-mono text-[11px] text-slate-300">{formatDateTime(trade.entryTime)}</TableCell>
                        <TableCell className="py-2 font-medium text-slate-100">{trade.symbol}</TableCell>
                        <TableCell className="py-2 text-[11px] text-slate-300">{formatStrategyLabel(trade.strategy)}</TableCell>
                        <TableCell className="py-2 text-[11px] uppercase text-slate-300">{trade.side}</TableCell>
                        <TableCell className="py-2 font-mono text-[11px] text-slate-400">{trade.entryPrice.toFixed(2)}</TableCell>
                        <TableCell className="py-2 font-mono text-[11px] text-slate-400">{trade.exitPrice.toFixed(2)}</TableCell>
                        <TableCell className="py-2 font-mono text-[11px] text-slate-400">{trade.quantity}</TableCell>
                        <TableCell className={cn("py-2 font-mono text-[11px]", getMetricTone(trade.profitLoss))}>{formatSignedCurrency(trade.profitLoss)}</TableCell>
                        <TableCell className={cn("py-2 font-mono text-[11px]", getMetricTone(trade.profitLossPct))}>{formatSignedPct(trade.profitLossPct, 2)}</TableCell>
                        <TableCell className="py-2 font-mono text-[11px] text-slate-400">{formatHoldMinutes(trade.holdMinutes)}</TableCell>
                        <TableCell className="py-2">
                          <Badge variant="outline" className={cn("font-mono text-[10px] uppercase tracking-[0.16em]", getRegimeTone(trade.regime))}>
                            {trade.regime}
                          </Badge>
                        </TableCell>
                        <TableCell className={cn("py-2 font-mono text-[11px]", trade.mlProbability == null ? "text-slate-500" : getWinRateTone(trade.mlProbability))}>
                          {trade.mlProbability == null ? "-" : formatRatioPct(trade.mlProbability, 1)}
                        </TableCell>
                      </TableRow>

                      {expanded ? (
                        <TableRow className="border-slate-900 bg-slate-950/70 hover:bg-slate-950/70">
                          <TableCell colSpan={13} className="p-0">
                            <div className="grid gap-3 border-t border-slate-900 p-3 xl:grid-cols-[1.1fr_0.9fr_1fr_1.4fr]">
                              <DetailPanel title="Signal Context">
                                <div className="space-y-1 text-[11px] text-slate-300">
                                  <div>Direction: <span className="font-medium text-slate-100">{trade.signalDirection}</span></div>
                                  <div>Strength: <span className="font-medium text-slate-100">{trade.signalStrength == null ? "-" : formatRatioPct(trade.signalStrength, 1)}</span></div>
                                  <div>Outcome: <span className="font-medium text-slate-100">{trade.outcome}</span></div>
                                  <div>Exit: <span className="font-medium text-slate-100">{formatDateTime(trade.exitTime)}</span></div>
                                </div>
                              </DetailPanel>

                              <DetailPanel title="Circuit Breaker">
                                {trade.circuitBreaker ? (
                                  <div className="space-y-1 text-[11px] text-slate-300">
                                    <div>Status: <span className="font-medium text-slate-100">{trade.circuitBreaker.status}</span></div>
                                    <div>Reason: <span className="font-medium text-slate-100">{trade.circuitBreaker.tripReason ?? "-"}</span></div>
                                    <div>Trip: <span className="font-medium text-slate-100">{trade.circuitBreaker.tripTime ? formatDateTime(trade.circuitBreaker.tripTime) : "-"}</span></div>
                                    <div>Resume: <span className="font-medium text-slate-100">{trade.circuitBreaker.resumeTime ? formatDateTime(trade.circuitBreaker.resumeTime) : "-"}</span></div>
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-slate-500">No breaker snapshot stored for this trade date.</div>
                                )}
                              </DetailPanel>

                              <DetailPanel title="Shadow Evaluation">
                                {trade.shadowEvaluation ? (
                                  <div className="space-y-1 text-[11px] text-slate-300">
                                    <div>Live: <span className="font-medium text-slate-100">{trade.shadowEvaluation.liveModel} · {formatRatioPct(trade.shadowEvaluation.liveProbability, 1)}</span></div>
                                    <div>Heuristic: <span className="font-medium text-slate-100">{formatRatioPct(trade.shadowEvaluation.heuristicProbability, 1)} / {trade.shadowEvaluation.heuristicDecision}</span></div>
                                    <div>Logistic: <span className="font-medium text-slate-100">{trade.shadowEvaluation.logisticProbability == null ? "-" : `${formatRatioPct(trade.shadowEvaluation.logisticProbability, 1)} / ${trade.shadowEvaluation.logisticDecision}`}</span></div>
                                    <div>Agreement: <span className="font-medium text-slate-100">{trade.shadowEvaluation.agreedOnDecision ? "Yes" : "No"}</span></div>
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-slate-500">No linked shadow evaluation found.</div>
                                )}
                              </DetailPanel>

                              <DetailPanel title="Feature Snapshot">
                                {trade.featureSnapshot ? (
                                  <div className="grid gap-2 sm:grid-cols-2">
                                    {prioritizeFeatureEntries(trade.featureSnapshot, 12).map(([key, value]) => (
                                      <div key={key} className="rounded border border-slate-900 bg-[#030712] px-2 py-2">
                                        <div className="text-[10px] uppercase tracking-[0.14em] text-slate-500">{key}</div>
                                        <div className="mt-1 font-mono text-[11px] text-slate-200">
                                          {typeof value === "number" ? value.toFixed(4) : String(value)}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-slate-500">No feature snapshot stored for this trade.</div>
                                )}
                              </DetailPanel>
                            </div>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                }) : (
                  <TableRow className="border-slate-900">
                    <TableCell colSpan={13} className="py-10 text-center text-sm text-slate-500">
                      No trades match the current filters.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-900 pt-3">
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <LineChartIcon className="h-4 w-4" />
              Page {tradeLogQuery.data?.page ?? page} of {totalTradePages} · {totalTrades} total trades
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} className="border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900" onClick={() => setPage((current) => Math.max(1, current - 1))}>
                Previous
              </Button>
              <Button variant="outline" size="sm" disabled={page >= totalTradePages} className="border-slate-800 bg-slate-950 text-xs text-slate-300 hover:bg-slate-900" onClick={() => setPage((current) => Math.min(totalTradePages, current + 1))}>
                Next
              </Button>
            </div>
          </div>
        </TerminalPanel>
      </main>
    </div>
  );
}

