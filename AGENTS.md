# TradeBot AI repository instructions

Read `CLAUDE.md` and `docs/PROJECT_MEMORY.md` at the start of each session. `docs/SESSION_PROMPT.md` defines the continuing research objective. These instructions persist across sessions; the owner does not need to repeat them.

## Continue until the objective is met

- Continue empirical research until an independent active strategy passes the existing deterministic promotion gates and is activated on Alpaca paper trading. A rejected strategy is a result; it does not end the task.
- After each experiment, record the evidence and next action in `docs/PROJECT_MEMORY.md`, run `lw verify`, commit and push, then start the next most promising unexplored strategy in the same turn. Give short progress updates. Do not end the turn solely to summarize, suggest a new thread or hand back a routine next step.
- End the turn when the objective is met or a decision only the owner can make blocks continued work (credentials, money, loosening a gate or touching the India bot). Respect actual usage availability and checkpoint before exhaustion; never buy usage credits.

## `lw` workflow on GOD-PC

- From the repo, first run `lw status`, `lw verify --only diff`, and `'echo hi' | lw run -`. If any fails, report once and continue with ordinary tools without retrying `lw` in a loop.
- Run `lw verify` for TypeScript, tests, build and diff checks (`--only test --test server/x.test.ts` for a single test).
- Use `lw run '<command>'` for scripts, backtests and laptop queries. Pipe a PowerShell here-string into `lw run -` if the command contains double quotes. For laptop SSH, use `lw run --cmd -` and redirect the query script with `<`. Run long-lived services normally.
- Use `lw explore "<question>"` to locate code, `lw ask` or a short source read to verify behavior, `lw json` for large JSON evidence and `lw web` for web pages. NVIDIA NIM's Nemotron 3.5 Super free tier is the default reasoning worker, with automatic laptop-model fallback; `--local` sends ask/explore/web to the laptop first. Do not read the entire Graphify report or skill; inspect relevant excerpts only.
- Keep tool output small. Decision-driving figures must be taken from verbatim JSON or directly read source lines, never model summaries. Delegate labor only; decisions, risk limits, promotion and execution remain deterministic. If independent subagents are used, give concise self-contained briefs, ask for answers under 150 words, and have them use `lw` too.

## Research and paper promotion

- Keep live/real-money execution disabled, preserve the existing broker-paper benchmark, keep the laptop US engine stopped and database read-only, and leave the India bot untouched.
- Freeze hypotheses and configurations before looking at outcomes; require point-in-time data, actual tradable marks, next-open execution, realistic and stressed costs, non-overlapping walk-forward/holdout tests, portfolio constraints, matched random or appropriate null controls, and the same daily NAV basis for risk-adjusted benchmark comparisons. A repeatedly viewed interval does not qualify as fresh out-of-sample evidence.
- Do not loosen existing deterministic gates. Use `docs/research-validation-suite.md` and `server/research/paper-activation.ts`/`live-readiness.ts` as the authoritative implementation. Initial broker-paper promotion requires the immutable candidate's applicable data-quality, historical/walk-forward, tournament, cost, sample, benchmark and research controls to pass. Missing evidence fails closed. Post-activation paper validation is required before subsequent live-readiness review; live execution still requires separate explicit authorization. NVIDIA has execution authority `none`.
- Reuse cached data and council reviews. Checkpoint meaningful results, failures, evidence hashes, reproducible commands and next actions in `docs/PROJECT_MEMORY.md`; refresh shared Graphify artifacts after material code changes, verify, commit and push. Never commit credentials, database contents or raw logs.
