# Graph Report - trading-bot  (2026-12-22)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 5464 nodes · 13204 edges · 219 communities (158 shown, 61 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 140 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `faeed15b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- cn
- trading-engine.ts
- dashboard.tsx
- routes.ts
- schema.ts
- package.json
- DbStorage
- IStorage
- analytics.tsx
- MemStorage
- kronos-sidecar/app.py
- alpaca-client.ts
- model-training.ts
- charts.tsx
- backtest-dmc-levels.ts
- bar-backfill.ts
- startTradingEngine
- storage.ts
- react
- sweep-runner.ts
- signal-replayer.ts
- currentEngineUserId
- backtest.tsx
- signal-learning.ts
- performance.ts
- types.ts
- execution-cost-model.ts
- storage-types.ts
- regime-detector.ts
- auto-runner.ts
- backtest-rayner-rsi-universe.ts
- alpaca-market-stream.ts
- sentiment-scorer.ts
- tournament.ts
- devDependencies
- index.ts
- diversification.ts
- live-readiness.test.ts
- macro-regime.ts
- kronos-client.ts
- portfolio-allocation.ts
- public-context-backfill.ts
- macro-backfill.ts
- paper-outcome-drift.ts
- scripts
- use-toast.ts
- event-backfill.ts
- tradingview-hybrid.ts
- qqe-ssl-hybrid.ts
- evidence-export.ts
- historical-fetcher.ts
- ensemble-predictor.ts
- canada-paper-trading.ts
- nim-client.ts
- scheduled-engine-maintenance.ts
- torontoTodayYmd
- nim-feature-generator.ts
- cleanup.ts
- live-readiness.ts
- data-quality.ts
- evidence-diff.ts
- sweep-recovery.ts
- App.tsx
- engine-manager.ts
- signal-shadow-report.ts
- pre-restart-check.ts
- getStockBarsRange
- fetchAndCachePrices
- trend-following-pullback.ts
- stacking-learner.ts
- signal-shadow-scheduler.ts
- daily-report.ts
- strategy-pipeline.ts
- paper-activation.ts
- ibs-daily-mean-reversion.ts
- rayner-rsi-pullback.ts
- tuning-config.ts
- strategy-research-council.ts
- strategy-attribution.ts
- backtest/opening-range-breakout.ts
- signal-gate-recommendations.ts
- strategy-health.ts
- portfolio-allocation.test.ts
- order-telemetry.ts
- paper-execution-gate.ts
- backtest/relative-strength-rotation.ts
- strategy-gates.ts
- prepareTrainingDataset
- trainLogisticModel
- pairs-correlation.ts
- compilerOptions
- Fail-Closed Paper Execution Gate
- daily-etf-mean-reversion.ts
- engine-worker.ts
- online-learning.ts
- components.json
- auth.ts
- canada-market-data.ts
- UserRow
- strategy-evaluator.ts
- form.tsx
- backtest-rayner-rsi-pullback.ts
- vitest
- canada-indicators.ts
- market-regime.ts
- data-layer.ts
- research-backfill-earnings.ts
- carousel.tsx
- weight-recommender.ts
- training-generator.ts
- risk-parity.ts
- strategy-allocator.ts
- news-aggregator.ts
- run-manager.ts
- BacktestRunRow
- earnings-calendar.ts
- CanadaPaperTradeRow
- ShadowEvaluationRow
- model-selector.ts
- pipeline-status.ts
- MlModelRow
- PaperStrategyActivationRow
- chart.tsx
- SignalMlModelRow
- feature-engineering.ts
- labelPendingSignalOutcomes
- kelly-sizer.ts
- readiness-evaluator.ts
- dashboard-ml-summary.ts
- CircuitBreakerStateRow
- EnsemblePredictionRow
- ModelPerformanceHistoryRow
- RegimeTransitionEventRow
- NewsSentiment
- StrategyAllocationHistoryRow
- StrategyHealthMetricsRow
- StrategyResearchStatusRow
- TradeRationaleRow
- MarketRegimeSnapshot
- StrategyTournamentRunRow
- SessionRow
- Portfolio
- ExternalDataCacheRow
- StrategyEvaluationRow
- buildSignalReplayDetail
- research-data-quality.ts
- paper-validation.ts
- strategy-validation-chain.ts
- ModelPromotionRow
- ExternalBrokerPositionRow
- AgentReward
- MlRuntimeConfigRow
- SignalGateRecommendationActionRow
- defaultCandidateDates
- research-signal-shadow.ts
- PaperOrderTelemetryRow
- resolve-reconciliation-discrepancies.ts
- earnings-guard.ts
- Oracle Cloud Free Tier Deployment
- SidebarContextProps
- Source-Aware Research Data Ingestion
- @radix-ui/react-aspect-ratio
- @radix-ui/react-collapsible
- overrides
- Perplexity Computer
- backup-sqlite.sh
- bootstrap-ubuntu.sh
- deploy-app.sh
- drizzle-orm
- express-session@^1.18.1
- input-otp
- @jridgewell/trace-mapping@^0.3.25
- passport-local@^1.0.0
- @radix-ui/react-context-menu
- @radix-ui/react-menubar
- @radix-ui/react-toast
- tailwindcss-animate@^1.0.7
- earnings-drift.ts
- strategies/opening-range-breakout.ts
- pairs-trading.ts
- strategies/relative-strength-rotation.ts
- strategies/vix-mean-reversion.ts
- ecosystem.config.cjs
- ensure-local-running.ps1
- postcss.config.js
- start-local.ps1
- vitest.setup.ts
- @radix-ui/react-accordion
- @radix-ui/react-progress
- @radix-ui/react-select
- @radix-ui/react-tabs
- @radix-ui/react-tooltip
- react-hook-form
- react-resizable-panels
- tailwindcss-animate@^1.0.7
- tw-animate-css@^1.2.5
- uuid@^13.0.0
- vaul
- earnings-drift.ts
- strategies/opening-range-breakout.ts
- pairs-trading.ts
- strategies/relative-strength-rotation.ts
- strategies/vix-mean-reversion.ts
- ecosystem.config.cjs

## God Nodes (most connected - your core abstractions)
1. `MemStorage` - 242 edges
2. `cn()` - 235 edges
3. `IStorage` - 230 edges
4. `DbStorage` - 192 edges
5. `registerRoutes()` - 178 edges
6. `Dashboard()` - 81 edges
7. `startTradingEngine()` - 79 edges
8. `vitest` - 74 edges
9. `storage` - 71 edges
10. `Trade` - 59 edges

## Surprising Connections (you probably didn't know these)
- `Paper-Only Safety Posture` --semantically_similar_to--> `Fail-Closed Paper Execution Gate`  [INFERRED] [semantically similar]
  README.md → docs/research-validation-suite.md
- `Untouched Test AUC Promotion Bar` --semantically_similar_to--> `Strategy Tournament and Promotion Gates`  [INFERRED] [semantically similar]
  server/ml/python-sidecar/README.md → docs/research-validation-suite.md
- `ClassifiedTrade` --references--> `Trade`  [EXTRACTED]
  server/analytics/strategy-attribution.ts → shared/schema.ts
- `AdaptiveThresholdOptions` --references--> `Trade`  [EXTRACTED]
  server/research/adaptive-thresholds.ts → shared/schema.ts
- `benchmark()` --calls--> `dailyNavMetrics()`  [EXTRACTED]
  work/data-repair/screen.ts → server/backtest/etf-distance-pairs.ts

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Controlled Restart Control Chain** — docs_controlled_restart_runbook_controlled_restart, docs_controlled_restart_runbook_pre_restart_reconciliation_gate, docs_controlled_restart_runbook_graceful_restart_lifecycle [EXTRACTED 1.00]
- **Research-to-Paper Evidence Chain** — docs_research_validation_suite_source_aware_ingestion, docs_research_validation_suite_no_lookahead_availability, docs_research_validation_suite_strategy_sweeps, docs_research_validation_suite_strategy_tournament, docs_research_validation_suite_paper_execution_gate, docs_research_validation_suite_paper_validation, docs_research_validation_suite_live_readiness_governance [EXTRACTED 1.00]

