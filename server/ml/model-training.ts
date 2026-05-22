import type { BacktestTrainingExampleRow, MlModelRow, Trade } from "@shared/schema";
import { storage } from "../storage";
import type { MlReadinessStats } from "../storage-types";
import * as alpaca from "../alpaca-client";
import {
  buildPriceDataFromHistoricalBars,
  buildStrategySignalForPriceData,
  type StrategySignal,
} from "../trading-engine";
import { classifyMarketRegime, type RegimeBar } from "../regime/market-regime";
import { buildFeatureVectorWithNim, type MlFeatureVector } from "./feature-engineering";
import { predictSignalProbability } from "./predictor";

export interface MlCalibrationBucket {
  label: string;
  minProbability: number;
  maxProbability: number;
  tradeCount: number;
  winRate: number | null;
  avgPnl: number | null;
  avgProbability: number | null;
}

export interface MlStrategyBreakdown {
  strategy: string;
  tradeCount: number;
  winRate: number | null;
  avgPnl: number | null;
  avgProbability: number | null;
}

export interface MlFeatureInsight {
  feature: string;
  label: string;
  winnerAverage: number | null;
  loserAverage: number | null;
  delta: number | null;
}

export interface MlReadinessSummary {
  targetTrades: number;
  collectedTrades: number;
  explorationTrades: number;
  remainingTrades: number;
  progressRatio: number;
  status: "not_ready" | "ready_to_train";
  featureTradeWinRate: number | null;
  recentTradeRatePerDay: number | null;
  estimatedDaysToTarget: number | null;
}

export interface MlFeatureQualitySummary {
  completeFeatureTrades: number;
  missingFeatureTrades: number;
  nullFeatureCounts: Array<{
    feature: string;
    label: string;
    count: number;
  }>;
  lowVarianceFeatures: Array<{
    feature: string;
    label: string;
    stdDev: number;
  }>;
  highCorrelationPairs: Array<{
    pair: string;
    correlation: number;
  }>;
}

export interface SignalLabelQualitySummary {
  totalResolved: number;
  clearLabelRate: number;
  neutralRate: number;
  neutralBand: number;
  labelHorizon: number;
  recommendation: "label_rate_too_low" | "healthy" | "overtrained";
}

export interface MlTrainingSummary {
  model: string;
  generatedAt: string;
  sampleSize: number;
  tradesWithMl: number;
  tradesWithFeatures: number;
  enoughData: boolean;
  averageProbability: number | null;
  averageConfidence: number | null;
  averageThreshold: number | null;
  realizedWinRate: number | null;
  brierScore: number | null;
  calibration: MlCalibrationBucket[];
  strategyBreakdown: MlStrategyBreakdown[];
  featureInsights: MlFeatureInsight[];
  readiness: MlReadinessSummary;
  featureQuality: MlFeatureQualitySummary;
  signalLabelQuality: SignalLabelQualitySummary;
}

export interface MlCalibrationReportBucket {
  label: string;
  minProbability: number;
  maxProbability: number;
  tradeCount: number;
  winRate: number | null;
  predictedRate: number | null;
  avgPnl: number | null;
}

export interface MlCalibrationReportModelSummary {
  model: string;
  auc: number | null;
  brier: number | null;
  buckets: MlCalibrationReportBucket[];
}

export interface MlFeatureCoefficientSummary {
  feature: string;
  label: string;
  coefficient: number | null;
  status: "used" | "dropped";
  note?: string;
}

export interface MlTrainingReport {
  status: "not_ready" | "trained";
  baselineModel: string;
  candidateModel: string | null;
  sampleSize: number;
  trainSampleCount: number;
  holdoutSampleCount: number;
  decisionThreshold: number | null;
  heuristic: MlCalibrationReportModelSummary;
  candidate: MlCalibrationReportModelSummary | null;
  featureCoefficients: MlFeatureCoefficientSummary[];
  droppedFeatures: string[];
  deploymentReady: boolean;
  trainedAt: string | null;
  note?: string;
}

export interface BackfillReport {
  totalEligible: number;
  results: BackfillResult[];
  summary: {
    reconstructable: number;
    notReconstructable: number;
    qualityBreakdown: { high: number; medium: number; low: number };
    failureReasons: Record<string, number>;
  };
}

export interface BackfillResult {
  tradeId: number;
  symbol: string;
  assetType: "stock" | "crypto" | "option";
  strategy: string;
  entryTime: string;
  reconstructable: boolean;
  failureReason?: string;
  expectedQuality?: "high" | "medium" | "low";
  featurePreview?: Record<string, number>;
}

export interface BacktestFoldTrainingTrade {
  id: number;
  strategy: string;
  pnl: number;
  mlFeaturesJson: string;
  entryTime: string;
  exitTime: string;
  mlProbability?: number | null;
}

export interface BacktestFoldTrainingResult {
  status: "trained" | "not_ready";
  model: MlModelRow | null;
  report: MlTrainingReport | null;
  sampleSize: number;
  trainSampleCount: number;
  holdoutSampleCount: number;
  note?: string;
}

const DEFAULT_MODEL_DECISION_THRESHOLD = clamp(
  Number(process.env.ML_PREDICTION_THRESHOLD ?? "0.65"),
  0.5,
  0.95,
);

const CALIBRATION_BUCKETS = [
  { label: "<55%", min: 0, max: 0.55 },
  { label: "55-65%", min: 0.55, max: 0.65 },
  { label: "65-75%", min: 0.65, max: 0.75 },
  { label: "75%+", min: 0.75, max: 1.000001 },
] as const;

type MlTelemetryFeatureKey =
  | "signalStrength"
  | "trendBias"
  | "momentumBias"
  | "meanReversionBias"
  | "volatilityPct"
  | "volumeBias"
  | "regimeConfidence"
  | "regimeBias"
  | "qqeBias"
  | "qqePrimaryDelta"
  | "qqeSecondaryDelta"
  | "sslBaselineBias"
  | "sslContinuationBias"
  | "sslExitBias"
  | "tvConfluenceBias"
  | "tvConfluenceScore"
  | "macroAvailable"
  | "macroRiskScore"
  | "macroRiskOff"
  | "yieldCurveSpread"
  | "ratesLevel"
  | "inflationPressure"
  | "unemploymentPressure"
  | "cryptoAvailable"
  | "cryptoRiskScore"
  | "cryptoRiskOff"
  | "btcDominance"
  | "cryptoMarketMomentum"
  | "cryptoLiquidity"
  | "nim_sentiment_score"
  | "nim_macro_stance"
  | "nim_signal_quality";

type MlTrainingFeatureKey =
  | "signalStrength"
  | "momentumBias"
  | "meanReversionBias"
  | "regimeIsTrending"
  | "regimeIsRanging"
  | "regimeIsVolatile"
  | "regimeIsUncertain"
  | "strategyIsMomentum"
  | "strategyIsMeanReversion"
  | "strategyIsSentiment"
  | "strategyIsOptions"
  | "qqeBias"
  | "qqePrimaryDelta"
  | "qqeSecondaryDelta"
  | "qqeUpSignal"
  | "qqeDownSignal"
  | "sslBaselineBias"
  | "sslContinuationBias"
  | "sslExitBias"
  | "sslRiskHigh"
  | "sslRiskLow"
  | "sslEntryExtended"
  | "sslEntryFar"
  | "tvConfluenceBias"
  | "tvConfluenceScore"
  | "macroAvailable"
  | "macroRiskScore"
  | "macroRiskOff"
  | "yieldCurveSpread"
  | "ratesLevel"
  | "inflationPressure"
  | "unemploymentPressure"
  | "cryptoAvailable"
  | "cryptoRiskScore"
  | "cryptoRiskOff"
  | "btcDominance"
  | "cryptoMarketMomentum"
  | "cryptoLiquidity"
  | "nim_sentiment_score"
  | "nim_macro_stance"
  | "nim_signal_quality";

type NimTrainingFeatureKey = Extract<
  MlTrainingFeatureKey,
  "nim_sentiment_score" | "nim_macro_stance" | "nim_signal_quality"
>;

type MlTelemetryFeatureRecord = Record<MlTelemetryFeatureKey, number | null>;
type MlTrainingFeatureRecord = Record<MlTrainingFeatureKey, number | null>;
type SupportedStrategy = "momentum" | "mean_reversion" | "sentiment" | "options";
type TrainingTradeLike = Pick<
  Trade,
  "id" | "strategy" | "status" | "pnl" | "mlFeaturesJson" | "timestamp" | "closedAt" | "mlProbability" | "mlModel" | "explorationTrade"
> & {
  source?: "live" | "backtest";
};

interface ParsedFeatureTrade {
  trade: TrainingTradeLike;
  telemetryFeatures: MlTelemetryFeatureRecord;
  telemetryMissingKeys: MlTelemetryFeatureKey[];
  trainingFeatures: MlTrainingFeatureRecord;
  trainingMissingKeys: MlTrainingFeatureKey[];
}

interface ReconstructedTradeFeatures {
  features: MlFeatureVector;
  signal: StrategySignal;
  quality: "high" | "medium" | "low";
}

interface HistoricalTradeGroupRange {
  assetType: "stock" | "crypto";
  symbol: string;
  dailyStart: string;
  intradayStart: string;
  end: string;
}

interface BackfillCacheContext {
  userId: number;
  groupedRanges: Map<string, HistoricalTradeGroupRange>;
  dailyBars: Map<string, alpaca.StockBar[]>;
  intradayBars: Map<string, alpaca.StockBar[]>;
}

interface LogisticNormalizationStats {
  mean: number;
  stdDev: number;
}

interface PreparedTrainingSample {
  trade: TrainingTradeLike;
  features: MlTrainingFeatureRecord;
  label: 0 | 1;
}

interface PreparedTrainingDataset {
  samples: PreparedTrainingSample[];
  trainSamples: PreparedTrainingSample[];
  holdoutSamples: PreparedTrainingSample[];
  baseTrainSampleCount: number;
  droppedFeatures: MlTrainingFeatureKey[];
  usedFeatures: MlTrainingFeatureKey[];
  nimFeatureScaler: Record<NimTrainingFeatureKey, { min: number; max: number }>;
}

interface TrainedLogisticModelArtifact {
  version: "logistic-v2";
  modelType: "logistic_regression";
  featureNames: MlTrainingFeatureKey[];
  droppedFeatures: MlTrainingFeatureKey[];
  coefficients: number[];
  intercept: number;
  normalization: Record<string, LogisticNormalizationStats>;
  metadata: {
    classWeights: { win: number; loss: number };
    learningRate: number;
    epochs: number;
    l2Penalty: number;
    trainSampleCount: number;
    holdoutSampleCount: number;
    nimFeatureScaler: Record<NimTrainingFeatureKey, { min: number; max: number }>;
    plattScaler?: {
      slope: number;
      intercept: number;
      trainedOn: "holdout";
      rawScoreMin: number;
      rawScoreMax: number;
    };
  };
}

