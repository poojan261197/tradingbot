"""Build original Form 4 purchase events from SEC as-filed quarterly archives."""
import bisect
from collections import Counter, defaultdict
import csv
from datetime import datetime
from decimal import Decimal, InvalidOperation
import hashlib
import io
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile
from zoneinfo import ZoneInfo

root, cohort, dest = map(Path, sys.argv[1:4])
archive_dir = dest / 'archives'
original_raw = (cohort / 'filing-events.json').read_bytes()
original = json.loads(original_raw)
universe = json.loads((root / 'sp500-membership/universe-bars.json').read_bytes())
assert original['universeHash'] == universe['coverage']['snapshot_hash']
dates = universe['dates']
ny = ZoneInfo('America/New_York')
diagnostic_end = '2026-09-30'
audits = Counter()
members, accessions, submission_hashes = {}, {}, {}


def active(member, day):
    return member['start'] <= day and (not member['end'] or day < member['end'])


def date_value(value):
    return datetime.strptime(value, '%d-%b-%Y').date().isoformat()


def cached_json(filename):
    raw = (cohort / filename).read_bytes()
    submission_hashes[filename] = hashlib.sha256(raw).hexdigest()
    return json.loads(raw)


for issuer in original['results']:
    identity, member = issuer['identity'], issuer['member']
    if not identity:
        continue
    cik = str(int(identity['cik']))
    assert cik not in members
    members[cik] = member
    sub = cached_json(cik + '-sub.json')
    histories = [sub['filings']['recent']]
    for history in sub['filings']['files']:
        if history['filingTo'] >= '2020-01-01' and history['filingFrom'] <= diagnostic_end:
            histories.append(cached_json(history['name']))
    for columns in histories:
        for i, form in enumerate(columns['form']):
            filed = columns['filingDate'][i]
            if form != '4' or not '2020-01-01' <= filed <= diagnostic_end:
                continue
            accession = columns['accessionNumber'][i]
            data = (cik, filed, columns['acceptanceDateTime'][i])
            if accession in accessions:
                assert accessions[accession] == data
            accessions[accession] = data


def rows(archive, table):
    with archive.open(table + '.tsv') as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig', errors='strict'), delimiter='\t')


def is_common(title):
    title = title.casefold()
    return bool(re.search(r'\bcommon\s+(stock|shares)\b', title)
                and not re.search(r'\b(preferred|units?|equivalents?|options?|warrants?|restricted)\b', title))


def positive(value):
    try:
        number = Decimal(value)
        return number if number.is_finite() and number > 0 else Decimal(0)
    except (InvalidOperation, TypeError):
        return Decimal(0)