## Communities (219 total, 61 thin omitted)

### Community 0 - "cn"
Cohesion: 0.02
Nodes (153): AccordionContent, AccordionItem, AccordionTrigger, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter() (+145 more)

### Community 1 - "trading-engine.ts"
Cohesion: 0.02
Nodes (136): getMarketIntelligenceSnapshot(), PaperExecutionGateSnapshot, DynamicExitThresholds, activeTradeSubmissionLocks, ALPACA_STOCK_REST_BATCH_SIZE, ALPACA_STOCK_STREAM_MAX_SYMBOLS, ALPACA_STOCK_STREAM_SYMBOLS, BrokerFillReconciliation (+128 more)

### Community 2 - "dashboard.tsx"
Cohesion: 0.03
Nodes (132): getUserEngineSnapshot(), requestUserEngineSnapshot(), getLatestStrategyCouncilReview(), listStrategyCouncilReviews(), getActivePaperValidationSnapshot(), getPaperValidationHistory(), normalizeSweepStartError(), addUtcDays() (+124 more)

### Community 3 - "routes.ts"
Cohesion: 0.02
Nodes (110): DEFAULT_WEIGHTS, EQUITY_LIMIT, SQLITE_BUSY_RETRY_DELAYS_MS, agentRewards, alpacaCredentials, AlpacaCredentialsRow, backtestRuns, BacktestTrainingExampleRow (+102 more)

### Community 4 - "schema.ts"
Cohesion: 0.02
Nodes (115): PerplexityAttribution(), PopoverContent, AlpacaAdminStatus, AttributionBucket, AttributionInsight, AttributionReport, BotTradeRecord, CanadaPaperSummary (+107 more)

### Community 5 - "package.json"
Cohesion: 0.04
Nodes (12): DbStorage, deleteByIds(), uniqueIds(), extractUnderlyingSymbolKey(), RunStrategySweepOptions, MlReadinessStats, SignalHealthWindow, InsertBacktestTrainingExample (+4 more)

### Community 6 - "DbStorage"
Cohesion: 0.03
Nodes (105): dependencies, class-variance-authority@^0.7.1, clsx@^2.1.1, cmdk@^1.1.1, connect-pg-simple@^10.0.0, date-fns@^3.6.0, dotenv@^17.3.1, drizzle-orm@^0.39.3 (+97 more)

### Community 7 - "IStorage"
Cohesion: 0.03
Nodes (12): PreparedSignalSample, seedGoodContext(), extractUnderlyingSymbolKey(), MemStorage, DeferredLiquidationRow, ExternalApiKeysRow, InsertSignal, MlSummaryCacheRow (+4 more)

### Community 8 - "analytics.tsx"
Cohesion: 0.04
Nodes (87): ACCOUNT_CACHE_TTL_MS, accountCache, ALPACA_RETRY_BASE_MS, ALPACA_RETRY_MAX_ATTEMPTS, ALPACA_RETRY_MAX_MS, AlpacaAccount, AlpacaActivityFill, alpacaFetch() (+79 more)

### Community 9 - "MemStorage"
Cohesion: 0.04
Nodes (70): App(), AppRouter(), ThemeProvider(), AlpacaPaperBenchmarkPanel(), State, usd(), PaperSandboxPanel(), Snapshot (+62 more)

### Community 10 - "kronos-sidecar/app.py"
Cohesion: 0.04
Nodes (73): TopNav(), SelectContent, SelectItem, SelectLabel, SelectScrollDownButton, SelectScrollUpButton, SelectSeparator, SelectTrigger (+65 more)

### Community 11 - "alpaca-client.ts"
Cohesion: 0.05
Nodes (31): _atr_pct(), Bar, check_signal(), CheckSignalRequest, CheckSignalResponse, _deterministic_forecast(), _finite(), forecast() (+23 more)

### Community 12 - "model-training.ts"
Cohesion: 0.05
Nodes (52): dotenv, getAlpacaCredentialsForUserOrThrow(), hashPassword(), BackfillMacroInput, main(), prompt(), main(), main() (+44 more)

### Community 13 - "charts.tsx"
Cohesion: 0.05
Nodes (52): dailyNavMetrics(), HistoricalBar, fetchYahooAdjustedDailyBars(), FetchYahooDailyBarsOptions, finite(), mapYahooAdjustedDailyBars(), unixSeconds(), calendarControls() (+44 more)

### Community 14 - "backtest-dmc-levels.ts"
Cohesion: 0.04
Nodes (5): seedClosedTrade(), seedClosedTrade(), IStorage, InsertTrade, Trade

### Community 15 - "bar-backfill.ts"
Cohesion: 0.08
Nodes (54): DataStatusPanel(), DataStatusPanelProps, jobLabel(), ResearchBackfillJob, ResearchDataStatusRow, statusClass(), DISABLED_STRATEGY_AUDIT, DisabledStrategiesPanel() (+46 more)

### Community 16 - "startTradingEngine"
Cohesion: 0.05
Nodes (63): getRSRankings(), rankingsCache, RelativeStrengthRanking, getRegimeAdjustedWeight(), assessPaperStrategyExecution(), loadPaperExecutionGate(), PaperExecutionGateActivation, PaperExecutionGateMode (+55 more)

### Community 17 - "storage.ts"
Cohesion: 0.06
Nodes (48): DailyVixBar, FetchVixDailyBarsOptions, fetchYahooVixDailyBars(), mapVixBarsToResearchRows(), toNumber(), unixSeconds(), addSourceMetadata(), AlpacaResearchBarClient (+40 more)

### Community 18 - "react"
Cohesion: 0.06
Nodes (46): model_promotions, model_promotions_user_promoted_at_idx, research_events, research_events_lookup_idx, research_events_unique_idx, research_market_bars, research_market_bars_availability_idx, research_market_bars_lookup_idx (+38 more)

### Community 19 - "sweep-runner.ts"
Cohesion: 0.05
Nodes (56): buildCoefficientSummary(), buildSignalLearningSummary(), buildSignalReplayPage(), buildSingleOutcomeLabel(), buildStrategySignalLabelConfig(), clamp(), clampNumber(), classifyOutcomeVerdict() (+48 more)

### Community 20 - "signal-replayer.ts"
Cohesion: 0.07
Nodes (54): appendGroupedTrade(), applyEntrySlippage(), applyExitSlippage(), averageDailyDollarVolume(), barDollarVolume(), buildExitReasonSummary(), buildGroupSummary(), buildHourSummary() (+46 more)

### Community 21 - "currentEngineUserId"
Cohesion: 0.07
Nodes (47): atr(), HybridConfig, makeTrade(), normalizeQqeSslHybridConfig(), nyFormatter, OpenPosition, ProgressHandler, regularSessionBars() (+39 more)

### Community 22 - "backtest.tsx"
Cohesion: 0.09
Nodes (49): addDaysYmd(), AutomationStatus, AutoNimPrefetchResult, AutoPromoteResult, AutoRetrainResult, AutoTrainingSummary, buildAutoBacktestConfig(), buildAutoWalkForwardConfig() (+41 more)

### Community 23 - "signal-learning.ts"
Cohesion: 0.04
Nodes (47): BACKFILL_DELAY_MS, BackfillCacheContext, BackfillReport, BackfillResult, BacktestFoldTrainingTrade, CALIBRATION_BUCKETS, CALIBRATION_REPORT_BUCKETS, DEFAULT_MODEL_DECISION_THRESHOLD (+39 more)