interface ThresholdCalibrationResult {
  rawThreshold: number;
  cappedThreshold: number;
  method: "holdout_youden_j";
  warning?: string;
}

const TELEMETRY_FEATURE_LABELS: Record<MlTelemetryFeatureKey, string> = {
  signalStrength: "Signal strength",
  trendBias: "Trend bias",
  momentumBias: "Momentum bias",
  meanReversionBias: "Mean reversion bias",
  volatilityPct: "Volatility",
  volumeBias: "Volume bias",
  regimeConfidence: "Regime confidence",
  regimeBias: "Regime bias",
  qqeBias: "QQE bias",
  qqePrimaryDelta: "QQE primary delta",
  qqeSecondaryDelta: "QQE secondary delta",
  sslBaselineBias: "SSL baseline bias",
  sslContinuationBias: "SSL continuation bias",
  sslExitBias: "SSL exit bias",
  tvConfluenceBias: "TV confluence bias",
  tvConfluenceScore: "TV confluence score",
  macroAvailable: "Macro data available",
  macroRiskScore: "Macro risk score",
  macroRiskOff: "Macro risk-off",
  yieldCurveSpread: "Yield curve spread",
  ratesLevel: "Rates level",
  inflationPressure: "Inflation pressure",
  unemploymentPressure: "Unemployment pressure",
  cryptoAvailable: "Crypto data available",
  cryptoRiskScore: "Crypto risk score",
  cryptoRiskOff: "Crypto risk-off",
  btcDominance: "BTC dominance",
  cryptoMarketMomentum: "Crypto market momentum",
  cryptoLiquidity: "Crypto liquidity",
  nim_sentiment_score: "NIM sentiment score",
  nim_macro_stance: "NIM macro stance",
  nim_signal_quality: "NIM signal quality",
};

const TRAINING_FEATURE_LABELS: Record<MlTrainingFeatureKey, string> = {
  signalStrength: "Signal strength",
  momentumBias: "Momentum bias",
  meanReversionBias: "Mean reversion bias",
  regimeIsTrending: "Regime is trending",
  regimeIsRanging: "Regime is ranging",
  regimeIsVolatile: "Regime is volatile",
  regimeIsUncertain: "Regime is uncertain",
  strategyIsMomentum: "Strategy is momentum",
  strategyIsMeanReversion: "Strategy is mean reversion",
  strategyIsSentiment: "Strategy is sentiment",
  strategyIsOptions: "Strategy is options",
  qqeBias: "QQE bias",
  qqePrimaryDelta: "QQE primary delta",
  qqeSecondaryDelta: "QQE secondary delta",
  qqeUpSignal: "QQE up signal",
  qqeDownSignal: "QQE down signal",
  sslBaselineBias: "SSL baseline bias",
  sslContinuationBias: "SSL continuation bias",
  sslExitBias: "SSL exit bias",
  sslRiskHigh: "SSL high risk",
  sslRiskLow: "SSL low risk",
  sslEntryExtended: "SSL entry extended",
  sslEntryFar: "SSL entry far",
  tvConfluenceBias: "TV confluence bias",
  tvConfluenceScore: "TV confluence score",
  macroAvailable: "Macro data available",
  macroRiskScore: "Macro risk score",
  macroRiskOff: "Macro risk-off",
  yieldCurveSpread: "Yield curve spread",
  ratesLevel: "Rates level",
  inflationPressure: "Inflation pressure",
  unemploymentPressure: "Unemployment pressure",
  cryptoAvailable: "Crypto data available",
  cryptoRiskScore: "Crypto risk score",
  cryptoRiskOff: "Crypto risk-off",
  btcDominance: "BTC dominance",
  cryptoMarketMomentum: "Crypto market momentum",
  cryptoLiquidity: "Crypto liquidity",
  nim_sentiment_score: "NIM sentiment score",
  nim_macro_stance: "NIM macro stance",
  nim_signal_quality: "NIM signal quality",
};

const TELEMETRY_FEATURE_KEYS = Object.keys(TELEMETRY_FEATURE_LABELS) as MlTelemetryFeatureKey[];
const TRAINING_FEATURE_KEYS = Object.keys(TRAINING_FEATURE_LABELS) as MlTrainingFeatureKey[];
const NIM_TRAINING_FEATURE_KEYS = [
  "nim_sentiment_score",
  "nim_macro_stance",
  "nim_signal_quality",
] as const satisfies readonly NimTrainingFeatureKey[];
const ML_READY_TRADE_TARGET = clampInt(process.env.ML_TRAINING_TARGET_TRADES, 100, 25, 5000);
const RECENT_RATE_LOOKBACK_DAYS = 14;
const LOW_VARIANCE_STDDEV_THRESHOLD = 0.03;
const HIGH_CORRELATION_THRESHOLD = 0.9;
const BACKFILL_DELAY_MS = clampInt(process.env.BACKFILL_DELAY_MS, 750, 0, 60_000);
const DAILY_HISTORY_BUFFER_DAYS = 70;
const INTRADAY_HISTORY_BUFFER_DAYS = 2;
const REGIME_VOLATILITY_THRESHOLD = clampNumber(process.env.VOLATILITY_THRESHOLD, 0.025, 0.005, 0.2);
const TRAIN_TEST_SPLIT = 0.8;
const LOGISTIC_MODEL_VERSION = "logistic-v2" as const;
const LOGISTIC_CLASS_WEIGHT_WIN = 1;
const LOGISTIC_CLASS_WEIGHT_LOSS = 1.15;
const LOGISTIC_EPOCHS = clampInt(process.env.ML_LOGISTIC_EPOCHS, 900, 100, 5000);
const LOGISTIC_LEARNING_RATE = clampNumber(process.env.ML_LOGISTIC_LEARNING_RATE, 0.08, 0.001, 1);
const LOGISTIC_L2_PENALTY = clampNumber(process.env.ML_LOGISTIC_L2_PENALTY, 0.03, 0, 1);
const CALIBRATION_REPORT_BUCKETS = [
  { label: "<50%", min: 0, max: 0.5 },
  { label: "50-60%", min: 0.5, max: 0.6 },
  { label: "60-70%", min: 0.6, max: 0.7 },
  { label: "70-80%", min: 0.7, max: 0.8 },
  { label: "80%+", min: 0.8, max: 1.000001 },
] as const;

export function summarizeHistoricalMlPerformance(
  trades: Trade[],
  generatedAt = new Date().toISOString(),
  options?: {
    readinessStats?: MlReadinessStats;
    signalLabelQuality?: SignalLabelQualitySummary;
  },
): MlTrainingSummary {
  const closedTrades = trades.filter((trade) => trade.status === "closed");
  const telemetryTrades = closedTrades.filter(
    (trade) =>
      trade.pnl != null &&
      trade.mlProbability != null &&
      trade.mlModel != null,
  );
  const featureTrades = telemetryTrades
    .map(parseFeatureTrade)
    .filter((entry): entry is ParsedFeatureTrade => entry != null);

  const model = mostCommonModel(telemetryTrades) ?? "heuristic-v1";
  const enoughData = featureTrades.length >= ML_READY_TRADE_TARGET;

  return {
    model,
    generatedAt,
    sampleSize: trades.length,
    tradesWithMl: telemetryTrades.length,
    tradesWithFeatures: featureTrades.length,
    enoughData,
    averageProbability: averageOf(telemetryTrades.map((trade) => trade.mlProbability)),
    averageConfidence: averageOf(telemetryTrades.map((trade) => trade.mlConfidence)),
    averageThreshold: averageOf(telemetryTrades.map((trade) => trade.mlThreshold)),
    realizedWinRate: averageOf(telemetryTrades.map((trade) => (isWinningTrade(trade) ? 1 : 0))),
    brierScore: averageOf(
      telemetryTrades.map((trade) => {
        const outcome = isWinningTrade(trade) ? 1 : 0;
        return Math.pow((trade.mlProbability ?? 0) - outcome, 2);
      }),
    ),
    calibration: CALIBRATION_BUCKETS.map((bucket) => {
      const bucketTrades = telemetryTrades.filter(
        (trade) =>
          (trade.mlProbability ?? 0) >= bucket.min &&
          (trade.mlProbability ?? 0) < bucket.max,
      );
      return {
        label: bucket.label,
        minProbability: bucket.min,
        maxProbability: Math.min(bucket.max, 1),
        tradeCount: bucketTrades.length,
        winRate: averageOf(bucketTrades.map((trade) => (isWinningTrade(trade) ? 1 : 0))),
        avgPnl: averageOf(bucketTrades.map((trade) => trade.pnl)),
        avgProbability: averageOf(bucketTrades.map((trade) => trade.mlProbability)),
      };
    }),
    strategyBreakdown: summarizeByStrategy(telemetryTrades),
    featureInsights: summarizeFeatureInsights(featureTrades),
    readiness: summarizeReadiness(closedTrades, featureTrades, generatedAt, options?.readinessStats),
    featureQuality: summarizeFeatureQuality(featureTrades),
    signalLabelQuality:
      options?.signalLabelQuality ??
      buildSignalLabelQualitySummary({
        totalResolved: 0,
        correctSignals: 0,
        incorrectSignals: 0,
        neutralSignals: 0,
        neutralBand: 0.001,
        labelHorizon: 15,
      }),
  };
}

export function buildCalibrationReport(
  trades: Trade[],
  latestModel?: MlModelRow | null,
): MlTrainingReport {
  const dataset = prepareTrainingDataset(trades);
  if (!dataset) {
    return {
      status: "not_ready",
      baselineModel: "heuristic-v1",
      candidateModel: latestModel?.version ?? null,
      sampleSize: 0,
      trainSampleCount: 0,
      holdoutSampleCount: 0,
      decisionThreshold: null,
      heuristic: {
        model: "heuristic-v1",
        auc: null,
        brier: null,
        buckets: buildCalibrationBuckets([]),
      },
      candidate: null,
      featureCoefficients: [],
      droppedFeatures: [],
      deploymentReady: false,
      trainedAt: latestModel?.trainedAt ?? null,
      note: "Not enough feature-rich closed trades to build a chronological holdout report yet.",
    };
  }

  const heuristicSamples = dataset.holdoutSamples.map((sample) => ({
    probability: clamp(sample.trade.mlProbability ?? 0.5, 0, 1),
    actual: sample.label,
    pnl: sample.trade.pnl ?? null,
  }));
  const stored = parseStoredTrainingReport(latestModel);

  return {
    status: stored?.status ?? "not_ready",
    baselineModel: "heuristic-v1",
    candidateModel: stored?.candidateModel ?? null,
    sampleSize: dataset.samples.length,
    trainSampleCount: dataset.baseTrainSampleCount,
    holdoutSampleCount: dataset.holdoutSamples.length,
    decisionThreshold: stored?.decisionThreshold ?? null,
    heuristic: {
      model: "heuristic-v1",
      auc: computeAuc(heuristicSamples),
      brier: computeBrierScore(heuristicSamples),
      buckets: buildCalibrationBuckets(heuristicSamples),
    },
    candidate: stored?.candidate ?? null,
    featureCoefficients: stored?.featureCoefficients ?? buildDroppedFeatureNotes(dataset.droppedFeatures),
    droppedFeatures: stored?.droppedFeatures ?? dataset.droppedFeatures,
    deploymentReady: stored?.deploymentReady ?? false,
    trainedAt: stored?.trainedAt ?? latestModel?.trainedAt ?? null,
    note:
      stored?.note ??
      "Low-variance features are still persisted in snapshots, but the training pipeline excludes them from logistic inputs to reduce overfitting at the current sample size.",
  };
}

