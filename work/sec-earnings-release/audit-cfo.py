"""Check every eligible CFO pair against the original 10-Q's inline XBRL."""
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

root = Path(sys.argv[1])
links = {v['accession']: v for v in json.loads((root/'disclosure-audit.json').read_bytes())['links']
         if v['reason'] == 'eligible'}
sources = json.loads((root/'cfo-primary-sources.json').read_bytes())
assert set(links) == {v['accession'] for v in sources}


def local(tag):
    return tag.rsplit('}', 1)[-1]


checks = []
for source in sources:
    accession = source['accession']
    link = links[accession]
    check = {'accession': accession, 'id': link['id'], 'failures': []}
    checks.append(check)
    if source['error']:
        check['failures'].append(source['error'])
        continue
    raw = (root/'original-10q'/(accession+'.htm')).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == source['sha256']
    try:
        tree = ET.fromstring(raw)
    except ET.ParseError as exc:
        check['failures'].append(str(exc))
        continue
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
        if el.get('name') != 'us-gaap:NetCashProvidedByUsedInOperatingActivities':
            continue
        context = contexts.get(el.get('contextRef'))
        if not context or not context[2] or units.get(el.get('unitRef')) != ['USD']:
            continue
        try:
            value = float(''.join(el.itertext()).strip().replace(',', '')) * 10 ** int(el.get('scale', '0'))
            if el.get('sign') == '-':
                value = -value
            observations.add((context[0], context[1], value))
        except ValueError:
            continue
    for key in ('current', 'prior'):
        fact = link['cfo'][key]
        if (fact['start'], fact['end'], fact['val']) not in observations:
            check['failures'].append(key)

result = {'attempted': len(checks), 'passed': sum(not c['failures'] for c in checks),
          'issues': [c for c in checks if c['failures']], 'checks': checks}
(root/'cfo-inline-audit.json').write_text(json.dumps(result, separators=(',', ':')))
print(json.dumps({k: v for k, v in result.items() if k != 'checks'}))
