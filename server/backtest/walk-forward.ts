import { runBacktest, summarizeBacktestTrades } from "./signal-replayer";
import { trainBacktestFoldModel } from "../ml/model-training";
import { storage } from "../storage";
import type {
  BacktestConfig,
  BacktestRunProgress,
  WalkForwardConfig,
  WalkForwardFold,
  WalkForwardReport,
} from "./types";

type ProgressHandler = (progress: BacktestRunProgress) => void | Promise<void>;

interface FoldWindow {
  foldNumber: number;
  trainStart: string;
  trainEnd: string;
  testStart: string;
  testEnd: string;
}

function addDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function minDate(left: string, right: string): string {
  return left <= right ? left : right;
}

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function computeStdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / (values.length - 1);
  return Math.sqrt(Math.max(variance, 0));
}

function buildFoldWindows(walkForwardConfig: WalkForwardConfig): FoldWindow[] {
  const windows: FoldWindow[] = [];
  let cursor = walkForwardConfig.totalStartDate;
  let foldNumber = 1;

  while (cursor < walkForwardConfig.totalEndDate) {
    const trainStart = cursor;
    const trainEnd = minDate(
      addDays(trainStart, walkForwardConfig.trainWindowDays - 1),
      walkForwardConfig.totalEndDate,
    );
    const testStart = addDays(trainEnd, 1);
    if (testStart > walkForwardConfig.totalEndDate) break;
    const testEnd = minDate(
      addDays(testStart, walkForwardConfig.testWindowDays - 1),
      walkForwardConfig.totalEndDate,
    );
    if (testStart > testEnd) break;

    windows.push({
      foldNumber,
      trainStart,
      trainEnd,
      testStart,
      testEnd,
    });
    foldNumber += 1;
    cursor = addDays(cursor, walkForwardConfig.stepDays);
  }

  return windows;
}

