# NIM And ML Decision Path

Generated on 2026-06-12.

## Decision

Use Option B for now: remove ML/NIM from the execution gate and keep shadow/logging mode active.

The current local ML evidence does not justify gating trades:

- Logistic holdout AUC is approximately 0.50.
- Signal-opportunity model AUC is below random.
- Probability buckets are not producing positive realized P&L.
- Clear signal labels are too sparse to trust aggressive model decisions.
- NIM is not configured with an API key in the active environment.

With that evidence, a more complex model or external inference service is more likely to amplify noise than create edge.

## Runtime Stance

The active ML runtime config has been set to:

- `ml_role = logging_only`
- `shadow_mode_enabled = 1`

The engine still computes and stores ML/shadow telemetry, but ML probability no longer blocks entries through EV floors, momentum ML floors, or model `allow/skip` decisions unless `ml_role` is explicitly changed back to `gate`.

## NIM Reconsideration Gate

NIM should only return to the decision path if all of the following are true:

1. A NIM API key is available and configured.
2. Request batching and short-window caching are enabled.
3. NIM-derived features improve holdout AUC above 0.55.
4. The improvement survives walk-forward validation.
5. The features are interpretable enough to explain why they should generalize.

## Feature Engineering Direction

Before testing NIM again, improve local feature quality. Better candidates include:

- Relative strength versus sector and market, not absolute momentum.
- Volume profile anomalies, not raw volume alone.
- Options flow imbalance and put/call ratio shifts.
- Cross-asset context such as yields, credit spreads, VIX and VIX futures term structure.
- Time-of-day and session-specific seasonality.

These should go through the same evidence chain as strategies: backtest, walk-forward, tournament, then paper activation gate.