### Community 24 - "performance.ts"
Cohesion: 0.07
Nodes (38): ALL_RESEARCH_STRATEGIES, BreadthBar, BreadthRegime, BreadthSeriesBar, buildCurrentResearchMarketRegime(), computeBreadth(), CurrentResearchRegimeResponse, daysAgoIso() (+30 more)

### Community 25 - "types.ts"
Cohesion: 0.04
Nodes (42): compilerOptions, allowImportingTsExtensions, baseUrl, esModuleInterop, incremental, jsx, lib, module (+34 more)

### Community 26 - "execution-cost-model.ts"
Cohesion: 0.08
Nodes (40): CouncilDecision, CouncilReview, CouncilReviewPanelProps, CouncilReviewResult, CouncilStatus, CouncilTournamentEvidence, decisionBadgeVariant(), formatTimestamp() (+32 more)

### Community 27 - "storage-types.ts"
Cohesion: 0.09
Nodes (46): cancelOppositeSideOpenOrders(), cancelOrder(), getOpenOrdersForSymbol(), optionMidPrice(), submitOrder(), batchProcessTradeOutcomes(), processTradeOutcome(), updateModelPerformance() (+38 more)

### Community 28 - "regime-detector.ts"
Cohesion: 0.10
Nodes (42): buildCurrentStreak(), buildDailyPnLSeries(), buildDailyReport(), buildPerformanceSummary(), buildRollingWinRateSeries(), buildStrategyBreakdown(), buildStrategyDaySummary(), buildTopBlockers() (+34 more)

### Community 29 - "auto-runner.ts"
Cohesion: 0.08
Nodes (42): addIndicators(), addUtcDays(), aggregate(), AggregateSummary, averageDollarVolume(), buildLevels(), chooseSignal(), DailyBar (+34 more)

### Community 30 - "backtest-rayner-rsi-universe.ts"
Cohesion: 0.08
Nodes (41): addIndicators(), addUtcDays(), aggregate(), AggregateSummary, buildDateMap(), DailyBar, DataSource, dateOnly() (+33 more)

### Community 31 - "alpaca-market-stream.ts"
Cohesion: 0.07
Nodes (28): express@^5.0.1, drizzle-kit@^0.31.8, esbuild@^0.25.0, vite@^7.3.0, @vitejs/plugin-react@^4.7.0, drizzle-kit, esbuild, express (+20 more)

### Community 32 - "sentiment-scorer.ts"
Cohesion: 0.08
Nodes (26): BacktestRunOptions, maybeResolveMlPrediction(), BacktestFoldTrainingResult, applyNimFeatureScaler(), clamp(), ML_PREDICTION_THRESHOLD, NIM_FEATURE_KEYS, parseModelMetadata() (+18 more)

### Community 33 - "tournament.ts"
Cohesion: 0.11
Nodes (36): SignalShadowFreshnessStatus, DailyResearchReport, DataQualityReport, buildCandidateLeaderboard(), buildEvidenceDiffReport(), buildEvidenceSnapshot(), CandidateLeaderboardEntry, CandidateLeaderboardReport (+28 more)

### Community 34 - "devDependencies"
Cohesion: 0.10
Nodes (34): addDays(), addYears(), completeDailyResearchRows(), fetchDailyHistoricalRange(), fetchHistoricalDataset(), fetchHistoricalRange(), fetchRangeFromAlpaca(), fetchStoredResearchBars() (+26 more)

### Community 35 - "index.ts"
Cohesion: 0.11
Nodes (33): buildCryptoSnapshot(), buildSummary(), buildUnavailableCryptoSnapshot(), COINGECKO_TIMEOUT_MS, CoinGeckoGlobalResponse, getCryptoRegimeFeatureValues(), getCryptoRegimeSnapshot(), nullableRound() (+25 more)

### Community 36 - "diversification.ts"
Cohesion: 0.09
Nodes (38): analyzeSentiment(), analyzeText(), BEARISH_WORDS, buildArticleDigest(), buildArticleText(), buildFinbertCacheSubject(), buildKeywordSentiment(), buildNimSentimentPrompt() (+30 more)

### Community 37 - "live-readiness.test.ts"
Cohesion: 0.05
Nodes (38): devDependencies, autoprefixer@^10.4.20, cross-env@^10.1.0, postcss@^8.4.47, tailwindcss@^3.4.17, @tailwindcss/typography@^0.5.15, @tailwindcss/vite@^4.1.18, tsx@^4.20.5 (+30 more)

### Community 38 - "macro-regime.ts"
Cohesion: 0.08
Nodes (35): averageTrueRangePct(), CheckSignalParams, checkSignalWithKronos(), clamp(), DEFAULT_CONFIG, deterministicKronosResponse(), disabledCheck(), evaluateKronosResponse() (+27 more)

### Community 39 - "kronos-client.ts"
Cohesion: 0.09
Nodes (31): calculateSectorExposure(), calculateThemeExposure(), checkDiversification(), DEFAULT_CONSTRAINTS, DiversificationConstraints, DiversificationResult, getAllowedSectorsForSymbol(), getDiversificationRecommendations() (+23 more)

### Community 40 - "portfolio-allocation.ts"
Cohesion: 0.09
Nodes (36): applyMaxWeightCap(), buildCandidates(), buildPortfolioAllocationReport(), clamp(), correlationSnapshot(), costPenaltyPerTrade(), DEFAULT_PORTFOLIO_ALLOCATION_CAPS, evaluateFailures() (+28 more)

### Community 41 - "public-context-backfill.ts"
Cohesion: 0.09
Nodes (36): NimModelConfig, backtestMetrics(), buildCouncilReviewKey(), canonicalHash(), canonicalJson(), coolingDownRoles(), CouncilEvidenceSource, CouncilInputProvenance (+28 more)

### Community 42 - "macro-backfill.ts"
Cohesion: 0.09
Nodes (22): seedCostsAndTelemetry(), seedPortfolioReport(), seedSweep(), seedTournament(), seedValidation(), seedActivation(), seedCostAndTelemetry(), seedDaily() (+14 more)

### Community 43 - "paper-outcome-drift.ts"
Cohesion: 0.08
Nodes (16): seed(), clampInt(), idKey(), readShadowEvaluationSamplingConfig(), SampleEntry, sampleKey(), ShadowEvaluationSampler, ShadowEvaluationSamplingConfig (+8 more)

### Community 44 - "scripts"
Cohesion: 0.10
Nodes (33): RFC-7692, AUTH_TIMEOUT_COOLDOWN_MS, clearTimer(), connectCryptoSocket(), CONNECTION_LIMIT_COOLDOWN_MS, connectStockSocket(), cryptoSymbols, cryptoTicks (+25 more)

### Community 45 - "use-toast.ts"
Cohesion: 0.06
Nodes (34): scripts, build, check, db:push, dev, dev:backtest, ops:pre-restart-check, ops:resolve-reviewed-reconciliation (+26 more)

### Community 46 - "event-backfill.ts"
Cohesion: 0.14
Nodes (31): CanadaConfig, canadaExchange(), DEFAULT_CANADA_WATCHLIST, displayCanadaSymbol(), getCanadaConfig(), normalizeCanadaSymbol(), parseBooleanEnv(), parseFloatEnv() (+23 more)

### Community 47 - "tradingview-hybrid.ts"
Cohesion: 0.10
Nodes (26): addDaysIso(), backfillFredMacroSnapshots(), BackfillMacroReport, buildMacroSnapshots(), dateOnlyIso(), defaultFredClient(), envFlag(), FRED_MACRO_SERIES (+18 more)

