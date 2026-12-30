"""Compare a disposable full return and its manifest without extracting arbitrary paths."""
import csv
import io
import json
import os
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

def check(ok):
    if not ok:
        raise ValueError("Synthetic return mismatch")

def strings(node):
    return "".join(part.text or "" for part in node.iterfind(".//{*}t"))

def read_volume(raw, headers):
    with ZipFile(io.BytesIO(raw)) as book:
        sheets = ET.fromstring(book.read("xl/workbook.xml")).findall(".//{*}sheet")
        check([sheet.get("name") for sheet in sheets] == list(headers))
        shared = []
        if "xl/sharedStrings.xml" in book.namelist():
            shared = [strings(node) for node in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        def value(cell):
            if cell.get("t") == "s":
                return shared[int(cell.findtext("{*}v"))]
            if cell.get("t") == "inlineStr":
                return strings(cell)
            return cell.findtext("{*}v")
        results = []
        for n, title in enumerate(headers, 1):
            root = ET.fromstring(book.read(f"xl/worksheets/sheet{n}.xml"))
            check(root.find(".//{*}f") is None)
            rows = root.findall(".//{*}row")
            check([value(c) for c in rows[0].findall("{*}c")] == headers[title])
            ids = []
            for row in rows[1:]:
                cells = row.findall("{*}c")
                check(len(cells) >= 2 and cells[0].get("t") in ("inlineStr", "s"))
                check(cells[0].get("r").startswith("A") and cells[1].get("r").startswith("B"))
                check(value(cells[0]) and value(cells[1]))
                ids.append(value(cells[0]))
            results.append(ids)
        return results

def main():
    check(os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted")
    check(os.environ["E2E_STANDARD_RETURN"] == "1" and sys.argv[1].isdigit())
    check(not sys.flags.optimize)
    base = Path(os.environ["E2E_RETURN_DIR"]).resolve()
    check(base.is_relative_to(Path(os.environ["RUNNER_TEMP"]).resolve()))
    headers = json.loads(Path("src/features/migration/model/workbook.json").read_text("utf-8"))
    check(list(map(len, headers.values())) == [7, 16])
    with ZipFile(base / (sys.argv[1] + ".zip")) as archive:
        names = set(archive.namelist())
        check(len(names) == len(archive.namelist()) and archive.testzip() is None)
        raw = archive.read("manifest.json")
        report = json.loads(raw)
        check(report["scope"] == "FULL" and report["exportId"] == int(sys.argv[1]))
        counts = report["rowCounts"]
        stats = report["standardWorkbooks"]["counts"]
        check({"relations.csv", "field_dictionary.csv", "data/customer.csv", "data/property.csv"} <= names)
        for name, rows in counts.items():
            if name.endswith(".csv"):
                with archive.open(name) as entry:
                    data = csv.reader(io.TextIOWrapper(entry, encoding="utf-8-sig", newline=""))
                    check(next(data) and sum(1 for _ in data) == rows)
        volumes = {name for name in names if name.startswith("reimport/") and name.endswith(".xlsx")}
        check(volumes and volumes == {name for name in counts if name.startswith("reimport/")})
        ids = [[], []]
        for i in range(1, len(volumes)+1):
            path = f"reimport/SAIRO-{i}.xlsx"
            part = read_volume(archive.read(path), headers)
            check(sum(map(len, part)) == counts[path] <= 5000)
            for dest, values in zip(ids, part):
                dest.extend(values)
        for kind, values in zip(("customer", "property"), ids):
            check(len(set(values)) == len(values) == stats.get(kind + ".written", 0))
            check(counts[f"data/{kind}.csv"] == stats.get(kind + ".read", 0))
        check(len(ids[0]) >= 2)
        for a in report["attachments"]:
            check((a["path"] in names) == a["included"])
        (base / "manifest.json").write_bytes(raw)
        print(json.dumps([len(ids[0]), len(ids[1]), len(volumes), len(report["attachments"])]))

if __name__ == "__main__":
    main()