export async function trainLogisticModel(userId: number, opts?: {
  persist?: boolean;
  backtestRunId?: number;
}): Promise<MlTrainingReport> {
  const [trades, backtestExamples] = await Promise.all([
    storage.getClosedTrades(userId),
    storage.getBacktestTrainingExamples(userId, {
      limit: 20_000,
      runId: opts?.backtestRunId,
    }),
  ]);
  const dataset = prepareTrainingDataset([
    ...trades,
    ...backtestExamples.map(mapBacktestExampleToTrainingTrade),
  ]);
  if (!dataset) {
    throw new Error(`Need at least ${ML_READY_TRADE_TARGET} feature-rich closed trades before training.`);
  }
  if (dataset.usedFeatures.length === 0) {
    throw new Error("No usable features remained after low-variance filtering.");
  }

  const artifact = fitLogisticRegression(dataset);
  const rawHoldoutPredictions = scoreSamples(dataset.holdoutSamples, artifact, { applyPlatt: false });
  artifact.metadata.plattScaler = fitPlattScaler(rawHoldoutPredictions);
  const trainPredictions = scoreSamples(dataset.trainSamples, artifact);
  const holdoutPredictions = scoreSamples(dataset.holdoutSamples, artifact);
  const heuristicHoldout = dataset.holdoutSamples.map((sample) => ({
    probability: clamp(sample.trade.mlProbability ?? 0.5, 0, 1),
    actual: sample.label,
    pnl: sample.trade.pnl ?? null,
  }));

  const trainAuc = computeAuc(trainPredictions);
  const holdoutAuc = computeAuc(holdoutPredictions);
  const trainBrier = computeBrierScore(trainPredictions);
  const holdoutBrier = computeBrierScore(holdoutPredictions);
  const heuristicHoldoutAuc = computeAuc(heuristicHoldout);
  const heuristicHoldoutBrier = computeBrierScore(heuristicHoldout);
  const thresholdCalibration = selectDecisionThreshold(
    holdoutPredictions,
    DEFAULT_MODEL_DECISION_THRESHOLD,
  );
  const decisionThreshold = thresholdCalibration.cappedThreshold;
  const deploymentReady =
    holdoutAuc != null &&
    heuristicHoldoutAuc != null &&
    holdoutBrier != null &&
    heuristicHoldoutBrier != null &&
    holdoutAuc > heuristicHoldoutAuc &&
    holdoutBrier < heuristicHoldoutBrier;

  const trainedAt = new Date().toISOString();
  const backtestSampleCount = backtestExamples.length;
  const report: MlTrainingReport = {
    status: "trained",
    baselineModel: "heuristic-v1",
    candidateModel: artifact.version,
    sampleSize: dataset.samples.length,
    trainSampleCount: dataset.baseTrainSampleCount,
    holdoutSampleCount: dataset.holdoutSamples.length,
    decisionThreshold,
    heuristic: {
      model: "heuristic-v1",
      auc: heuristicHoldoutAuc,
      brier: heuristicHoldoutBrier,
      buckets: buildCalibrationBuckets(heuristicHoldout),
    },
    candidate: {
      model: artifact.version,
      auc: holdoutAuc,
      brier: holdoutBrier,
      buckets: buildCalibrationBuckets(holdoutPredictions),
    },
    featureCoefficients: buildCoefficientSummary(artifact),
    droppedFeatures: artifact.droppedFeatures,
    deploymentReady,
    trainedAt,
    note:
      backtestSampleCount > 0
        ? `Training uses a chronological 80/20 split with z-score normalization from the training window only. Uncertain-regime winners are mildly oversampled in the training fold, low-variance features stay in stored snapshots but are excluded from logistic inputs, and ${backtestSampleCount} isolated backtest examples${opts?.backtestRunId != null ? ` from run ${opts.backtestRunId}` : ""} were included alongside live trades.`
        : "Training uses a chronological 80/20 split with z-score normalization from the training window only. Uncertain-regime winners are mildly oversampled in the training fold, while low-variance features stay in stored snapshots but are excluded from logistic inputs for now.",
  };

  if (opts?.persist !== false) {
    await storage.saveMlModel({
      version: artifact.version,
      modelType: artifact.modelType,
      featureNamesJson: JSON.stringify(artifact.featureNames),
      droppedFeatureNamesJson: JSON.stringify(artifact.droppedFeatures),
      coefficientsJson: JSON.stringify(artifact.coefficients),
      intercept: round(artifact.intercept, 6),
      normalizationJson: JSON.stringify(artifact.normalization),
      trainSampleCount: dataset.baseTrainSampleCount,
      holdoutSampleCount: dataset.holdoutSamples.length,
      trainAuc,
      holdoutAuc,
      trainBrier,
      holdoutBrier,
      metadataJson: JSON.stringify({
        ...artifact.metadata,
        heuristicHoldoutAuc,
        heuristicHoldoutBrier,
        decisionThreshold,
        rawDecisionThreshold: thresholdCalibration.rawThreshold,
        cappedDecisionThreshold: thresholdCalibration.cappedThreshold,
        thresholdCalibrationMethod: thresholdCalibration.method,
        thresholdCalibrationWarning: thresholdCalibration.warning ?? null,
        deploymentReady,
        backtestSampleCount,
      }),
      reportJson: JSON.stringify(report),
      trainedAt,
    }, userId);
  }

  logCalibrationReport(report, trainAuc, trainBrier);
  return report;
}

export function trainBacktestFoldModel(
  trades: BacktestFoldTrainingTrade[],
  params: {
    userId: number;
    foldNumber: number;
    minSamples?: number;
  },
): BacktestFoldTrainingResult {
  const minSamples = Math.max(10, params.minSamples ?? Math.min(ML_READY_TRADE_TARGET, 50));
  const trainingTrades = trades.map(mapBacktestFoldInputToTrainingTrade);
  const completeSampleCount = trainingTrades
    .map(parseFeatureTrade)
    .filter((entry): entry is ParsedFeatureTrade => entry != null && entry.trainingMissingKeys.length === 0)
    .length;
  const dataset = prepareTrainingDataset(trainingTrades, minSamples);
  if (!dataset) {
    return {
      status: "not_ready",
      model: null,
      report: null,
      sampleSize: completeSampleCount,
      trainSampleCount: 0,
      holdoutSampleCount: 0,
      note: `Need at least ${minSamples} complete feature-rich simulated trades to train a fold model.`,
    };
  }
  if (dataset.usedFeatures.length === 0) {
    return {
      status: "not_ready",
      model: null,
      report: null,
      sampleSize: dataset.samples.length,
      trainSampleCount: dataset.baseTrainSampleCount,
      holdoutSampleCount: dataset.holdoutSamples.length,
      note: "No usable features remained after low-variance filtering.",
    };
  }

  const artifact = fitLogisticRegression(dataset);
  const rawHoldoutPredictions = scoreSamples(dataset.holdoutSamples, artifact, { applyPlatt: false });
  artifact.metadata.plattScaler = fitPlattScaler(rawHoldoutPredictions);
  const trainPredictions = scoreSamples(dataset.trainSamples, artifact);
  const holdoutPredictions = scoreSamples(dataset.holdoutSamples, artifact);
  const heuristicHoldout = dataset.holdoutSamples.map((sample) => ({
    probability: clamp(sample.trade.mlProbability ?? 0.5, 0, 1),
    actual: sample.label,
    pnl: sample.trade.pnl ?? null,
  }));
  const trainAuc = computeAuc(trainPredictions);
  const holdoutAuc = computeAuc(holdoutPredictions);
  const trainBrier = computeBrierScore(trainPredictions);
  const holdoutBrier = computeBrierScore(holdoutPredictions);
  const heuristicHoldoutAuc = computeAuc(heuristicHoldout);
  const heuristicHoldoutBrier = computeBrierScore(heuristicHoldout);
  const thresholdCalibration = selectDecisionThreshold(
    holdoutPredictions,
    DEFAULT_MODEL_DECISION_THRESHOLD,
  );
  const decisionThreshold = thresholdCalibration.cappedThreshold;
  const deploymentReady =
    holdoutAuc != null &&
    heuristicHoldoutAuc != null &&
    holdoutBrier != null &&
    heuristicHoldoutBrier != null &&
    holdoutAuc > heuristicHoldoutAuc &&
    holdoutBrier < heuristicHoldoutBrier;
  const trainedAt = new Date().toISOString();
  const report: MlTrainingReport = {
    status: "trained",
    baselineModel: "heuristic-v1",
    candidateModel: artifact.version,
    sampleSize: dataset.samples.length,
    trainSampleCount: dataset.baseTrainSampleCount,
    holdoutSampleCount: dataset.holdoutSamples.length,
    decisionThreshold,
    heuristic: {
      model: "heuristic-v1",
      auc: heuristicHoldoutAuc,
      brier: heuristicHoldoutBrier,
      buckets: buildCalibrationBuckets(heuristicHoldout),
    },
    candidate: {
      model: artifact.version,
      auc: holdoutAuc,
      brier: holdoutBrier,
      buckets: buildCalibrationBuckets(holdoutPredictions),
    },
    featureCoefficients: buildCoefficientSummary(artifact),
    droppedFeatures: artifact.droppedFeatures,
    deploymentReady,
    trainedAt,
    note: `In-memory walk-forward fold ${params.foldNumber} model trained only on simulated trades before the test window.`,
  };
  const model: MlModelRow = {
    id: -params.foldNumber,
    userId: params.userId,
    version: artifact.version,
    modelType: artifact.modelType,
    featureNamesJson: JSON.stringify(artifact.featureNames),
    droppedFeatureNamesJson: JSON.stringify(artifact.droppedFeatures),
    coefficientsJson: JSON.stringify(artifact.coefficients),
    intercept: round(artifact.intercept, 6),
    normalizationJson: JSON.stringify(artifact.normalization),
    trainSampleCount: dataset.baseTrainSampleCount,
    holdoutSampleCount: dataset.holdoutSamples.length,
    trainAuc,
    holdoutAuc,
    trainBrier,
    holdoutBrier,
    metadataJson: JSON.stringify({
      ...artifact.metadata,
      source: "walk_forward_fold",
      foldNumber: params.foldNumber,
      heuristicHoldoutAuc,
      heuristicHoldoutBrier,
      decisionThreshold,
      rawDecisionThreshold: thresholdCalibration.rawThreshold,
      cappedDecisionThreshold: thresholdCalibration.cappedThreshold,
      thresholdCalibrationMethod: thresholdCalibration.method,
      thresholdCalibrationWarning: thresholdCalibration.warning ?? null,
      deploymentReady,
    }),
    reportJson: JSON.stringify(report),
    trainedAt,
  };

  return {
    status: "trained",
    model,
    report,
    sampleSize: dataset.samples.length,
    trainSampleCount: dataset.baseTrainSampleCount,
    holdoutSampleCount: dataset.holdoutSamples.length,
  };
}