### Community 48 - "qqe-ssl-hybrid.ts"
Cohesion: 0.09
Nodes (16): CircuitBreaker, CircuitBreakerCheck, CircuitBreakerConfig, CircuitStatus, computeDailyLossAmount(), computeDailyLossPct(), DEFAULT_CONFIG, describeBlockedReason() (+8 more)

### Community 49 - "evidence-export.ts"
Cohesion: 0.13
Nodes (27): Bars, BASE_COSTS, BASE_RULES, Costs, Etf, ETF_UNIVERSE, Exit, Fold (+19 more)

### Community 50 - "historical-fetcher.ts"
Cohesion: 0.11
Nodes (27): buildDashboardMlPayload(), buildShadowSummaryPayload(), DEFAULT_CRYPTO_WATCHLIST, DEFAULT_STOCK_WATCHLIST, buildSignalLabelQualitySummary(), ShadowPromotionGate, ShadowSummary, summarizeShadowEvaluations() (+19 more)

### Community 51 - "ensemble-predictor.ts"
Cohesion: 0.12
Nodes (30): startNightlyStrategyEvaluationScheduler(), activationTradeWindow(), buildBucketDrift(), buildPaperOutcomeDriftReport(), driftPct(), evaluateAutoPause(), evaluateDrift(), EVENT_CONTEXTS (+22 more)

### Community 52 - "canada-paper-trading.ts"
Cohesion: 0.10
Nodes (26): checkSignalHealthAfterRestart(), clampInt(), completedScheduleKeys, computeNextRunAt(), DEFAULT_TIMES, EngineMaintenanceHealthCheck, EngineMaintenanceRun, formatError() (+18 more)

### Community 53 - "nim-client.ts"
Cohesion: 0.10
Nodes (29): archivePayload(), artifact(), collectExportFiles(), cutoffIso(), DEFAULT_RESEARCH_RETENTION_POLICY, groupPush(), keepNewestAndFilter(), parseJson() (+21 more)

### Community 54 - "scheduled-engine-maintenance.ts"
Cohesion: 0.12
Nodes (26): addDays(), BackfillEventsInput, BackfillEventsReport, backfillResearchEvents(), buildManualMacroEvents(), createFinnhubEarningsClient(), createFmpEarningsClient(), dateIso() (+18 more)

### Community 55 - "torontoTodayYmd"
Cohesion: 0.11
Nodes (27): applyCalibratedCostToTrade(), applyExecutionCostModelToConfig(), buildPayload(), buildTelemetryObservation(), CostObservation, CostProfilePayload, ExecutionCostModelConfig, ExecutionCostModelMode (+19 more)

### Community 56 - "nim-feature-generator.ts"
Cohesion: 0.11
Nodes (29): main(), publishSnapshot(), refreshMlSummaryCache(), refreshSignalHealthCache(), refreshStrategyAllocation(), refreshStrategyHealthMetrics(), send(), shutdown() (+21 more)

### Community 57 - "cleanup.ts"
Cohesion: 0.13
Nodes (17): configuredModel(), DEFAULT_NIM_MODELS, hasAnyNimApiKey(), intEnv(), KeyState, NIM_MODELS, NimClient, nimClient (+9 more)

### Community 58 - "live-readiness.ts"
Cohesion: 0.14
Nodes (27): ALFRED_DEFAULT_SERIES, asIso(), backfillPublicContext(), createPublicContextClients(), fetchJson(), fetchText(), fetchWithRetry(), gdeltTimestamp() (+19 more)

### Community 59 - "data-quality.ts"
Cohesion: 0.11
Nodes (20): AlpacaPosition, BuildPreRestartCheckOptions, buildPreRestartCheckReport(), defaultLogPath(), isCryptoDust(), normalizeBrokerPosition(), normalizeDbPositions(), NormalizedBrokerPosition (+12 more)

### Community 60 - "evidence-diff.ts"
Cohesion: 0.18
Nodes (27): StockBar, applyStreamTickToCrypto(), applyStreamTickToStock(), buildRaynerFallbackPriceData(), fetchAndCachePrices(), getRaynerExecutionPriceData(), calculateATR(), calculateBollinger() (+19 more)

### Community 61 - "sweep-recovery.ts"
Cohesion: 0.12
Nodes (25): ACTIVE_STATUSES, closeIncompleteVariants(), completedVariantCount(), getSweepRecoveryConfig(), isStale(), LogFn, parseBooleanEnv(), parseIntEnv() (+17 more)

### Community 62 - "App.tsx"
Cohesion: 0.13
Nodes (25): EffectiveSignalDirection, getEffectiveSignalDirection(), isEffectivelyActionableSignal(), groupSignals(), SignalOutcomeVerdict, average(), bucketBy(), buildBucket() (+17 more)

### Community 63 - "engine-manager.ts"
Cohesion: 0.15
Nodes (27): averageNimFeatures(), buildHeadlinesPrompt(), buildMacroFallbackStance(), buildMacroSnapshotString(), CacheEntry, cacheGet(), cacheSet(), clamp() (+19 more)

### Community 64 - "signal-shadow-report.ts"
Cohesion: 0.12
Nodes (14): active(), ActiveStatus, buildSweepResponse(), inputKey(), snapshot(), stableJson(), SweepJobError, SweepJobManager (+6 more)

### Community 65 - "pre-restart-check.ts"
Cohesion: 0.10
Nodes (22): Alert, AlertDescription, AlertTitle, alertVariants, FormControl, FormDescription, FormFieldContext, FormFieldContextValue (+14 more)

### Community 66 - "getStockBarsRange"
Cohesion: 0.12
Nodes (24): AutoBacktestState, ActiveBacktestJob, activeJobs, buildInitialProgress(), buildSummaryJson(), cancelBacktestRun(), getBacktestJobStatus(), getCancellationError() (+16 more)

### Community 67 - "fetchAndCachePrices"
Cohesion: 0.13
Nodes (24): isRaynerEntrySignal(), raynerExitSignal(), addDays(), adjustedRow(), dateOnly(), eventFromPayload(), evolveObservation(), freshPayload() (+16 more)

### Community 68 - "trend-following-pullback.ts"
Cohesion: 0.14
Nodes (25): buildDailyResearchReport(), computeHealth(), DailyResearchHealth, DailyResearchStep, DailyResearchStepStatus, latestReportsByActivation(), nowIso(), parseJson() (+17 more)

### Community 69 - "stacking-learner.ts"
Cohesion: 0.13
Nodes (24): analyzeResearchBars(), buildDataQualityReport(), buildReportOnly(), DataQualityIssue, DataQualityRunInput, DataQualitySourceStatus, DataQualityStatus, DataQualityStorage (+16 more)

### Community 70 - "signal-shadow-scheduler.ts"
Cohesion: 0.08
Nodes (24): better-sqlite3@^12.8.0, better-sqlite3, Bar, benchmark(), benchmarkBase, benchmarkHoldout, [calendarPath, outputPath], calendarRaw (+16 more)

### Community 71 - "daily-report.ts"
Cohesion: 0.10
Nodes (22): BacktestRegimeTrend, BacktestRegimeVolatility, BacktestTradeOutcome, BacktestTradeSide, ExitReasonBacktestSummary, HistoricalDataset, HourBacktestSummary, MonthlyBacktestSummary (+14 more)

### Community 72 - "strategy-pipeline.ts"
Cohesion: 0.13
Nodes (16): AdaptiveThresholdOptions, confidenceBucket(), evaluateAdaptiveThresholdAdjustment(), buildRecommendation(), buildStrategyEvaluations(), closedPnl(), evaluateStrategy(), evaluateStrategyPerformance() (+8 more)

