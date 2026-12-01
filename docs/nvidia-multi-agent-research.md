# NVIDIA Multi-Agent Strategy Research

Updated: 2026-11-30

## Purpose

The bot can use NVIDIA-hosted models as a research team inspired by TradingAgents,
without allowing an LLM to place orders or override deterministic risk controls.

The intended flow is:

```text
Point-in-time market/news/macro/fundamental data
  -> deterministic feature snapshots
  -> backtest and bounded parameter sweep
  -> walk-forward validation
  -> NVIDIA research council
  -> deterministic tournament gates
  -> human paper-review decision
  -> paper execution telemetry and drift validation
```

An LLM recommendation is evidence commentary, not a trading signal. Passing the
council never enables a strategy, changes a portfolio weight, or submits an order.

## Implemented foundation

- NVIDIA NIM uses the OpenAI-compatible `https://integrate.api.nvidia.com/v1` API.
- Model roles are configurable through `NIM_SENTIMENT_MODEL`,
  `NIM_REASONING_MODEL`, `NIM_GENERAL_MODEL`, and `NIM_CODE_MODEL`.
- Defaults no longer reference the deprecated Kimi K2 and DeepSeek v3.2 free endpoints.
- Historical NIM replay fails closed unless explicitly enabled after point-in-time
  provenance exists.
- Current/live NIM prefetch is no longer allowed to contaminate historical backtests.
- `POST /api/research/nim-council` runs a typed, research-only council.
- `fast` mode runs technical, context, and risk analysts in parallel, followed by
  one research-manager synthesis.
- `deep` mode adds an evidence-based bull/bear debate before synthesis.
- Structured parsing fails closed and returns `reject` when model responses are
  missing or invalid.
- Deterministic data-quality, walk-forward, and tournament gates can downgrade a
  model recommendation.
- Every response reports `executionAuthority: "none"`.

## Council request example

```json
{
  "strategyName": "ibs_010",
  "hypothesis": "Daily ETF mean reversion after a low internal bar strength close.",
  "mode": "fast",
  "evidenceAsOf": "2026-06-24T00:45:09.522Z",
  "metrics": {
    "totalTrades": 836,
    "winRate": 0.6447,
    "profitFactor": 1.62,
    "maxDrawdownPct": 0.0201,
    "positiveWalkForwardFolds": 8,
    "totalWalkForwardFolds": 8
  },
  "gates": {
    "dataQualityPassed": true,
    "walkForwardPassed": true,
    "tournamentPassed": true,
    "paperValidationPassed": false
  },
  "context": {
    "symbols": ["SPY", "QQQ", "IWM"],
    "marketRegimes": ["unknown"]
  }
}
```

The caller must supply timestamped evidence. The council is instructed not to
invent prices, filings, headlines, or performance results.

## How learning should work

Do not let agents rewrite live strategy code or continuously tune production
thresholds. Use a controlled evidence loop:

1. An agent proposes a hypothesis or bounded configuration grid.
2. The deterministic sweep runner tests only allow-listed parameters.
3. Walk-forward and random-entry controls reject overfit variants.
4. The council explains evidence and missing data.
5. The tournament decides whether a variant can become a paper candidate.
6. Paper fills, costs, rejects, and outcome drift are captured.
7. The result becomes research memory for later retrieval.

The next persistence layer should add `agent_research_runs`, agent findings, prompt
and model versions, source-event IDs, and a content hash of the evidence bundle.
NVIDIA embedding and reranking models can then retrieve comparable past experiments.
This is safer and more auditable than fine-tuning a language model directly on the
bot database or allowing self-modifying live behavior.

## Data sources

The `public-apis` repository is a discovery catalog, not a data-quality guarantee.
Every provider still needs an adapter, timestamp semantics, rate-limit handling,
cache policy, and no-look-ahead tests.

### Already present

| Source | Current use | Recommendation |
|---|---|---|
| Alpaca | Broker, snapshots, intraday and historical bars | Keep as execution truth and primary intraday source. |
| Yahoo | Adjusted daily research bars | Keep as the validated long-history daily source; never silently blend providers. |
| Finnhub | Company news and earnings | Keep, but persist article publication/availability time before historical use. |
| FRED | Macro regime inputs | Keep and extend to vintage-aware ALFRED data for historical research. |
| CoinGecko | Crypto market context | Keep as advisory context, not execution pricing. |
| Alpha Vantage | Optional research/events and Canadian data | Use only where coverage and limits are acceptable. |

### Highest-value additions

| Source | What it adds | Storage/use |
|---|---|---|
| SEC EDGAR submissions and Company Facts | 10-K/10-Q fundamentals, 8-K events, Form 4 insider filings | Store filing events in `research_events` using SEC acceptance time as `available_at`; derive slow fundamental features. |
| ALFRED/FRED vintages | What macro data was actually known at each historical date | Replace revised-series look-ahead with vintage-aware snapshots. |
| GDELT DOC 2.0 | Broad global news volume, themes, geography, and trend context | Cache normalized articles/events, deduplicate, map cautiously to symbols/sectors, and use as regime/event context. |
| Official BLS/BEA release calendars | Precise macro release timing and revisions | Store calendar and release observations as timestamped economic events. |
| CFTC Commitments of Traders | Weekly positioning for futures-sensitive assets | Add only for medium-horizon regime features; account for publication lag. |

SEC EDGAR should be the first new adapter because it is authoritative, free, requires
no API key for public submissions/company facts, and supplies timestamped fundamental
events that the current research database lacks.

GDELT should be second. It broadens trend and geopolitical context, but it is noisy
and should be filtered and summarized before being shown to the council.

## What not to do

- Do not send raw five-gigabyte databases to an LLM.
- Do not use current headlines in a historical replay.
- Do not treat an LLM confidence score as calibrated probability.
- Do not let an agent create arbitrary executable strategy code and deploy it.
- Do not use public-API availability as proof of licensing, reliability, or market-data quality.
- Do not promote any model or strategy on in-sample results.
- Do not promise profitability; require forward paper evidence and observed costs.

## Next implementation stages

1. Add persistent council runs and evidence hashes.
2. Connect council input to completed backtest/tournament IDs instead of accepting
   manually copied metrics.
3. Add an SEC EDGAR point-in-time event adapter and tests.
4. Add vintage-aware ALFRED macro backfill.
5. Add GDELT as cached research context with deduplication and source scoring.
6. Add NVIDIA embedding/reranking for research-memory retrieval.
7. Add a dashboard panel for council findings, evidence links, model versions, and cost.
8. Run IBS 0.10 through the full chain before considering paper activation.