export async function backfillTradeFeatures(userId: number, opts: {
  dryRun: boolean;
  limit?: number;
  strategyFilter?: string;
}): Promise<BackfillReport> {
  await alpaca.refreshAlpacaCredentials(userId);
  const closedTrades = await storage.getClosedTrades(userId);
  const strategyFilter = opts.strategyFilter?.trim();
  let eligible = closedTrades.filter(
    (trade) => trade.status === "closed" && (!trade.mlFeaturesJson || trade.mlFeaturesJson.trim() === ""),
  );
  if (strategyFilter) {
    eligible = eligible.filter((trade) => trade.strategy === strategyFilter);
  }
  if (opts.limit != null && opts.limit > 0) {
    eligible = eligible.slice(0, opts.limit);
  }

  const backfillCache = buildBackfillCacheContext(eligible, userId);

  const results: BackfillResult[] = [];
  const qualityBreakdown = { high: 0, medium: 0, low: 0 };
  const failureReasons: Record<string, number> = {};

  for (let index = 0; index < eligible.length; index++) {
    const trade = eligible[index]!;
    const result = await reconstructTradeForBackfill(trade, backfillCache);
    results.push(result.report);

    if (result.report.reconstructable && result.report.expectedQuality) {
      qualityBreakdown[result.report.expectedQuality] += 1;
      if (!opts.dryRun && result.reconstructed) {
        const prediction = predictSignalProbability(result.reconstructed.features);
        await storage.updateTrade(trade.id, {
          mlFeaturesJson: JSON.stringify(result.reconstructed.features),
          mlProbability: prediction.probability,
          mlConfidence: prediction.confidence,
          mlDecision: prediction.decision,
          mlThreshold: prediction.threshold,
          mlModel: prediction.model,
        }, userId);
      }
    } else if (result.report.failureReason) {
      failureReasons[result.report.failureReason] = (failureReasons[result.report.failureReason] ?? 0) + 1;
    }

    if (index < eligible.length - 1) {
      await sleep(BACKFILL_DELAY_MS);
    }
  }

  const report: BackfillReport = {
    totalEligible: eligible.length,
    results,
    summary: {
      reconstructable: results.filter((result) => result.reconstructable).length,
      notReconstructable: results.filter((result) => !result.reconstructable).length,
      qualityBreakdown,
      failureReasons,
    },
  };

  logBackfillReport(report, opts);
  return report;
}

function summarizeByStrategy(trades: Trade[]): MlStrategyBreakdown[] {
  const byStrategy = new Map<string, Trade[]>();
  for (const trade of trades) {
    const bucket = byStrategy.get(trade.strategy) ?? [];
    bucket.push(trade);
    byStrategy.set(trade.strategy, bucket);
  }

  return Array.from(byStrategy.entries())
    .map(([strategy, strategyTrades]) => ({
      strategy,
      tradeCount: strategyTrades.length,
      winRate: averageOf(strategyTrades.map((trade) => (isWinningTrade(trade) ? 1 : 0))),
      avgPnl: averageOf(strategyTrades.map((trade) => trade.pnl)),
      avgProbability: averageOf(strategyTrades.map((trade) => trade.mlProbability)),
    }))
    .sort((a, b) => b.tradeCount - a.tradeCount);
}

function summarizeFeatureInsights(featureTrades: ParsedFeatureTrade[]): MlFeatureInsight[] {
  const winners = featureTrades.filter((entry) => isWinningTrade(entry.trade));
  const losers = featureTrades.filter((entry) => !isWinningTrade(entry.trade));
  if (winners.length === 0 || losers.length === 0) return [];

  return TELEMETRY_FEATURE_KEYS
    .map((key) => {
      const winnerAverage = averageOf(winners.map((entry) => entry.telemetryFeatures[key]));
      const loserAverage = averageOf(losers.map((entry) => entry.telemetryFeatures[key]));
      const delta =
        winnerAverage == null || loserAverage == null ? null : round(winnerAverage - loserAverage, 4);
      return {
        feature: key,
        label: TELEMETRY_FEATURE_LABELS[key],
        winnerAverage,
        loserAverage,
        delta,
      };
    })
    .filter((insight) => insight.delta != null)
    .sort((a, b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0))
    .slice(0, 5);
}

function summarizeReadiness(
  closedTrades: Trade[],
  featureTrades: ParsedFeatureTrade[],
  generatedAt: string,
  readinessStats?: MlReadinessStats,
): MlReadinessSummary {
  const collectedTrades = readinessStats?.totalFeatureRich ?? featureTrades.length;
  const explorationTrades =
    readinessStats?.totalExploration ?? closedTrades.filter((trade) => trade.explorationTrade).length;
  const remainingTrades = Math.max(0, ML_READY_TRADE_TARGET - collectedTrades);
  const recentTradeRatePerDay = computeRecentTradeRate(closedTrades, generatedAt);
  return {
    targetTrades: ML_READY_TRADE_TARGET,
    collectedTrades,
    explorationTrades,
    remainingTrades,
    progressRatio: ML_READY_TRADE_TARGET > 0 ? collectedTrades / ML_READY_TRADE_TARGET : 0,
    status: collectedTrades >= ML_READY_TRADE_TARGET ? "ready_to_train" : "not_ready",
    featureTradeWinRate:
      readinessStats?.winRateOnFeatureRich ??
      averageOf(featureTrades.map((entry) => (isWinningTrade(entry.trade) ? 1 : 0))),
    recentTradeRatePerDay,
    estimatedDaysToTarget:
      remainingTrades === 0
        ? 0
        : recentTradeRatePerDay && recentTradeRatePerDay > 0
          ? round(remainingTrades / recentTradeRatePerDay, 1)
          : null,
  };
}

export function buildSignalLabelQualitySummary(params: {
  totalResolved: number;
  correctSignals: number;
  incorrectSignals: number;
  neutralSignals: number;
  neutralBand: number;
  labelHorizon: number;
}): SignalLabelQualitySummary {
  const clearSignals = params.correctSignals + params.incorrectSignals;
  const clearLabelRate = params.totalResolved > 0 ? clearSignals / params.totalResolved : 0;
  const neutralRate = params.totalResolved > 0 ? params.neutralSignals / params.totalResolved : 0;
  const recommendation =
    clearLabelRate < 0.1
      ? "label_rate_too_low"
      : clearLabelRate > 0.75
        ? "overtrained"
        : "healthy";
  return {
    totalResolved: params.totalResolved,
    clearLabelRate: round(clearLabelRate, 4),
    neutralRate: round(neutralRate, 4),
    neutralBand: params.neutralBand,
    labelHorizon: params.labelHorizon,
    recommendation,
  };
}

