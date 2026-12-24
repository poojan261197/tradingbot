# NIM trade judge protocol

Frozen 2026-12-24. The worker reports no judge calls or verdicts before the freeze. This experiment uses forward shadow evidence only and allocates zero retrospective checks.

## Role and candidate source

The judge returns keep or veto, a confidence from 0 to 1 and a one-line reason. Veto labels belong only to the experiment. The judge is shadow-only, fail-open and default-off behind `NIM_JUDGE_ENABLED`. It cannot place, size, block or delay any paper or live order, call Alpaca, or change a promotion gate. Review and explicit user approval are required before any deployment or later change in authority.

Use the persisted shadow signal stream represented in `server/ml/signal-shadow-report.ts`, with the scheduler providing outcome resolution. Capture each newly recorded `candidate` once at its original decision timestamp using its stable signal ID. Capture asynchronously through a separate read-only consumer with a separate judge result store. Use only the initial decision snapshot. Resolved signals, later status changes, historical rows and execution-blocked or filtered rows cannot generate judge requests. The read-only trade board shows every enrolled candidate, verdict or skip reason, confidence, reason and eventual outcome. Keep internal identities behind the existing account boundary.

## Decision-time inputs and audit

Use an explicit field allowlist of direction, frozen strategy-relative technical features and completed bars available by the initial decision timestamp. Use relative offsets and normalized prices or returns rather than absolute prices. Mask tickers, identifiers, strategy names, calendar timestamps and source names, and exclude free-text fields, outcomes, P&L, forward returns and later status. Masking reduces direct cues for memorized events, with residual re-identification risk from price patterns. Disable tools and external retrieval.

Persist an append-only audit record with the candidate ID, decision and receipt times, prompt version, exact masked prompt, model ID and immutable revision, temperature 0, all request settings, SHA-256 of the exact request and response bytes when available, the parsed response and a structured validity or skip status. Keep outcome resolution separate from prompt construction.

## Cutoff and holdout

Pin NVIDIA NIM `nvidia/nemotron-3.5-super-vl-120b-a12b` and require evidence that the served revision is the published release. NVIDIA's model card reports foundation data collection ending December 2025 and describes post-training data without publishing an exact post-training cutoff. Its listed release is 2026-10-15. Use the end of that release date UTC as an upper bound on both training stages for the pinned release, an inference from the release date. Keep the judge off if the endpoint cannot establish that revision or if it changes. The September 2025 and May 2026 dates are unverified for this endpoint. [NVIDIA model card](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b/modelcard)

Enroll only new decisions after the later of the verified release bound, the approved deployment start and 2027-01-01 UTC. Keep the entire sealed 2026 strategy holdout out of judge requests, outcomes and evaluation. No backfill or historical model calls.

## Pre-registered evaluation

Enroll for one fixed 104-week window starting at the first Monday 00:00 America/New_York after the approved start. Freeze the eligible strategies, their existing holding periods, fill convention and current base and stress cost models before enrollment. For each enrolled candidate compute its signed hypothetical net return under those rules, including costs, whether kept or vetoed. Count only valid responses received before the frozen entry time in the comparison. Track no-call, invalid and unresolved cases separately and report coverage and exclusions. Do not impute missing outcomes.

The primary effect is mean base-cost return of kept minus vetoed candidates, matched within strategy and eight-week calendar block. Include positions whose scheduled entry and exit both lie within their block. Within each block combine the strategy-level contrasts using weights proportional to the smaller arm count. Give eligible blocks equal weight. Perform a one-sided paired sign permutation of the block contrasts, flipping each whole block together to preserve within-block dependence. Use all sign assignments and test the null of no advantage in the matched returns. Report the same effect with stress costs. Evaluate once, after the enrollment window closes and outcomes have resolved.

A conclusion requires at least 300 resolved valid comparisons overall, at least 100 in each arm, at least eight blocks containing matched comparisons, and valid pre-entry verdicts for at least 80% of enrolled candidates. Success requires a base-cost kept-minus-vetoed difference of at least 0.10 percentage points, one-sided permutation p at most 0.05, and a positive stress-cost difference. An unmet sample or coverage requirement is inconclusive. Report all counts and results. The finding carries no execution authority.

## Quota and failure behavior

Allow at most 20 request attempts per UTC day across judge instances, in decision order with signal ID breaking ties. Reserve one slot per candidate before calling, with one request in flight and a 10-second deadline. Keep the cap below the shared quota used by the worker and `lw`. Never retry a candidate. Honor provider throttling. A disabled flag, missing key, unavailable revision, quota limit, timeout, or invalid response leaves execution unaffected and records the corresponding reason when enrolled. Use an isolated, read-only report or service. Do not restart the paper monitor on 127.0.0.1:5001.

## Implementation order

1. Write deterministic fixtures for decision-time capture, deduplication, masking, revision checks, validation, quota and fail-open behavior.
2. Add the default-off judge flag, pinned adapter, bounded queue and audit store. Test with fixtures and mocked responses.
3. Connect the read-only shadow consumer and validate it without network calls or historical enrollment.
4. Add the read-only trade board and implement the frozen evaluation with synthetic labeled outcomes.
5. Run `lw verify` after each task and hand off the local branch for review with the flag off. Enabling forward collection requires separate user approval and a verified model revision.
