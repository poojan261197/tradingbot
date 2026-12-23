# Original 10-Q MD&A tone change — rejected (2026-12-23)

Frozen rules in `protocol.md`. The language measure is motivated by [Management's tone change, post earnings announcement drift and accruals](https://ideas.repec.org/a/spr/reaccs/v15y2010i4d10.1007_s11142-009-9111-x.html). The [Loughran–McDonald Master Dictionary](https://sraf.nd.edu/loughranmcdonald-master-dictionary/) 2018 version was retrieved from the pinned [2018 update](https://github.com/nickderobertis/pysentiment/commit/65bd802bda5059035069e5d462ebe722de4e52a4) after the official historical download hit a quota limit. Only positive/negative tags dated through 2018 were scored (354 positive and 2,355 negative entries).

Original filings: 452/453 verified, all 384 current filings and 68 earlier references. Nineteen legacy references without inline CIK were checked against complete original SEC submission headers. One reference exceeded the bounded download size. Of 453 filings, 405 scored, including 60 reference filings. Of 384 current filings, 39 lacked a valid MD&A section and 11 lacked an unambiguous scored predecessor. 334 were eligible, 177 positive. Ten hash-selected source excerpts were manually checked and showed plausible MD&A text, though cross-references may truncate some sections. Exact original identity and acceptance do not establish exclusive disclosure novelty. No price data guided the extraction rule.

| Metric | 2020–25 base | 2020–25 stress | Jan–Nov 2026 base | Jan–Nov 2026 stress |
|---|---:|---:|---:|---:|
| Trades | 151 | 151 | 26 | 26 |
| Return | +1.419% | +1.034% | +0.320% | +0.255% |
| PF | 1.260 | 1.184 | 1.443 | 1.337 |
| Daily NAV Sharpe | .255 | .188 | .588 | .468 |
| Maximum drawdown | 2.287% | 2.381% | .465% | .482% |

Historical two-year blocks: 56/56/39 trades, base PF .994/1.164/2.678 and stress PF .948/1.081/2.454. Costed SPY Sharpe .780, static 30/20/50 .760. Historical matched p97.5 Sharpe .862/PF 2.219; 2026 matched p97.5 .433/1.387. Zero skipped entries, one locked historical exit, no verified rename settlement. Historical PF, benchmarks, matched null, stressed early block and execution-quality gates fail. The positive 2026 diagnostic was previously viewed and cannot serve as a fresh holdout. No promotion or orders.

Advisory NVIDIA fast council completed with all roles, reject confidence .55, execution authority none, key `395f7383e2bde90eee120534bd111fce8677ccdeae97ebba4ebafabfcac83e2b`. Deterministic gates govern.

## Reproduction

Use the external Codex `work` directory as `$base`, with each command through `lw run`.

```powershell
node work/sec-mdna-tone/dictionary.cjs "$base\sec-mdna-tone"
node work/sec-mdna-tone/collect.cjs "$base\sec-filing-pilot" "$base\sec-earnings-release" "$base\sec-mdna-tone"
python work/sec-mdna-tone/extract.py "$base" "$base\sec-filing-pilot" "$base\sec-earnings-release" "$base\sec-mdna-tone"
python work/sec-filing-pilot/replay.py "$base" "$base\sec-mdna-tone\mdna-events.json" "$base\sec-mdna-tone\mdna-replay.json"
npx.cmd tsx work/sec-mdna-tone/council.ts "$base\sec-mdna-tone\mdna-replay.json" "$base\sec-mdna-tone\council.json"
```

Manifest SHA256 `1f22d18c7bdee768968d811e5884af881e6d03d0d2c8a7661181fe691da33c95`; dictionary `8fc9dbfc2e66e0c1a99e8f03fb30f5e255f7bd401d33b63facd2c85a2d061729`; events `ffde04f6b8f5ca603af5f815e02567f6b82d4754457c2bad2e4e6b3d7d374c61`; replay `9d8be657abc4d6b5ca841eb7bdeb7306fecb973351909f26b251cf1cd9c6a0df`. Prior release replay remained byte-identical after adding optional hold duration. Cache and audit JSON remain outside Git.
