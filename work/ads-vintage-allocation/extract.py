"""Stream the Fed's large workbook and retain each original vintage's recent endpoint."""
from bisect import bisect_left, bisect_right
from datetime import date, datetime, timedelta
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile

dest=Path(sys.argv[1])
source=dest/'all-vintages.zip'
manifest=json.loads((dest/'manifest.json').read_bytes())
assert hashlib.file_digest(source.open('rb'),'sha256').hexdigest()==manifest['sha256']
workbook=dest/'ADS_All_Vintages-zip.xlsx'
with ZipFile(source) as archive:
    assert archive.namelist()==[workbook.name]
    if not workbook.exists():
        with archive.open(workbook.name) as stream, workbook.open('wb') as out:
            shutil.copyfileobj(stream,out)


def xml_rows(stream):
    pending=b''
    while chunk:=stream.read(4*1024*1024):
        parts=(pending+chunk).split(b'</row>')
        pending=parts.pop()
        yield from parts


def sheet_string(cell, strings):
    match=re.search(rb'<c r="([A-Z]+)([0-9]+)" t="s"><v>([0-9]+)</v></c>',cell)
    assert match,cell[:150]
    return match[1],int(match[2]),strings[int(match[3])]


with ZipFile(workbook) as archive:
    strings=[''.join(node.itertext()) for node in ET.fromstring(archive.read('xl/sharedStrings.xml'))]
    with archive.open('xl/worksheets/sheet1.xml') as stream:
        rows=xml_rows(stream)
        header=next(rows)
        columns=[]
        for match in re.finditer(rb'<c r="([A-Z]+)1" t="s"><v>([0-9]+)</v></c>',header):
            label=strings[int(match[2])]
            if match[1]==b'A':
                assert label=='Date'
                continue
            assert re.fullmatch(r'ADS_INDEX_\d{6}',label),label
            vintage=datetime.strptime(label[-6:],'%m%d%y').date()
            columns.append((vintage,match[1]))
        assert columns==sorted(columns) and len({d for d,_ in columns})==len(columns)
        vintage_dates=[d for d,_ in columns]
        estimates={}
        row_count=0
        last=None
        for row in rows:
            column,index,label=sheet_string(row,strings)
            assert column==b'A' and index==row_count+2
            observed=date.fromisoformat(label.replace(':','-'))
            assert last is None or observed==last+timedelta(days=1)
            last=observed
            row_count+=1
            # Only estimates dated within fourteen days of a vintage can qualify.
            begin=bisect_left(vintage_dates,observed)
            end=bisect_right(vintage_dates,observed+timedelta(days=14))
            for vintage,col in columns[begin:end]:
                prefix=b'<c r="'+col+str(index).encode()+b'"'
                pos=row.find(prefix)
                if pos<0:
                    continue
                close=row.find(b'</c>',pos)
                if close<0:
                    raise ValueError('Incomplete XML cell')
                cell=row[pos:close]
                value=re.search(rb'<v>([^<]+)</v>',cell)
                if not value or b' t="' in cell:
                    continue
                number=float(value[1])
                if math.isfinite(number):
                    estimates[vintage]={'vintage':vintage.isoformat(),'observed':observed.isoformat(),'value':number}
        assert row_count>20000
result={'sourceSha256':manifest['sha256'],'sheetRows':row_count,'vintageColumns':len(columns),
    'vintages':[estimates.get(vintage,{'vintage':vintage.isoformat(),'observed':None,'value':None})
        for vintage,_ in columns]}
out=dest/'vintages.json'
out.write_text(json.dumps(result,separators=(',',':'),allow_nan=False))
print(json.dumps({'sheetRows':row_count,'vintageColumns':len(columns),'validEndpoints':len(estimates),
    'first':vintage_dates[0].isoformat(),'last':vintage_dates[-1].isoformat(),
    'sha256':hashlib.sha256(out.read_bytes()).hexdigest()}))
