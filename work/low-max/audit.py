"""Independently reconstruct prior-close price ranks from the frozen archive."""
import hashlib
import json
import math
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
name = replay["results"][0]["name"]
assert name in {"low_maximum_return", "high_intraday_return"}
intraday = name == "high_intraday_return"
marks = {row["id"]: {i: (o, c) for i, o, c in row["bars"]} for row in intervals}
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
        bars = marks[identity]
        if not all(i in bars for i in range(idx - (21 if intraday else 22), idx)):
            continue
        if intraday:
            score = -sum(math.log(bars[i][1] / bars[i][0]) for i in range(idx - 21, idx))
        else:
            score = max(bars[i + 1][1] / bars[i][1] - 1 for i in range(idx - 22, idx - 1))
        ranked.append((score, identity))
    ranked.sort(key=lambda pair: (pair[0], pair[1].casefold()))
    assert row["selected"] == [identity for _, identity in ranked[:20]], row["date"]
    assert row["active"] == len(members) and row["eligible"] == len(ranked), row["date"]
    eligible_total += len(ranked)
    uncovered += len(members) - len(ranked)
    min_coverage = min(min_coverage, len(ranked) / len(members))

print(json.dumps({"audited": len(decisions), "eligibleScores": eligible_total,
                  "missingLookbacks": uncovered, "minCoverage": min_coverage}))
