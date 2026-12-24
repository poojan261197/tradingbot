"""Reconstruct all covariance selections independently from dated source bars."""
import hashlib
import itertools
import json
import statistics
import sys
from datetime import date
from pathlib import Path

price_path, report_path = map(Path, sys.argv[1:])
raw = price_path.read_bytes()
report = json.loads(report_path.read_bytes())
assert report["sourceSha256"][:2] == [hashlib.sha256(raw).hexdigest()] * 2
prices = json.loads(raw)["prices"]
symbols = report["symbols"][2:]
dates = [bar["t"][:10] for bar in prices["SPY"]]
for symbol in ["AGG", *symbols]:
    assert [bar["t"][:10] for bar in prices[symbol]] == dates
first = dates.index("2009-01-02")
hold = dates.index("2026-01-02")
schedule = [i for i in range(first, len(dates)) if i in (first, hold)
            or date.fromisoformat(dates[i]).isocalendar()[:2] != date.fromisoformat(dates[i-1]).isocalendar()[:2]]
assert len(schedule) == len(report["signals"])
returns = {s: [None] + [b["c"] / a["c"] - 1 for a, b in zip(prices[s], prices[s][1:])]
           for s in ["AGG", *symbols]}
triplets = list(itertools.combinations(sorted(symbols), 3))
max_error = 0
for idx, signal in zip(schedule, report["signals"]):
    assert signal["date"] == dates[idx]
    candidates = []
    for triplet in triplets:
        series = [0.2 * returns["AGG"][j] + sum(0.1 * returns[s][j] for s in triplet)
                  for j in range(idx - 63, idx)]
        candidates.append((statistics.pvariance(series), triplet))
    candidates.sort()
    source_scores = {tuple(x["triplet"]): x["variance"] for x in signal["scores"]}
    assert len(source_scores) == 56
    for variance, triplet in candidates:
        max_error = max(max_error, abs(variance - source_scores[triplet]))
    selected = tuple(sorted(s for s, w in zip(symbols, signal["weights"][2:]) if w))
    assert selected == candidates[0][1]
assert max_error < 1e-15
print(json.dumps({"selections": len(schedule), "tripletScores": len(schedule) * len(triplets), "maxVarianceError": max_error}))
