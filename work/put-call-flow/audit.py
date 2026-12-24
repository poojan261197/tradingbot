"""Independently verify raw HTML tables, source hashes and every decision."""
import csv
import gzip
import hashlib
import json
import statistics
import sys
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path

directory, source_path, replay_path = map(Path, sys.argv[1:])
source = json.loads(source_path.read_bytes())
replay = json.loads(replay_path.read_bytes())
assert hashlib.sha256(source_path.read_bytes()).hexdigest() == replay["sourceSha256"][1]


class Rows(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        if tag in ("td", "th") and self.row is not None:
            self.cell = []

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None:
            self.row.append("".join(self.cell).strip())
            self.cell = None
        if tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None

    def handle_data(self, text):
        if self.cell is not None:
            self.cell.append(text)


archive = directory / "equitypc.csv"
archive_digest = hashlib.sha256(archive.read_bytes()).hexdigest()
assert archive_digest == source["archiveSha256"]
legacy = {}
with archive.open(encoding="utf-8-sig", newline="") as f:
    reader = csv.DictReader(list(f)[2:])
    for row in reader:
        day = datetime.strptime(row["DATE"], "%m/%d/%Y").date().isoformat()
        legacy[day] = (int(row["CALL"]), int(row["PUT"]), int(row["TOTAL"]), float(row["P/C Ratio"]))

for row in source["observations"]:
    day = row["observedDate"]
    if row["origin"] == "legacy":
        expected = legacy[day]
        assert row["sha256"] == archive_digest
    else:
        raw = gzip.decompress((directory / (day + ".html.gz")).read_bytes())
        assert hashlib.sha256(raw).hexdigest() == row["sha256"]
        parser = Rows()
        parser.feed(raw.decode("utf-8"))
        equity_header = parser.rows.index(["EQUITY OPTIONS"])
        assert parser.rows[equity_header + 1] == ["Name", "Call", "Put", "Total"]
        name, call, put, total = parser.rows[equity_header + 2]
        assert name == "VOLUME"
        ratio_rows = [r for r in parser.rows if r and r[0] == "EQUITY PUT/CALL RATIO"]
        assert len(ratio_rows) == 1
        expected = (*(int(x.replace(",", "")) for x in (call, put, total)), float(ratio_rows[0][1]))
    assert expected == tuple(row[x] for x in ("call", "put", "total", "ratio")), day

timeline = sorted([(r["decisionDate"], r["observedDate"], r["ratio"]) for r in source["observations"]] +
                  [(r["decisionDate"], r["observedDate"], None) for r in source["failures"]])
assert len(timeline) == source["expected"] and len({r[0] for r in timeline}) == len(timeline)
lookup = {r[0]: i for i, r in enumerate(timeline)}
checked = 0
for signal in replay["signals"]:
    i = lookup[signal["date"]]
    day, preceding, ratio = timeline[i]
    prior = [row[2] for row in timeline[max(0, i - 26):i]]
    valid = ratio is not None and len(prior) == 26 and all(r is not None for r in prior)
    median = statistics.median(prior) if valid else None
    selected = "SPY" if not valid or ratio > median else "IEF"
    assert signal["observed"] == preceding and preceding < day
    assert signal["ratio"] == ratio and signal["median"] == median
    assert signal["selected"] == selected and signal["fallback"] == (not valid)
    checked += 1
print(json.dumps({"verifiedSourceRows": len(source["observations"]), "verifiedDecisions": checked,
                  "sourceFailures": len(source["failures"])}))
