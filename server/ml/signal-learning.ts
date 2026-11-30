import type { Signal, SignalMlModelRow } from "@shared/schema";
import * as alpaca from "../alpaca-client";
import { torontoDateKeyFromIso } from "@shared/toronto-time";
import { storage } from "../storage";
import { resolveEffectiveUserTuningSettings } from "../tuning-config";
import type { MlFeatureVector } from "./feature-engineering";
import { getEffectiveSignalDirection } from "./signal-direction";

export type SignalOutcomeVerdict = "correct" | "incorrect" | "mixed" | "neutral";
export type SignalReplayVerdictFilter = SignalOutcomeVerdict | "all";

export interface SignalOutcomeLabel {
  horizon: "5m" | "15m" | "30m" | "60m" | "eod";
  minutes: number | null;
  targetTime: string;
  endPrice: number;
  forwardReturnPct: number;
  directionalReturnPct: number;
  maxFavorableExcursionPct: number;
  maxAdverseExcursionPct: number;
  verdict: SignalOutcomeVerdict;
}

export interface SignalShadowSnapshot {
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
}

export interface SignalReplaySummary {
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
    verdict: SignalOutcomeVerdict | null;
    forwardReturnPct: number | null;
    directionalReturnPct: number | null;
    maxFavorableExcursionPct: number | null;
    maxAdverseExcursionPct: number | null;
  };
  shadowSnapshot: SignalShadowSnapshot | null;
}

