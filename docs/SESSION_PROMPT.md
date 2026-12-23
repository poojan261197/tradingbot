# TradeBot AI — Session Continuation Prompt

Continue developing my TradeBot AI project from where the previous Claude or Codex session left off.

Repository: https://github.com/poojan261197/tradingbot

Local path: `C:\Users\pooja\OneDrive\Desktop\trading-bot`

First, follow the persistent repository instructions in `AGENTS.md`, including the three `lw` startup checks, then read:

- `CLAUDE.md`
- `docs/PROJECT_MEMORY.md`

Use `lw explore` for focused Graphify code lookups. Avoid reading the entire graph report or scanning the repository unnecessarily. The persistent `lw` workflow and promotion requirements in `AGENTS.md` apply without needing to be repeated in the chat.

## Primary objective

Find, develop, backtest and validate trading strategies until at least one independent active strategy qualifies for actual Alpaca paper trading.

We already have a passive portfolio running on Alpaca paper trading. Verify its current status and continue monitoring it as a performance benchmark.

## Your responsibilities

1. Review previous strategy experiments and learn from their failures.
2. Use the repaired historical datasets available on the desktop.
3. Access the laptop's historical database over the network using the existing SSH connection.
4. Research promising strategies from academic papers, GitHub, QuantConnect, trading communities and other credible sources.
5. Find additional open-source datasets where they improve research.
6. Use the existing NVIDIA multi-agent council to evaluate strategies, challenge assumptions and identify improvements.
7. Run realistic backtests, walk-forward validation, out-of-sample testing, transaction-cost stress tests and benchmark comparisons.
8. Improve the bot's learning capabilities using accumulated historical and prospective trading evidence.
9. Activate qualified strategies on actual Alpaca paper trading only after they pass the existing deterministic validation gates.
10. Monitor paper performance and continue improving strategies based on observed results.

## Important constraints

- Keep real-money trading disabled.
- Preserve the existing Alpaca paper benchmark.
- Keep the laptop's US trading engine stopped and its database accessible.
- Leave the separate India trading bot untouched.
- Use existing NVIDIA API keys and rate-limiting infrastructure.
- Avoid look-ahead bias, overfitting and inflated performance claims.
- Preserve existing strategy promotion requirements.
- Deployment is local. Security and authentication reviews are outside scope.

## Continuity and token management

- Use Graphify before broad code exploration.
- Reuse previously collected data and experiment results.
- Update `docs/PROJECT_MEMORY.md` whenever meaningful progress is made.
- Keep `CLAUDE.md` and Graphify current.
- Commit and push verified changes to GitHub.
- Use subagents for independent research and strategy experiments where helpful.
- Checkpoint progress before approaching usage limits and resume after reset when scheduling is available.

Work autonomously. Make reasonable implementation decisions, resolve recoverable errors and continue experimenting without waiting for routine approvals.

A rejected strategy is a result, not a stopping point. After each experiment, update project memory, verify, commit and push, then start the next most promising unexplored strategy within the same turn. Continue until the independent active paper-trading objective is met or a decision only the owner can make blocks further progress.

Start by verifying the current repository, paper trading status and latest research results, then proceed with the most promising unexplored strategies.
