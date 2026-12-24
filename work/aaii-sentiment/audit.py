"""Independently verify the weekly replay's AAII signal decisions."""
from datetime import date
import json
import math
from pathlib import Path
from statistics import median
import sys

source, replay = (json.loads(Path(p).read_bytes()) for p in sys.argv[1:3])
rows = source["rows"]
checked, fallback = 0, 0
for signal in replay["signals"]:
    day = date.fromisoformat(signal["date"])
    available = [row for row in rows if date.fromisoformat(row["available"]) < day][-56:]
    reported = [date.fromisoformat(row["date"]) for row in available]
    valid = (len(available) == 56 and (day - reported[-1]).days <= 10 and
             all((b - a).days <= 10 for a, b in zip(reported, reported[1:])))
    expected = "IEF"
    if valid:
        values = [r["bullish"] - r["bearish"] for r in available]
        means = [math.fsum(values[i:i+4]) / 4 for i in range(53)]
        cutoff = median(means[:52])
        expected = "SPY" if means[-1] < cutoff else "IEF"
        if not math.isclose(signal["mean"], means[-1], abs_tol=1e-12) or not math.isclose(signal["cutoff"], cutoff, abs_tol=1e-12):
            raise ValueError("Signal statistic mismatch " + str(day))
    if signal["fallback"] == valid or signal["selected"] != expected or signal["latestDate"] != reported[-1].isoformat():
        raise ValueError("Selection mismatch " + str(day))
    fallback += not valid
    checked += 1
print(json.dumps({"checked": checked, "fallback": fallback}))