### Community 73 - "paper-activation.ts"
Cohesion: 0.09
Nodes (11): RunPaperOutcomeValidationResult, SweepResult, InsertExecutionCostProfile, InsertPaperOrderTelemetry, InsertPaperValidationReport, InsertStrategySweepVariant, InsertStrategyTournamentRun, PaperOrderTelemetryRow (+3 more)

### Community 74 - "ibs-daily-mean-reversion.ts"
Cohesion: 0.13
Nodes (24): assessIbsEntryEligibility(), attestIbsPaperActivation(), completedDailyBars(), computeIbs(), determineIbsExit(), IBS_DAILY_BACKTEST_RUN_ID, IBS_DAILY_EMERGENCY_STOP_PCT, IBS_DAILY_ENTRY_THRESHOLD (+16 more)

### Community 75 - "rayner-rsi-pullback.ts"
Cohesion: 0.14
Nodes (23): clearScheduledRestart(), computeRestartDelayMs(), EngineLifecycleState, engines, engineStates, EngineStatus, ensureCleanupHandlers(), cleanup() (+15 more)

### Community 76 - "tuning-config.ts"
Cohesion: 0.11
Nodes (22): RaynerIndicatorBar, advancePaperSandbox(), config, configHash, dayOffset(), eastern, easternDate(), easternIso() (+14 more)

### Community 77 - "strategy-research-council.ts"
Cohesion: 0.16
Nodes (20): adx(), ema(), ibs(), isTrendPullbackSignal(), makeTrade(), mean(), normalizeTrendFollowingConfig(), OpenPosition (+12 more)

### Community 78 - "strategy-attribution.ts"
Cohesion: 0.14
Nodes (21): addMinutes(), buildOpeningRangeBreakoutTrades(), ETF_WITHOUT_EARNINGS, hasRequiredCoverage(), makeTrade(), mean(), normalizeBars(), normalizedSymbols() (+13 more)

### Community 79 - "backtest/opening-range-breakout.ts"
Cohesion: 0.12
Nodes (21): CANONICAL_SIP_SOURCE, expectedSessionBars(), FetchBars, RegularSession, repairRegularSessions(), Store, bars(), half (+13 more)

### Community 80 - "signal-gate-recommendations.ts"
Cohesion: 0.17
Nodes (22): assertCandidateStrategy(), buildStrategyPipeline(), candidateFor(), CANDIDATES, CandidateStrategyName, countBars(), daysAgoIso(), DEFAULT_DAILY_SYMBOLS (+14 more)

### Community 81 - "strategy-health.ts"
Cohesion: 0.18
Nodes (18): buildBaseConfig(), buildSweepVariants(), complexityPenalty(), defaultValidationRunner(), defaultWalkForwardConfig(), expandParameterGrid(), normalizeDate(), normalizeSymbols() (+10 more)

### Community 82 - "portfolio-allocation.test.ts"
Cohesion: 0.09
Nodes (20): base, benchmark, byDate, controls, dataFile, Day, [directory,calendarFile,key,host], eligible (+12 more)

### Community 83 - "order-telemetry.ts"
Cohesion: 0.14
Nodes (17): zod@^3.24.2, zod, NimRole, askCouncilModel(), CouncilModelClient, decisionSchema, enforceResearchGates(), extractJsonObject() (+9 more)

### Community 84 - "paper-execution-gate.ts"
Cohesion: 0.15
Nodes (20): aggregateBuckets(), AttributionInsight, AttributionRegime, BucketAccumulator, buildAttributionReport(), buildInsights(), ClassifiedTrade, classifyTradesByRegime() (+12 more)

### Community 85 - "backtest/relative-strength-rotation.ts"
Cohesion: 0.18
Nodes (20): BacktestResult, EventRiskLevel, DEFAULT_PROMOTION_GATES, PromotionGates, adaptRunResult(), buildEventContextLookupForTrades(), buildMacroRegimeLookupForTrades(), cleanOptionalGateNumbers() (+12 more)

### Community 86 - "strategy-gates.ts"
Cohesion: 0.19
Nodes (19): WalkForwardReport, allowedMacroRegimes(), average(), buildStrategyTournamentReport(), computeExposureTimePct(), countPositiveFolds(), emptyMacroPerformance(), evaluatePromotion() (+11 more)

### Community 87 - "prepareTrainingDataset"
Cohesion: 0.13
Nodes (13): baseInput, finding(), managerDecision(), MemoryReviewStorage, successfulClient(), assertChronologicalSplit(), assertNoEventLookahead(), filterEventsAsOf() (+5 more)

### Community 88 - "trainLogisticModel"
Cohesion: 0.17
Nodes (19): buildCandidateRules(), CandidateRule, candidateScoreRows(), chunkFolds(), classify(), formatMetrics(), main(), maxDrawdownFromPnl() (+11 more)

### Community 89 - "pairs-correlation.ts"
Cohesion: 0.20
Nodes (18): addDays(), applyEntrySlippage(), applyExitSlippage(), buildFoldWindows(), buildRaynerIndicatorBars(), dateOnly(), loadDailyBars(), makeEntryIso() (+10 more)

### Community 90 - "compilerOptions"
Cohesion: 0.14
Nodes (14): calculateHealthScore(), calculateStrategyHealthMetrics(), clamp(), DEFAULT_THRESHOLDS, determineDegradationReason(), determineStatus(), generateHealthRecommendations(), getAllStrategyHealthSnapshots() (+6 more)

### Community 91 - "Fail-Closed Paper Execution Gate"
Cohesion: 0.20
Nodes (18): getLatestDailyResearchReport(), buildEvidenceExportBundle(), bulletList(), EvidenceExportStorage, idList(), latestPaperValidationReports(), latestSweep(), latestTournament() (+10 more)

### Community 92 - "daily-etf-mean-reversion.ts"
Cohesion: 0.20
Nodes (17): activatePaperStrategy(), ActivatePaperStrategyInput, assertImmutableIbsActivation(), assertPaperCandidate(), assertPaperOnlyUser(), buildGateSnapshot(), buildPaperActivationConfig(), findStrategyEntry() (+9 more)

### Community 93 - "engine-worker.ts"
Cohesion: 0.19
Nodes (16): buildRelativeStrengthCandidates(), dailyReturns(), makeTrade(), mean(), movingAverage(), normalizeRelativeStrengthConfig(), OpenPosition, ProgressHandler (+8 more)

### Community 94 - "online-learning.ts"
Cohesion: 0.16
Nodes (17): actionPriority(), average(), buildRecommendation(), buildSignalGateRecommendationReport(), clampInt(), confidenceFor(), directionalReturnPct(), formatPct() (+9 more)

### Community 95 - "components.json"
Cohesion: 0.17
Nodes (14): calculateAgreement(), calculateStackingPrediction(), calculateVariance(), clamp(), createDefaultStackingModel(), DEFAULT_STACKING_WEIGHTS, generateStackingPrediction(), generateStackingRationale() (+6 more)

### Community 96 - "auth.ts"
Cohesion: 0.15
Nodes (19): assessConfiguredStrategyGate(), assessStrictMomentum(), createGateCounters(), DEFAULT_EXCLUDED_SYMBOLS, GATE_COUNTER_KEYS, GateCounterKey, GateCounters, GateDirection (+11 more)

### Community 97 - "canada-market-data.ts"
Cohesion: 0.16
Nodes (18): MlFeatureVector, KronosSignalCheck, KronosSnapshot, ReconstructedTradeFeatures, MlPrediction, SignalOpportunityShadowPrediction, StackingTrainingExample, persistRaynerSignalOnce() (+10 more)

### Community 98 - "UserRow"
Cohesion: 0.22
Nodes (19): buildCalibrationBuckets(), buildCalibrationReport(), buildCoefficientSummary(), buildDroppedFeatureNotes(), clamp(), computeAuc(), computeBrierScore(), dot() (+11 more)

