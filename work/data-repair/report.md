# Historical SIP repair and forward paper research

Date: 2026-12-21. Laptop LAPTOP-KDHER7C1 is reachable by verified SSH. The original database stays on the laptop and was accessed read-only. On the desktop, the new canonical source `alpaca_sip_raw` contains 404,118 regular-session five-minute bars across SPY, QQQ and IWM from 2020-01-02 through 2026-11-30.

## Repair verification

| Symbol | Scheduled sessions | Verified complete sessions | Canonical bars |
|---|---:|---:|---:|
| SPY | 1,737 | 1,733 | 134,706 |
| QQQ | 1,737 | 1,733 | 134,706 |
| IWM | 1,737 | 1,733 | 134,706 |

All four missing dates are March 9, 12, 16 and 18, 2020, documented market-wide circuit breaker sessions. No artificial bars were inserted. The verification rerun excluded those known halts, found zero unexplained gaps, fetched zero bars, and made zero upserts. Source: [NYSE Market-Wide Circuit Breaker Working Group report](https://www.nyse.com/publicdocs/nyse/markets/nyse/Report_of_the_Market-Wide_Circuit_Breaker_Working_Group.pdf).

The laptop's compact SPY summary from its Alpaca cache contained 601 complete regular sessions in 2022–2025, compared with all 1,003 scheduled sessions in canonical data; 578 laptop sessions also had a complete previous session. Among the 601 same-date observations, median absolute open/close price difference was 0.70 bps, three opens differed by more than 10 bps, and zero closes did. Legacy timestamps and feed/adjustment provenance remain uncertain. The laptop summary excludes half-days.

The original append-only intraday backfill can skip internal gaps. The new repair path validates each session against the XNYS calendar, handles daylight-saving and early closes, explicitly requests historical SIP/raw, writes only complete independently verified sessions, and records each left-labelled bar as available at its end. It runs against its own canonical source rather than overwriting legacy Alpaca/IEX rows. It preserves failed/missing sessions for retry. Historical data availability at end of bar is the research convention; a delayed live feed can arrive later.

Reproduce:

```powershell
npx.cmd tsx server/scripts/repair-intraday-sessions.ts <calendar-json> <report-json> SPY,QQQ,IWM
npx.cmd tsx work/data-repair/screen.ts <calendar-json> <evidence-json> <allocation-evidence-directory>
```

Generate XNYS calendar using `work/data-repair/build_calendar.py` and exchange_calendars 4.13.4. The calendar SHA256 was `2a0cffd33af359a74cdec8a017134439faf4bc79cde060f53592758d5c9926bf`; canonical OHLCV fingerprint `1794ff068ff1fff95911de3685863b004f021ad69689780448ccee2d856e3920`. Detailed repair and screen artifacts live in the external Codex workspace `work/data-repair/`. SQLite and market data stay outside Git.

## Strategy evidence

| Fixed candidate | Historical trades | Net return | Stress return | PF | 2026 holdout | Decision |
|---|---:|---:|---:|---:|---:|---|
| SPY overnight-gap replication | 227 | −42.72% | −63.69% | 0.187 | −3.99% | Reject |
| First-half-hour selloff reversal | 98 | +2.78% | −3.72% | 1.119 | −3.09% | Reject |
| Overnight decline reversal | 680 | −33.63% | −58.01% | 0.651 | +8.42% | Reject |
| Cboe VIX3M > VIX weekly SPY | 635 | −0.07% | −36.13% | 0.9995 | −4.89% | Reject |
| Cboe positive variance premium weekly SPY | 559 | +5.99% | −28.50% | 1.0453 | −2.46% | Reject |

The first three use 2020–2025 and the final two use 2013–2025, each followed by the separate January–November 2026 holdout. The overnight decline reversal improved in 2026 (PF 2.142 base, 1.348 stress; +3.27% stress), but all three earlier blocks lost money. The historical complete-day filter can introduce hindsight, especially if a scheduled entry would have encountered a halt; the strict coverage gate remains false and no missing bars were fabricated. Raw overnight PnL omits distributions. The overnight payoff at 2026's holdout does not justify retuning on that same holdout. The NVIDIA council persisted a reject review (key `7995b71ad081`, all roles available), explicitly citing historical negative expectancy; a suggested recovery of halt-period bars is infeasible because trading was halted. Weekly method details: `work/strategy-next-agent/report.md`.

## Forward local paper portfolio

The Rayner RSI pullback rule is now running in a local research-only paper sandbox, presented on the backtest page. Starting cash $10,000; one modeled share per SPY, QQQ, IWM; 10 bps slippage plus $0.50 commission per fill. Strategy decisions use vetted adjusted Yahoo daily closes and the broker calendar; simulated fills/marks use independently validated raw SIP regular-session prices. Signals recorded before the next session open, with no broker client order calls. Positions, pending orders, fills, cash, equity, realized P&L and signals are persisted as an idempotent research-event snapshot per session. The scheduler checks hourly after 17:00 Eastern, then exits early if that session is recorded. No retrospective signals are generated after outages. Existing pending fills can be marked using the originally scheduled session. Dividends are omitted; sudden raw price gaps halt the simulation for review rather than applying an unverified split adjustment.

First snapshot on 2026-12-21: equity and cash $10,000, 0 pending orders, 0 positions, 0 trades. RSI readings SPY 58.30, QQQ 60.86, IWM 51.49; all above entry threshold, so no signal. Repeat run reused exactly the same snapshot. This portfolio is a prospective experiment with an insufficient prior sample for broker-paper activation. The broker-paper activation table remains empty and actual trading-engine boot is disabled.

## Data source research

- [Alpaca historical data](https://docs.alpaca.markets/us/reference/stockbars) and [FAQ](https://docs.alpaca.markets/us/docs/market-data-faq): historical SIP, pagination, raw/adjusted variants, free rate limits; confirmed usable on this account.
- [Cboe historical volatility indexes](https://www.cboe.com/tradable_products/vix/vix_historical_data/): direct daily CSV used for the two weekly strategies.
- [FRED/ALFRED vintages](https://fred.stlouisfed.org/docs/api/fred/realtime_period.html): point-in-time macro; use verified publication timestamps, not observation-date labels.
- [SEC EDGAR](https://www.sec.gov/search-filings/edgar-application-programming-interfaces): filings tied to acceptance timestamps.
- [Historical S&P 500 membership](https://github.com/fja05680/sp500): effective membership dates; delisted price history still needed before broad stock rotation.
- [Kenneth French Data Library](https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/data_library.html): benchmark factors and risk-free series.
- [Databento](https://databento.com/stocks): historical-data credit backup; estimate costs and licensing if needed. No paid service used.