export interface SignalReplayDetail extends SignalReplaySummary {
  reason: string;
  outcomes: SignalOutcomeLabel[];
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

export interface SignalReplayPage {
  signals: SignalReplaySummary[];
  total: number;
  page: number;
  limit: number;
}

export interface SignalLearningSummary {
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

export interface SignalOpportunityTrainingReport {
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

interface SignalLabelConfig {
  labelHorizonMinutes: number;
  neutralBandPct: number;
  fallbackNeutralBandPct: number;
  strategyConfigs: Record<SignalStrategyKey, SignalStrategyLabelConfig>;
}

type SignalStrategyKey = "momentum" | "mean_reversion" | "sentiment" | "options";

interface SignalStrategyLabelConfig {
  primaryHorizon: SignalOutcomeLabel["horizon"];
  labelHorizonMinutes: number;
  fallbackHorizon: "5m" | null;
}

export interface SignalOpportunityShadowPrediction {
  model: string;
  probability: number;
  confidence: number;
  threshold: number;
  decision: "promising" | "weak";
  score: number;
  summary: string;
}

const OUTCOME_HORIZONS: Array<{ label: SignalOutcomeLabel["horizon"]; minutes: number | null }> = [
  { label: "5m", minutes: 5 },
  { label: "15m", minutes: 15 },
  { label: "30m", minutes: 30 },
  { label: "60m", minutes: 60 },
  { label: "eod", minutes: null },
];
const LABEL_BATCH_LIMIT = clampInt(process.env.SIGNAL_OUTCOME_BATCH_LIMIT, 150, 10, 5000);
const CLEAR_SIGNAL_MIN_SAMPLES = clampInt(process.env.SIGNAL_MODEL_MIN_SAMPLES, 120, 25, 5000);
const SIGNAL_MODEL_VERSION = "signal-opportunity-v1" as const;
const SIGNAL_MODEL_TRAIN_TEST_SPLIT = 0.8;
const SIGNAL_MODEL_EPOCHS = clampInt(process.env.SIGNAL_MODEL_EPOCHS, 800, 100, 5000);
const SIGNAL_MODEL_LEARNING_RATE = clampNumber(process.env.SIGNAL_MODEL_LEARNING_RATE, 0.08, 0.001, 1);
const SIGNAL_MODEL_L2_PENALTY = clampNumber(process.env.SIGNAL_MODEL_L2_PENALTY, 0.03, 0, 1);
const SIGNAL_OPPORTUNITY_SHADOW_THRESHOLD = 0.55;
const SIGNAL_MODEL_CACHE_TTL_MS = clampInt(process.env.SIGNAL_MODEL_CACHE_TTL_MS, 60_000, 5_000, 15 * 60_000);
const REPLAY_LOOKBACK_MINUTES = 30;
const REPLAY_LOOKAHEAD_MINUTES = 120;

type OpportunityFeatureKey =
  | "signalStrength"
  | "trendBias"
  | "momentumBias"
  | "meanReversionBias"
  | "volatilityPct"
  | "volumeBias"
  | "regimeConfidence"
  | "regimeBias"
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
  | "cryptoLiquidity";

type OpportunityFeatureRecord = Record<OpportunityFeatureKey, number | null>;

interface PreparedSignalSample {
  signal: Signal;
  features: OpportunityFeatureRecord;
  label: 0 | 1;
}

interface PreparedSignalDataset {
  samples: PreparedSignalSample[];
  trainSamples: PreparedSignalSample[];
  holdoutSamples: PreparedSignalSample[];
  droppedFeatures: OpportunityFeatureKey[];
  usedFeatures: OpportunityFeatureKey[];
}

interface LogisticNormalizationStats {
  mean: number;
  stdDev: number;
}

interface TrainedSignalModelArtifact {
  version: typeof SIGNAL_MODEL_VERSION;
  modelType: "signal_logistic_regression";
  featureNames: OpportunityFeatureKey[];
  droppedFeatures: OpportunityFeatureKey[];
  coefficients: number[];
  intercept: number;
  normalization: Record<string, LogisticNormalizationStats>;
  metadata: {
    learningRate: number;
    epochs: number;
    l2Penalty: number;
    trainSampleCount: number;
    holdoutSampleCount: number;
    primaryHorizon: string;
    strategyHorizons: Record<SignalStrategyKey, number>;
    neutralBandPct: number;
  };
}

interface LoadedSignalModelArtifact {
  row: SignalMlModelRow;
  featureNames: OpportunityFeatureKey[];
  coefficients: number[];
  intercept: number;
  normalization: Record<string, LogisticNormalizationStats>;
}

const signalModelCache = new Map<number, { fetchedAt: number; model: LoadedSignalModelArtifact | null }>();

const FEATURE_KEYS: OpportunityFeatureKey[] = [
  "signalStrength",
  "trendBias",
  "momentumBias",
  "meanReversionBias",
  "volatilityPct",
  "volumeBias",
  "regimeConfidence",
  "regimeBias",
  "regimeIsTrending",
  "regimeIsRanging",
  "regimeIsVolatile",
  "regimeIsUncertain",
  "strategyIsMomentum",
  "strategyIsMeanReversion",
  "strategyIsSentiment",
  "strategyIsOptions",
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
  "macroAvailable",
  "macroRiskScore",
  "macroRiskOff",
  "yieldCurveSpread",
  "ratesLevel",
  "inflationPressure",
  "unemploymentPressure",
  "cryptoAvailable",
  "cryptoRiskScore",
  "cryptoRiskOff",
  "btcDominance",
  "cryptoMarketMomentum",
  "cryptoLiquidity",
];

function normalizeSignalLabelHorizon(minutes: number): SignalOutcomeLabel["horizon"] {
  if (minutes <= 5) return "5m";
  if (minutes <= 15) return "15m";
  if (minutes <= 30) return "30m";
  return "60m";
}

function buildStrategySignalLabelConfig(labelHorizonMinutes: number): SignalStrategyLabelConfig {
  const primaryHorizon = normalizeSignalLabelHorizon(labelHorizonMinutes);
  return {
    primaryHorizon,
    labelHorizonMinutes,
    fallbackHorizon: primaryHorizon === "5m" ? null : "5m",
  };
}

function resolveSignalStrategyKey(strategy: string | null | undefined): SignalStrategyKey {
  if (strategy === "mean_reversion") return "mean_reversion";
  if (strategy === "sentiment") return "sentiment";
  if (strategy === "options") return "options";
  return "momentum";
}

function resolveSignalStrategyLabelConfig(
  signal: Pick<Signal, "strategy">,
  config: SignalLabelConfig,
): SignalStrategyLabelConfig {
  return config.strategyConfigs[resolveSignalStrategyKey(signal.strategy)];
}

function summarizeStrategyLabelHorizons(config: SignalLabelConfig): string {
  const momentum = config.strategyConfigs.momentum.labelHorizonMinutes;
  const meanReversion = config.strategyConfigs.mean_reversion.labelHorizonMinutes;
  const sentiment = config.strategyConfigs.sentiment.labelHorizonMinutes;
  const options = config.strategyConfigs.options.labelHorizonMinutes;
  return `strategy-aware (momentum ${momentum}m / mean reversion ${meanReversion}m / sentiment ${sentiment}m / options ${options}m)`;
}

async function getSignalLabelConfig(userId: number): Promise<SignalLabelConfig> {
  const settings = resolveEffectiveUserTuningSettings(
    (await storage.getUserTuningConfig(userId))?.settingsJson,
  );
  return {
    labelHorizonMinutes: settings.signalLabelHorizonMinutes,
    neutralBandPct: clampNumber(String(settings.signalNeutralBand), settings.signalNeutralBand, 0.0001, 0.05),
    fallbackNeutralBandPct: clampNumber(
      String(settings.signalNeutralBand / 2),
      settings.signalNeutralBand / 2,
      0.00005,
      0.05,
    ),
    strategyConfigs: {
      momentum: buildStrategySignalLabelConfig(settings.signalLabelHorizonMomentumMinutes),
      mean_reversion: buildStrategySignalLabelConfig(settings.signalLabelHorizonMeanReversionMinutes),
      sentiment: buildStrategySignalLabelConfig(settings.signalLabelHorizonSentimentMinutes),
      options: buildStrategySignalLabelConfig(settings.signalLabelHorizonOptionsMinutes),
    },
  };
}

function resolveSignalLabelMinAgeMinutes(config: SignalLabelConfig): number {
  const maxStrategyMinutes = Math.max(
    config.strategyConfigs.momentum.labelHorizonMinutes,
    config.strategyConfigs.mean_reversion.labelHorizonMinutes,
    config.strategyConfigs.sentiment.labelHorizonMinutes,
    config.strategyConfigs.options.labelHorizonMinutes,
  );
  return Math.max(60, config.labelHorizonMinutes, maxStrategyMinutes);
}

export async function labelPendingSignalOutcomes(
  userId: number,
  opts?: {
    limit?: number;
    actionableOnly?: boolean;
    statuses?: string[];
    strategies?: string[];
  },
): Promise<{ scanned: number; resolved: number }> {
  const config = await getSignalLabelConfig(userId);
  const cutoffIso = new Date(Date.now() - resolveSignalLabelMinAgeMinutes(config) * 60_000).toISOString();
  const signals = await storage.getSignalsPendingOutcomeResolution(
    cutoffIso,
    opts?.limit ?? LABEL_BATCH_LIMIT,
    userId,
    {
      actionableOnly: opts?.actionableOnly,
      statuses: opts?.statuses,
      strategies: opts?.strategies,
    },
  );
  if (signals.length === 0) return { scanned: 0, resolved: 0 };

  const barCache = new Map<string, alpaca.StockBar[]>();
  let resolved = 0;
  for (const signal of signals) {
    const labels = await buildOutcomeLabelsForSignal(signal, userId, barCache, config);
    if (!labels.length) continue;
    const normalizedContext = resolveSignalContext(signal);
    const normalizedFeatures = parseFeatureSnapshot(signal);
    const normalizedReferencePrice = await resolveSignalReferencePrice(signal, userId, barCache);
    const primary = selectPrimaryOutcomeLabel(signal, labels, config);
    await storage.updateSignal(
      signal.id,
      {
        baseSymbol: signal.baseSymbol ?? normalizedContext.baseSymbol,
        assetType: signal.assetType ?? normalizedContext.assetType,
        referencePrice: signal.referencePrice ?? normalizedReferencePrice,
        featureSnapshotJson: signal.featureSnapshotJson ?? JSON.stringify(normalizedFeatures),
        outcomeSummaryJson: JSON.stringify(labels),
        outcomePrimaryLabel: primary?.verdict ?? null,
        outcomePrimaryReturnPct: primary?.forwardReturnPct ?? null,
        mfePct: primary?.maxFavorableExcursionPct ?? null,
        maePct: primary?.maxAdverseExcursionPct ?? null,
        outcomeResolvedAt: new Date().toISOString(),
      },
      userId,
    );
    resolved += 1;
  }

  return { scanned: signals.length, resolved };
}

export async function buildSignalLearningSummary(userId: number): Promise<SignalLearningSummary> {
  const config = await getSignalLabelConfig(userId);
  const [stats, latestModel] = await Promise.all([
    storage.getSignalLearningStats(userId),
    storage.getLatestSignalMlModel(userId),
  ]);
  const clearSignals = stats.correctSignals + stats.incorrectSignals;

  return {
    primaryHorizon: summarizeStrategyLabelHorizons(config),
    totalSignals: stats.totalSignals,
    resolvedSignals: stats.resolvedSignals,
    clearSignals,
    correctSignals: stats.correctSignals,
    incorrectSignals: stats.incorrectSignals,
    mixedSignals: stats.mixedSignals,
    neutralSignals: stats.neutralSignals,
    correctRate: clearSignals > 0 ? round(stats.correctSignals / clearSignals, 4) : null,
    latestModel: latestModel
      ? {
          version: latestModel.version,
          trainedAt: latestModel.trainedAt,
          holdoutAuc: latestModel.holdoutAuc ?? null,
          holdoutBrier: latestModel.holdoutBrier ?? null,
          sampleSize: latestModel.trainSampleCount + latestModel.holdoutSampleCount,
          clearSignals: parseSignalModelMetadata(latestModel)?.clearSignals ?? 0,
        }
      : null,
  };
}

export async function buildSignalReplayPage(params: {
  userId: number;
  page: number;
  limit: number;
  symbol?: string | null;
  strategy?: string | null;
  verdict?: SignalReplayVerdictFilter | null;
  day?: string | null;
}): Promise<SignalReplayPage> {
  const config = await getSignalLabelConfig(params.userId);
  const signals = await storage.getResolvedSignals(50_000, params.userId);
  const filtered = signals.filter((signal) => {
    if (params.symbol && !signal.symbol.toUpperCase().includes(params.symbol.toUpperCase())) return false;
    if (params.strategy && signal.strategy !== params.strategy) return false;
    if (params.day && torontoDateKeyFromIso(signal.timestamp) !== params.day) return false;
    if (params.verdict && params.verdict !== "all" && signal.outcomePrimaryLabel !== params.verdict) return false;
    return true;
  });
  const total = filtered.length;
  const start = (params.page - 1) * params.limit;
  const pageRows = filtered
    .slice(start, start + params.limit)
    .map((signal) => buildReplaySummaryRow(signal, config));
  return {
    signals: pageRows,
    total,
    page: params.page,
    limit: params.limit,
  };
}

export async function buildSignalReplayDetail(userId: number, signalId: number): Promise<SignalReplayDetail | null> {
  const config = await getSignalLabelConfig(userId);
  const signal = await storage.getSignalById(signalId, userId);
  if (!signal) return null;
  const summary = buildReplaySummaryRow(signal, config);
  const bars = await fetchReplayBars(signal, userId);
  const referencePrice = signal.referencePrice ?? summary.referencePrice ?? null;
  const chart = referencePrice && referencePrice > 0
    ? bars.map((bar) => ({
        timestamp: bar.t,
        price: round(bar.c, 4),
        relativeReturnPct: round((bar.c - referencePrice) / referencePrice, 4),
      }))
    : bars.map((bar) => ({
        timestamp: bar.t,
        price: round(bar.c, 4),
        relativeReturnPct: 0,
      }));

  return {
    ...summary,
    reason: signal.reason,
    outcomes: parseOutcomeSummary(signal),
    featureSnapshot: parseJsonRecord(signal.featureSnapshotJson) ?? parseFeatureSnapshot(signal),
    chart,
    chartWindow: {
      start: chart[0]?.timestamp ?? signal.timestamp,
      end: chart[chart.length - 1]?.timestamp ?? signal.timestamp,
    },
  };
}

export async function trainSignalOpportunityModel(
  userId: number,
  opts?: { persist?: boolean },
): Promise<SignalOpportunityTrainingReport> {
  const config = await getSignalLabelConfig(userId);
  await labelPendingSignalOutcomes(userId, { limit: LABEL_BATCH_LIMIT });
  const signals = await storage.getResolvedSignals(50_000, userId);
  const allResolved = signals
    .map((signal) => ({
      signal,
      features: parseFeatureSnapshot(signal),
      verdict: signal.outcomePrimaryLabel as SignalOutcomeVerdict | null,
    }))
    .filter((row) => row.features != null && row.verdict != null);

  const clear = allResolved.filter(
    (row) => row.verdict === "correct" || row.verdict === "incorrect",
  ) as Array<{ signal: Signal; features: OpportunityFeatureRecord; verdict: "correct" | "incorrect" }>;
  const mixedCount = allResolved.filter((row) => row.verdict === "mixed").length;
  const neutralCount = allResolved.filter((row) => row.verdict === "neutral").length;

  if (clear.length < CLEAR_SIGNAL_MIN_SAMPLES) {
    return {
      status: "not_ready",
      model: null,
      primaryHorizon: summarizeStrategyLabelHorizons(config),
      sampleSize: allResolved.length,
      clearSignals: clear.length,
      mixedSignals: mixedCount,
      neutralSignals: neutralCount,
      trainSampleCount: 0,
      holdoutSampleCount: 0,
      baselineHitRate: clear.length > 0 ? round(clear.filter((row) => row.verdict === "correct").length / clear.length, 4) : null,
      candidateAuc: null,
      candidateBrier: null,
      candidateAccuracy: null,
      featureCoefficients: [],
      droppedFeatures: [],
      trainedAt: null,
      note: `Need at least ${CLEAR_SIGNAL_MIN_SAMPLES} clear labeled signals before training.`,
    };
  }

  const dataset = prepareSignalDataset(
    clear.map((row) => ({
      signal: row.signal,
      features: row.features,
      label: row.verdict === "correct" ? 1 : 0,
    })),
  );
  if (!dataset) {
    return {
      status: "not_ready",
      model: null,
      primaryHorizon: summarizeStrategyLabelHorizons(config),
      sampleSize: allResolved.length,
      clearSignals: clear.length,
      mixedSignals: mixedCount,
      neutralSignals: neutralCount,
      trainSampleCount: 0,
      holdoutSampleCount: 0,
      baselineHitRate: clear.length > 0 ? round(clear.filter((row) => row.verdict === "correct").length / clear.length, 4) : null,
      candidateAuc: null,
      candidateBrier: null,
      candidateAccuracy: null,
      featureCoefficients: [],
      droppedFeatures: [],
      trainedAt: null,
      note: "No usable features remained after low-variance filtering.",
    };
  }

  const artifact = fitSignalLogisticRegression(dataset, config);
  const trainPredictions = scoreSignalSamples(dataset.trainSamples, artifact);
  const holdoutPredictions = scoreSignalSamples(dataset.holdoutSamples, artifact);
  const holdoutAuc = computeAuc(holdoutPredictions);
  const holdoutBrier = computeBrierScore(holdoutPredictions);
  const holdoutAccuracy =
    holdoutPredictions.length > 0
      ? round(
          holdoutPredictions.filter((row) => (row.probability >= 0.5 ? 1 : 0) === row.actual).length / holdoutPredictions.length,
          4,
        )
      : null;
  const trainedAt = new Date().toISOString();

  const report: SignalOpportunityTrainingReport = {
    status: "trained",
    model: artifact.version,
    primaryHorizon: summarizeStrategyLabelHorizons(config),
    sampleSize: allResolved.length,
    clearSignals: clear.length,
    mixedSignals: mixedCount,
    neutralSignals: neutralCount,
    trainSampleCount: dataset.trainSamples.length,
    holdoutSampleCount: dataset.holdoutSamples.length,
    baselineHitRate: round(clear.filter((row) => row.verdict === "correct").length / clear.length, 4),
    candidateAuc: holdoutAuc,
    candidateBrier: holdoutBrier,
    candidateAccuracy: holdoutAccuracy,
    featureCoefficients: buildCoefficientSummary(artifact),
    droppedFeatures: artifact.droppedFeatures,
    trainedAt,
    note:
      `Signal opportunity training uses strategy-aware directional outcomes (${summarizeStrategyLabelHorizons(config)}) with a neutral band of ${(config.neutralBandPct * 100).toFixed(2)}%. Mixed and neutral signals remain visible in replay analytics but are excluded from model fitting.`,
  };

  if (opts?.persist !== false) {
    await storage.saveSignalMlModel(
      {
        version: artifact.version,
        modelType: artifact.modelType,
        featureNamesJson: JSON.stringify(artifact.featureNames),
        droppedFeatureNamesJson: JSON.stringify(artifact.droppedFeatures),
        coefficientsJson: JSON.stringify(artifact.coefficients),
        intercept: round(artifact.intercept, 6),
        normalizationJson: JSON.stringify(artifact.normalization),
        trainSampleCount: dataset.trainSamples.length,
        holdoutSampleCount: dataset.holdoutSamples.length,
        trainAuc: computeAuc(trainPredictions),
        holdoutAuc,
        trainBrier: computeBrierScore(trainPredictions),
        holdoutBrier,
        metadataJson: JSON.stringify({
          primaryHorizon: summarizeStrategyLabelHorizons(config),
          strategyHorizons: {
            momentum: config.strategyConfigs.momentum.labelHorizonMinutes,
            mean_reversion: config.strategyConfigs.mean_reversion.labelHorizonMinutes,
            sentiment: config.strategyConfigs.sentiment.labelHorizonMinutes,
            options: config.strategyConfigs.options.labelHorizonMinutes,
          },
          neutralBandPct: config.neutralBandPct,
          clearSignals: clear.length,
        }),
        reportJson: JSON.stringify(report),
        trainedAt,
      },
      userId,
    );
  }

  return report;
}

export async function getLatestSignalOpportunityModelForRuntime(
  userId: number,
): Promise<LoadedSignalModelArtifact | null> {
  const cached = signalModelCache.get(userId);
  if (cached && Date.now() - cached.fetchedAt < SIGNAL_MODEL_CACHE_TTL_MS) {
    return cached.model;
  }
  const latest = await storage.getLatestSignalMlModel(userId);
  const parsed = latest ? parseStoredSignalModel(latest) : null;
  signalModelCache.set(userId, { fetchedAt: Date.now(), model: parsed });
  return parsed;
}

export function scoreSignalOpportunityFromModel(
  features: MlFeatureVector | null | undefined,
  model: LoadedSignalModelArtifact | null,
): SignalOpportunityShadowPrediction | null {
  if (!features || !model) return null;

  let score = Number(model.intercept ?? 0);
  for (let index = 0; index < model.featureNames.length; index++) {
    const featureName = model.featureNames[index]!;
    const coefficient = Number(model.coefficients[index] ?? 0);
    const rawValue = Number(features[featureName] ?? 0);
    const stats = model.normalization[featureName] ?? { mean: 0, stdDev: 1 };
    const normalized = stats.stdDev > 0 ? (rawValue - stats.mean) / stats.stdDev : rawValue - stats.mean;
    score += normalized * coefficient;
  }

  const probability = clamp(sigmoid(score), 0, 1);
  const confidence = clamp(0.5 + Math.abs(probability - 0.5) * 1.5, 0, 1);
  const decision = probability >= SIGNAL_OPPORTUNITY_SHADOW_THRESHOLD ? "promising" : "weak";
  return {
    model: model.row.version,
    probability: round(probability, 4),
    confidence: round(confidence, 4),
    threshold: SIGNAL_OPPORTUNITY_SHADOW_THRESHOLD,
    decision,
    score: round(score, 4),
    summary:
      decision === "promising"
        ? `Opportunity model likes setup (${round(probability * 100, 1)}%)`
        : `Opportunity model is unconvinced (${round(probability * 100, 1)}%)`,
  };
}

async function buildOutcomeLabelsForSignal(
  signal: Signal,
  userId: number,
  barCache: Map<string, alpaca.StockBar[]>,
  config: SignalLabelConfig,
): Promise<SignalOutcomeLabel[]> {
  const { baseSymbol, assetType } = resolveSignalContext(signal);
  const referencePrice = await resolveSignalReferencePrice(signal, userId, barCache);
  if (!baseSymbol || referencePrice == null || referencePrice <= 0) return [];

  const bars = await getBarsForSignal(baseSymbol, assetType, signal.timestamp, userId, barCache);
  if (!bars.length) return [];

  return OUTCOME_HORIZONS
    .map((horizon) => buildSingleOutcomeLabel(signal, referencePrice, bars, horizon, config.neutralBandPct))
    .filter((label): label is SignalOutcomeLabel => label != null);
}

function buildSingleOutcomeLabel(
  signal: Signal,
  referencePrice: number,
  bars: alpaca.StockBar[],
  horizon: { label: SignalOutcomeLabel["horizon"]; minutes: number | null },
  neutralBandPct: number,
): SignalOutcomeLabel | null {
  const startMs = new Date(signal.timestamp).getTime();
  if (!Number.isFinite(startMs) || !bars.length) return null;

  const targetTime =
    horizon.minutes == null
      ? findEndOfDayTarget(signal, bars)
      : new Date(startMs + horizon.minutes * 60_000).toISOString();
  const endBar = resolveEndBar(signal, bars, targetTime);
  if (!endBar) return null;

  const endMs = new Date(endBar.t).getTime();
  const barsWindow = bars.filter((bar) => {
    const barMs = new Date(bar.t).getTime();
    return Number.isFinite(barMs) && barMs >= startMs && barMs <= endMs;
  });
  if (!barsWindow.length) return null;

  const effectiveDirection = getEffectiveSignalDirection(signal);
  const directionSign =
    effectiveDirection === "bullish" ? 1 : effectiveDirection === "bearish" ? -1 : 0;
  const rawReturn = safeRatio(endBar.c - referencePrice, referencePrice);
  const directionalReturn = directionSign * rawReturn;
  const directionalPath = barsWindow.map((bar) => directionSign * safeRatio(bar.c - referencePrice, referencePrice));
  const maxFavorable = directionalPath.length > 0 ? Math.max(...directionalPath) : 0;
  const maxAdverse = directionalPath.length > 0 ? Math.min(...directionalPath) : 0;

  return {
    horizon: horizon.label,
    minutes: horizon.minutes,
    targetTime: endBar.t,
    endPrice: round(endBar.c, 4),
    forwardReturnPct: round(rawReturn, 4),
    directionalReturnPct: round(directionalReturn, 4),
    maxFavorableExcursionPct: round(maxFavorable, 4),
    maxAdverseExcursionPct: round(maxAdverse, 4),
    verdict: classifyOutcomeVerdict(effectiveDirection, directionalReturn, maxFavorable, maxAdverse, neutralBandPct),
  };
}

function classifyOutcomeVerdict(
  direction: Signal["direction"],
  directionalReturn: number,
  maxFavorable: number,
  maxAdverse: number,
  neutralBandPct: number,
): SignalOutcomeVerdict {
  if (direction === "neutral") return "neutral";
  if (directionalReturn >= neutralBandPct) return "correct";
  if (directionalReturn <= -neutralBandPct) return "incorrect";
  if (maxFavorable >= neutralBandPct || maxAdverse <= -neutralBandPct) return "mixed";
  return "neutral";
}

function selectPrimaryOutcomeLabel(
  signal: Signal,
  labels: SignalOutcomeLabel[],
  config: SignalLabelConfig,
): SignalOutcomeLabel | null {
  const strategyConfig = resolveSignalStrategyLabelConfig(signal, config);
  const primary = labels.find((label) => label.horizon === strategyConfig.primaryHorizon) ?? null;
  if (!primary || primary.verdict !== "neutral" || !strategyConfig.fallbackHorizon) {
    return primary;
  }
  const fallback = labels.find((label) => label.horizon === strategyConfig.fallbackHorizon) ?? null;
  if (!fallback) return primary;
  const fallbackVerdict = classifyOutcomeVerdict(
    getEffectiveSignalDirection(signal),
    fallback.directionalReturnPct,
    fallback.maxFavorableExcursionPct,
    fallback.maxAdverseExcursionPct,
    config.fallbackNeutralBandPct,
  );
  if (fallbackVerdict === "neutral") {
    return primary;
  }
  return {
    ...primary,
    verdict: fallbackVerdict,
  };
}

function findEndOfDayTarget(signal: Signal, bars: alpaca.StockBar[]): string {
  const signalDay = torontoDateKeyFromIso(signal.timestamp);
  const sameDayBars = bars.filter((bar) => torontoDateKeyFromIso(bar.t) === signalDay);
  return (sameDayBars[sameDayBars.length - 1] ?? bars[bars.length - 1])?.t ?? signal.timestamp;
}

function resolveEndBar(signal: Signal, bars: alpaca.StockBar[], targetIso: string): alpaca.StockBar | null {
  const targetMs = new Date(targetIso).getTime();
  const sameDayBars = bars.filter((bar) => torontoDateKeyFromIso(bar.t) === torontoDateKeyFromIso(signal.timestamp));
  const exactOrAfter = sameDayBars.find((bar) => new Date(bar.t).getTime() >= targetMs);
  if (exactOrAfter) return exactOrAfter;
  const lastBeforeTarget = [...sameDayBars]
    .reverse()
    .find((bar) => new Date(bar.t).getTime() <= targetMs);
  return lastBeforeTarget ?? sameDayBars[sameDayBars.length - 1] ?? null;
}

async function getBarsForSignal(
  baseSymbol: string,
  assetType: "stock" | "crypto",
  signalTimeIso: string,
  userId: number,
  cache: Map<string, alpaca.StockBar[]>,
): Promise<alpaca.StockBar[]> {
  const signalDate = new Date(signalTimeIso);
  const start = new Date(signalDate.getTime() - REPLAY_LOOKBACK_MINUTES * 60_000).toISOString();
  const end = new Date(signalDate.getTime() + Math.max(REPLAY_LOOKAHEAD_MINUTES, 60) * 60_000).toISOString();
  const cacheKey = `${assetType}:${baseSymbol}:${start}:${end}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const barsMap =
    assetType === "crypto"
      ? await alpaca.getCryptoBarsRange([baseSymbol], "5Min", start, end, userId)
      : await alpaca.getStockBarsRange([baseSymbol], "5Min", start, end, userId);
  const bars = barsMap.get(baseSymbol) ?? [];
  cache.set(cacheKey, bars);
  return bars;
}

async function fetchReplayBars(signal: Signal, userId: number): Promise<alpaca.StockBar[]> {
  const { baseSymbol, assetType } = resolveSignalContext(signal);
  const signalTime = new Date(signal.timestamp);
  const start = new Date(signalTime.getTime() - REPLAY_LOOKBACK_MINUTES * 60_000).toISOString();
  const end = new Date(signalTime.getTime() + REPLAY_LOOKAHEAD_MINUTES * 60_000).toISOString();
  const barsMap =
    assetType === "crypto"
      ? await alpaca.getCryptoBarsRange([baseSymbol], "5Min", start, end, userId)
      : await alpaca.getStockBarsRange([baseSymbol], "5Min", start, end, userId);
  return barsMap.get(baseSymbol) ?? [];
}

function buildReplaySummaryRow(
  signal: Signal,
  config: SignalLabelConfig,
): SignalReplaySummary {
  const context = resolveSignalContext(signal);
  const strategyConfig = resolveSignalStrategyLabelConfig(signal, config);
  const primary =
    parseOutcomeSummary(signal).find((label) => label.horizon === strategyConfig.primaryHorizon) ?? null;
  return {
    id: signal.id,
    symbol: signal.symbol,
    baseSymbol: signal.baseSymbol ?? context.baseSymbol,
    assetType: signal.assetType ?? context.assetType,
    strategy: signal.strategy,
    direction: getEffectiveSignalDirection(signal) as SignalReplaySummary["direction"],
    status: signal.status,
    strength: signal.rawStrength ?? signal.strength,
    timestamp: signal.timestamp,
    referencePrice: signal.referencePrice ?? null,
    mlProbability: signal.mlProbability ?? null,
    mlConfidence: signal.mlConfidence ?? null,
    mlModel: signal.mlModel ?? null,
    primaryOutcome: {
      verdict: (signal.outcomePrimaryLabel as SignalOutcomeVerdict | null) ?? primary?.verdict ?? null,
      forwardReturnPct: signal.outcomePrimaryReturnPct ?? primary?.forwardReturnPct ?? null,
      directionalReturnPct: primary?.directionalReturnPct ?? null,
      maxFavorableExcursionPct: signal.mfePct ?? primary?.maxFavorableExcursionPct ?? null,
      maxAdverseExcursionPct: signal.maePct ?? primary?.maxAdverseExcursionPct ?? null,
    },
    shadowSnapshot: parseShadowSnapshot(signal.shadowSnapshotJson),
  };
}

function parseOutcomeSummary(signal: Signal): SignalOutcomeLabel[] {
  try {
    const parsed = JSON.parse(signal.outcomeSummaryJson ?? "[]") as SignalOutcomeLabel[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseShadowSnapshot(raw: string | null | undefined): SignalShadowSnapshot | null {
  try {
    const parsed = JSON.parse(raw ?? "null") as SignalShadowSnapshot | null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseJsonRecord(raw: string | null | undefined): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseFeatureSnapshot(signal: Signal): OpportunityFeatureRecord | null {
  const parsed = parseJsonRecord(signal.featureSnapshotJson);
  const fallback = buildFallbackFeatureSnapshot(signal);
  if (!parsed) return fallback;
  return Object.fromEntries(
    FEATURE_KEYS.map((key) => {
      const value = parsed[key];
      return [key, typeof value === "number" && Number.isFinite(value) ? value : (fallback[key] ?? null)];
    }),
  ) as OpportunityFeatureRecord;
}

function buildFallbackFeatureSnapshot(signal: Signal): OpportunityFeatureRecord {
  const effectiveDirection = getEffectiveSignalDirection(signal);
  const directionSign = effectiveDirection === "bullish" ? 1 : effectiveDirection === "bearish" ? -1 : 0;
  const strength = signal.rawStrength ?? signal.strength ?? 0;
  const liveShadow = parseShadowSnapshot(signal.shadowSnapshotJson);
  const normalizedReason = `${signal.reason ?? ""} ${signal.status ?? ""}`.toLowerCase();
  const mlConfidence = signal.mlConfidence ?? liveShadow?.liveProbability ?? signal.mlProbability ?? null;
  const mlBias =
    signal.mlProbability != null
      ? (signal.mlProbability - 0.5) * 2
      : liveShadow?.liveProbability != null
        ? (liveShadow.liveProbability - 0.5) * 2
        : directionSign * strength;

  return {
    signalStrength: strength,
    trendBias: directionSign * strength,
    momentumBias: signal.strategy === "momentum" ? directionSign * strength : 0,
    meanReversionBias: signal.strategy === "mean_reversion" ? directionSign * strength : 0,
    volatilityPct: null,
    volumeBias: mlConfidence,
    regimeConfidence: mlConfidence,
    regimeBias: mlBias,
    regimeIsTrending: normalizedReason.includes("trend") ? 1 : 0,
    regimeIsRanging: normalizedReason.includes("rang") ? 1 : 0,
    regimeIsVolatile: normalizedReason.includes("volatil") ? 1 : 0,
    regimeIsUncertain: normalizedReason.includes("uncertain") ? 1 : 0,
    strategyIsMomentum: signal.strategy === "momentum" ? 1 : 0,
    strategyIsMeanReversion: signal.strategy === "mean_reversion" ? 1 : 0,
    strategyIsSentiment: signal.strategy === "sentiment" ? 1 : 0,
    strategyIsOptions: signal.strategy === "options" ? 1 : 0,
    qqeBias: 0,
    qqePrimaryDelta: 0,
    qqeSecondaryDelta: 0,
    qqeUpSignal: 0,
    qqeDownSignal: 0,
    sslBaselineBias: 0,
    sslContinuationBias: 0,
    sslExitBias: 0,
    sslRiskHigh: 0,
    sslRiskLow: 0,
    sslEntryExtended: 0,
    sslEntryFar: 0,
    tvConfluenceBias: 0,
    tvConfluenceScore: 0,
    macroAvailable: 0,
    macroRiskScore: 0.5,
    macroRiskOff: 0,
    yieldCurveSpread: 0,
    ratesLevel: 0,
    inflationPressure: 0,
    unemploymentPressure: 0,
    cryptoAvailable: 0,
    cryptoRiskScore: 0.5,
    cryptoRiskOff: 0,
    btcDominance: 0.5,
    cryptoMarketMomentum: 0,
    cryptoLiquidity: 0,
  };
}

function resolveSignalContext(signal: Signal): { baseSymbol: string; assetType: "stock" | "crypto" } {
  if (signal.assetType === "crypto" || signal.symbol.includes("/")) {
    return {
      baseSymbol: signal.baseSymbol ?? signal.symbol,
      assetType: "crypto",
    };
  }

  const occMatch = signal.symbol.match(/^([A-Z]+)\d{6}[CP]\d{8}$/i);
  if (occMatch?.[1]) {
    return {
      baseSymbol: signal.baseSymbol ?? occMatch[1].toUpperCase(),
      assetType: "stock",
    };
  }

  return {
    baseSymbol: signal.baseSymbol ?? signal.symbol,
    assetType: "stock",
  };
}

async function resolveSignalReferencePrice(
  signal: Signal,
  userId: number,
  barCache: Map<string, alpaca.StockBar[]>,
): Promise<number | null> {
  if (signal.referencePrice != null && signal.referencePrice > 0) return signal.referencePrice;
  const { baseSymbol, assetType } = resolveSignalContext(signal);
  const bars = await getBarsForSignal(baseSymbol, assetType, signal.timestamp, userId, barCache);
  if (!bars.length) return null;

  const signalMs = new Date(signal.timestamp).getTime();
  const atOrAfter = bars.find((bar) => new Date(bar.t).getTime() >= signalMs);
  const latestBefore = [...bars].reverse().find((bar) => new Date(bar.t).getTime() <= signalMs);
  const anchor = atOrAfter ?? latestBefore ?? bars[0] ?? null;
  return anchor ? round(anchor.c, 4) : null;
}

function prepareSignalDataset(samples: PreparedSignalSample[]): PreparedSignalDataset | null {
  if (samples.length < CLEAR_SIGNAL_MIN_SAMPLES) return null;
  const chronological = [...samples].sort(
    (left, right) => new Date(left.signal.timestamp).getTime() - new Date(right.signal.timestamp).getTime(),
  );
  const splitIndex = Math.max(1, Math.floor(chronological.length * SIGNAL_MODEL_TRAIN_TEST_SPLIT));
  const trainSamples = chronological.slice(0, splitIndex);
  const holdoutSamples = chronological.slice(splitIndex);
  if (trainSamples.length === 0 || holdoutSamples.length === 0) return null;

  const droppedFeatures = FEATURE_KEYS.filter((key) => {
    const values = trainSamples
      .map((sample) => sample.features[key])
      .filter((value): value is number => Number.isFinite(value));
    return values.length < 2 || standardDeviation(values) < 0.01;
  });
  const usedFeatures = FEATURE_KEYS.filter((key) => !droppedFeatures.includes(key));
  if (usedFeatures.length === 0) return null;

  return {
    samples: chronological,
    trainSamples,
    holdoutSamples,
    droppedFeatures,
    usedFeatures,
  };
}

function fitSignalLogisticRegression(
  dataset: PreparedSignalDataset,
  config: SignalLabelConfig,
): TrainedSignalModelArtifact {
  const normalization: Record<string, LogisticNormalizationStats> = {};
  for (const featureName of dataset.usedFeatures) {
    const values = dataset.trainSamples
      .map((sample) => sample.features[featureName])
      .filter((value): value is number => Number.isFinite(value));
    const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
    const stdDev = Math.max(standardDeviation(values), 1e-6);
    normalization[featureName] = { mean, stdDev };
  }

  const coefficients = new Array(dataset.usedFeatures.length).fill(0);
  let intercept = 0;
  for (let epoch = 0; epoch < SIGNAL_MODEL_EPOCHS; epoch++) {
    let gradientIntercept = 0;
    const gradientCoefficients = new Array(dataset.usedFeatures.length).fill(0);
    for (const sample of dataset.trainSamples) {
      const normalizedVector = dataset.usedFeatures.map((featureName) => {
        const stat = normalization[featureName]!;
        const raw = sample.features[featureName] ?? 0;
        return (raw - stat.mean) / stat.stdDev;
      });
      const probability = sigmoid(intercept + dot(coefficients, normalizedVector));
      const error = probability - sample.label;
      gradientIntercept += error;
      for (let index = 0; index < normalizedVector.length; index++) {
        gradientCoefficients[index] += error * normalizedVector[index];
      }
    }

    const sampleCount = dataset.trainSamples.length;
    intercept -= SIGNAL_MODEL_LEARNING_RATE * (gradientIntercept / sampleCount);
    for (let index = 0; index < coefficients.length; index++) {
      const regularizedGradient =
        gradientCoefficients[index] / sampleCount + SIGNAL_MODEL_L2_PENALTY * coefficients[index];
      coefficients[index] -= SIGNAL_MODEL_LEARNING_RATE * regularizedGradient;
    }
  }

  return {
    version: SIGNAL_MODEL_VERSION,
    modelType: "signal_logistic_regression",
    featureNames: dataset.usedFeatures,
    droppedFeatures: dataset.droppedFeatures,
    coefficients: coefficients.map((value) => round(value, 6)),
    intercept: round(intercept, 6),
    normalization,
    metadata: {
      learningRate: SIGNAL_MODEL_LEARNING_RATE,
      epochs: SIGNAL_MODEL_EPOCHS,
      l2Penalty: SIGNAL_MODEL_L2_PENALTY,
      trainSampleCount: dataset.trainSamples.length,
      holdoutSampleCount: dataset.holdoutSamples.length,
      primaryHorizon: summarizeStrategyLabelHorizons(config),
      strategyHorizons: {
        momentum: config.strategyConfigs.momentum.labelHorizonMinutes,
        mean_reversion: config.strategyConfigs.mean_reversion.labelHorizonMinutes,
        sentiment: config.strategyConfigs.sentiment.labelHorizonMinutes,
        options: config.strategyConfigs.options.labelHorizonMinutes,
      },
      neutralBandPct: config.neutralBandPct,
    },
  };
}

function scoreSignalSamples(
  samples: PreparedSignalSample[],
  artifact: TrainedSignalModelArtifact,
): Array<{ probability: number; actual: 0 | 1 }> {
  return samples.map((sample) => {
    const vector = artifact.featureNames.map((featureName) => {
      const stat = artifact.normalization[featureName]!;
      const raw = sample.features[featureName] ?? 0;
      return (raw - stat.mean) / stat.stdDev;
    });
    return {
      probability: clamp(sigmoid(artifact.intercept + dot(artifact.coefficients, vector)), 0, 1),
      actual: sample.label,
    };
  });
}

function buildCoefficientSummary(
  artifact: TrainedSignalModelArtifact,
): SignalOpportunityTrainingReport["featureCoefficients"] {
  return FEATURE_KEYS.map((feature) => {
    const usedIndex = artifact.featureNames.indexOf(feature);
    if (usedIndex === -1) {
      return {
        feature,
        coefficient: null,
        status: "dropped" as const,
        note: "Low variance in the training window",
      };
    }
    return {
      feature,
      coefficient: artifact.coefficients[usedIndex] ?? null,
      status: "used" as const,
    };
  });
}

function parseSignalModelMetadata(model: SignalMlModelRow): { clearSignals: number } | null {
  try {
    const parsed = JSON.parse(model.metadataJson ?? "null") as { clearSignals?: number } | null;
    return parsed && typeof parsed === "object" ? { clearSignals: parsed.clearSignals ?? 0 } : null;
  } catch {
    return null;
  }
}

function parseStoredSignalModel(model: SignalMlModelRow): LoadedSignalModelArtifact | null {
  try {
    const featureNames = JSON.parse(model.featureNamesJson) as OpportunityFeatureKey[];
    const coefficients = JSON.parse(model.coefficientsJson) as number[];
    const normalization = JSON.parse(model.normalizationJson) as Record<string, LogisticNormalizationStats>;
    if (!Array.isArray(featureNames) || !Array.isArray(coefficients) || featureNames.length !== coefficients.length) {
      return null;
    }
    return {
      row: model,
      featureNames,
      coefficients: coefficients.map((value) => Number(value ?? 0)),
      intercept: Number(model.intercept ?? 0),
      normalization,
    };
  } catch {
    return null;
  }
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
  return Math.sqrt(variance);
}

function computeAuc(predictions: Array<{ probability: number; actual: 0 | 1 }>): number | null {
  const positives = predictions.filter((row) => row.actual === 1);
  const negatives = predictions.filter((row) => row.actual === 0);
  if (positives.length === 0 || negatives.length === 0) return null;
  let score = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive.probability > negative.probability) score += 1;
      else if (positive.probability === negative.probability) score += 0.5;
    }
  }
  return round(score / (positives.length * negatives.length), 4);
}

function computeBrierScore(predictions: Array<{ probability: number; actual: 0 | 1 }>): number | null {
  if (predictions.length === 0) return null;
  return round(
    predictions.reduce((sum, row) => sum + Math.pow(row.probability - row.actual, 2), 0) / predictions.length,
    4,
  );
}

function dot(left: number[], right: number[]): number {
  let total = 0;
  for (let index = 0; index < left.length; index++) total += (left[index] ?? 0) * (right[index] ?? 0);
  return total;
}

function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-value));
}

function safeRatio(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return 0;
  return numerator / denominator;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function clampNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(raw ?? "");
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}