### Community 99 - "strategy-evaluator.ts"
Cohesion: 0.19
Nodes (17): buildLiveReadinessReport(), candidateStatus(), evaluateCandidate(), findSweepVariant(), latestReportsByActivation(), LiveReadinessStorage, mergeStatus(), parseJson() (+9 more)

### Community 100 - "form.tsx"
Cohesion: 0.23
Nodes (16): average(), bucketMetrics(), durationMs(), eventLabels(), groupBy(), normalizeBrokerOrderTelemetry(), orderSlippageBps(), OrderTelemetryRebuildReport (+8 more)

### Community 101 - "backtest-rayner-rsi-pullback.ts"
Cohesion: 0.11
Nodes (18): Controlled Restart Runbook, Graceful Restart and Rollback Lifecycle, Pre-Restart Reconciliation Gate, Scheduled Engine Maintenance, Live-Readiness Governance and Evidence Audit, Fail-Closed Paper Execution Gate, Paper Outcome Validation and Drift Monitoring, Signal Shadow Learning and Gate Suggestions (+10 more)

### Community 102 - "vitest"
Cohesion: 0.17
Nodes (14): boundaries, construct(), [dataDirectory, existingDirectory, historicalCalendar, calendarDeps], getCboe(), main(), names, nullControl(), sha() (+6 more)

### Community 103 - "canada-indicators.ts"
Cohesion: 0.14
Nodes (12): vitest, canPromoteModelToLive(), modelControlsLiveEntries(), average(), buildPaperValidationReport(), ExpectedReplaySignal, PaperExecutionObservation, PaperValidationReport (+4 more)

### Community 104 - "market-regime.ts"
Cohesion: 0.21
Nodes (14): buildDailyNavCurve(), ibs(), isDailyEtfMeanReversionEntrySignal(), isDailyEtfMeanReversionExitSignal(), makeTrade(), MeanReversionConfig, MeanReversionStrategy, monthPositions() (+6 more)

### Community 105 - "data-layer.ts"
Cohesion: 0.22
Nodes (17): BacktestResultSummary, EventContextLabel, AttributedPaperTrade, PaperOutcomeDriftReport, PortfolioAllocationCandidate, bucket(), candidate(), driftReport() (+9 more)

### Community 106 - "research-backfill-earnings.ts"
Cohesion: 0.15
Nodes (11): clamp(), DEFAULT_CONFIG, detectModelDrift(), getLearningStatistics(), getModelAdaptationRecommendations(), getModelConfidence(), getModelPerformanceTrend(), getOnlineLearningConfig() (+3 more)

### Community 107 - "carousel.tsx"
Cohesion: 0.14
Nodes (14): assessStrategyCompatibility(), BLOCK_MEAN_REVERSION_IN_UNCERTAIN, calculateAdx(), calculateAtr(), classifyMarketRegime(), createDefaultMultipliers(), DEFAULT_LOOKBACK, getRegimePositionSizeMultiplier() (+6 more)

### Community 108 - "weight-recommender.ts"
Cohesion: 0.24
Nodes (16): dayDiff(), EarningsPhase, eventContextLabels(), eventType(), EventWindowFlags, getEventsAsOf(), getEventWindowFlagsAsOf(), getNearestEarningsEventAsOf() (+8 more)

### Community 109 - "training-generator.ts"
Cohesion: 0.12
Nodes (16): aliases, components, hooks, lib, ui, utils, rsc, $schema (+8 more)

### Community 110 - "risk-parity.ts"
Cohesion: 0.21
Nodes (14): fetchAlphaVantageEarningsCalendar(), BackfillEarningsInput, fetchWithBackoff(), inRange(), isRateLimitMessage(), lookbackDateRange(), main(), NON_EARNINGS_SYMBOLS (+6 more)

### Community 112 - "news-aggregator.ts"
Cohesion: 0.21
Nodes (13): buildCookie(), clearSessionCookie(), createSessionExpiry(), Express, Request, generateSessionToken(), parseCookies(), readSessionToken() (+5 more)

### Community 113 - "run-manager.ts"
Cohesion: 0.27
Nodes (14): atr(), average(), baseFeatures(), buildBreakoutSignal(), buildCanadaPriceSnapshot(), buildCanadaStrategySignals(), buildMeanReversionSignal(), buildMomentumSignal() (+6 more)

### Community 114 - "BacktestRunRow"
Cohesion: 0.17
Nodes (13): Carousel, CarouselApi, CarouselContent, CarouselContext, CarouselContextProps, CarouselItem, CarouselNext, CarouselOptions (+5 more)

### Community 115 - "earnings-calendar.ts"
Cohesion: 0.18
Nodes (12): AttributionReport, StrategyRegimeBucket, clamp(), clampNumber(), computeRecommendation(), generateWeightRecommendations(), normalizeCurrentRegime(), normalizeWeights() (+4 more)

### Community 116 - "CanadaPaperTradeRow"
Cohesion: 0.23
Nodes (14): buildTrainingNimCacheKey(), clamp(), classifyTradeQuality(), extractTrainingTrades(), generateTrainingData(), generateTrainingDataFromRun(), numericFeature(), parseTrainingSourceRun() (+6 more)

### Community 117 - "ShadowEvaluationRow"
Cohesion: 0.20
Nodes (12): clampInt(), DEFAULT_STATUSES, getSignalShadowScheduler(), Labeler, readSignalShadowSchedulerConfigFromEnv(), SignalShadowSchedulerConfig, SignalShadowSchedulerState, splitCsv() (+4 more)

### Community 118 - "model-selector.ts"
Cohesion: 0.20
Nodes (12): calculateRiskMetrics(), calculateRiskParityAllocation(), calculateRiskParityWeights(), DEFAULT_STRATEGIES, generateRiskParityRationale(), getRiskParityPositionSize(), getStrategyRiskMetrics(), getStrategyRiskParityWeight() (+4 more)

### Community 119 - "pipeline-status.ts"
Cohesion: 0.18
Nodes (10): DataFreshnessReport, detectStaleBars(), envFlag(), eventIsUsableAsOf(), fetchFromEnabledProvider(), getResearchProviderConfig(), hasEnv(), ResearchEventCategory (+2 more)

### Community 120 - "MlModelRow"
Cohesion: 0.24
Nodes (8): RaynerForwardObserverReport, getRaynerForwardObserverScheduler(), intValue(), RaynerForwardObserverScheduler, RaynerForwardObserverSchedulerConfig, RaynerForwardObserverSchedulerState, readRaynerForwardObserverSchedulerConfig(), startRaynerForwardObserverScheduler()

### Community 121 - "PaperStrategyActivationRow"
Cohesion: 0.16
Nodes (14): refreshSentimentBatch(), fetchCompanyNews(), FINNHUB_API_KEY, getNewsApiKeyHint(), getSentimentBatchDelayMs(), getSentimentBatchSize(), getSentimentTtlMs(), isNewsApiConfigured() (+6 more)

### Community 122 - "chart.tsx"
Cohesion: 0.26
Nodes (13): addIndicators(), addUtcDays(), BacktestSummary, dateOnly(), IndicatorBar, isEntrySignal(), main(), parseArg() (+5 more)

### Community 123 - "SignalMlModelRow"
Cohesion: 0.22
Nodes (3): BacktestRunKind, BacktestRunRow, InsertBacktestRun

### Community 124 - "feature-engineering.ts"
Cohesion: 0.24
Nodes (13): CanadaMarketDataProvider, CanadaBar, CanadaPriceSnapshot, alphaVantageApiKey(), AlphaVantageDailyResponse, CachedCanadaBarsPayload, CanadaSnapshotResult, fetchAlphaVantageDailyBars() (+5 more)

