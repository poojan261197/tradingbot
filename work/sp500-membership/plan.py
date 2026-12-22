"""Build immutable, interval-scoped Alpaca requests from the pinned universe."""
import csv
import hashlib
import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
import sys

root, old_calendar, recent_calendar = map(Path, sys.argv[1:4])
source = root / "S&P 500 Ticker Intervals.csv"
raw = source.read_bytes()
start, end = "2020-01-02", "2026-11-30"
old = json.loads(old_calendar.read_text())["sessions"]
recent = [row["date"] for row in json.loads(recent_calendar.read_text())["sessions"]]
dates = sorted(set(old + recent))
if len(dates) != len(set(dates)) or start not in dates or end not in dates:
    raise ValueError("Missing evaluation calendar")


def offset(value, days):
    return (date.fromisoformat(value) + timedelta(days=days)).isoformat()


with source.open(encoding="utf-8-sig", newline="") as stream:
    intervals = list(csv.DictReader(stream))

jobs = []
grouped = defaultdict(list)
for row in intervals:
    if row["start_date"] > end or (row["end_date"] and row["end_date"] <= start):
        continue
    anchor = max(start, row["start_date"])
    query_start = offset(anchor, -400)
    query_end = min(end, offset(row["end_date"], 7)) if row["end_date"] else end
    expected = [d for d in dates if anchor <= d <= end and (not row["end_date"] or d < row["end_date"])]
    if not expected or anchor not in dates:
        raise ValueError(f"Invalid membership interval: {row}")
    job = {**row, "id": f"{row['ticker']}@{row['start_date']}", "asof": anchor,
           "query_start": query_start, "query_end": query_end, "membership_dates": expected}
    jobs.append(job)
    grouped[(anchor, query_start, query_end)].append(job["id"])

batches = []
for (anchor, query_start, query_end), ids in sorted(grouped.items()):
    for i in range(0, len(ids), 20):
        batches.append({"asof": anchor, "start": query_start, "end": query_end, "ids": ids[i:i + 20]})
plan = {
    "source_commit": (root / "source-commit.txt").read_text().strip(),
    "intervals_sha256": hashlib.sha256(raw).hexdigest(),
    "start": start, "end": end, "dates": [d for d in dates if "2018-11-01" <= d <= end],
    "jobs": jobs, "batches": batches,
}
(root / "universe-plan.json").write_text(json.dumps(plan, separators=(",", ":")) + "\n", encoding="utf-8")
print(json.dumps({"intervals": len(jobs), "tickers": len({j["ticker"] for j in jobs}),
                  "batches": len(batches), "expected_membership_sessions": sum(len(j["membership_dates"]) for j in jobs)}))
