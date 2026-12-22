# Paper candidate research and actual Alpaca benchmark

December 21–22, 2026. Five frozen active-strategy screens, an actual paper-account benchmark, and recovery from a competing laptop engine.

## ETF pullbacks

Verified 5,512 XNYS sessions for each of twelve ETFs from 2005 through November 2026. Historical test 2007–2025; separate January–November 2026. Costs 10 bps/side plus $1 per order, stress 20 bps. No look-ahead, four concurrent positions maximum and two daily entries. Each rule was fixed before replay.

| Rule | Historical trades | Return | PF | Sharpe | Max DD | Stress return | 2026 return |
|---|---:|---:|---:|---:|---:|---:|---:|
| Rayner, own + SPY SMA200 | 229 | +25.19% | 1.602 | .311 | 8.17% | +11.61% | −2.38% |
| Connors RSI2 <5 | 642 | +13.01% | 1.115 | .135 | 14.25% | −18.18% | +3.18% |
| Connors RSI2 <10 | 1,142 | +23.82% | 1.127 | .188 | 20.74% | −30.52% | +3.70% |

All failed matched timing and SPY benchmark gates (SPY Sharpe .613), and none passed the complete stress/holdout/sample criteria. Repaired SIP execution cross-check used 5,199 actual complete regular-session observations with a mean absolute adjusted opening-price discrepancy of 1.68 bps versus Yahoo; the four 2020 market-halt dates remained excluded. On the three-ETF SIP subset, Connors 5 PF was 1.770 and Connors 10 PF 1.563, conditional subset diagnostics rather than independent selection or promotion. Raw prices are scaled to same-day adjusted close solely for historical execution cross-check; actual paper fills are raw broker prices.

## Defensive allocation

Two published-family adaptations, with 50% fixed cash reserve, monthly next-open trading and actual delta rebalances. 2009–2025 has 204 monthly return cycles; 2026 holdout has 11. Compare monthly portfolio-return PF (not individual trade PF), daily NAV Sharpe, and circular-shift timing controls.

| Rule | Historical return | Monthly PF | Daily Sharpe | Max DD | Stress return | 2026 return |
|---|---:|---:|---:|---:|---:|---:|
| VAA-G4 | +62.94% | 1.673 | .508 | 11.54% | +42.59% | +1.44% |
| PAA-CPR | +52.34% | 1.838 | .618 | 7.23% | +43.47% | +7.43% |
| Static 30% SPY/20% AGG/50% cash | +129.83% | 2.151 | .940 | 11.11% | +129.14% | +2.14% |

VAA and PAA both passed absolute profit, drawdown, stress, consistency and holdout checks, but underperformed buy-and-hold and the static comparator on Sharpe and missed matched timing thresholds. No active strategy qualified. Static comparator holdout stress return +2.03%, PF 1.523; all four historical blocks positive; historical stress PF 2.145. SPY historical Sharpe .859. Static allocation is a predeclared baseline from the defensive protocol, with no timing-alpha claim.

NVIDIA council review of PAA rejected at 0.98 confidence, review key `0b85f2ea3422`, context and risk roles unavailable. It identified the static comparator as materially superior. The deterministic evidence remains authoritative.

## Actual Alpaca paper benchmark

User explicitly requested actual Alpaca paper. The static 30/20/50 allocation is a separately classified paper-control portfolio, with $1,000 initial research capital, $300 SPY and $200 AGG planned, remainder cash. Official production promotion gates remain intact. The dedicated runner checks the user paper flag, uses only the hard-coded Alpaca paper endpoint, persists order intents before submission, tags each order with a deterministic client ID, and verifies broker quantity versus research-owned fills before rebalancing. Monthly delta rebalancing is scheduled after the final completed session close with DAY regular-session orders; $1 minimum rebalance and $500 maximum buy per order. The trial uses actual paper fills and initial capital independent of unrelated account positions. Portfolio cash ledger currently omits dividends and is provisional until dividend attribution is added; historical adjusted data includes distributions. No live execution.

The December 21 initial orders were accepted for December 22 regular trading, then both filled. A laptop engine still using the same account imported the SPY position as recovered/external and closed it after 30 minutes, confirmed by its logs and broker fill. Benchmark halted on the exact ownership discrepancy. User authorized stopping the US laptop trading engine. The laptop's web app was restarted with `TRADEBOT_SKIP_ENGINE_BOOT=1` and `OPS_ENGINE_MAINTENANCE_ENABLED=false`; logs confirmed both. SSH, database, keepalive and separate India app remained available. The verified external exit was reconciled to the research ledger, and a replacement SPY order was submitted with a different deterministic ID.

Verified December 22 at 11:08 Eastern:

- SPY initial filled 0.411593606 shares at $728.85; external exit at $726.656, research realized loss about $0.90.
- AGG held 2.09721057 shares at $95.36.
- Restored SPY filled 0.412204669 shares at $727.066 for $299.71 planned notional.
- Cash $499.41, marked research equity approximately $999.05, monitor status `monitoring`; no outstanding benchmark orders.

Desktop dashboard restarted and paper benchmark monitor armed every 15 minutes. A separate Windows keepalive task checks every 15 minutes and relaunches the desktop dashboard with engine boot disabled if it is down. Independent restart verified dashboard HTTP 200, paper monitor running, and both benchmark positions reconciled. Local Rayner model sandbox remains a separate internal simulation. Actual active-signal promotions are still zero.

## Reproduction and rate-limit handoff

External Codex workspace `work/paper-candidate/` holds validated price snapshots and full evidence. Scripts live here. Re-run `run.ts` and `allocation.ts` using the existing 2005–2025 XNYS calendar and repaired 2020–2026 calendar. Snapshot hashes:

- Twelve ETF adjusted data: `10cafd8ad2a22725c24ae9664747ae638c205fd9b4772223d00e864e69a5e6da`
- Protective asset data: `9408024b7d094ddfc2089d27bd4235729c21102624a1512a119c8a256db37396`
- Admitted complete benchmark artifact: `247401eb4308e0e52dc1f646fb9bd4cb198040ac49b63bafc9c57cf0f9be48eb`

Usage-aware local Codex continuation heartbeat created every two hours. It checks shared account usage before doing research, checkpoints at 80%, and is instructed to schedule after the actual reported reset when constrained; it stops once an independent signal-based strategy qualifies and is running on Alpaca paper, or the user requests cancellation. Existing data and council reviews are reused. No credits purchased.

Sources: [Connors RSI2](https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/rsi-2), [Rayner RSI](https://www.youtube.com/watch?v=cjoEGsB7ph4), [VAA](https://allocatesmartly.com/vigilant-asset-allocation-dr-wouter-keller-jw-keuning/), [PAA](https://allocatesmartly.com/protective-asset-allocation/), [Alpaca order lifecycle](https://docs.alpaca.markets/us/docs/orders-at-alpaca), [fractional trading](https://docs.alpaca.markets/us/v1.1/docs/fractional-trading).