### Community 125 - "labelPendingSignalOutcomes"
Cohesion: 0.22
Nodes (12): AlphaVantageQuarterlyEarnings, classifyEarningsGuidance(), EarningsCalendarFetchOptions, EarningsCalendarRecord, earningsEventTime(), EarningsGuidance, GuidanceInputs, mapEarningsRecordsToResearchEvents() (+4 more)

### Community 127 - "readiness-evaluator.ts"
Cohesion: 0.23
Nodes (9): calculateModelScore(), clamp(), generateModelSelectionRationale(), getModelPerformanceByRegime(), getModelSelectionRecommendations(), ModelPerformanceByRegime, ModelSelection, selectBestModel() (+1 more)

### Community 128 - "dashboard-ml-summary.ts"
Cohesion: 0.16
Nodes (14): adjustSignalForTradeContext(), backfillTradeFeatures(), buildBackfillCacheContext(), classifyReconstructionQuality(), fetchCryptoGroupedBars(), fetchStockGroupedBars(), getHistoricalSeriesForTrade(), logBackfillReport() (+6 more)

### Community 129 - "CircuitBreakerStateRow"
Cohesion: 0.25
Nodes (13): buildOutcomeLabelsForSignal(), getBarsForSignal(), labelPendingSignalOutcomes(), resolveSignalContext(), resolveSignalLabelMinAgeMinutes(), resolveSignalReferencePrice(), Args, formatPct() (+5 more)

### Community 130 - "EnsemblePredictionRow"
Cohesion: 0.21
Nodes (11): buildResearchPipelineStatus(), daysAgoIso(), PipelineStorage, readyStrategy(), ResearchPipelineStatus, ResearchPipelineStrategy, summarizeBars(), BASE_RESEARCH_SYMBOLS (+3 more)

### Community 132 - "RegimeTransitionEventRow"
Cohesion: 0.26
Nodes (9): alignCloseSeries(), computePairCorrelationSnapshot(), mean(), PairCorrelationSnapshot, PairDefinition, pearson(), regressionBeta(), stdDev() (+1 more)

### Community 133 - "NewsSentiment"
Cohesion: 0.24
Nodes (11): ChartConfig, ChartContainer, ChartContext, ChartContextProps, ChartLegendContent, ChartStyle(), ChartTooltipContent, getPayloadConfigFromPayload() (+3 more)

### Community 134 - "StrategyAllocationHistoryRow"
Cohesion: 0.20
Nodes (3): LoadedSignalModelArtifact, InsertSignalMlModel, SignalMlModelRow

### Community 135 - "StrategyHealthMetricsRow"
Cohesion: 0.36
Nodes (11): buildCryptoFeatures(), buildFeatureVector(), buildFeatureVectorWithNim(), buildMacroFeatures(), clamp(), encodeBias(), MlPriceSnapshot, MlSignalContext (+3 more)

### Community 136 - "StrategyResearchStatusRow"
Cohesion: 0.33
Nodes (10): calculateKellyFraction(), calculateKellySizing(), clamp(), generateKellyRationale(), getPositionSize(), getRegimeKellyAdjustment(), getStrategyKellySizing(), getTradeStatistics() (+2 more)

### Community 137 - "TradeRationaleRow"
Cohesion: 0.31
Nodes (9): avgPnl(), daysSince(), evaluateLiveReadiness(), findLastProfitableWalkForward(), parseWalkForward(), profitFactor(), winRate(), LiveReadinessReport (+1 more)

### Community 147 - "strategy-validation-chain.ts"
Cohesion: 0.31
Nodes (8): clampInt(), clampNumber(), readShadowEvaluationMaintenanceDefaults(), runShadowEvaluationMaintenance(), SHADOW_MAINTENANCE_CONFIRMATION, ShadowEvaluationMaintenanceInput, ShadowEvaluationMaintenanceReport, ShadowEvaluationMaintenanceStats

### Community 148 - "ModelPromotionRow"
Cohesion: 0.18
Nodes (6): DailyResearchReportResult, DataQualityResult, LiveReadinessResult, PortfolioAllocationResult, InsertPortfolioOptimizationHistory, PortfolioOptimizationHistoryRow

### Community 149 - "ExternalBrokerPositionRow"
Cohesion: 0.31
Nodes (9): PublicContextBackfillReport, PublicContextSource, getPublicContextScheduler(), intValue(), PublicContextSchedulerConfig, PublicContextSchedulerState, readPublicContextSchedulerConfig(), splitCsv() (+1 more)

### Community 150 - "AgentReward"
Cohesion: 0.24
Nodes (7): getStockTicks(), StreamTick, attachChartWebSocket(), CHART_WS_PATH, midFromTick(), CHART_PAGE_SYMBOLS, ChartPageSymbol

### Community 151 - "MlRuntimeConfigRow"
Cohesion: 0.24
Nodes (10): applyNimFeatureScaler(), applyNimFeatureScalerToSamples(), buildNimFeatureScaler(), buildNormalizationStats(), deduplicateTrainingTrades(), isFiniteNumber(), pearsonCorrelation(), prepareTrainingDataset() (+2 more)

### Community 153 - "defaultCandidateDates"
Cohesion: 0.28
Nodes (6): NormalizedInput, PUBLIC_CONTEXT_SOURCES, PublicContextBackfillInput, arg(), main(), parseArgs()

### Community 154 - "research-signal-shadow.ts"
Cohesion: 0.36
Nodes (7): BacktestStrategy, SweepInput, main(), parseGrid(), parseSweepArgs(), readArg(), scriptPath

### Community 155 - "PaperOrderTelemetryRow"
Cohesion: 0.28
Nodes (3): buildFallbackRegimeSnapshot(), MarketRegimeSnapshot, RegimeStateRow

### Community 159 - "SidebarContextProps"
Cohesion: 0.39
Nodes (9): averageOf(), computeRecentTradeRate(), isWinningTrade(), mostCommonModel(), resolveTradeTime(), summarizeByStrategy(), summarizeFeatureInsights(), summarizeHistoricalMlPerformance() (+1 more)

### Community 160 - "Source-Aware Research Data Ingestion"
Cohesion: 0.33
Nodes (7): beatsBaseline(), finite(), STRATEGY_VALIDATION_CHAIN_THRESHOLDS, StrategyValidationChain, StrategyValidationChainDecision, passingChain, validateStrategyValidationChain()

### Community 167 - "deploy-app.sh"
Cohesion: 0.43
Nodes (7): addDays(), diffUtcCalendarDays(), parseOccOptionSymbol(), pickClosestAtmOption(), PickedOption, startOfUtcDay(), utcYmd()

### Community 168 - "drizzle-orm"
Cohesion: 0.43
Nodes (5): strategy_evaluations, strategy_evaluations_evaluated_at_idx, strategy_evaluations_strategy_idx, strategy_evaluations_user_evaluated_at_idx, strategy_evaluations_user_strategy_idx

### Community 169 - "express-session@^1.18.1"
Cohesion: 0.43
Nodes (7): buildFallbackFeatureSnapshot(), buildReplaySummaryRow(), buildSignalReplayDetail(), parseFeatureSnapshot(), parseJsonRecord(), parseOutcomeSummary(), parseShadowSnapshot()

### Community 170 - "input-otp"
Cohesion: 0.38
Nodes (5): PRELIVE_CHECKLIST_LABELS, PreLiveValidationChecklist, PreLiveValidationDecision, complete, validatePreLiveChecklist()

### Community 172 - "passport-local@^1.0.0"
Cohesion: 0.48
Nodes (6): approxEqual(), assertExpectedExternalPositions(), EXTERNAL_POSITIONS, main(), normalizeSymbol(), STALE_TRADE_IDS

