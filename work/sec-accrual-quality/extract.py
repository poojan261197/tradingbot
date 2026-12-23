"""Create frozen cash-flow accrual events only from verified original 10-Q facts."""
import bisect
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

base, pilot, release, mdna, dest = map(Path, sys.argv[1:6])
dest.mkdir(parents=True, exist_ok=True)
manifest_raw = (mdna / 'filings.json').read_bytes()
manifest = json.loads(manifest_raw)
universe_raw = (base / 'sp500-membership/universe-bars.json').read_bytes()
universe = json.loads(universe_raw)
assert manifest['universeHash'] == universe['coverage']['snapshot_hash']
assert manifest['pilotSha256'] == hashlib.sha256((pilot / 'filing-events.json').read_bytes()).hexdigest()
exclude = {'HUM', 'PBCT', 'AON', 'AIG', 'PYPL', 'AVB', 'NDAQ'}
panel = [m for m in manifest['panel'] if m['ticker'] not in exclude]
member = {m['id']: m for m in panel}
assert len(panel) == 17
calendar = universe['dates']
start, stop = calendar.index('2020-01-02'), calendar.index('2026-11-30')
ny = ZoneInfo('America/New_York')
tags = ('NetCashProvidedByUsedInOperatingActivities', 'ProfitLoss', 'NetIncomeLoss', 'Assets')


def local(name):
    return name.rsplit('}', 1)[-1]


def original_facts(raw):
    tree = ET.fromstring(raw)
    contexts, units = {}, {}
    for el in tree.iter():
        if local(el.tag) == 'context':
            parts = {local(c.tag): c.text for c in el.iter()}
            if any(local(c.tag) in ('explicitMember', 'typedMember') for c in el.iter()):
                continue
            contexts[el.get('id')] = (parts.get('startDate'), parts.get('endDate') or parts.get('instant'))
        if local(el.tag) == 'unit':
            units[el.get('id')] = [c.text.rsplit(':', 1)[-1] for c in el.iter() if local(c.tag) == 'measure']
    observations = defaultdict(set)
    for el in tree.iter():
        name = el.get('name', '')
        if not name.startswith('us-gaap:') or name[8:] not in tags:
            continue
        context = contexts.get(el.get('contextRef'))
        if context is None or units.get(el.get('unitRef')) != ['USD']:
            continue
        try:
            val = Decimal(''.join(el.itertext()).strip().replace(',', '')) * Decimal(10) ** int(el.get('scale', '0'))
            if el.get('sign') == '-':
                val = -val
            if val.is_finite():
                observations[(name[8:], *context)].add(val)
        except (InvalidOperation, ValueError):
            continue
    return observations


def claims(company, filing):
    res = defaultdict(set)
    for tag in tags:
        facts = company.get(tag, {}).get('units', {}).get('USD', [])
        for fact in facts:
            if fact['accn'] == filing['accession'] and fact['form'] == '10-Q' and fact['filed'] == filing['filed']:
                res[(tag, fact.get('start'), fact['end'])].add(Decimal(str(fact['val'])))
    return res


def unique_pair(original, expected, key):
    actual, reported = original.get(key, set()), expected.get(key, set())
    if len(actual) != 1 or actual != reported:
        raise ValueError(f'absent or ambiguous {key[0]}')
    return next(iter(actual))


def classify(original, expected, report):
    periods = []
    for tag, begin, end in (set(original) | set(expected)):
        if tag == tags[0] and begin and end == report and 70 <= (date.fromisoformat(end) - date.fromisoformat(begin)).days <= 290:
            periods.append(begin)
    if not periods:
        raise ValueError('missing CFO duration')
    begin = min(periods)
    cfo = unique_pair(original, expected, (tags[0], begin, report))
    profit = (tags[1], begin, report)
    income_key = profit if profit in original or profit in expected else (tags[2], begin, report)
    income = unique_pair(original, expected, income_key)
    opening = (date.fromisoformat(begin) - timedelta(days=1)).isoformat()
    prior_assets = unique_pair(original, expected, (tags[3], None, opening))
    final_assets = unique_pair(original, expected, (tags[3], None, report))
    if min(prior_assets, final_assets) <= 0:
        raise ValueError('nonpositive assets')
    accrual = (income - cfo) * 2 / (prior_assets + final_assets)
    return {'begin': begin, 'assetStart': opening, 'incomeTag': income_key[0], 'income': float(income),
            'cfo': float(cfo), 'priorAssets': float(prior_assets), 'finalAssets': float(final_assets),
            'accrual': float(accrual), 'signal': accrual < 0}


def cached(f):
    if f['cache'] == 'release':
        return release / 'original-10q' / (f['accession'] + '.htm')
    if f['cache'] == 'pilot':
        return pilot / (f['accession'] + '-cover.htm')
    return mdna / 'original-10q' / (f['accession'] + '.htm')


companies, hashes, audit, events = {}, {}, [], []
for filing in manifest['filings']:
    if filing['reference'] or filing['id'] not in member:
        continue
    row = {**filing}
    audit.append(row)
    if filing['error']:
        row['reason'] = 'source error'
        continue
    raw = cached(filing).read_bytes()
    if hashlib.sha256(raw).hexdigest() != filing['sha256']:
        raise ValueError('Original filing hash changed')
    cik = filing['cik']
    if cik not in companies:
        facts_raw = (pilot / f'{cik}-facts.json').read_bytes()
        facts = json.loads(facts_raw)
        assert int(facts['cik']) == cik
        companies[cik] = facts['facts']['us-gaap']
        hashes[cik] = hashlib.sha256(facts_raw).hexdigest()
    try:
        values = classify(original_facts(raw), claims(companies[cik], filing), filing['report'])
    except (ET.ParseError, ValueError) as exc:
        row['reason'] = str(exc) if isinstance(exc, ValueError) else 'invalid XML'
        continue
    accepted = datetime.fromisoformat(filing['accepted'].replace('Z', '+00:00'))
    assert accepted.tzinfo is not None
    day = accepted.astimezone(ny).date().isoformat()
    i = bisect.bisect_right(calendar, day)
    m = member[filing['id']]
    if not start <= i <= stop or calendar[i] < m['start'] or (m['end'] and calendar[i] >= m['end']):
        row['reason'] = 'outside membership or requested period'
        continue
    row.update(reason='eligible', **values)
    events.append({'id': filing['id'], 'i': i, 'accession': filing['accession'], 'accepted': filing['accepted'],
                   'decisionDate': day, **values})
summary = {'manifestSha256': hashlib.sha256(manifest_raw).hexdigest(), 'companyFactsSha256': hashes,
           'excluded': sorted(exclude), 'filings': len(audit), 'eligible': len(events),
           'signals': sum(e['signal'] for e in events), 'reasons': dict(Counter(r['reason'] for r in audit)),
           'incomeTags': dict(Counter(r['incomeTag'] for r in audit if r['reason'] == 'eligible'))}
(dest / 'accrual-audit.json').write_text(json.dumps({'summary': summary, 'filings': audit}, separators=(',', ':'), allow_nan=False))
result = {'strategy': 'original_quarterly_cash_accrual', 'holdSessions': 60, 'universeHash': manifest['universeHash'],
          'panel': panel, 'audit': summary, 'events': sorted(events, key=lambda e: (e['i'], e['id'], e['accession']))}
raw = json.dumps(result, separators=(',', ':'), allow_nan=False).encode()
(dest / 'accrual-events.json').write_bytes(raw)
print(json.dumps({**summary, 'eventSha256': hashlib.sha256(raw).hexdigest()}))