export async function runWalkForward(
  backtestConfig: BacktestConfig,
  walkForwardConfig: WalkForwardConfig,
  userId: number,
  progress?: ProgressHandler,
): Promise<WalkForwardReport> {
  const folds: WalkForwardFold[] = [];
  const foldWindows = buildFoldWindows(walkForwardConfig);
  const totalFolds = foldWindows.length;
  const runtimeConfig = backtestConfig.useLatestModel === true
    ? await storage.getMlRuntimeConfig(userId)
    : null;
  const latestPersistentModel = backtestConfig.useLatestModel === true
    ? await storage.getLatestMlModel(userId)
    : null;
  const persistentGateMode = runtimeConfig?.gateMode === "threshold" ? "threshold" : "rank";
  const persistentMlRole = runtimeConfig?.mlRole === "gate" ? "gate" : "sizer";

  for (const window of foldWindows) {
    const { foldNumber, trainStart, trainEnd, testStart, testEnd } = window;
    const completedFoldPct = totalFolds > 0 ? ((foldNumber - 1) / totalFolds) * 100 : 0;
    const foldPct = totalFolds > 0 ? 100 / totalFolds : 0;
    const completedTestTrades = () => folds.reduce((sum, fold) => sum + fold.testTrades.length, 0);
    const mapInnerProgress = (
      stage: "train" | "test",
      stageStart: number,
      stageSpan: number,
      stageWindow: string,
    ) => async (inner: BacktestRunProgress) => {
      await progress?.({
        ...inner,
        phase: inner.phase === "failed" ? "failed" : "replaying",
        currentDate: inner.currentDate ?? stageWindow,
        symbolsProcessed: foldNumber - 1,
        totalSymbols: totalFolds,
        tradesGenerated: completedTestTrades() + (stage === "test" ? inner.tradesGenerated : 0),
        progressPct: round(completedFoldPct + foldPct * (stageStart + stageSpan * (inner.progressPct / 100)), 2),
        message: `Fold ${foldNumber}/${totalFolds} ${stage}: ${inner.message ?? "running"}`,
      });
    };

    await progress?.({
      phase: "replaying",
      currentSymbol: null,
      currentDate: `${trainStart}..${testEnd}`,
      symbolsProcessed: foldNumber - 1,
      totalSymbols: totalFolds,
      tradesGenerated: completedTestTrades(),
      progressPct: round(completedFoldPct, 2),
      message: `Fold ${foldNumber}/${totalFolds}: training ${trainStart}..${trainEnd}`,
    });

    const trainResult = await runBacktest(
      {
        ...backtestConfig,
        startDate: trainStart,
        endDate: trainEnd,
      },
      userId,
      mapInnerProgress("train", 0, 0.45, `${trainStart}..${trainEnd}`),
      {
        modelOverride: null,
        modelLabel: `walk-forward fold ${foldNumber} heuristic training bootstrap`,
      },
    );
    const foldTraining = trainBacktestFoldModel(
      trainResult.trades.map((trade, index) => ({
        id: index + 1,
        strategy: trade.strategy,
        pnl: trade.netPnL,
        mlFeaturesJson: JSON.stringify({
          ...trade.mlFeatures,
          strategy: trade.strategy,
        }),
        entryTime: trade.entryDate,
        exitTime: trade.exitDate,
        mlProbability: trade.mlProbability,
      })),
      {
        userId,
        foldNumber,
      },
    );
    const usePersistentModel = latestPersistentModel != null;
    const useFoldModel =
      !usePersistentModel &&
      foldTraining.status === "trained" &&
      foldTraining.model != null &&
      (foldTraining.report?.deploymentReady ?? false);
    const testModelOverride = usePersistentModel
      ? latestPersistentModel
      : useFoldModel
        ? foldTraining.model
        : null;
    const testResult = await runBacktest(
      {
        ...backtestConfig,
        startDate: testStart,
        endDate: testEnd,
      },
      userId,
      mapInnerProgress("test", 0.45, 0.55, `${testStart}..${testEnd}`),
      {
        modelOverride: testModelOverride,
        gateMode: usePersistentModel ? persistentGateMode : "threshold",
        mlRole: usePersistentModel ? persistentMlRole : "gate",
        rankPercentile: 0.7,
        rankWindowDays: 7,
        modelLabel:
          usePersistentModel
            ? `latest persisted ${latestPersistentModel.version} model (${persistentMlRole}${persistentMlRole === "gate" ? `/${persistentGateMode}` : ""})`
            : useFoldModel
            ? `walk-forward fold ${foldNumber} trained logistic model`
            : `walk-forward fold ${foldNumber} heuristic fallback`,
      },
    );

    folds.push({
      foldNumber,
      trainStart,
      trainEnd,
      testStart,
      testEnd,
      trainTrades: trainResult.trades,
      testTrades: testResult.trades,
      testResult,
      modelTrainedOn: trainResult.trades.length,
      foldModel: {
        status: foldTraining.status,
        sampleSize: foldTraining.sampleSize,
        trainSampleCount: foldTraining.trainSampleCount,
        holdoutSampleCount: foldTraining.holdoutSampleCount,
        holdoutAuc: foldTraining.model?.holdoutAuc ?? null,
        holdoutBrier: foldTraining.model?.holdoutBrier ?? null,
        deploymentReady: foldTraining.report?.deploymentReady ?? false,
        note: foldTraining.note ?? foldTraining.report?.note,
      },
    });

    await progress?.({
      phase: "replaying",
      currentSymbol: null,
      currentDate: `${testStart}..${testEnd}`,
      symbolsProcessed: foldNumber,
      totalSymbols: totalFolds,
      tradesGenerated: completedTestTrades(),
      progressPct: round((foldNumber / totalFolds) * 100, 2),
      message: `Fold ${foldNumber}/${totalFolds} complete`,
    });
  }

  const allTestTrades = folds.flatMap((fold) => fold.testTrades);
  const { summary, equityCurve } = summarizeBacktestTrades(
    allTestTrades,
    backtestConfig.initialCapital,
  );
  const aggregateTestResult = {
    kind: "backtest" as const,
    generatedAt: new Date().toISOString(),
    config: {
      ...backtestConfig,
      startDate: walkForwardConfig.totalStartDate,
      endDate: walkForwardConfig.totalEndDate,
    },
    trades: allTestTrades,
    summary,
    equityCurve,
    notes: [
      "Aggregate walk-forward result combines only out-of-sample fold trades.",
    ],
  };

  const foldPnLs = folds.map((fold) => fold.testResult.summary.totalNetPnL);
  const foldExpectancies = folds.map((fold) => fold.testResult.summary.expectancy);
  const positiveFolds = foldPnLs.filter((value) => value > 0).length;

  await progress?.({
    phase: "completed",
    currentSymbol: null,
    currentDate: walkForwardConfig.totalEndDate,
    symbolsProcessed: folds.length,
    totalSymbols: totalFolds,
    tradesGenerated: allTestTrades.length,
    progressPct: 100,
    message: `Walk-forward complete across ${folds.length} folds`,
  });

  return {
    kind: "walk_forward",
    generatedAt: new Date().toISOString(),
    config: backtestConfig,
    walkForwardConfig,
    folds,
    aggregateTestResult,
    consistency: {
      positiveFolds,
      totalFolds: folds.length,
      avgTestExpectancy: folds.length > 0
        ? round(foldExpectancies.reduce((sum, value) => sum + value, 0) / folds.length, 4)
        : 0,
      worstFoldPnL: folds.length > 0 ? Math.min(...foldPnLs) : 0,
      bestFoldPnL: folds.length > 0 ? Math.max(...foldPnLs) : 0,
      stdDevExpectancy: round(computeStdDev(foldExpectancies), 4),
    },
    notes: [
      latestPersistentModel
        ? `Test folds used latest persisted model ${latestPersistentModel.version} trained at ${latestPersistentModel.trainedAt} with ML role ${persistentMlRole}${persistentMlRole === "gate" ? ` and ${persistentGateMode} gate mode` : ""}.`
        : "No persisted latest model override was requested; test folds used fold-local deployment-ready models or heuristic fallback.",
      "Each fold bootstraps candidates from the train window, trains an in-memory logistic model when enough simulated labels exist, and promotes that fold model into the next test window only when its holdout diagnostics mark it deployment-ready.",
      "Fold models are never persisted or promoted; they exist only for historical validation.",
    ],
  };
}
