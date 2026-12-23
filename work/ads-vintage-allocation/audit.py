"""Independently validate evenly spaced vintage endpoints against original sheet cells."""
from datetime import date,timedelta
import json
import math
from pathlib import Path
import sys
from xml.etree import ElementTree as ET
from zipfile import ZipFile

dest=Path(sys.argv[1])
vintages=json.loads((dest/'vintages.json').read_bytes())['vintages']
indices=sorted(set([0,len(vintages)-1]+list(range(0,len(vintages),100))))
sample=[vintages[i] for i in indices]
wanted={}
for v in sample:
    stamp=date.fromisoformat(v['vintage'])
    for day in range(15):
        wanted.setdefault((stamp-timedelta(days=day)).isoformat(),[]).append(v['vintage'])
header_names={}
observations={}
with ZipFile(dest/'ADS_All_Vintages-zip.xlsx') as archive:
    strings=[''.join(el.itertext()) for el in ET.fromstring(archive.read('xl/sharedStrings.xml'))]
    with archive.open('xl/worksheets/sheet1.xml') as stream:
        pending=b''
        first=True
        row_date=date(1960,3,1)
        while chunk:=stream.read(4*1024*1024):
            rows=(pending+chunk).split(b'</row>')
            pending=rows.pop()
            for raw in rows:
                if first:
                    first=False
                    raw=raw[raw.index(b'<row '):]
                    row=ET.fromstring(b'<root xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac">'+raw+b'</row></root>')[0]
                    for cell in row:
                        label=strings[int(cell.findtext('v'))]
                        if label.startswith('ADS_INDEX_'):
                            header_names[label[-6:]]=cell.attrib['r'].removesuffix('1')
                    continue
                day=row_date.isoformat()
                row_date+=timedelta(days=1)
                if day not in wanted:
                    continue
                row=ET.fromstring(b'<root xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac">'+raw+b'</row></root>')[0]
                row_number=row.attrib['r']
                cells={cell.attrib['r']:cell for cell in row}
                assert strings[int(cells['A'+row_number].findtext('v'))].replace(':','-')==day
                for vintage in wanted[day]:
                    stamp=date.fromisoformat(vintage).strftime('%m%d%y')
                    cell=cells.get(header_names[stamp]+row_number)
                    if cell is not None and cell.attrib.get('t','n')=='n':
                        value=cell.findtext('v')
                        if value is not None and math.isfinite(float(value)):
                            observations[vintage]=(day,float(value))
for v in sample:
    assert observations[v['vintage']]==(v['observed'],v['value']),v
print(json.dumps({'checked':len(sample),'matched':len(sample),'first':sample[0]['vintage'],'last':sample[-1]['vintage']}))
