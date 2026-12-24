"""Extract archived AAII survey shares with overlap verification; ignore price columns."""
from datetime import date, datetime, timedelta
import hashlib
import json
from pathlib import Path
import re
import sys
import xlrd

source, html, output = map(Path, sys.argv[1:4])
raw, web = source.read_bytes(), html.read_bytes()
workbook = xlrd.open_workbook(file_contents=raw)
sheet = workbook.sheet_by_name("SENTIMENT")
if sheet.row_values(3)[:5] != ["Date", "Bullish", "Neutral", "Bearish", "Total"]:
    raise ValueError("Unexpected survey columns")


def validate(values):
    if not all(0 <= x <= 1 for x in values) or abs(sum(values) - 1) > .00200001:
        raise ValueError("Invalid sentiment proportions " + str(values))


records = {}
for i in range(5, sheet.nrows):
    if sheet.cell_type(i, 0) != xlrd.XL_CELL_DATE or any(sheet.cell_type(i, j) != xlrd.XL_CELL_NUMBER for j in (1, 2, 3)):
        continue
    reported = xlrd.xldate_as_datetime(sheet.cell_value(i, 0), workbook.datemode).date()
    if reported < date(2007, 1, 1) or reported > date(2026, 11, 30):
        continue
    values = [sheet.cell_value(i, j) for j in (1, 2, 3)]
    validate(values)
    if reported in records:
        raise ValueError("Duplicate survey date " + str(reported))
    records[reported] = (values, "workbook")

rows = re.findall(r'<td[^>]+class="tableTxt"[^>]*>\s*([A-Z][a-z]{2} \d{1,2})\s*</td>\s*'
                  r'<td[^>]+class="tableTxt"[^>]*>\s*(\d+(?:\.\d+)?)%\s*</td>\s*'
                  r'<td[^>]+class="tableTxt"[^>]*>\s*(\d+(?:\.\d+)?)%\s*</td>\s*'
                  r'<td[^>]+class="tableTxt"[^>]*>\s*(\d+(?:\.\d+)?)%\s*</td>', web.decode("utf-8"))
if len(rows) < 16:
    raise ValueError("Missing recent AAII table")
overlap, added, maximum_error = 0, 0, 0
for day, *shares in rows:
    reported = datetime.strptime(day + " 2026", "%b %d %Y").date() + timedelta(days=1)
    if reported > date(2026, 11, 30):
        continue
    values = [float(x) / 100 for x in shares]
    validate(values)
    if reported in records:
        error = max(abs(a - b) for a, b in zip(values, records[reported][0]))
        if error > .00051:
            raise ValueError("Workbook/recent overlap disagreement " + str(reported))
        maximum_error = max(error, maximum_error)
        overlap += 1
    else:
        records[reported] = (values, "recentRounded")
        added += 1
if overlap < 5 or added < 9:
    raise ValueError("Insufficient overlap or supplement")
ordered = sorted(records.items())
evidence = {"sourceHashes": [hashlib.sha256(raw).hexdigest(), hashlib.sha256(web).hexdigest()],
            "audit": {"rows": len(ordered), "overlap": overlap, "added": added, "maxOverlapError": maximum_error},
            "rows": [{"date": d.isoformat(), "available": (date(2021, 1, 22) if d == date(2021, 1, 7) else d + timedelta(days=1)).isoformat(),
                      "bullish": values[0], "neutral": values[1], "bearish": values[2], "source": provenance}
                     for d, (values, provenance) in ordered]}
output.write_text(json.dumps(evidence, separators=(",", ":")), encoding="utf-8")
print(json.dumps({**evidence["audit"], "start": ordered[0][0].isoformat(), "end": ordered[-1][0].isoformat(),
                  "maxGapDays": max((b[0] - a[0]).days for a, b in zip(ordered, ordered[1:]))}))