manifest = json.loads((archive_dir / 'manifest.json').read_bytes())
assert len(manifest) == 27
groups, seen, matched = defaultdict(list), set(), set()
for source in manifest:
    file = archive_dir / source['file']
    assert hashlib.sha256(file.read_bytes()).hexdigest() == source['sha256']
    with ZipFile(file) as archive:
        candidates = {}
        for row in rows(archive, 'SUBMISSION'):
            cik = row['ISSUERCIK'].lstrip('0')
            if cik not in members or row['DOCUMENT_TYPE'] != '4':
                continue
            accession = row['ACCESSION_NUMBER']
            if accession in seen:
                raise ValueError('Duplicate Form 4 accession: ' + accession)
            seen.add(accession)
            filed = date_value(row['FILING_DATE'])
            if not '2020-01-01' <= filed <= diagnostic_end:
                continue
            audits['archiveForm4'] += 1
            item = accessions.get(accession)
            if not item or item[:2] != (cik, filed):
                audits['unmatchedAcceptance'] += 1
                continue
            matched.add(accession)
            accepted = datetime.fromisoformat(item[2].replace('Z', '+00:00'))
            if accepted.tzinfo is None:
                audits['badAcceptance'] += 1
                continue
            day = accepted.astimezone(ny).date().isoformat()
            i = bisect.bisect_right(dates, day)
            member = members[cik]
            if row['ISSUERTRADINGSYMBOL'].strip().upper() != member['ticker'].upper():
                audits['symbolExclusions'] += 1
                continue
            if i >= len(dates) or not '2020-01-02' <= dates[i] <= diagnostic_end or not active(member, day) or not active(member, dates[i]):
                audits['membershipOrDateExclusions'] += 1
                continue
            candidates[accession] = {'id':member['id'], 'i':i, 'accepted':item[2],
                                      'decisionDate':day, 'accession':accession, 'cik':cik,
                                      'archive':source['file'], 'filingDate':filed}
        owners = defaultdict(list)
        for row in rows(archive, 'REPORTINGOWNER'):
            if row['ACCESSION_NUMBER'] in candidates:
                owners[row['ACCESSION_NUMBER']].append(row)
        for accession in list(candidates):
            people = owners[accession]
            if len(people) != 1 or not re.search(r'\b(OFFICER|DIRECTOR)\b', people[0]['RPTOWNER_RELATIONSHIP'].upper()):
                audits['ownerExclusions'] += 1
                del candidates[accession]
                continue
            candidates[accession]['owner'] = {k:people[0][k] for k in ('RPTOWNERCIK', 'RPTOWNER_RELATIONSHIP', 'RPTOWNER_TITLE')}
        txs = defaultdict(list)
        keys = set()
        for row in rows(archive, 'NONDERIV_TRANS'):
            accession = row['ACCESSION_NUMBER']
            if accession not in candidates:
                continue
            key = (accession, row['NONDERIV_TRANS_SK'])
            assert key not in keys
            keys.add(key)
            if row['DIRECT_INDIRECT_OWNERSHIP'] != 'D' or not is_common(row['SECURITY_TITLE']) or not positive(row['TRANS_SHARES']):
                continue
            if date_value(row['TRANS_DATE']) > candidates[accession]['decisionDate']:
                audits['futureTransactionRows'] += 1
                continue
            txs[accession].append({k:row[k] for k in ('NONDERIV_TRANS_SK', 'SECURITY_TITLE', 'TRANS_DATE',
                'TRANS_CODE','EQUITY_SWAP_INVOLVED','TRANS_SHARES','TRANS_PRICEPERSHARE','TRANS_ACQUIRED_DISP_CD',
                'TRANS_PRICEPERSHARE_FN','TRANS_SHARES_FN','DIRECT_INDIRECT_OWNERSHIP')})
        for accession, event in candidates.items():
            if not txs[accession]:
                audits['noDirectCommonTransactions'] += 1
                continue
            amount = sum((positive(row['TRANS_SHARES']) * positive(row['TRANS_PRICEPERSHARE'])
                        for row in txs[accession] if row['TRANS_CODE'] == 'P' and row['TRANS_ACQUIRED_DISP_CD'] == 'A'
                        and row['EQUITY_SWAP_INVOLVED'] in ('', '0', 'N', 'false')), Decimal(0))
            event.update(purchaseNotional=str(amount), signal=amount >= 50000, rows=txs[accession])
            groups[(event['id'], event['decisionDate'])].append(event)
            audits['eligibleForms'] += 1
            audits['positiveForms'] += event['signal']
    print(source['file'], audits['eligibleForms'], audits['positiveForms'])

events = []
for group in groups.values():
    forms = sorted(group, key=lambda row:(row['accepted'],row['accession']))
    latest = forms[-1]
    events.append({k:latest[k] for k in ('id','i','accession','accepted','decisionDate')} |
                  {'signal':any(form['signal'] for form in forms), 'forms':forms})
events.sort(key=lambda event:(event['i'], event['id'],event['accession']))
audit = dict(audits) | {'verified':len(members),'originalCohort':len(original['panel']),
    'cachedForm4':len(accessions), 'cachedNotMatched':len(accessions)-len(matched),
    'archives':len(manifest),'eligibleEvents':len(events),'positiveEvents':sum(e['signal'] for e in events)}
ledger = {'strategy':'original_direct_insider_purchase','holdSessions':20,'diagnosticEnd':diagnostic_end,
    'universeHash':original['universeHash'], 'panel':list(members.values()), 'events':events,
    'audit':audit, 'cohortSha256':hashlib.sha256(original_raw).hexdigest(), 'archives':manifest,
    'submissionHashes':submission_hashes}
out = dest / 'events.json'
out.write_text(json.dumps(ledger, separators=(',',':'), allow_nan=False),encoding='utf-8')
print(json.dumps(audit | {'sha256':hashlib.sha256(out.read_bytes()).hexdigest()}))
