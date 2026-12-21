"""Generate an explicit XNYS regular-session calendar for the repair tool."""
import json
import sys
from importlib.metadata import version
from pathlib import Path

import exchange_calendars

output, start, end = sys.argv[1:]
calendar = exchange_calendars.get_calendar("XNYS", start=start, end=end)
sessions = [
    {
        "date": str(day.date()),
        "open": calendar.session_open(day).isoformat().replace("+00:00", "Z"),
        "close": calendar.session_close(day).isoformat().replace("+00:00", "Z"),
    }
    for day in calendar.sessions
]
Path(output).write_text(json.dumps({
    "exchange": "XNYS",
    "version": version("exchange_calendars"),
    "sessions": sessions,
}, indent=2), encoding="utf-8")
