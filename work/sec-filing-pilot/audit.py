"""Cross-check sampled accession facts against cached original inline filings."""
import hashlib
import json
import sys
from pathlib import Path
import xml.etree.ElementTree as ET

root = Path(sys.argv[1])
evidence = json.loads((root / 'filing-events.json').read_bytes())
checks = []
all_accessions = set()
for row in evidence['results']:
    for filing in row['filings']:
        if filing['accession'] in all_accessions:
            raise ValueError('Duplicate accession: ' + filing['accession'])
        all_accessions.add(filing['accession'])
    if not row['identity']:
        continue
    for check in row['identity']['checks']:
        filing = next(f for f in row['filings'] if f['accession'] == check['accession'])
        pair = filing['eps']
        if not pair:
            continue
        raw = (root / (filing['accession'] + '-cover.htm')).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == check['sha256']
        try:
            tree = ET.fromstring(raw)
        except ET.ParseError as exc:
            checks.append({'accession': filing['accession'], 'ticker': row['member']['ticker'], 'error': str(exc)})
            continue
        def local(tag):
            return tag.rsplit('}', 1)[-1]
        contexts, units = {}, {}
        for el in tree.iter():
            if local(el.tag) == 'context':
                children = {local(c.tag): c.text for c in el.iter()}
                contexts[el.get('id')] = (children.get('startDate'), children.get('endDate'),
                                           not any(local(c.tag) in ('explicitMember', 'typedMember') for c in el.iter()))
            if local(el.tag) == 'unit':
                units[el.get('id')] = [c.text.rsplit(':', 1)[-1] for c in el.iter() if local(c.tag) == 'measure']
        observations = set()
        for el in tree.iter():
            if el.get('name') != 'us-gaap:EarningsPerShareDiluted':
                continue
            context = contexts.get(el.get('contextRef'))
            if not context or not context[2] or units.get(el.get('unitRef')) != ['USD', 'shares']:
                continue
            try:
                val = float(''.join(el.itertext()).strip().replace(',', '')) * 10 ** int(el.get('scale', '0'))
                if el.get('sign') == '-':
                    val = -val
                observations.add((context[0], context[1], val))
            except ValueError:
                continue
        failures = [key for key in ('current', 'prior') if (pair[key]['start'], pair[key]['end'], pair[key]['val']) not in observations]
        checks.append({'ticker': row['member']['ticker'], 'accession': filing['accession'], 'failures': failures})
result = {'uniqueAccessions': len(all_accessions), 'inlineChecked': len(checks),
          'inlinePassed': sum(c.get('failures') == [] for c in checks),
          'issues': [c for c in checks if c.get('failures') != []], 'checks': checks}
(root / 'inline-audit.json').write_text(json.dumps(result, separators=(',',':')))
print(json.dumps({k:v for k,v in result.items() if k != 'checks'}))
