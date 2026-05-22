// ============================================================
// EXPLAINABILITY DASHBOARD - Comprehensive trade explanation UI
// Shows strategy allocation, ensemble performance, and trade rationale
// ============================================================

import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  TrendingUp,
  TrendingDown,
  Activity,
  DollarSign,
  Target,
  Brain,
  Zap,
  BarChart3,
  Clock,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  CircleDot,
  Wallet,
  Award,
  AlertTriangle,
  Shield,
  Info,
  SlidersHorizontal,
  CheckCircle,
  XCircle,
} from "lucide-react";
import {
  LineChart,
  Line,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
} from "recharts";

interface ExplainabilityData {
  strategyAllocation: {
    allocations: Record<string, {
      strategy: string;
      weight: number;
      minWeight: number;
      maxWeight: number;
      enabled: boolean;
      rationale: string;
    }>;
    regime: string;
    volatility: string;
    trend: string;
    confidence: number;
    sampleSize: number;
    timestamp: string;
    rationale: string;
  } | null;
  ensemblePerformance: {
    totalPredictions: number;
    resolvedPredictions: number;
    winRate: number;
  } | null;
  strategyHealth: Record<string, {
    id: number;
    strategy: string;
    timestamp: string;
    regime: string;
    healthScore: number;
    winRate: number;
    profitFactor: number;
    recentTrades: number;
    recentWinRate: number;
    volatility: number;
    drawdown: number;
    status: string;
    degradationReason: string | null;
  }>;
  recentRationales: Array<{
    id: number;
    tradeId: number | null;
    symbol: string;
    strategy: string;
    direction: string;
    timestamp: string;
    rationale: string;
    confidence: number;
  }>;
  modelPerformance: Array<{
    modelId: string;
    modelName: string;
    winRate: number;
    profitFactor: number;
    sampleSize: number;
    timestamp: string;
  }>;
  regimeTransitions: Array<{
    timestamp: string;
    fromRegime: string;
    toRegime: string;
    confidence: number;
    rationale: string;
  }>;
}

