"""Independently reconstruct all prior-close MAX selections from the frozen archive."""
import hashlib
import json
import sys
from datetime import date
from pathlib import Path

universe_path, replay_path = map(Path, sys.argv[1:])
raw = universe_path.read_bytes()
universe = json.loads(raw)
replay = json.loads(replay_path.read_bytes())
assert replay["universeSha256"] == hashlib.sha256(raw).hexdigest()
dates = universe["dates"]
intervals = universe["intervals"]
marks = {row["id"]: {i: c for i, _, c in row["bars"]} for row in intervals}
start, cut = dates.index("2020-01-02"), dates.index("2026-01-02")
expected = []
for begin, end in [(start, cut), (cut, len(dates))]:
    for idx in range(begin, end - 1):
        if idx == begin or date.fromisoformat(dates[idx]).isocalendar()[:2] != date.fromisoformat(dates[idx-1]).isocalendar()[:2]:
            expected.append(dates[idx])

decisions = replay["results"][0]["decisions"]
assert [row["date"] for row in decisions] == expected
eligible_total, uncovered = 0, 0
min_coverage = 1
for row in decisions:
    idx = dates.index(row["date"])
    prior = dates[idx - 1]
    members = [s for s in intervals if s["start"] <= prior and (not s["end"] or prior < s["end"])]
    ranked = []
    for security in members:
        identity = security["id"]
        closes = marks[identity]
        if not all(i in closes for i in range(idx - 22, idx)):
            continue
        score = max(closes[i + 1] / closes[i] - 1 for i in range(idx - 22, idx - 1))
        ranked.append((score, identity))
    ranked.sort(key=lambda pair: (pair[0], pair[1].casefold()))
    assert row["selected"] == [identity for _, identity in ranked[:20]], row["date"]
    assert row["active"] == len(members) and row["eligible"] == len(ranked), row["date"]
    eligible_total += len(ranked)
    uncovered += len(members) - len(ranked)
    min_coverage = min(min_coverage, len(ranked) / len(members))

print(json.dumps({"audited": len(decisions), "eligibleScores": eligible_total,
                  "missingLookbacks": uncovered, "minCoverage": min_coverage}))