### Community 173 - "@radix-ui/react-context-menu"
Cohesion: 0.38
Nodes (6): EARNINGS_GUARD_HOURS, EarningsGuardResult, earningsRiskCache, isEarningsRisk(), isoDate(), normalizeSymbol()

### Community 174 - "@radix-ui/react-menubar"
Cohesion: 0.43
Nodes (7): getPrimaryMarketRegime(), parseEnvInt(), persistPrimaryMarketRegime(), refreshAllRegimes(), refreshIntradayRegimeBars(), seedHistoricalBars(), upsertRegimeBar()

### Community 175 - "@radix-ui/react-toast"
Cohesion: 0.33
Nodes (6): closeTo(), deriveTrainingFeatures(), getMissingFeatureDefault(), normalizeStrategy(), parseFeatureTrade(), readNumericFeature()

### Community 176 - "tailwindcss-animate@^1.0.7"
Cohesion: 0.40
Nodes (5): Nginx HTTPS Reverse-Proxy Posture, Oracle Cloud Free Tier Deployment, Oracle Runtime Stack, Daily SQLite Backup Cron, Oracle Free Tier Deployment Path

### Community 177 - "earnings-drift.ts"
Cohesion: 0.40
Nodes (3): PublicContextClient, PublicContextFetchResult, InsertResearchEvent

### Community 178 - "strategies/opening-range-breakout.ts"
Cohesion: 0.80
Nodes (4): main(), parseArgs(), readArg(), readNumber()

### Community 180 - "strategies/relative-strength-rotation.ts"
Cohesion: 0.50
Nodes (4): No-Lookahead Availability Semantics, Source-Aware Research Data Ingestion, Strategy Research and Validation Suite, Research-First Strategy Validation Workflow

### Community 184 - "postcss.config.js"
Cohesion: 0.67
Nodes (3): @esbuild-kit/esm-loader, overrides, drizzle-kit

## Knowledge Gaps
- **14 isolated node(s):** `RFC-7692`, `React SPA Entry Shell`, `Perplexity Computer`, `Python ML Sidecar Runtime Dependencies`, `Scheduled Engine Maintenance` (+9 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 1534 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **61 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `IStorage` connect `backtest-dmc-levels.ts` to `routes.ts`, `package.json`, `IStorage`, `analytics.tsx`, `model-training.ts`, `startTradingEngine`, `storage.ts`, `performance.ts`, `sentiment-scorer.ts`, `tournament.ts`, `portfolio-allocation.ts`, `public-context-backfill.ts`, `paper-outcome-drift.ts`, `tradingview-hybrid.ts`, `historical-fetcher.ts`, `ensemble-predictor.ts`, `canada-paper-trading.ts`, `nim-client.ts`, `scheduled-engine-maintenance.ts`, `torontoTodayYmd`, `live-readiness.ts`, `data-quality.ts`, `sweep-recovery.ts`, `App.tsx`, `signal-shadow-report.ts`, `getStockBarsRange`, `fetchAndCachePrices`, `trend-following-pullback.ts`, `stacking-learner.ts`, `strategy-pipeline.ts`, `paper-activation.ts`, `tuning-config.ts`, `backtest/opening-range-breakout.ts`, `signal-gate-recommendations.ts`, `strategy-health.ts`, `backtest/relative-strength-rotation.ts`, `prepareTrainingDataset`, `Fail-Closed Paper Execution Gate`, `daily-etf-mean-reversion.ts`, `online-learning.ts`, `strategy-evaluator.ts`, `form.tsx`, `weight-recommender.ts`, `strategy-allocator.ts`, `ShadowEvaluationRow`, `pipeline-status.ts`, `MlModelRow`, `SignalMlModelRow`, `kelly-sizer.ts`, `EnsemblePredictionRow`, `ModelPerformanceHistoryRow`, `RegimeTransitionEventRow`, `StrategyAllocationHistoryRow`, `MarketRegimeSnapshot`, `StrategyTournamentRunRow`, `SessionRow`, `Portfolio`, `ExternalDataCacheRow`, `StrategyEvaluationRow`, `buildSignalReplayDetail`, `research-data-quality.ts`, `paper-validation.ts`, `strategy-validation-chain.ts`, `ModelPromotionRow`, `ExternalBrokerPositionRow`, `SignalGateRecommendationActionRow`, `PaperOrderTelemetryRow`, `resolve-reconciliation-discrepancies.ts`, `earnings-guard.ts`, `Oracle Cloud Free Tier Deployment`, `@radix-ui/react-aspect-ratio`, `@radix-ui/react-collapsible`, `overrides`, `Perplexity Computer`, `backup-sqlite.sh`, `bootstrap-ubuntu.sh`, `@jridgewell/trace-mapping@^0.3.25`, `earnings-drift.ts`?**
  _High betweenness centrality (0.057) - this node is a cross-community bridge._
- **What connects `RFC-7692`, `React SPA Entry Shell`, `Perplexity Computer` to the rest of the system?**
  _14 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `cn` be split into smaller, more focused modules?**
  _Cohesion score 0.02462475295123124 - nodes in this community are weakly interconnected._
- **Why does `vitest` connect `canada-indicators.ts` to `DbStorage`, `analytics.tsx`, `model-training.ts`, `charts.tsx`, `startTradingEngine`, `storage.ts`, `strategy-validation-chain.ts`, `currentEngineUserId`, `ExternalBrokerPositionRow`, `performance.ts`, `research-signal-shadow.ts`, `alpaca-market-stream.ts`, `Source-Aware Research Data Ingestion`, `devDependencies`, `live-readiness.test.ts`, `macro-regime.ts`, `macro-backfill.ts`, `paper-outcome-drift.ts`, `input-otp`, `tradingview-hybrid.ts`, `evidence-export.ts`, `ensemble-predictor.ts`, `canada-paper-trading.ts`, `nim-client.ts`, `scheduled-engine-maintenance.ts`, `torontoTodayYmd`, `cleanup.ts`, `live-readiness.ts`, `data-quality.ts`, `evidence-diff.ts`, `sweep-recovery.ts`, `App.tsx`, `engine-manager.ts`, `signal-shadow-report.ts`, `fetchAndCachePrices`, `trend-following-pullback.ts`, `stacking-learner.ts`, `daily-report.ts`, `strategy-pipeline.ts`, `ibs-daily-mean-reversion.ts`, `tuning-config.ts`, `strategy-research-council.ts`, `strategy-attribution.ts`, `backtest/opening-range-breakout.ts`, `strategy-health.ts`, `order-telemetry.ts`, `backtest/relative-strength-rotation.ts`, `strategy-gates.ts`, `prepareTrainingDataset`, `pairs-correlation.ts`, `Fail-Closed Paper Execution Gate`, `daily-etf-mean-reversion.ts`, `engine-worker.ts`, `online-learning.ts`, `form.tsx`, `market-regime.ts`, `data-layer.ts`, `weight-recommender.ts`, `risk-parity.ts`, `news-aggregator.ts`, `ShadowEvaluationRow`, `pipeline-status.ts`, `labelPendingSignalOutcomes`?**
  _High betweenness centrality (0.039) - this node is a cross-community bridge._
- **Should `trading-engine.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.01612151709999068 - nodes in this community are weakly interconnected._
- **Why does `cn()` connect `cn` to `pre-restart-check.ts`, `schema.ts`, `NewsSentiment`, `MemStorage`, `kronos-sidecar/app.py`, `bar-backfill.ts`, `BacktestRunRow`, `execution-cost-model.ts`?**
  _High betweenness centrality (0.036) - this node is a cross-community bridge._
- **Should `dashboard.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.027639579878385848 - nodes in this community are weakly interconnected._