export function ExplainabilityDashboard() {
  const { data: dashboardData, isLoading, error } = useQuery<ExplainabilityData>({
    queryKey: ["api", "explainability", "dashboard"],
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  const [activeTab, setActiveTab] = useState<"overview" | "allocation" | "ensemble" | "health" | "rationales">("overview");

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
        <span className="ml-4">Loading explainability data...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <AlertTriangle className="h-8 w-8 text-destructive" />
        <span className="ml-4">Failed to load explainability data</span>
      </div>
    );
  }

  if (!dashboardData) {
    return (
      <div className="flex items-center justify-center h-64">
        <Info className="h-8 w-8 text-muted-foreground" />
        <span className="ml-4">No explainability data available</span>
      </div>
    );
  }

  const {
    strategyAllocation,
    ensemblePerformance,
    strategyHealth,
    recentRationales,
    modelPerformance,
    regimeTransitions,
  } = dashboardData;

  return (
    <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)}>
      <div className="space-y-6">
        {/* Overview Tab */}
        {activeTab === "overview" && (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
          {/* Strategy Allocation Summary */}
          <Card className="col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-5 w-5" />
                Strategy Allocation
              </CardTitle>
            </CardHeader>
            <CardContent>
              {strategyAllocation ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="text-sm text-muted-foreground">
                      Regime:{" "}
                      <Badge variant="outline">{strategyAllocation.regime}</Badge>
                    </div>
                    <div className="text-sm text-muted-foreground">
                      Confidence:{" "}
                      <Badge variant="outline">
                        {Math.round(strategyAllocation.confidence * 100)}%
                      </Badge>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {Object.entries(strategyAllocation.allocations).map(([strategy, alloc]) => (
                      <div key={strategy} className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{strategy}</span>
                          <Badge
                            variant={alloc.enabled ? "default" : "secondary"}
                          className="ml-2"
                          >
                            {alloc.enabled ? "Active" : "Disabled"}
                          </Badge>
                        </div>
                        <div className="text-sm text-muted-foreground">
                          {Math.round(alloc.weight * 100)}% weight
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="pt-4 border-t">
                    <p className="text-sm text-muted-foreground">
                      {strategyAllocation.rationale}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No strategy allocation data available
                </p>
              )}
            </CardContent>
          </Card>

          {/* Ensemble Performance */}
          <Card className="col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Brain className="h-5 w-5" />
                Ensemble Performance
              </CardTitle>
            </CardHeader>
            <CardContent>
              {ensemblePerformance ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">
                        Total Predictions
                      </div>
                      <div className="text-2xl font-bold">
                        {ensemblePerformance.totalPredictions}
                      </div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">
                        Resolved Predictions
                      </div>
                      <div className="text-2xl font-bold">
                        {ensemblePerformance.resolvedPredictions}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-sm text-muted-foreground mb-1">
                      Win Rate
                    </div>
                    <div className="text-2xl font-bold">
                      {Math.round(ensemblePerformance.winRate * 100)}%
                    </div>
                  </div>

                  <div className="pt-4 border-t">
                    <Progress
                      value={ensemblePerformance.winRate * 100}
                      className="h-2"
                    />
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No ensemble performance data available
                </p>
              )}
            </CardContent>
          </Card>

          {/* Strategy Health Summary */}
          <Card className="col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-5 w-5" />
                Strategy Health
              </CardTitle>
            </CardHeader>
            <CardContent>
              {Object.keys(strategyHealth).length > 0 ? (
                <div className="space-y-3">
                  {Object.entries(strategyHealth).map(([strategy, health]) => (
                    <div key={strategy} className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{strategy}</span>
                        <Badge
                          variant={
                            health.status === "healthy"
                              ? "default"
                              : health.status === "degraded"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {health.status}
                        </Badge>
                      </div>
                      <div className="text-sm text-muted-foreground">
                        Health: {Math.round(health.healthScore * 100)}%
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No strategy health data available
                </p>
              )}
            </CardContent>
          </Card>

          {/* Recent Regime Transitions */}
          <Card className="col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Activity className="h-5 w-5" />
                Recent Regime Changes
              </CardTitle>
            </CardHeader>
            <CardContent>
              {regimeTransitions.length > 0 ? (
                <div className="space-y-2">
                  {regimeTransitions.slice(0, 5).map((transition) => (
                    <div
                      key={transition.timestamp}
                      className="flex items-center justify-between text-sm"
                    >
                      <div className="flex items-center gap-2">
                        <ArrowUpRight className="h-4 w-4 text-green-500" />
                        <span>
                          {transition.fromRegime} → {transition.toRegime}
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(transition.timestamp).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No recent regime transitions
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Allocation Tab */}
      {activeTab === "allocation" && (
        <Card>
          <CardHeader>
            <CardTitle>Strategy Allocation Details</CardTitle>
          </CardHeader>
          <CardContent>
            {strategyAllocation ? (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-semibold mb-4">
                    Current Allocation
                  </h3>
                  <div className="space-y-2">
                    {Object.entries(strategyAllocation.allocations).map(([strategy, alloc]) => (
                      <div
                        key={strategy}
                        className="flex items-center justify-between p-4 border rounded-lg"
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-10 h-10 rounded-full flex items-center justify-center ${
                              alloc.enabled
                                ? "bg-green-500"
                                : "bg-gray-200"
                            }`}
                          >
                            {alloc.enabled ? (
                              <CheckCircle className="h-6 w-6 text-white" />
                            ) : (
                              <XCircle className="h-6 w-6 text-gray-500" />
                            )}
                          </div>
                          <div>
                            <div className="font-medium">{strategy}</div>
                            <div className="text-sm text-muted-foreground">
                              {Math.round(alloc.weight * 100)}% allocation
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm text-muted-foreground mb-1">
                            Min: {Math.round(alloc.minWeight * 100)}%
                          </div>
                          <div className="text-sm text-muted-foreground mb-1">
                            Max: {Math.round(alloc.maxWeight * 100)}%
                          </div>
                          <div className="text-sm text-muted-foreground">
                            Rationale: {alloc.rationale}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-lg font-semibold mb-4">
                    Allocation by Strategy
                  </h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={Object.entries(strategyAllocation.allocations).map(([strategy, alloc]) => ({
                            name: strategy,
                            value: alloc.weight * 100,
                          }))}
                          dataKey="value"
                          cx="50%"
                          cy="50%"
                          label={(entry) => `${entry.name}: ${entry.value.toFixed(1)}%`}
                          labelLine={{ stroke: "#374151", strokeWidth: 2 }}
                        >
                          <Cell fill="#888888" stroke="#374151" />
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No allocation data available
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Ensemble Tab */}
      {activeTab === "ensemble" && (
        <Card>
          <CardHeader>
            <CardTitle>Ensemble Model Performance</CardTitle>
          </CardHeader>
          <CardContent>
            {ensemblePerformance ? (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-semibold mb-4">
                    Performance Metrics
                  </h3>
                  <div className="grid grid-cols-3 gap-4">
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">
                        Total Predictions
                      </div>
                      <div className="text-2xl font-bold">
                        {ensemblePerformance.totalPredictions}
                      </div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">
                        Resolved Predictions
                      </div>
                      <div className="text-2xl font-bold">
                        {ensemblePerformance.resolvedPredictions}
                      </div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">
                        Win Rate
                      </div>
                      <div className="text-2xl font-bold">
                        {Math.round(ensemblePerformance.winRate * 100)}%
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No ensemble performance data available
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Health Tab */}
      {activeTab === "health" && (
        <Card>
          <CardHeader>
            <CardTitle>Strategy Health Monitoring</CardTitle>
          </CardHeader>
          <CardContent>
            {Object.keys(strategyHealth).length > 0 ? (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-semibold mb-4">
                    Health Scores by Strategy
                  </h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={Object.entries(strategyHealth).map(([strategy, health]) => ({
                        name: strategy,
                        health: health.healthScore,
                        winRate: health.winRate,
                        profitFactor: health.profitFactor,
                      }))}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" />
                        <YAxis />
                        <Tooltip
                          contentStyle={{ backgroundColor: "rgba(0, 0, 0, 0.8)" }}
                        />
                        <Bar dataKey="health" fill="#8884d8" />
                        <Bar dataKey="winRate" fill="#10b981" />
                        <Bar dataKey="profitFactor" fill="#f59e0b" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div>
                  <h3 className="text-lg font-semibold mb-4">
                    Status Breakdown
                  </h3>
                  <div className="space-y-2">
                    {Object.entries(strategyHealth).map(([strategy, health]) => (
                      <div
                        key={strategy}
                        className="flex items-center justify-between p-3 border rounded-lg"
                      >
                        <div className="flex items-center gap-2">
                          <div
                            className={`w-8 h-8 rounded-full flex items-center justify-center ${
                              health.status === "healthy"
                                ? "bg-green-500"
                                : health.status === "degraded"
                                  ? "bg-yellow-500"
                                  : "bg-red-500"
                            }`}
                          >
                            {health.status === "healthy" ? (
                              <CheckCircle className="h-5 w-5 text-white" />
                            ) : health.status === "degraded" ? (
                              <AlertTriangle className="h-5 w-5 text-white" />
                            ) : (
                              <XCircle className="h-5 w-5 text-white" />
                            )}
                          </div>
                          <div>
                            <div className="font-medium">{strategy}</div>
                            <div className="text-sm text-muted-foreground">
                              {health.status.toUpperCase()}
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm text-muted-foreground mb-1">
                            Health: {Math.round(health.healthScore * 100)}%
                          </div>
                          <div className="text-sm text-muted-foreground mb-1">
                            Win Rate: {Math.round(health.winRate * 100)}%
                          </div>
                          <div className="text-sm text-muted-foreground mb-1">
                            Profit Factor: {health.profitFactor.toFixed(2)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text font-semibold mb-4">
                    Recent Trades by Strategy
                  </h3>
                  <div className="space-y-2">
                    {Object.entries(strategyHealth).map(([strategy, health]) => (
                      <div
                        key={strategy}
                        className="flex items-center justify-between p-3 border rounded-lg"
                      >
                        <div>
                          <div className="font-medium">{strategy}</div>
                          <div className="text-sm text-muted-foreground">
                            {health.recentTrades} recent trades
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm text-muted-foreground mb-1">
                            Recent Win Rate: {Math.round(health.recentWinRate * 100)}%
                          </div>
                          <div className="text-sm text-muted-foreground mb-1">
                            Volatility: {Math.round(health.volatility * 100)}%
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No strategy health data available
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Rationales Tab */}
      {activeTab === "rationales" && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Trade Rationales</CardTitle>
          </CardHeader>
          <CardContent>
            {recentRationales.length > 0 ? (
              <div className="space-y-4">
                {recentRationales.map((rationale) => (
                  <div
                    key={rationale.id}
                    className="p-4 border rounded-lg"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <div className="font-medium">{rationale.symbol}</div>
                        <Badge variant="outline">{rationale.strategy}</Badge>
                        <Badge variant="outline">{rationale.direction}</Badge>
                      </div>
                      <div className="text-sm text-muted-foreground">
                        {new Date(rationale.timestamp).toLocaleString()}
                      </div>
                    </div>
                    <div className="text-sm mb-2">
                      <span className="font-medium">Rationale:</span> {rationale.rationale}
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="text-sm text-muted-foreground">
                        Confidence: {Math.round(rationale.confidence * 100)}%
                      </div>
                      <div className="text-sm text-muted-foreground">
                        Trade ID: {rationale.tradeId ?? "N/A"}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No trade rationales available
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Tab Navigation */}
      <div className="fixed bottom-0 left-0 right-0 bg-background border-t p-4">
        <TabsList className="w-full max-w-2xl mx-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="allocation">Allocation</TabsTrigger>
          <TabsTrigger value="ensemble">Ensemble</TabsTrigger>
          <TabsTrigger value="health">Health</TabsTrigger>
          <TabsTrigger value="rationales">Rationales</TabsTrigger>
        </TabsList>
      </div>
    </div>
    </Tabs>
  );
}
