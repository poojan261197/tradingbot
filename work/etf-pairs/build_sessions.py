"""Write the independent session fixture for the ETF pairs research replay."""
from importlib.metadata import version
import json
from pathlib import Path
import sys

import exchange_calendars

directory = Path(sys.argv[1])
directory.mkdir(parents=True, exist_ok=True)
calendar = exchange_calendars.get_calendar("XNYS", start="2005-01-01", end="2025-12-31")
payload = {
    "source": "exchange_calendars",
    "version": version("exchange_calendars"),
    "exchange": "XNYS",
    "sessions": [str(day.date()) for day in calendar.sessions],
}
(directory / "xnys.json").write_text(json.dumps(payload), encoding="utf-8")
