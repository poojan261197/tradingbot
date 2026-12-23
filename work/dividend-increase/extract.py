"""Build frozen regular cash dividend increase events from historical actions."""
import bisect
from collections import Counter, defaultdict
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation
import hashlib
import json
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

root, cohort_file, dest = map(Path, sys.argv[1:4])
raw = cohort_file.read_bytes()
cohort = json.loads(raw)
cohort_hash = hashlib.sha256(raw).hexdigest()
universe = json.loads((root / 'sp500-membership/universe-bars.json').read_bytes())
assert cohort['universeHash'] == universe['coverage']['snapshot_hash']
members = {r['member']['ticker']:r['member'] for r in cohort['results'] if r['identity']}
assert len(members) == 45
dates = universe['dates']
ny = ZoneInfo('America/New_York')
manifest = json.loads((dest / 'actions/manifest.json').read_bytes())
assert manifest['cohortSha256'] == cohort_hash and len(manifest['files']) == 24
counts = Counter()
actions = {}
for entry in manifest['files']:
    data = (dest / 'actions' / entry['file']).read_bytes()
    assert hashlib.sha256(data).hexdigest() == entry['sha256']
    snapshot = json.loads(data)
    for page in snapshot['pages']:
        for kind, rows in page['corporate_actions'].items():
            if kind not in ('cash_dividends', 'forward_splits', 'reverse_splits'):
                continue
            for row in rows or []:
                if row['symbol'] not in snapshot['batch']:
                    raise ValueError('Unexpected action symbol')
                key = (kind, row['id'])
                if key in actions:
                    assert actions[key] == row
                    counts['duplicateId'] += 1
                actions[key] = row


def positive(value):
    try:
        numeric = Decimal(str(value))
        return numeric if numeric.is_finite() and numeric > 0 else Decimal(0)
    except InvalidOperation:
        return Decimal(0)


def valid_date(row, key):
    try:
        return date.fromisoformat(row[key])
    except (KeyError, TypeError, ValueError):
        return None


def active(member, day):
    return member['start'] <= day and (not member['end'] or day < member['end'])


dividends, splits = defaultdict(lambda:defaultdict(list)), defaultdict(lambda:defaultdict(list))
for (kind, _), row in actions.items():
    ex_date = valid_date(row, 'ex_date')
    if not ex_date:
        counts['missingExDate'] += 1
        continue
    if kind == 'cash_dividends':
        counts['cashDividends'] += 1
        if row.get('special') is not False or row.get('foreign') is not False:
            counts['specialForeignOrUnknown'] += 1
            continue
        dividends[row['symbol']][ex_date].append(row)
    else:
        counts['splitRecords'] += 1
        splits[row['symbol']][ex_date].append(row)


events = []
for symbol, member in members.items():
    groups = sorted(dividends[symbol].items())
    for (prior_date, previous_rows), (current_date, current_rows) in zip(groups, groups[1:]):
        if not 70 <= (current_date-prior_date).days <= 110:
            counts['nonQuarterlyPair'] += 1
            continue
        if len(previous_rows) != 1 or len(current_rows) != 1:
            counts['ambiguousDividendDate'] += 1
            continue
        previous, current = previous_rows[0], current_rows[0]
        previous_process, current_process = valid_date(previous,'process_date'), valid_date(current,'process_date')
        if not previous_process or not current_process:
            counts['missingProcessDate'] += 1
            continue
        known = max(current_date, current_process)
        if max(prior_date, previous_process) >= known:
            counts['priorNotKnown'] += 1
            continue
        day = known.isoformat()
        index = bisect.bisect_right(dates, day)
        if (index >= len(dates) or not '2020-01-02' <= dates[index] <= '2026-11-30'
                or not all(active(member,d) for d in (prior_date.isoformat(),current_date.isoformat(),day,dates[index]))):
            counts['membershipOrDateExclusions'] += 1
            continue
        previous_rate, current_rate = positive(previous.get('rate')), positive(current.get('rate'))
        if not previous_rate or not current_rate:
            counts['invalidRate'] += 1
            continue
        relevant = [(split_date, rows) for split_date, rows in sorted(splits[symbol].items())
                    if prior_date < split_date <= current_date]
        ratio = Decimal(1)
        valid = True
        split_evidence = []
        for _, rows in relevant:
            if len(rows) != 1:
                valid = False
                break
            split = rows[0]
            old, new = positive(split.get('old_rate')),positive(split.get('new_rate'))
            process_date = valid_date(split,'process_date')
            if not old or not new or not process_date or process_date > known:
                valid = False
                break
            ratio *= new/old
            split_evidence.append(split)
        if not valid:
            counts['ambiguousSplit'] += 1
            continue
        counts['splitAdjustedPairs'] += bool(split_evidence)
        adjusted_prior = previous_rate/ratio
        events.append({'id':member['id'],'i':index,'accession':current['id'],
            'accepted':datetime.combine(known,time(23,59,59),ny).isoformat(),'decisionDate':day,
            'signal':current_rate>adjusted_prior,'priorRateComparable':str(adjusted_prior),
            'current':current,'previous':previous,'splits':split_evidence})
events.sort(key=lambda event:(event['i'],event['id'],event['accession']))
audit = dict(counts) | {'verified':len(members),'eligibleEvents':len(events),
    'positiveEvents':sum(e['signal'] for e in events),'archives':len(manifest['files']),
    'sourceAvailabilityVerified':False}
ledger = {'strategy':'regular_quarterly_dividend_increase','holdSessions':60,
    'universeHash':cohort['universeHash'],'panel':list(members.values()),'events':events,
    'audit':audit,'sourceManifest':manifest}
out=dest/'events.json'
out.write_text(json.dumps(ledger,separators=(',',':'),allow_nan=False),encoding='utf-8')
print(json.dumps(audit | {'sha256':hashlib.sha256(out.read_bytes()).hexdigest()}))