function summarizeFeatureQuality(featureTrades: ParsedFeatureTrade[]): MlFeatureQualitySummary {
  const nullFeatureCounts = TELEMETRY_FEATURE_KEYS
    .map((key) => ({
      feature: key,
      label: TELEMETRY_FEATURE_LABELS[key],
      count: featureTrades.reduce(
        (sum, entry) => sum + (entry.telemetryFeatures[key] == null ? 1 : 0),
        0,
      ),
    }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);

  const lowVarianceFeatures = TELEMETRY_FEATURE_KEYS
    .map((key) => {
      const values = featureTrades
        .map((entry) => entry.telemetryFeatures[key])
        .filter((value): value is number => Number.isFinite(value));
      if (values.length < 2) return null;
      const stdDev = standardDeviation(values);
      if (stdDev >= LOW_VARIANCE_STDDEV_THRESHOLD) return null;
      return {
        feature: key,
        label: TELEMETRY_FEATURE_LABELS[key],
        stdDev: round(stdDev, 4),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item != null)
    .sort((a, b) => a.stdDev - b.stdDev);

  const highCorrelationPairs: Array<{ pair: string; correlation: number }> = [];
  for (let i = 0; i < TELEMETRY_FEATURE_KEYS.length; i++) {
    const left = TELEMETRY_FEATURE_KEYS[i]!;
    for (let j = i + 1; j < TELEMETRY_FEATURE_KEYS.length; j++) {
      const right = TELEMETRY_FEATURE_KEYS[j]!;
      const pairValues = featureTrades
        .map((entry) => [entry.telemetryFeatures[left], entry.telemetryFeatures[right]] as const)
        .filter(
          (pair): pair is readonly [number, number] =>
            Number.isFinite(pair[0]) && Number.isFinite(pair[1]),
        );
      if (pairValues.length < 3) continue;
      const correlation = pearsonCorrelation(
        pairValues.map((pair) => pair[0]),
        pairValues.map((pair) => pair[1]),
      );
      if (correlation == null || Math.abs(correlation) < HIGH_CORRELATION_THRESHOLD) continue;
      highCorrelationPairs.push({
        pair: `${TELEMETRY_FEATURE_LABELS[left]} vs ${TELEMETRY_FEATURE_LABELS[right]}`,
        correlation: round(correlation, 3),
      });
    }
  }
  highCorrelationPairs.sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation));

  const completeFeatureTrades = featureTrades.filter((entry) => entry.telemetryMissingKeys.length === 0).length;

  return {
    completeFeatureTrades,
    missingFeatureTrades: featureTrades.length - completeFeatureTrades,
    nullFeatureCounts: nullFeatureCounts.slice(0, 5),
    lowVarianceFeatures: lowVarianceFeatures.slice(0, 5),
    highCorrelationPairs: highCorrelationPairs.slice(0, 5),
  };
}

function deduplicateTrainingTrades(trades: TrainingTradeLike[]): TrainingTradeLike[] {
  const seen = new Set<string>();
  const result: TrainingTradeLike[] = [];
  for (const trade of trades) {
    // Build a stable dedup key: strategy + side + entry time bucket (truncated to minute)
    const entryTime = trade.timestamp
      ? new Date(trade.timestamp).toISOString().slice(0, 16)
      : "unknown";
    const key = `${trade.strategy}|${entryTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trade);
  }
  if (result.length < trades.length) {
    console.log(
      `[ML] Training dedup: ${trades.length} total -> ${result.length} unique (removed ${trades.length - result.length} duplicates).`,
    );
  }
  return result;
}

function prepareTrainingDataset(
  trades: TrainingTradeLike[],
  minSamples = ML_READY_TRADE_TARGET,
): PreparedTrainingDataset | null {
  const deduped = deduplicateTrainingTrades(trades);
  const samples = deduped
    .filter((trade) => trade.status === "closed" && trade.pnl != null)
    .map(parseFeatureTrade)
    .filter((entry): entry is ParsedFeatureTrade => entry != null && entry.trainingMissingKeys.length === 0)
    .sort((left, right) => (resolveTradeTime(left.trade) ?? 0) - (resolveTradeTime(right.trade) ?? 0))
    .map((entry) => ({
      trade: entry.trade,
      features: entry.trainingFeatures,
      label: (isWinningTrade(entry.trade) ? 1 : 0) as 0 | 1,
    }));

  if (samples.length < minSamples) {
    return null;
  }

  const splitIndex = Math.min(
    samples.length - 1,
    Math.max(1, Math.floor(samples.length * TRAIN_TEST_SPLIT)),
  );
  const trainSamples = samples.slice(0, splitIndex);
  const holdoutSamples = samples.slice(splitIndex);
  if (trainSamples.length === 0 || holdoutSamples.length === 0) {
    return null;
  }

  const nimFeatureScaler = buildNimFeatureScaler(trainSamples);
  const scaledTrainSamples = applyNimFeatureScalerToSamples(trainSamples, nimFeatureScaler);
  const scaledHoldoutSamples = applyNimFeatureScalerToSamples(holdoutSamples, nimFeatureScaler);
  const scaledSamples = [...scaledTrainSamples, ...scaledHoldoutSamples];
  const augmentedTrainSamples = [
    ...scaledTrainSamples,
    ...scaledTrainSamples.filter((sample) => sample.features.regimeIsUncertain === 1 && sample.label === 1),
    ...scaledTrainSamples.filter((sample) => sample.features.regimeIsUncertain === 1 && sample.label === 1),
  ];

  const droppedFeatures = TRAINING_FEATURE_KEYS.filter((key) => {
    const values = augmentedTrainSamples.map((sample) => sample.features[key]).filter(isFiniteNumber);
    return values.length >= 2 && standardDeviation(values) < LOW_VARIANCE_STDDEV_THRESHOLD;
  });
  const usedFeatures = TRAINING_FEATURE_KEYS.filter((key) => !droppedFeatures.includes(key));

  return {
    samples: scaledSamples,
    trainSamples: augmentedTrainSamples,
    holdoutSamples: scaledHoldoutSamples,
    baseTrainSampleCount: trainSamples.length,
    droppedFeatures,
    usedFeatures,
    nimFeatureScaler,
  };
}

function buildNimFeatureScaler(
  samples: PreparedTrainingSample[],
): Record<NimTrainingFeatureKey, { min: number; max: number }> {
  const scaler = {} as Record<NimTrainingFeatureKey, { min: number; max: number }>;
  for (const feature of NIM_TRAINING_FEATURE_KEYS) {
    const values = samples.map((sample) => sample.features[feature]).filter(isFiniteNumber);
    const min = values.length > 0 ? Math.min(...values) : 0;
    const max = values.length > 0 ? Math.max(...values) : min;
    scaler[feature] = {
      min: round(min, 8),
      max: round(max, 8),
    };
  }
  return scaler;
}

function applyNimFeatureScalerToSamples(
  samples: PreparedTrainingSample[],
  scaler: Record<NimTrainingFeatureKey, { min: number; max: number }>,
): PreparedTrainingSample[] {
  return samples.map((sample) => ({
    ...sample,
    features: applyNimFeatureScaler(sample.features, scaler),
  }));
}

function applyNimFeatureScaler(
  features: MlTrainingFeatureRecord,
  scaler: Record<NimTrainingFeatureKey, { min: number; max: number }>,
): MlTrainingFeatureRecord {
  const next = { ...features };
  for (const feature of NIM_TRAINING_FEATURE_KEYS) {
    const raw = next[feature];
    const stats = scaler[feature];
    if (raw == null || !Number.isFinite(raw) || !stats) continue;
    const range = stats.max - stats.min;
    next[feature] = range > 1e-9 ? clamp((raw - stats.min) / range, 0, 1) : 0;
  }
  return next;
}

function fitLogisticRegression(dataset: PreparedTrainingDataset): TrainedLogisticModelArtifact {
  const normalization = buildNormalizationStats(dataset.trainSamples, dataset.usedFeatures);
  const trainVectors = dataset.trainSamples.map((sample) =>
    normalizeFeatureVector(sample.features, dataset.usedFeatures, normalization),
  );
  const labels = dataset.trainSamples.map((sample) => sample.label);
  const weights = new Array(dataset.usedFeatures.length).fill(0);
  const positiveRate = clamp(
    labels.reduce((sum, value) => sum + value, 0 as number) / Math.max(1, labels.length),
    0.05,
    0.95,
  );
  let intercept = Math.log(positiveRate / (1 - positiveRate));

  for (let epoch = 0; epoch < LOGISTIC_EPOCHS; epoch++) {
    const gradWeights = new Array(dataset.usedFeatures.length).fill(0);
    let gradIntercept = 0;

    for (let index = 0; index < trainVectors.length; index++) {
      const vector = trainVectors[index]!;
      const label = labels[index]!;
      const probability = sigmoid(dot(weights, vector) + intercept);
      const sampleWeight = label === 1 ? LOGISTIC_CLASS_WEIGHT_WIN : LOGISTIC_CLASS_WEIGHT_LOSS;
      const error = (probability - label) * sampleWeight;
      for (let featureIndex = 0; featureIndex < vector.length; featureIndex++) {
        gradWeights[featureIndex] += error * vector[featureIndex]!;
      }
      gradIntercept += error;
    }

    const learningRate = LOGISTIC_LEARNING_RATE * (1 - (epoch / LOGISTIC_EPOCHS) * 0.35);
    for (let featureIndex = 0; featureIndex < weights.length; featureIndex++) {
      const regularizedGradient =
        gradWeights[featureIndex]! / trainVectors.length + LOGISTIC_L2_PENALTY * weights[featureIndex]!;
      weights[featureIndex] -= learningRate * regularizedGradient;
    }
    intercept -= learningRate * (gradIntercept / trainVectors.length);
  }

  return {
    version: LOGISTIC_MODEL_VERSION,
    modelType: "logistic_regression",
    featureNames: dataset.usedFeatures,
    droppedFeatures: dataset.droppedFeatures,
    coefficients: weights.map((value) => round(value, 6)),
    intercept: round(intercept, 6),
    normalization,
    metadata: {
      classWeights: {
        win: LOGISTIC_CLASS_WEIGHT_WIN,
        loss: LOGISTIC_CLASS_WEIGHT_LOSS,
      },
      learningRate: LOGISTIC_LEARNING_RATE,
      epochs: LOGISTIC_EPOCHS,
      l2Penalty: LOGISTIC_L2_PENALTY,
      trainSampleCount: dataset.baseTrainSampleCount,
      holdoutSampleCount: dataset.holdoutSamples.length,
      nimFeatureScaler: dataset.nimFeatureScaler,
    },
  };
}

function buildNormalizationStats(
  samples: PreparedTrainingSample[],
  features: MlTrainingFeatureKey[],
): Record<string, LogisticNormalizationStats> {
  const stats: Record<string, LogisticNormalizationStats> = {};
  for (const feature of features) {
    const values = samples.map((sample) => sample.features[feature]).filter(isFiniteNumber);
    const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    const stdDev = standardDeviation(values);
    stats[feature] = {
      mean: round(mean, 8),
      stdDev: round(stdDev > 1e-6 ? stdDev : 1, 8),
    };
  }
  return stats;
}

function normalizeFeatureVector(
  features: MlTrainingFeatureRecord,
  featureNames: MlTrainingFeatureKey[],
  normalization: Record<string, LogisticNormalizationStats>,
): number[] {
  return featureNames.map((feature) => {
    const raw = features[feature] ?? 0;
    const stats = normalization[feature]!;
    return (raw - stats.mean) / stats.stdDev;
  });
}

function scoreSamples(
  samples: PreparedTrainingSample[],
  artifact: TrainedLogisticModelArtifact,
  options?: { applyPlatt?: boolean },
): Array<{ probability: number; rawProbability: number; rawScore: number; actual: 0 | 1; pnl: number | null }> {
  const applyPlatt = options?.applyPlatt !== false;
  return samples.map((sample) => {
    const rawScore =
      dot(
        artifact.coefficients,
        normalizeFeatureVector(sample.features, artifact.featureNames, artifact.normalization),
      ) + artifact.intercept;
    const rawProbability = sigmoid(rawScore);
    const platt = artifact.metadata.plattScaler;
    const probability = applyPlatt && platt
      ? sigmoid(platt.slope * rawScore + platt.intercept)
      : rawProbability;
    return {
      probability: round(probability, 4),
      rawProbability: round(rawProbability, 4),
      rawScore: round(rawScore, 6),
      actual: sample.label,
      pnl: sample.trade.pnl ?? null,
    };
  });
}

function fitPlattScaler(
  predictions: Array<{ rawScore: number; actual: 0 | 1 }>,
): { slope: number; intercept: number; trainedOn: "holdout"; rawScoreMin: number; rawScoreMax: number } | undefined {
  if (predictions.length < 10) return undefined;
  const positives = predictions.filter((row) => row.actual === 1).length;
  const negatives = predictions.length - positives;
  if (positives === 0 || negatives === 0) return undefined;

  const positiveRate = clamp(positives / predictions.length, 0.02, 0.98);
  let slope = 1;
  let intercept = Math.log(positiveRate / (1 - positiveRate));
  const l2 = 0.001;

  for (let epoch = 0; epoch < 1200; epoch++) {
    let gradSlope = 0;
    let gradIntercept = 0;
    for (const row of predictions) {
      const probability = sigmoid(slope * row.rawScore + intercept);
      const error = probability - row.actual;
      gradSlope += error * row.rawScore;
      gradIntercept += error;
    }
    const learningRate = 0.08 * (1 - (epoch / 1200) * 0.5);
    slope -= learningRate * (gradSlope / predictions.length + l2 * slope);
    intercept -= learningRate * (gradIntercept / predictions.length);
  }

  const rawScores = predictions.map((row) => row.rawScore).filter(isFiniteNumber);
  return {
    slope: round(slope, 6),
    intercept: round(intercept, 6),
    trainedOn: "holdout",
    rawScoreMin: round(Math.min(...rawScores), 6),
    rawScoreMax: round(Math.max(...rawScores), 6),
  };
}

function buildCalibrationBuckets(
  predictions: Array<{ probability: number; actual: 0 | 1; pnl: number | null }>,
): MlCalibrationReportBucket[] {
  return CALIBRATION_REPORT_BUCKETS.map((bucket) => {
    const bucketRows = predictions.filter(
      (row) => row.probability >= bucket.min && row.probability < bucket.max,
    );
    return {
      label: bucket.label,
      minProbability: bucket.min,
      maxProbability: Math.min(bucket.max, 1),
      tradeCount: bucketRows.length,
      winRate: averageOf(bucketRows.map((row) => row.actual)),
      predictedRate: averageOf(bucketRows.map((row) => row.probability)),
      avgPnl: averageOf(bucketRows.map((row) => row.pnl)),
    };
  });
}

function selectDecisionThreshold(
  predictions: Array<{ probability: number; actual: 0 | 1; pnl: number | null }>,
  fallbackThreshold: number,
): ThresholdCalibrationResult {
  if (predictions.length === 0) {
    const fallback = round(clamp(fallbackThreshold, 0.45, 0.6), 4);
    return {
      rawThreshold: round(fallbackThreshold, 4),
      cappedThreshold: fallback,
      method: "holdout_youden_j",
      warning: "No holdout predictions were available; using capped fallback threshold.",
    };
  }

  const candidates = Array.from(
    new Set([
      0.45,
      ...predictions.map((row) => round(row.probability, 4)),
    ]),
  )
    .filter((threshold) => threshold > 0 && threshold < 1)
    .sort((left, right) => left - right);

  const positives = predictions.filter((row) => row.actual === 1).length;
  const negatives = predictions.length - positives;

  let bestThreshold = fallbackThreshold;
  let bestYoudenJ = Number.NEGATIVE_INFINITY;
  let bestSensitivity = Number.NEGATIVE_INFINITY;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const threshold of candidates) {
    let tp = 0;
    let fp = 0;
    let tn = 0;
    let fn = 0;

    for (const row of predictions) {
      const predictedPositive = row.probability >= threshold;
      if (predictedPositive && row.actual === 1) tp += 1;
      else if (predictedPositive) fp += 1;
      else if (row.actual === 1) fn += 1;
      else tn += 1;
    }

    const sensitivity = positives > 0 ? tp / positives : 0;
    const specificity = negatives > 0 ? tn / negatives : 0;
    const youdenJ = sensitivity + specificity - 1;
    const distance = Math.abs(threshold - 0.55);

    const isBetter =
      youdenJ > bestYoudenJ + 1e-9 ||
      (Math.abs(youdenJ - bestYoudenJ) <= 1e-9 && sensitivity > bestSensitivity + 1e-9) ||
      (
        Math.abs(youdenJ - bestYoudenJ) <= 1e-9 &&
        Math.abs(sensitivity - bestSensitivity) <= 1e-9 &&
        distance < bestDistance
      );

    if (isBetter) {
      bestThreshold = threshold;
      bestYoudenJ = youdenJ;
      bestSensitivity = sensitivity;
      bestDistance = distance;
    }
  }

  const rawThreshold = round(bestThreshold, 4);
  let cappedThreshold = rawThreshold;
  let warning: string | undefined;
  if (rawThreshold > 0.65) {
    cappedThreshold = 0.6;
    warning = `Holdout Youden threshold ${rawThreshold} exceeded 0.65; capped to 0.60 because the model may be overfit.`;
    console.warn(`[ML] ${warning}`);
  }
  if (cappedThreshold < 0.45) cappedThreshold = 0.45;

  return {
    rawThreshold,
    cappedThreshold: round(cappedThreshold, 4),
    method: "holdout_youden_j",
    warning,
  };
}

function buildCoefficientSummary(
  artifact: TrainedLogisticModelArtifact,
): MlFeatureCoefficientSummary[] {
  const used = artifact.featureNames.map((feature, index) => ({
    feature,
    label: TRAINING_FEATURE_LABELS[feature],
    coefficient: artifact.coefficients[index] ?? null,
    status: "used" as const,
  }));
  const dropped = buildDroppedFeatureNotes(artifact.droppedFeatures);
  return [...used, ...dropped].sort(
    (left, right) => Math.abs(right.coefficient ?? 0) - Math.abs(left.coefficient ?? 0),
  );
}

function buildDroppedFeatureNotes(
  droppedFeatures: MlTrainingFeatureKey[],
): MlFeatureCoefficientSummary[] {
  return droppedFeatures.map((feature) => ({
    feature,
    label: TRAINING_FEATURE_LABELS[feature],
    coefficient: null,
    status: "dropped",
    note: "Dropped from logistic training inputs due to low variance in the training window.",
  }));
}

function parseStoredTrainingReport(latestModel?: MlModelRow | null): MlTrainingReport | null {
  if (!latestModel?.reportJson) return null;
  try {
    return JSON.parse(latestModel.reportJson) as MlTrainingReport;
  } catch {
    return null;
  }
}

async function reconstructTradeForBackfill(
  trade: Trade,
  cache: BackfillCacheContext,
): Promise<{ report: BackfillResult; reconstructed?: ReconstructedTradeFeatures }> {
  const assetType = resolveAssetType(trade);
  const entryTime = trade.timestamp?.trim();
  const baseResult: BackfillResult = {
    tradeId: trade.id,
    symbol: trade.symbol,
    assetType,
    strategy: trade.strategy,
    entryTime,
    reconstructable: false,
  };

  if (!entryTime) {
    return { report: { ...baseResult, failureReason: "ENTRY_TIMESTAMP_MISSING" } };
  }

  const strategy = normalizeStrategy(trade.strategy);
  if (!strategy) {
    return { report: { ...baseResult, failureReason: "STRATEGY_NOT_IDENTIFIED" } };
  }

  let underlyingSymbol = trade.symbol;
  let occMetadata: ReturnType<typeof parseOCCSymbol> | null = null;
  if (assetType === "option") {
    occMetadata = parseOCCSymbol(trade.symbol);
    if (!occMetadata) {
      return { report: { ...baseResult, failureReason: "OCC_PARSE_FAILED" } };
    }
    underlyingSymbol = occMetadata.underlying;
  }

  try {
    const entryDate = new Date(entryTime);
    const { dailySeries, intradaySeries } = await getHistoricalSeriesForTrade(
      cache,
      assetType,
      underlyingSymbol,
      entryDate,
      entryTime,
    );

    if (dailySeries.length === 0 && intradaySeries.length === 0) {
      return { report: { ...baseResult, failureReason: "SYMBOL_NOT_IN_ALPACA" } };
    }
    if (dailySeries.length < 20 || intradaySeries.length < 20) {
      return { report: { ...baseResult, failureReason: "INSUFFICIENT_BAR_HISTORY" } };
    }

    const sameSessionIntraday = intradaySeries.filter(
      (bar) => bar.t.slice(0, 10) === entryTime.slice(0, 10),
    );
    if (sameSessionIntraday.length < 1) {
      return { report: { ...baseResult, failureReason: "INSUFFICIENT_BAR_HISTORY" } };
    }

    const priceData = buildPriceDataFromHistoricalBars(
      underlyingSymbol,
      dailySeries,
      sameSessionIntraday,
    );
    if (!priceData) {
      return { report: { ...baseResult, failureReason: "INSUFFICIENT_BAR_HISTORY" } };
    }

    const signal = buildStrategySignalForPriceData(strategy, priceData);
    if (!signal) {
      return { report: { ...baseResult, failureReason: "STRATEGY_NOT_IDENTIFIED" } };
    }

    const adjustedSignal = adjustSignalForTradeContext(signal, trade, occMetadata);
    const regimeBars: RegimeBar[] = dailySeries.map((bar) => ({
      high: bar.h,
      low: bar.l,
      close: bar.c,
      timestamp: bar.t,
    }));
    const marketRegime = classifyMarketRegime(underlyingSymbol, regimeBars, entryTime);
    const features = await buildFeatureVectorWithNim({
      signal: adjustedSignal,
      price: priceData,
      marketRegime,
      asOfDate: entryTime,
      spyChange5dPct: null,
      vixLevel: null,
      fedStance: "historical trade reconstruction context; exact Fed stance unavailable",
    });
    const quality = classifyReconstructionQuality(assetType, strategy);

    return {
      reconstructed: {
        features,
        signal: adjustedSignal,
        quality,
      },
      report: {
        ...baseResult,
        reconstructable: true,
        expectedQuality: quality,
        featurePreview: Object.fromEntries(
          TELEMETRY_FEATURE_KEYS.map((key) => [key, round(features[key], 4)]),
        ),
      },
    };
  } catch (error) {
    console.error("[ml backfill] reconstruction failed", trade.id, trade.symbol, error);
    return { report: { ...baseResult, failureReason: "BAR_FETCH_ERROR" } };
  }
}

function adjustSignalForTradeContext(
  signal: StrategySignal,
  trade: Trade,
  occMetadata: ReturnType<typeof parseOCCSymbol> | null,
): StrategySignal {
  const expectedDirection =
    occMetadata != null
      ? occMetadata.type === "C"
        ? "bullish"
        : "bearish"
      : trade.side === "buy"
        ? "bullish"
        : "bearish";

  return {
    ...signal,
    direction: signal.direction === "neutral" ? expectedDirection : signal.direction,
  };
}

function classifyReconstructionQuality(
  assetType: "stock" | "crypto" | "option",
  strategy: SupportedStrategy,
): "high" | "medium" | "low" {
  if (strategy === "sentiment") return "low";
  if (assetType === "option") return "medium";
  return "high";
}

function resolveAssetType(trade: Trade): "stock" | "crypto" | "option" {
  if (trade.type === "option") return "option";
  if (trade.type === "crypto" || trade.symbol.includes("/")) return "crypto";
  return "stock";
}

function resolveUnderlyingSymbolForTrade(trade: Trade): string | null {
  if (trade.type === "option") {
    return parseOCCSymbol(trade.symbol)?.underlying ?? null;
  }
  return trade.symbol?.trim() || null;
}

function buildBackfillCacheContext(trades: Trade[], userId: number): BackfillCacheContext {
  const groupedRanges = new Map<string, HistoricalTradeGroupRange>();

  for (const trade of trades) {
    const assetType = resolveAssetType(trade);
    if (assetType === "option") {
      const underlying = resolveUnderlyingSymbolForTrade(trade);
      if (!underlying) continue;
      updateGroupedRange(groupedRanges, {
        assetType: "stock",
        symbol: underlying,
        entryTime: trade.timestamp,
      });
      continue;
    }

    const symbol = resolveUnderlyingSymbolForTrade(trade);
    if (!symbol) continue;
    updateGroupedRange(groupedRanges, {
      assetType,
      symbol,
      entryTime: trade.timestamp,
    });
  }

  return {
    userId,
    groupedRanges,
    dailyBars: new Map(),
    intradayBars: new Map(),
  };
}

function updateGroupedRange(
  groupedRanges: Map<string, HistoricalTradeGroupRange>,
  params: { assetType: "stock" | "crypto"; symbol: string; entryTime: string },
): void {
  const entryDate = new Date(params.entryTime);
  if (!Number.isFinite(entryDate.getTime())) return;
  const key = `${params.assetType}:${params.symbol}`;
  const dailyStart = new Date(
    entryDate.getTime() - DAILY_HISTORY_BUFFER_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const intradayStart = new Date(
    entryDate.getTime() - INTRADAY_HISTORY_BUFFER_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const existing = groupedRanges.get(key);

  if (!existing) {
    groupedRanges.set(key, {
      assetType: params.assetType,
      symbol: params.symbol,
      dailyStart,
      intradayStart,
      end: params.entryTime,
    });
    return;
  }

  if (dailyStart < existing.dailyStart) existing.dailyStart = dailyStart;
  if (intradayStart < existing.intradayStart) existing.intradayStart = intradayStart;
  if (params.entryTime > existing.end) existing.end = params.entryTime;
}

async function getHistoricalSeriesForTrade(
  cache: BackfillCacheContext,
  assetType: "stock" | "crypto" | "option",
  underlyingSymbol: string,
  entryDate: Date,
  entryTime: string,
): Promise<{ dailySeries: alpaca.StockBar[]; intradaySeries: alpaca.StockBar[] }> {
  const normalizedAssetType = assetType === "option" ? "stock" : assetType;
  const key = `${normalizedAssetType}:${underlyingSymbol}`;
  const cachedDaily = cache.dailyBars.get(key);
  const cachedIntraday = cache.intradayBars.get(key);

  if (!cachedDaily || !cachedIntraday) {
    const groupedRange = cache.groupedRanges.get(key) ?? {
      assetType: normalizedAssetType,
      symbol: underlyingSymbol,
      dailyStart: new Date(entryDate.getTime() - DAILY_HISTORY_BUFFER_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      intradayStart: new Date(entryDate.getTime() - INTRADAY_HISTORY_BUFFER_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      end: entryTime,
    };
    const [fullDaily, fullIntraday] =
      normalizedAssetType === "crypto"
        ? await fetchCryptoGroupedBars(groupedRange, cache.userId)
        : await fetchStockGroupedBars(groupedRange, cache.userId);
    cache.dailyBars.set(key, fullDaily);
    cache.intradayBars.set(key, fullIntraday);
  }

  const fullDailySeries = cache.dailyBars.get(key) ?? [];
  const fullIntradaySeries = cache.intradayBars.get(key) ?? [];
  const entryMs = entryDate.getTime();

  return {
    dailySeries: fullDailySeries.filter((bar) => new Date(bar.t).getTime() <= entryMs),
    intradaySeries: fullIntradaySeries.filter((bar) => new Date(bar.t).getTime() <= entryMs),
  };
}

async function fetchStockGroupedBars(
  groupedRange: HistoricalTradeGroupRange,
  userId: number,
): Promise<[alpaca.StockBar[], alpaca.StockBar[]]> {
  const dailyBars = await alpaca.getStockBarsRange(
    [groupedRange.symbol],
    "1Day",
    groupedRange.dailyStart,
    groupedRange.end,
    userId,
  );
  const intradayBars = await alpaca.getStockBarsRange(
    [groupedRange.symbol],
    "5Min",
    groupedRange.intradayStart,
    groupedRange.end,
    userId,
  );
  return [
    dailyBars.get(groupedRange.symbol) ?? [],
    intradayBars.get(groupedRange.symbol) ?? [],
  ];
}

async function fetchCryptoGroupedBars(
  groupedRange: HistoricalTradeGroupRange,
  userId: number,
): Promise<[alpaca.StockBar[], alpaca.StockBar[]]> {
  const dailyBars = await alpaca.getCryptoBarsRange(
    [groupedRange.symbol],
    "1Day",
    groupedRange.dailyStart,
    groupedRange.end,
    userId,
  );
  const intradayBars = await alpaca.getCryptoBarsRange(
    [groupedRange.symbol],
    "5Min",
    groupedRange.intradayStart,
    groupedRange.end,
    userId,
  );
  return [
    dailyBars.get(groupedRange.symbol) ?? [],
    intradayBars.get(groupedRange.symbol) ?? [],
  ];
}

function normalizeStrategy(strategy: string | null | undefined): SupportedStrategy | null {
  if (
    strategy === "momentum" ||
    strategy === "mean_reversion" ||
    strategy === "sentiment" ||
    strategy === "options"
  ) {
    return strategy;
  }
  return null;
}

export function parseOCCSymbol(occ: string): {
  underlying: string;
  expiry: string;
  type: "C" | "P";
  strike: number;
} | null {
  const match = occ.match(/^([A-Z.]+)(\d{6})([CP])(\d{8})$/);
  if (!match) return null;
  const [, underlying, expiryRaw, type, strikeRaw] = match;
  const strike = Number(strikeRaw) / 1000;
  if (!Number.isFinite(strike)) return null;
  const expiry = `20${expiryRaw.slice(0, 2)}-${expiryRaw.slice(2, 4)}-${expiryRaw.slice(4, 6)}`;
  return {
    underlying,
    expiry,
    type: type as "C" | "P",
    strike,
  };
}

function parseFeatureTrade(trade: TrainingTradeLike): ParsedFeatureTrade | null {
  if (!trade.mlFeaturesJson) return null;
  try {
    const parsed = JSON.parse(trade.mlFeaturesJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const telemetryFeatures = {} as MlTelemetryFeatureRecord;
    const telemetryMissingKeys: MlTelemetryFeatureKey[] = [];
    for (const key of TELEMETRY_FEATURE_KEYS) {
      const value = parsed[key];
      const fallback = getMissingFeatureDefault(key);
      telemetryFeatures[key] =
        typeof value === "number" && Number.isFinite(value) ? value : fallback;
      if (telemetryFeatures[key] == null) telemetryMissingKeys.push(key);
    }
    const trainingFeatures = deriveTrainingFeatures(parsed, trade, telemetryFeatures);
    const trainingMissingKeys = TRAINING_FEATURE_KEYS.filter((key) => trainingFeatures[key] == null);
    return { trade, telemetryFeatures, telemetryMissingKeys, trainingFeatures, trainingMissingKeys };
  } catch {
    return null;
  }
}

function getMissingFeatureDefault(key: MlTelemetryFeatureKey | MlTrainingFeatureKey): number | null {
  if (key === "nim_sentiment_score" || key === "nim_macro_stance") return 0;
  if (key === "nim_signal_quality") return 0.5;
  return null;
}

function deriveTrainingFeatures(
  parsed: Record<string, unknown>,
  trade: Pick<TrainingTradeLike, "strategy">,
  telemetryFeatures: MlTelemetryFeatureRecord,
): MlTrainingFeatureRecord {
  const strategy = normalizeStrategy(String(parsed.strategy ?? trade.strategy ?? "").trim()) ?? "momentum";
  const explicitTrending = readNumericFeature(parsed, "regimeIsTrending");
  const explicitRanging = readNumericFeature(parsed, "regimeIsRanging");
  const explicitVolatile = readNumericFeature(parsed, "regimeIsVolatile");
  const explicitUncertain = readNumericFeature(parsed, "regimeIsUncertain");
  const regimeBias = telemetryFeatures.regimeBias;
  const regimeConfidence = telemetryFeatures.regimeConfidence;
  const volatilityPct = telemetryFeatures.volatilityPct;

  const hasExplicitRegimeFlags =
    explicitTrending != null || explicitRanging != null || explicitVolatile != null || explicitUncertain != null;

  const inferredTrending =
    hasExplicitRegimeFlags
      ? explicitTrending ?? 0
      : regimeBias != null && Math.abs(regimeBias) >= 0.95
        ? 1
        : 0;
  const inferredRanging =
    hasExplicitRegimeFlags
      ? explicitRanging ?? 0
      : regimeBias != null && (closeTo(regimeBias, 0.75) || closeTo(regimeBias, -0.5) || closeTo(regimeBias, 0.1))
        ? 1
        : 0;
  const inferredVolatile =
    hasExplicitRegimeFlags
      ? explicitVolatile ?? 0
      : volatilityPct != null && volatilityPct >= REGIME_VOLATILITY_THRESHOLD
        ? 1
        : 0;
  const inferredUncertain =
    hasExplicitRegimeFlags
      ? explicitUncertain ?? 0
      : inferredTrending === 0 && inferredRanging === 0
        ? 1
        : regimeConfidence != null && regimeConfidence <= 0
          ? 1
          : 0;

  return {
    signalStrength: telemetryFeatures.signalStrength,
    momentumBias: telemetryFeatures.momentumBias,
    meanReversionBias: telemetryFeatures.meanReversionBias,
    regimeIsTrending: inferredTrending,
    regimeIsRanging: inferredRanging,
    regimeIsVolatile: inferredVolatile,
    regimeIsUncertain: inferredUncertain,
    strategyIsMomentum: strategy === "momentum" ? 1 : 0,
    strategyIsMeanReversion: strategy === "mean_reversion" ? 1 : 0,
    strategyIsSentiment: strategy === "sentiment" ? 1 : 0,
    strategyIsOptions: strategy === "options" ? 1 : 0,
    qqeBias: readNumericFeature(parsed, "qqeBias"),
    qqePrimaryDelta: readNumericFeature(parsed, "qqePrimaryDelta"),
    qqeSecondaryDelta: readNumericFeature(parsed, "qqeSecondaryDelta"),
    qqeUpSignal: readNumericFeature(parsed, "qqeUpSignal"),
    qqeDownSignal: readNumericFeature(parsed, "qqeDownSignal"),
    sslBaselineBias: readNumericFeature(parsed, "sslBaselineBias"),
    sslContinuationBias: readNumericFeature(parsed, "sslContinuationBias"),
    sslExitBias: readNumericFeature(parsed, "sslExitBias"),
    sslRiskHigh: readNumericFeature(parsed, "sslRiskHigh"),
    sslRiskLow: readNumericFeature(parsed, "sslRiskLow"),
    sslEntryExtended: readNumericFeature(parsed, "sslEntryExtended"),
    sslEntryFar: readNumericFeature(parsed, "sslEntryFar"),
    tvConfluenceBias: readNumericFeature(parsed, "tvConfluenceBias"),
    tvConfluenceScore: readNumericFeature(parsed, "tvConfluenceScore"),
    macroAvailable: readNumericFeature(parsed, "macroAvailable"),
    macroRiskScore: readNumericFeature(parsed, "macroRiskScore"),
    macroRiskOff: readNumericFeature(parsed, "macroRiskOff"),
    yieldCurveSpread: readNumericFeature(parsed, "yieldCurveSpread"),
    ratesLevel: readNumericFeature(parsed, "ratesLevel"),
    inflationPressure: readNumericFeature(parsed, "inflationPressure"),
    unemploymentPressure: readNumericFeature(parsed, "unemploymentPressure"),
    cryptoAvailable: readNumericFeature(parsed, "cryptoAvailable"),
    cryptoRiskScore: readNumericFeature(parsed, "cryptoRiskScore"),
    cryptoRiskOff: readNumericFeature(parsed, "cryptoRiskOff"),
    btcDominance: readNumericFeature(parsed, "btcDominance"),
    cryptoMarketMomentum: readNumericFeature(parsed, "cryptoMarketMomentum"),
    cryptoLiquidity: readNumericFeature(parsed, "cryptoLiquidity"),
    nim_sentiment_score: readNumericFeature(parsed, "nim_sentiment_score") ?? 0,
    nim_macro_stance: readNumericFeature(parsed, "nim_macro_stance") ?? 0,
    nim_signal_quality: readNumericFeature(parsed, "nim_signal_quality") ?? 0.5,
  };
}

function readNumericFeature(parsed: Record<string, unknown>, key: string): number | null {
  const value = parsed[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function closeTo(value: number, target: number, tolerance = 0.01): boolean {
  return Math.abs(value - target) <= tolerance;
}

function mostCommonModel(trades: Trade[]): string | null {
  const counts = new Map<string, number>();
  for (const trade of trades) {
    if (!trade.mlModel) continue;
    counts.set(trade.mlModel, (counts.get(trade.mlModel) ?? 0) + 1);
  }

  let best: string | null = null;
  let bestCount = 0;
  counts.forEach((count, model) => {
    if (count > bestCount) {
      best = model;
      bestCount = count;
    }
  });
  return best;
}

function computeRecentTradeRate(closedTrades: Trade[], generatedAt: string): number | null {
  if (closedTrades.length === 0) return null;
  const nowMs = new Date(generatedAt).getTime();
  const cutoffMs = nowMs - RECENT_RATE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
  const recentTrades = closedTrades.filter((trade) => {
    const tradeTime = resolveTradeTime(trade);
    return tradeTime != null && tradeTime >= cutoffMs;
  });
  if (recentTrades.length === 0) return null;

  const oldestRecentTrade = Math.min(
    ...recentTrades
      .map(resolveTradeTime)
      .filter((value): value is number => value != null),
  );
  const activeDays = Math.max(
    1,
    Math.min(
      RECENT_RATE_LOOKBACK_DAYS,
      (nowMs - oldestRecentTrade) / (24 * 60 * 60 * 1000) + 1,
    ),
  );
  return round(recentTrades.length / activeDays, 2);
}

function resolveTradeTime(trade: Pick<TrainingTradeLike, "closedAt" | "timestamp">): number | null {
  const raw = trade.closedAt ?? trade.timestamp;
  const time = new Date(raw).getTime();
  return Number.isFinite(time) ? time : null;
}

function computeAuc(
  predictions: Array<{ probability: number; actual: 0 | 1 }>,
): number | null {
  const positives = predictions.filter((row) => row.actual === 1);
  const negatives = predictions.filter((row) => row.actual === 0);
  if (positives.length === 0 || negatives.length === 0) return null;
  let score = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive.probability > negative.probability) {
        score += 1;
      } else if (positive.probability === negative.probability) {
        score += 0.5;
      }
    }
  }
  return round(score / (positives.length * negatives.length), 4);
}

function computeBrierScore(
  predictions: Array<{ probability: number; actual: 0 | 1 }>,
): number | null {
  return averageOf(
    predictions.map((row) => Math.pow(row.probability - row.actual, 2)),
  );
}

function averageOf(values: Array<number | null | undefined>): number | null {
  const filtered = values.filter((value): value is number => Number.isFinite(value));
  if (filtered.length === 0) return null;
  const total = filtered.reduce((sum, value) => sum + value, 0);
  return round(total / filtered.length, 4);
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
  return Math.sqrt(variance);
}

function pearsonCorrelation(left: number[], right: number[]): number | null {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
  const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
  let numerator = 0;
  let leftDenominator = 0;
  let rightDenominator = 0;
  for (let i = 0; i < left.length; i++) {
    const leftDiff = left[i]! - leftMean;
    const rightDiff = right[i]! - rightMean;
    numerator += leftDiff * rightDiff;
    leftDenominator += leftDiff * leftDiff;
    rightDenominator += rightDiff * rightDiff;
  }
  const denominator = Math.sqrt(leftDenominator * rightDenominator);
  if (denominator === 0) return null;
  return numerator / denominator;
}

function dot(left: number[], right: number[]): number {
  let total = 0;
  for (let index = 0; index < left.length; index++) {
    total += (left[index] ?? 0) * (right[index] ?? 0);
  }
  return total;
}

function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return Number.isFinite(value);
}

function isWinningTrade(trade: Pick<TrainingTradeLike, "pnl">): boolean {
  return (trade.pnl ?? 0) > 0;
}

function mapBacktestExampleToTrainingTrade(example: BacktestTrainingExampleRow): TrainingTradeLike {
  return {
    id: -example.id,
    strategy: example.strategy,
    status: "closed",
    pnl: example.pnl,
    mlFeaturesJson: example.mlFeaturesJson,
    timestamp: example.entryTime,
    closedAt: example.exitTime,
    mlProbability: example.mlProbability,
    mlModel: "backtest-sim",
    explorationTrade: false,
    source: "backtest",
  };
}

function mapBacktestFoldInputToTrainingTrade(example: BacktestFoldTrainingTrade): TrainingTradeLike {
  return {
    id: -Math.abs(example.id),
    strategy: example.strategy,
    status: "closed",
    pnl: example.pnl,
    mlFeaturesJson: example.mlFeaturesJson,
    timestamp: example.entryTime,
    closedAt: example.exitTime,
    mlProbability: example.mlProbability ?? null,
    mlModel: "walk-forward-fold",
    explorationTrade: false,
    source: "backtest",
  };
}

function round(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clampInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function clampNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(raw ?? "");
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logBackfillReport(
  report: BackfillReport,
  opts: { dryRun: boolean; limit?: number; strategyFilter?: string },
): void {
  console.log("=== BACKFILL DRY RUN ===");
  console.log(`Eligible trades (no ML features): ${report.totalEligible}`);
  console.log(`Limit applied: ${opts.limit != null ? opts.limit : "none"}`);
  if (opts.strategyFilter) {
    console.log(`Strategy filter: ${opts.strategyFilter}`);
  }
  console.log("");
  console.log(`Reconstructable: ${report.summary.reconstructable}`);
  console.log(`Not reconstructable: ${report.summary.notReconstructable}`);
  console.log("");
  console.log("Quality breakdown:");
  console.log(`  high:   ${report.summary.qualityBreakdown.high}`);
  console.log(`  medium: ${report.summary.qualityBreakdown.medium}`);
  console.log(`  low:    ${report.summary.qualityBreakdown.low}`);
  console.log("");
  console.log("Failure reasons:");
  const failureEntries = Object.entries(report.summary.failureReasons);
  if (failureEntries.length === 0) {
    console.log("  none");
  } else {
    for (const [reason, count] of failureEntries) {
      console.log(`  ${reason}: ${count}`);
    }
  }
  console.log("");
  if (opts.dryRun) {
    console.log("Nothing written to DB. Run with dryRun: false to persist.");
  } else {
    console.log("Backfill persisted to DB.");
  }
  console.log("========================");
}

function logCalibrationReport(
  report: MlTrainingReport,
  trainAuc: number | null,
  trainBrier: number | null,
): void {
  console.log("=== CALIBRATION REPORT ===");
  console.log(
    `Model: ${report.baselineModel} -> ${report.candidateModel ?? "not-trained"}`,
  );
  console.log(
    `Samples: ${report.sampleSize} (${report.trainSampleCount} train / ${report.holdoutSampleCount} holdout)`,
  );
  console.log("");
  console.log("Bucket analysis (holdout set):");
  const heuristicBuckets = new Map(report.heuristic.buckets.map((bucket) => [bucket.label, bucket]));
  const candidateBuckets = new Map(
    (report.candidate?.buckets ?? []).map((bucket) => [bucket.label, bucket]),
  );
  for (const label of CALIBRATION_REPORT_BUCKETS.map((bucket) => bucket.label)) {
    const heuristic = heuristicBuckets.get(label);
    const candidate = candidateBuckets.get(label);
    console.log(
      `  ${label}: heuristic n=${heuristic?.tradeCount ?? 0} win=${formatPct(heuristic?.winRate)} pred=${formatPct(heuristic?.predictedRate)} | ` +
      `candidate n=${candidate?.tradeCount ?? 0} win=${formatPct(candidate?.winRate)} pred=${formatPct(candidate?.predictedRate)}`,
    );
  }
  console.log("");
  console.log(
    `Metrics: heuristic AUC=${formatMetric(report.heuristic.auc)} Brier=${formatMetric(report.heuristic.brier)} | ` +
    `candidate AUC=${formatMetric(report.candidate?.auc)} Brier=${formatMetric(report.candidate?.brier)}`,
  );
  console.log(
    `Train set: candidate AUC=${formatMetric(trainAuc)} Brier=${formatMetric(trainBrier)}`,
  );
  console.log("Feature coefficients:");
  for (const feature of report.featureCoefficients) {
    const detail =
      feature.status === "dropped"
        ? `${feature.feature}: dropped (${feature.note ?? "low variance"})`
        : `${feature.feature}: ${feature.coefficient != null ? feature.coefficient.toFixed(4) : "n/a"}`;
    console.log(`  ${detail}`);
  }
  console.log("==========================");
}

function formatPct(value: number | null | undefined): string {
  return value == null ? "n/a" : `${round(value * 100, 2).toFixed(2)}%`;
}

function formatMetric(value: number | null | undefined): string {
  return value == null ? "n/a" : value.toFixed(4);
}
