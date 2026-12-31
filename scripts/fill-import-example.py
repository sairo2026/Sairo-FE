"""내려받은 간편 양식의 두 시트에 격리 시험용 한 줄씩만 넣는다."""

import io
import re
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

prefix = sys.argv[1]
if not re.fullmatch("[a-z]+", prefix):
    raise ValueError("합성 자료 접두어 오류")
blank = sys.stdin.buffer.read()
if blank != Path("public/import-simple.xlsx").read_bytes():
    raise ValueError("배포 양식과 다운로드 불일치")

rows = {
    "xl/worksheets/sheet1.xml": ["00001", prefix + "고객", None, None, None, "합성 메모"],
    "xl/worksheets/sheet2.xml": ["00001", prefix + "매물", "합성시험로 1"],
}
ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
output = io.BytesIO()
with ZipFile(io.BytesIO(blank)) as source, ZipFile(output, "w") as result:
    for item in source.infolist():
        data = source.read(item)
        if item.filename in rows:
            root = ET.fromstring(data)
            sheet = root.find(ns + "sheetData")
            if len(sheet) != 1:
                raise ValueError("빈 양식이 아닙니다")
            row = ET.SubElement(sheet, ns + "row", r="2")
            for index, text in enumerate(rows[item.filename]):
                if text is not None:
                    cell = ET.SubElement(row, ns + "c", r=chr(65 + index) + "2", t="inlineStr")
                    ET.SubElement(ET.SubElement(cell, ns + "is"), ns + "t").text = text
            data = ET.tostring(root, encoding="utf-8", xml_declaration=True)
        result.writestr(item, data)
sys.stdout.buffer.write(output.getvalue())
