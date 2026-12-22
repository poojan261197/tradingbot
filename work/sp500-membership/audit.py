"""Check a pinned public membership snapshot and coarse local price coverage."""
import csv
import hashlib
import json
from pathlib import Path
import sys

directory = Path(sys.argv[1])
start, end = "2020-01-02", "2025-12-31"


def read_csv(name):
    with (directory / name).open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


historical = read_csv("S&P 500 Historical Components.csv")
intervals = read_csv("S&P 500 Ticker Intervals.csv")
changes = read_csv("sp500_changes.csv")
dates = [row["date"] for row in historical]
if dates != sorted(set(dates)):
    raise ValueError("Membership snapshot dates must be strictly increasing")


def active(date):
    return {row["ticker"] for row in intervals if row["start_date"] <= date
            and (not row["end_date"] or row["end_date"] > date)}


for row in historical:
    names = row["tickers"].split(",")
    if len(names) != len(set(names)) or set(names) != active(row["date"]):
        raise ValueError(f"Interval mismatch on {row['date']}")

inside = [row for row in intervals if row["start_date"] <= end
          and (not row["end_date"] or row["end_date"] > start)]
touched = {row["ticker"] for row in inside}
departed = touched - active(end)
period_changes = [row for row in changes if start <= row["date"] <= end]


def coverage(filename):
    data = json.loads((directory / filename).read_text(encoding="utf-8-sig"))
    results = {}
    for category, rows in data.items():
        overlapping = {row["symbol"] for row in rows if row["first"][:10] <= end and row["last"][:10] >= start}
        results[category] = {"stock_symbols": len(overlapping), "membership_symbols": len(overlapping & touched),
                             "departed_symbols": len(overlapping & departed)}
    return results


evidence = {
    "source_commit": (directory / "source-commit.txt").read_text().strip(),
    "source_files": {name: hashlib.sha256((directory / name).read_bytes()).hexdigest()
                     for name in ["S&P 500 Historical Components.csv", "S&P 500 Ticker Intervals.csv",
                                  "sp500_changes.csv", "LICENSE"]},
    "first_snapshot": dates[0],
    "last_snapshot": dates[-1],
    "membership_snapshots": len(historical),
    "ticker_intervals": len(intervals),
    "period": [start, end],
    "distinct_period_tickers": len(touched),
    "start_members": len(active(start)),
    "end_members": len(active(end)),
    "departed_tickers": len(departed),
    "period_changes": len(period_changes),
    "changes_with_source_link": sum(bool(row["source"].strip()) for row in period_changes),
    "desktop": coverage("desktop-coverage.json"),
    "laptop": coverage("laptop-coverage.json"),
}
print(json.dumps(evidence, indent=2))
(directory / "audit.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
