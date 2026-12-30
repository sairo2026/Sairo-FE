"""웹에서 내려받는 빈 양식과 가져오기 화면의 표준 규격을 비교한다."""

import json
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile


def require(condition, subject):
    if not condition:
        raise ValueError(f"표준 양식 오류 ({subject})")


def check(path, spec):
    require(list(spec) == ["고객", "매물"], "시트 순서")
    with ZipFile(path) as archive:
        def xml(name):
            return ElementTree.fromstring(archive.read("xl/" + name))

        expected = {
            "xl/workbook.xml", "xl/styles.xml", "xl/theme/theme1.xml",
            "xl/sharedStrings.xml", "xl/worksheets/sheet1.xml",
            "xl/worksheets/sheet2.xml", "_rels/.rels",
            "xl/_rels/workbook.xml.rels", "[Content_Types].xml",
        }
        members = [entry for entry in archive.infolist() if not entry.is_dir()]
        require(len(members) == len(expected), "파일 수")
        require({entry.filename for entry in members} == expected, "구성 파일")
        require(sum(entry.file_size for entry in members) < 1_000_000, "빈 양식 크기")
        require(archive.testzip() is None, "압축 파일")
        require(not xml("sharedStrings.xml").findall(".//{*}si"), "숨은 문자열")
        book = xml("workbook.xml")
        sheets = book.findall(".//{*}sheet")
        require(len(sheets) == 2 and not book.findall(".//{*}definedName"), "시트 수와 이름")
        relationships = xml("_rels/workbook.xml.rels")
        targets = {rel.get("Id"): rel.get("Target") for rel in relationships}
        rid = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
        formats = xml("styles.xml").find("{*}cellXfs")
        for index, sheet in enumerate(sheets):
            name = list(spec)[index]
            headers = spec[name]
            require(len(headers) == (7, 16)[index], "열 수")
            require(sheet.get("name") == name and sheet.get("state", "visible") == "visible", name)
            filename = f"worksheets/sheet{index + 1}.xml"
            require(targets.get(sheet.get(rid)) == "/xl/" + filename, "시트 연결")
            data = xml(filename)
            rows = data.findall(".//{*}row")
            require(len(rows) == 1 and rows[0].get("r") == "1", "첫 행")
            require(rows[0].get("hidden", "0") == "0" and not data.findall(".//{*}f"), "행과 수식")
            cells = data.findall(".//{*}c")
            require(len(cells) == len(headers), "셀 수")
            require([cell.findtext("{*}v") for cell in cells] == headers, "제목과 순서")
            require(all(cell.get("r") == chr(65 + i) + "1" and cell.get("t") == "str"
                        for i, cell in enumerate(cells)), "제목 셀")
            columns = data.findall(".//{*}col")
            require(len(columns) == len(headers), "열 서식 수")
            for i, col in enumerate(columns, 1):
                require(col.get("min") == col.get("max") == str(i), "열 순서")
                require(col.get("hidden", "0") == "0", "숨은 열")
                if headers[i - 1].endswith(("번호", "연락처")):
                    require(formats[int(col.get("style", "0"))].get("numFmtId") == "49", "텍스트 서식")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    schema = root / "src/features/migration/model/workbook.json"
    check(root / "public/import-template.xlsx", json.loads(schema.read_text(encoding="utf8")))
    print("표준 양식 검사 통과")
