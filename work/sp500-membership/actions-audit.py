"""Match downloaded corporate actions to the historical membership exits."""
import csv
import hashlib
import json
from collections import Counter
from datetime import date
from pathlib import Path
import sys

root = Path(sys.argv[1])
plan_raw = (root / "universe-plan.json").read_bytes()
plan = json.loads(plan_raw)
plan_hash = hashlib.sha256(plan_raw).hexdigest()
source = root / ("terminal-actions-" + plan_hash[:12])
with (root / "sp500_changes.csv").open(encoding="utf-8-sig", newline="") as stream:
    removal = {(row["ticker"], row["date"]): row for row in csv.DictReader(stream) if row["action"] == "remove"}

TERMINAL_SYMBOL = {"cash_mergers": "acquiree_symbol", "stock_mergers": "acquiree_symbol",
                   "stock_and_cash_mergers": "acquiree_symbol", "name_changes": "old_symbol",
                   "worthless_removals": "symbol", "spin_offs": "source_symbol"}
actions = {}
fingerprint = hashlib.sha256(plan_raw)
for file in sorted(source.glob("*.json")):
    if file.name == "last-run.json":
        continue
    raw = file.read_bytes()
    item = json.loads(raw)
    if item["planHash"] != plan_hash:
        raise ValueError(f"Incompatible corporate-action file: {file}")
    fingerprint.update(hashlib.sha256(raw).digest())
    for page in item["pages"]:
        for kind, records in page.get("corporate_actions", {}).items():
            if kind in TERMINAL_SYMBOL:
                for record in records:
                    actions[(kind, record["id"])] = record

matches = []
for job in plan["jobs"]:
    end = job["end_date"]
    if not end or end > plan["end"]:
        continue
    candidates = []
    for (kind, _), record in actions.items():
        effective = record.get("effective_date") or record.get("ex_date") or record.get("process_date")
        if record.get(TERMINAL_SYMBOL[kind]) == job["ticker"] and effective:
            distance = abs((date.fromisoformat(end) - date.fromisoformat(effective)).days)
            if distance <= 14:
                candidates.append({"kind": kind, "distance_days": distance, "record": record})
    source_row = removal.get((job["ticker"], end), {})
    matches.append({"id": job["id"], "ticker": job["ticker"], "end": end, "reason": source_row.get("reason", ""),
                    "source": source_row.get("source", ""), "candidate_actions": sorted(candidates, key=lambda x: x["distance_days"])})

counts = Counter(m["reason"] for m in matches)
matched_counts = Counter(m["reason"] for m in matches if m["candidate_actions"])
coverage = json.loads((root / "coverage-daily.json").read_text())
gap_ids = {g["id"] for g in coverage["missing_membership_details"]}
gap_matches = [m for m in matches if m["id"] in gap_ids]
out = {"plan_hash": plan_hash, "source_hash": fingerprint.hexdigest(), "removals": len(matches),
       "matched_removals": sum(bool(m["candidate_actions"]) for m in matches),
       "counts": counts, "matched_counts": matched_counts, "gap_removals": len(gap_matches),
       "matched_gap_removals": sum(bool(m["candidate_actions"]) for m in gap_matches), "matches": matches}
print(json.dumps({k:v for k,v in out.items() if k!="matches"}, indent=2))
(root / "terminal-matches.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
